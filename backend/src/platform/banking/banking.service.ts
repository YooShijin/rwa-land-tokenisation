import { Injectable } from "@nestjs/common";
import { normaliseAmount } from "../../libs/common/money";
import { FineractClient } from "../../libs/fineract";
import { PlatformConfig } from "../platform.config";

@Injectable()
export class BankingService {
  private productId?: number;
  private cashPaymentTypeId?: number;

  constructor(
    private readonly fineract: FineractClient,
    private readonly config: PlatformConfig
  ) {}

  get currency(): string {
    return this.fineract.currency;
  }

  private async setup(): Promise<{ productId: number; cashPaymentTypeId: number }> {
    this.productId ??= await this.fineract.ensureSavingsProduct(this.config.bankProductName, this.config.bankProductShortName);
    this.cashPaymentTypeId ??= await this.fineract.ensurePaymentType(this.config.cashPaymentTypeName);
    return { productId: this.productId, cashPaymentTypeId: this.cashPaymentTypeId };
  }

  async openAccount(fullName: string, externalId: string): Promise<{ clientId: number; accountId: number }> {
    const { productId } = await this.setup();
    const [firstname, ...rest] = fullName.trim().split(/\s+/);
    const existing = await this.fineract.findClientByExternalId(externalId);
    const clientId =
      existing?.id ?? (await this.fineract.createClient({ firstname, lastname: rest.join(" ") || "Investor", externalId }));
    const accountId =
      (await this.fineract.findActiveSavingsAccount(clientId, productId)) ??
      (await this.fineract.openSavingsAccount(clientId, productId, `${externalId}-ACC`));
    return { clientId, accountId };
  }

  async depositCash(accountId: number, amount: string): Promise<{ transactionId: number; balance: string }> {
    const { cashPaymentTypeId } = await this.setup();
    const transactionId = await this.fineract.deposit(
      accountId,
      normaliseAmount(amount, 2),
      cashPaymentTypeId,
      `CASH-${Date.now()}`
    );
    return { transactionId, balance: (await this.fineract.getSavingsAccount(accountId)).balance };
  }

  account(accountId: number) {
    return this.fineract.getSavingsAccount(accountId);
  }

  async transactions(accountId: number) {
    return (await this.fineract.listTransactions(accountId)).reverse();
  }
}
