import { id as keccakId } from "ethers";

export interface ReserveReport {
  accountNumber: string;
  balance: string;
  currency: string;
  fineractAccountId: number;
  reason: string;
  timestamp: string;
}

export type ReconciliationStatus = "BALANCED" | "UNDER_COLLATERALISED" | "OVER_COLLATERALISED";

export interface ReserveFigures {
  supply: bigint;
  attested: bigint;
  fiat: bigint;
}

export function canonicalReport(report: ReserveReport): string {
  return JSON.stringify(report, Object.keys(report).sort());
}

export function hashReport(report: ReserveReport): string {
  return keccakId(canonicalReport(report));
}

export function compareReserve({ supply, attested, fiat }: ReserveFigures) {
  const difference = fiat - supply;
  const status: ReconciliationStatus =
    difference === 0n ? "BALANCED" : difference < 0n ? "UNDER_COLLATERALISED" : "OVER_COLLATERALISED";
  return { status, difference, attestationDrift: attested - fiat };
}
