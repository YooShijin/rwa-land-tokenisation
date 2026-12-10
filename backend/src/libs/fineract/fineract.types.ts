export interface FineractConfig {
  baseUrl: string;
  tenantId: string;
  username: string;
  password: string;
  timezone: string;
  currency: string;
  allowSelfSignedTls: boolean;
}

export interface SavingsAccountSummary {
  id: number;
  accountNo: string;
  clientId: number;
  clientName: string;
  currency: string;
  balance: string;
  active: boolean;
}

export interface SavingsTransaction {
  id: number;
  type: string;
  amount: string;
  runningBalance: string;
  date: string;
  reversed: boolean;
}

export interface TransferRequest {
  fromClientId: number;
  fromAccountId: number;
  toClientId: number;
  toAccountId: number;
  amount: string;
  description: string;
}

export class FineractError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown
  ) {
    super(message);
    this.name = "FineractError";
  }
}
