import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { BaseDocument, DatabaseService, Repository } from "../../libs/database";
import { FineractClient, SavingsAccountSummary } from "../../libs/fineract";
import { IssuerConfig } from "../issuer.config";

interface ReserveSettings extends BaseDocument {
  clientId: number;
  accountId: number;
  productId: number;
  paymentTypeId: number;
  fineractUrl: string;
}

export interface BankAccountRef {
  clientId: number;
  accountId: number;
}

@Injectable()
export class ReserveService implements OnModuleInit {
  private readonly logger = new Logger(ReserveService.name);
  private readonly settings: Repository<ReserveSettings>;
  private current?: ReserveSettings;
  private setup?: Promise<ReserveSettings>;

  constructor(
    db: DatabaseService,
    private readonly fineract: FineractClient,
    private readonly config: IssuerConfig
  ) {
    this.settings = db.repository<ReserveSettings>("settings");
  }

  async onModuleInit(): Promise<void> {
    await this.ensureReady().catch((error) =>
      this.logger.warn(`Reserve account not ready yet (${error.message}). It will be set up on first use.`)
    );
  }

  async ensureReady(): Promise<ReserveSettings> {
    if (this.current) return this.current;
    this.setup ??= this.setUpAccount().finally(() => {
      this.setup = undefined;
    });
    return this.setup;
  }

  private async setUpAccount(): Promise<ReserveSettings> {
    const stored = await this.settings.findOne({ _id: "reserve" });
    if (stored && (await this.accountExists(stored.accountId))) {
      this.current = stored;
      return stored;
    }

    const productId = await this.fineract.ensureSavingsProduct(this.config.bankProductName, this.config.bankProductShortName);
    const paymentTypeId = await this.fineract.ensurePaymentType(this.config.paymentTypeName);
    const existingClient = await this.fineract.findClientByExternalId(this.config.reserveExternalId);
    const clientId =
      existingClient?.id ??
      (await this.fineract.createClient({
        firstname: "Stablecoin Issuer",
        lastname: "Reserve",
        externalId: this.config.reserveExternalId,
      }));
    const accountId =
      (await this.fineract.findActiveSavingsAccount(clientId, productId)) ??
      (await this.fineract.openSavingsAccount(clientId, productId, `${this.config.reserveExternalId}-ACC`));

    const settings: ReserveSettings = { _id: "reserve", clientId, accountId, productId, paymentTypeId, fineractUrl: "" };
    await this.settings.updateOne({ _id: "reserve" }, { $set: settings }, { upsert: true });
    this.current = settings;
    this.logger.log(`Fiat reserve ready: Fineract client ${clientId}, savings account ${accountId}`);
    return settings;
  }

  async reserveAccount(): Promise<BankAccountRef> {
    const settings = await this.ensureReady();
    return { clientId: settings.clientId, accountId: settings.accountId };
  }

  async account(): Promise<SavingsAccountSummary> {
    const settings = await this.ensureReady();
    return this.fineract.getSavingsAccount(settings.accountId);
  }

  async balance(): Promise<string> {
    return (await this.account()).balance;
  }

  async details() {
    const settings = await this.ensureReady();
    const [account, transactions] = await Promise.all([
      this.fineract.getSavingsAccount(settings.accountId),
      this.fineract.listTransactions(settings.accountId),
    ]);
    return { account, transactions: transactions.reverse().slice(0, 50) };
  }

  private async accountExists(accountId: number): Promise<boolean> {
    try {
      return (await this.fineract.getSavingsAccount(accountId)).active;
    } catch {
      return false;
    }
  }
}
