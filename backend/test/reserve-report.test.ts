import { keccak256, toUtf8Bytes } from "ethers";
import { canonicalReport, compareReserve, hashReport, ReserveReport } from "../src/issuer/reserve-attestation/reserve-report";

const report: ReserveReport = {
  accountNumber: "000000001",
  balance: "25000.00",
  currency: "USD",
  fineractAccountId: 1,
  reason: "Service startup",
  timestamp: "2026-12-15T10:00:00.000Z",
};

describe("reserve report hash", () => {
  it("hashes the canonical JSON with sorted keys and no spaces", () => {
    const canonical =
      '{"accountNumber":"000000001","balance":"25000.00","currency":"USD","fineractAccountId":1,"reason":"Service startup","timestamp":"2026-12-15T10:00:00.000Z"}';
    expect(canonicalReport(report)).toBe(canonical);
    expect(hashReport(report)).toBe(keccak256(toUtf8Bytes(canonical)));
  });

  it("does not depend on the order of the fields", () => {
    const reversed = Object.fromEntries(Object.entries(report).reverse()) as unknown as ReserveReport;
    expect(Object.keys(reversed)).not.toEqual(Object.keys(report));
    expect(hashReport(reversed)).toBe(hashReport(report));
  });

  it.each([
    ["accountNumber", "000000002"],
    ["balance", "25000.01"],
    ["currency", "EUR"],
    ["fineractAccountId", 2],
    ["reason", "Manual check"],
    ["timestamp", "2026-12-15T10:00:00.001Z"],
  ])("changes when %s changes", (field, value) => {
    expect(hashReport({ ...report, [field]: value })).not.toBe(hashReport(report));
  });
});

describe("compareReserve", () => {
  it.each([
    ["BALANCED", 100n, 100n, 0n],
    ["BALANCED", 0n, 0n, 0n],
    ["UNDER_COLLATERALISED", 100n, 99n, -1n],
    ["OVER_COLLATERALISED", 100n, 101n, 1n],
  ])("is %s for supply %p and bank balance %p", (status, supply, fiat, difference) => {
    expect(compareReserve({ supply, fiat, attested: fiat })).toEqual({ status, difference, attestationDrift: 0n });
  });

  it("judges cover by the bank balance and reports a wrong attestation separately", () => {
    expect(compareReserve({ supply: 100n, attested: 100n, fiat: 60n })).toEqual({
      status: "UNDER_COLLATERALISED",
      difference: -40n,
      attestationDrift: 40n,
    });
  });
});
