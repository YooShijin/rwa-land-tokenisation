import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from "@nestjs/common";
import { fromUnits, tokenUnitsToFiat } from "../../libs/common/money";
import { BaseDocument, DatabaseService, DuplicateKeyError, Repository } from "../../libs/database";
import { FineractClient } from "../../libs/fineract";
import { CustomersService } from "../customers/customers.service";
import { IssuerConfig } from "../issuer.config";
import { ReserveAttestationService } from "../reserve-attestation/reserve-attestation.service";
import { ReserveService } from "../reserve/reserve.service";
import { StablecoinService } from "../token/stablecoin.service";

export type PayoutMethod = "NONE" | "BANK";
export type RedemptionStatus = "BURN_VERIFIED" | "COMPLETED" | "PAID" | "PAYOUT_FAILED";

export interface Redemption extends BaseDocument {
  customerId: string;
  walletAddress: string;
  burnTxHash: string;
  reference: string;
  tokenUnits: string;
  tokenAmount: string;
  amount: string;
  method: PayoutMethod;
  status: RedemptionStatus;
  payoutTransferId?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class RedemptionsService implements OnModuleInit {
  private readonly redemptions: Repository<Redemption>;

  constructor(
    db: DatabaseService,
    private readonly customers: CustomersService,
    private readonly stablecoin: StablecoinService,
    private readonly reserve: ReserveService,
    private readonly fineract: FineractClient,
    private readonly config: IssuerConfig,
    private readonly attestation: ReserveAttestationService
  ) {
    this.redemptions = db.repository<Redemption>("redemptions");
  }

  async onModuleInit(): Promise<void> {
    await this.redemptions.createIndex({ burnTxHash: 1 }, { unique: true });
  }

  list(filter: Record<string, unknown> = {}): Promise<Redemption[]> {
    return this.redemptions.find(filter, { sort: { createdAt: -1 }, limit: 200 });
  }

  async settle(txHash: string, method: PayoutMethod): Promise<Redemption> {
    const burnTxHash = txHash.toLowerCase();
    if (method === "NONE" && !this.config.allowFreeIssuance) {
      throw new ForbiddenException("Redemptions must be paid out to a bank account");
    }
    const existing = await this.redemptions.findOne({ burnTxHash });
    if (existing) return existing;

    const burn = await this.stablecoin.verifyRedemption(burnTxHash);
    const customer = await this.customers.byWallet(burn.holder);
    const amount = tokenUnitsToFiat(burn.units, this.stablecoin.decimals);
    const now = new Date().toISOString();

    let record: Redemption;
    try {
      record = await this.redemptions.insertOne({
        _id: crypto.randomUUID(),
        customerId: customer._id,
        walletAddress: burn.holder,
        burnTxHash,
        reference: burn.reference,
        tokenUnits: burn.units.toString(),
        tokenAmount: fromUnits(burn.units, this.stablecoin.decimals),
        amount,
        method,
        status: method === "NONE" ? "COMPLETED" : "BURN_VERIFIED",
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      if (error instanceof DuplicateKeyError) {
        throw new ConflictException(`Redemption ${burnTxHash} is already being processed`);
      }
      throw error;
    }

    return method === "BANK" ? this.payout(record) : record;
  }

  async retry(id: string): Promise<Redemption> {
    const claimed = await this.redemptions.findOneAndUpdate(
      { _id: id, status: "PAYOUT_FAILED" },
      { $set: { status: "BURN_VERIFIED", updatedAt: new Date().toISOString() } }
    );
    if (claimed) return this.payout(claimed);
    const record = await this.redemptions.findOne({ _id: id });
    if (!record) throw new NotFoundException(`Redemption ${id} not found`);
    throw new BadRequestException(`Redemption is ${record.status}, nothing to retry`);
  }

  private async payout(record: Redemption): Promise<Redemption> {
    const customer = await this.customers.byWallet(record.walletAddress);
    const reserve = await this.reserve.reserveAccount();
    let payoutTransferId: number;
    try {
      payoutTransferId = await this.fineract.transfer({
        fromClientId: reserve.clientId,
        fromAccountId: reserve.accountId,
        toClientId: customer.bankClientId,
        toAccountId: customer.bankAccountId,
        amount: record.amount,
        description: `Redemption of ${record.tokenAmount} ${this.stablecoin.symbol} (${record.burnTxHash.slice(0, 18)})`,
      });
    } catch (error) {
      await this.update(record._id, { status: "PAYOUT_FAILED", error: error.message });
      throw error;
    }
    const paid = await this.update(record._id, { status: "PAID", payoutTransferId, error: undefined });
    await this.attestation.tryAttest(`Payout of redemption ${record._id}`);
    return paid;
  }

  private async update(id: string, changes: Partial<Redemption>): Promise<Redemption> {
    return (await this.redemptions.findOneAndUpdate(
      { _id: id },
      { $set: { ...changes, updatedAt: new Date().toISOString() } }
    ))!;
  }
}
