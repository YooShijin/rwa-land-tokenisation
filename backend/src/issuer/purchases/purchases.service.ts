import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { getAddress } from "ethers";
import { fiatToTokenUnits, normaliseAmount } from "../../libs/common/money";
import { BaseDocument, DatabaseService, Repository } from "../../libs/database";
import { FineractClient } from "../../libs/fineract";
import { CustomersService } from "../customers/customers.service";
import { IssuerConfig } from "../issuer.config";
import { ReserveAttestationService } from "../reserve-attestation/reserve-attestation.service";
import { ReserveService } from "../reserve/reserve.service";
import { StablecoinService } from "../token/stablecoin.service";

export type PurchaseMethod = "FREE" | "BANK";
export type PurchaseStatus = "PENDING" | "FIAT_RECEIVED" | "COMPLETED" | "FAILED" | "REVERSED";

export interface Purchase extends BaseDocument {
  customerId: string | null;
  walletAddress: string;
  amount: string;
  tokenUnits: string;
  method: PurchaseMethod;
  status: PurchaseStatus;
  reference: string;
  fiatTransferId?: number;
  reversalTransferId?: number;
  mintTxHash?: string;
  note?: string;
  error?: string;
  requestedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseInput {
  walletAddress: string;
  amount: string;
  method: PurchaseMethod;
  note?: string;
  requestedBy: string;
}

@Injectable()
export class PurchasesService implements OnModuleInit {
  private readonly logger = new Logger(PurchasesService.name);
  private readonly purchases: Repository<Purchase>;

  constructor(
    db: DatabaseService,
    private readonly customers: CustomersService,
    private readonly stablecoin: StablecoinService,
    private readonly reserve: ReserveService,
    private readonly fineract: FineractClient,
    private readonly config: IssuerConfig,
    private readonly attestation: ReserveAttestationService
  ) {
    this.purchases = db.repository<Purchase>("purchases");
  }

  async onModuleInit(): Promise<void> {
    await this.purchases.createIndex({ createdAt: -1 });
  }

  list(filter: Record<string, unknown> = {}): Promise<Purchase[]> {
    return this.purchases.find(filter, { sort: { createdAt: -1 }, limit: 200 });
  }

  async purchase(input: PurchaseInput): Promise<Purchase> {
    const amount = normaliseAmount(input.amount, 2);
    if (Number(amount) > this.config.maxPurchaseAmount) {
      throw new BadRequestException(`A single purchase is limited to ${this.config.maxPurchaseAmount}`);
    }
    if (input.method === "FREE" && !this.config.allowFreeIssuance) {
      throw new ForbiddenException("Free issuance is disabled. Purchases must be paid from a bank account.");
    }

    const walletAddress = getAddress(input.walletAddress);
    const customer = await this.customers.findByWallet(walletAddress);
    if (input.method === "BANK" && !customer) {
      throw new BadRequestException("Bank funded purchases require a registered customer with a linked bank account");
    }
    if (customer?.status === "SUSPENDED") throw new ForbiddenException("Customer is suspended");
    if (await this.stablecoin.isFrozen(walletAddress)) throw new ForbiddenException("Wallet is frozen by the issuer");

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const units = fiatToTokenUnits(amount, this.stablecoin.decimals);
    let record = await this.purchases.insertOne({
      _id: id,
      customerId: customer?._id ?? null,
      walletAddress,
      amount,
      tokenUnits: units.toString(),
      method: input.method,
      status: "PENDING",
      reference: this.stablecoin.reference(`purchase:${id}`),
      note: input.note,
      requestedBy: input.requestedBy,
      createdAt: now,
      updatedAt: now,
    });

    if (input.method === "BANK") {
      const reserve = await this.reserve.reserveAccount();
      try {
        const transferId = await this.fineract.transfer({
          fromClientId: customer!.bankClientId,
          fromAccountId: customer!.bankAccountId,
          toClientId: reserve.clientId,
          toAccountId: reserve.accountId,
          amount,
          description: `Purchase of ${amount} ${this.stablecoin.symbol} (${id})`,
        });
        record = await this.update(id, { status: "FIAT_RECEIVED", fiatTransferId: transferId });
      } catch (error) {
        await this.update(id, { status: "FAILED", error: error.message });
        throw error;
      }
      await this.attestation.tryAttest(`Bank funded purchase ${id}`);
    }

    try {
      const tx = await this.stablecoin.mint(walletAddress, units, record.reference);
      return this.update(id, { status: "COMPLETED", mintTxHash: tx.txHash });
    } catch (mintError) {
      if (record.fiatTransferId) {
        const reserve = await this.reserve.reserveAccount();
        try {
          const reversalTransferId = await this.fineract.transfer({
            fromClientId: reserve.clientId,
            fromAccountId: reserve.accountId,
            toClientId: customer!.bankClientId,
            toAccountId: customer!.bankAccountId,
            amount,
            description: `Refund for failed stablecoin purchase ${id}`,
          });
          await this.update(id, { status: "REVERSED", reversalTransferId, error: mintError.message });
          await this.attestation.tryAttest(`Refund of purchase ${id}`);
        } catch (refundError) {
          this.logger.error(`Purchase ${id} could not be refunded: ${refundError.message}`);
          await this.update(id, { status: "FAILED", error: `${mintError.message}; refund failed: ${refundError.message}` });
        }
      } else {
        await this.update(id, { status: "FAILED", error: mintError.message });
      }
      throw mintError;
    }
  }

  private async update(id: string, changes: Partial<Purchase>): Promise<Purchase> {
    return (await this.purchases.findOneAndUpdate(
      { _id: id },
      { $set: { ...changes, updatedAt: new Date().toISOString() } }
    ))!;
  }
}
