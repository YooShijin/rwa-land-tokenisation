import { request as httpRequest } from "http";
import { request as httpsRequest } from "https";
import { URL } from "url";
import {
  FineractConfig,
  FineractError,
  SavingsAccountSummary,
  SavingsTransaction,
  TransferRequest,
} from "./fineract.types";

const HEAD_OFFICE_ID = 1;
const SAVINGS_ACCOUNT_TYPE = 2;
const LOCALE = "en";
const DATE_FORMAT = "dd MMMM yyyy";
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function errorMessage(body: any, status: number): string {
  const first = body?.errors?.[0];
  return (
    first?.defaultUserMessage ??
    first?.developerMessage ??
    body?.defaultUserMessage ??
    body?.developerMessage ??
    `Fineract request failed with HTTP ${status}`
  );
}

function asDateString(value: unknown): string {
  if (Array.isArray(value) && value.length >= 3) {
    const [year, month, day] = value as number[];
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return String(value ?? "");
}

export class FineractClient {
  private readonly base: URL;

  constructor(private readonly config: FineractConfig) {
    this.base = new URL(config.baseUrl.endsWith("/") ? config.baseUrl : `${config.baseUrl}/`);
  }

  get currency(): string {
    return this.config.currency;
  }

  today(): string {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: this.config.timezone,
      day: "2-digit",
      month: "numeric",
      year: "numeric",
    }).formatToParts(new Date());
    const pick = (type: string) => parts.find((part) => part.type === type)!.value;
    return `${pick("day")} ${MONTHS[Number(pick("month")) - 1]} ${pick("year")}`;
  }

  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const url = new URL(path.replace(/^\//, ""), this.base);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const auth = Buffer.from(`${this.config.username}:${this.config.password}`).toString("base64");
    const isHttps = url.protocol === "https:";
    const send = isHttps ? httpsRequest : httpRequest;

    return new Promise<T>((resolve, reject) => {
      const req = send(
        url,
        {
          method,
          headers: {
            Authorization: `Basic ${auth}`,
            "Fineract-Platform-TenantId": this.config.tenantId,
            "Content-Type": "application/json",
            Accept: "application/json",
            ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
          },
          ...(isHttps ? { rejectUnauthorized: !this.config.allowSelfSignedTls } : {}),
          timeout: 30000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let parsed: any = undefined;
            try {
              parsed = text ? JSON.parse(text) : undefined;
            } catch {
              parsed = text;
            }
            const status = res.statusCode ?? 0;
            if (status >= 200 && status < 300) resolve(parsed as T);
            else reject(new FineractError(status, errorMessage(parsed, status), parsed));
          });
        }
      );
      req.on("timeout", () => req.destroy(new Error("Fineract request timed out")));
      req.on("error", (error) => reject(new FineractError(503, `Fineract is unreachable: ${error.message}`)));
      if (payload) req.write(payload);
      req.end();
    });
  }

  async ensurePaymentType(name: string): Promise<number> {
    const existing = await this.request<any[]>("GET", "paymenttypes");
    const match = existing.find((item) => item.name === name);
    if (match) return match.id;
    const created = await this.request("POST", "paymenttypes", {
      name,
      description: `${name} created by the RWA tokenisation platform`,
      isCashPayment: false,
      position: existing.length + 1,
    });
    return created.resourceId;
  }

  async ensureSavingsProduct(name: string, shortName: string): Promise<number> {
    const existing = await this.request<any[]>("GET", "savingsproducts");
    const match = existing.find((item) => item.name === name);
    if (match) return match.id;
    const created = await this.request("POST", "savingsproducts", {
      name,
      shortName,
      description: `${name} used for stablecoin settlement`,
      currencyCode: this.config.currency,
      digitsAfterDecimal: 2,
      inMultiplesOf: 0,
      nominalAnnualInterestRate: 0,
      interestCompoundingPeriodType: 1,
      interestPostingPeriodType: 4,
      interestCalculationType: 1,
      interestCalculationDaysInYearType: 365,
      accountingRule: 1,
      locale: LOCALE,
    });
    return created.resourceId;
  }

  async findClientByExternalId(externalId: string): Promise<{ id: number; displayName: string } | null> {
    const result = await this.request("GET", `clients?externalId=${encodeURIComponent(externalId)}`);
    const items: any[] = result?.pageItems ?? result ?? [];
    const match = items.find((item) => item.externalId === externalId);
    return match ? { id: match.id, displayName: match.displayName } : null;
  }

  async createClient(input: { firstname: string; lastname: string; externalId: string }): Promise<number> {
    const created = await this.request("POST", "clients", {
      officeId: HEAD_OFFICE_ID,
      legalFormId: 1,
      firstname: input.firstname,
      lastname: input.lastname,
      externalId: input.externalId,
      active: true,
      activationDate: this.today(),
      submittedOnDate: this.today(),
      dateFormat: DATE_FORMAT,
      locale: LOCALE,
    });
    return created.clientId ?? created.resourceId;
  }

  async findActiveSavingsAccount(clientId: number, productId: number): Promise<number | null> {
    const accounts = await this.request("GET", `clients/${clientId}/accounts`);
    const match = (accounts?.savingsAccounts ?? []).find(
      (account: any) => account.productId === productId && account.status?.active
    );
    return match ? match.id : null;
  }

  async openSavingsAccount(clientId: number, productId: number, externalId?: string): Promise<number> {
    const date = this.today();
    const created = await this.request("POST", "savingsaccounts", {
      clientId,
      productId,
      externalId,
      submittedOnDate: date,
      dateFormat: DATE_FORMAT,
      locale: LOCALE,
    });
    const accountId: number = created.savingsId ?? created.resourceId;
    await this.request("POST", `savingsaccounts/${accountId}?command=approve`, {
      approvedOnDate: date,
      dateFormat: DATE_FORMAT,
      locale: LOCALE,
    });
    await this.request("POST", `savingsaccounts/${accountId}?command=activate`, {
      activatedOnDate: date,
      dateFormat: DATE_FORMAT,
      locale: LOCALE,
    });
    return accountId;
  }

  async getSavingsAccount(accountId: number): Promise<SavingsAccountSummary> {
    const account = await this.request("GET", `savingsaccounts/${accountId}`);
    return {
      id: account.id,
      accountNo: account.accountNo,
      clientId: account.clientId,
      clientName: account.clientName,
      currency: account.currency?.code ?? this.config.currency,
      balance: Number(account.summary?.accountBalance ?? 0).toFixed(2),
      active: Boolean(account.status?.active),
    };
  }

  async listTransactions(accountId: number): Promise<SavingsTransaction[]> {
    const account = await this.request("GET", `savingsaccounts/${accountId}?associations=transactions`);
    return (account.transactions ?? []).map((tx: any) => ({
      id: tx.id,
      type: tx.transactionType?.value ?? "Unknown",
      amount: Number(tx.amount).toFixed(2),
      runningBalance: Number(tx.runningBalance ?? 0).toFixed(2),
      date: asDateString(tx.date),
      reversed: Boolean(tx.reversed),
    }));
  }

  async deposit(accountId: number, amount: string, paymentTypeId: number, receiptNumber?: string): Promise<number> {
    const result = await this.request("POST", `savingsaccounts/${accountId}/transactions?command=deposit`, {
      transactionDate: this.today(),
      transactionAmount: amount,
      paymentTypeId,
      receiptNumber,
      dateFormat: DATE_FORMAT,
      locale: LOCALE,
    });
    return result.resourceId;
  }

  async withdraw(accountId: number, amount: string, paymentTypeId: number, receiptNumber?: string): Promise<number> {
    const result = await this.request("POST", `savingsaccounts/${accountId}/transactions?command=withdrawal`, {
      transactionDate: this.today(),
      transactionAmount: amount,
      paymentTypeId,
      receiptNumber,
      dateFormat: DATE_FORMAT,
      locale: LOCALE,
    });
    return result.resourceId;
  }

  async transfer(request: TransferRequest): Promise<number> {
    const result = await this.request("POST", "accounttransfers", {
      fromOfficeId: HEAD_OFFICE_ID,
      fromClientId: request.fromClientId,
      fromAccountType: SAVINGS_ACCOUNT_TYPE,
      fromAccountId: request.fromAccountId,
      toOfficeId: HEAD_OFFICE_ID,
      toClientId: request.toClientId,
      toAccountType: SAVINGS_ACCOUNT_TYPE,
      toAccountId: request.toAccountId,
      transferAmount: request.amount,
      transferDate: this.today(),
      transferDescription: request.description,
      dateFormat: DATE_FORMAT,
      locale: LOCALE,
    });
    return result.resourceId;
  }

  async health(): Promise<boolean> {
    try {
      await this.request("GET", "offices");
      return true;
    } catch {
      return false;
    }
  }
}
