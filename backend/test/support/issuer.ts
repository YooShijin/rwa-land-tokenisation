import { id as keccakId } from "ethers";
import { Customer, CustomersService } from "../../src/issuer/customers/customers.service";
import { IssuerConfig } from "../../src/issuer/issuer.config";
import { ReserveAttestationService } from "../../src/issuer/reserve-attestation/reserve-attestation.service";
import { ReserveService } from "../../src/issuer/reserve/reserve.service";
import { StablecoinService } from "../../src/issuer/token/stablecoin.service";
import { DatabaseService } from "../../src/libs/database";
import { FineractClient } from "../../src/libs/fineract";

export const WALLET = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
export const BURN_TX = `0x${"ab".repeat(32)}`;
export const RESERVE = { clientId: 1, accountId: 10 };

export const customer: Customer = {
  _id: "customer-1",
  externalRef: "investor-1",
  name: "Alice Sharma",
  walletAddress: WALLET,
  bankClientId: 2,
  bankAccountId: 20,
  status: "ACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
};

export function issuerMocks() {
  return {
    db: new DatabaseService({ driver: "memory", uri: "", dbName: "test" }),
    customers: {
      findByWallet: jest.fn().mockResolvedValue(customer),
      byWallet: jest.fn().mockResolvedValue(customer),
    },
    stablecoin: {
      decimals: 6,
      symbol: "USDX",
      reference: jest.fn((label: string) => keccakId(label)),
      isFrozen: jest.fn().mockResolvedValue(false),
      mint: jest.fn().mockResolvedValue({ txHash: "0xmint", blockNumber: 1, events: [] }),
      verifyRedemption: jest.fn().mockResolvedValue({
        holder: WALLET,
        units: 5_000_000_000n,
        reference: keccakId("burn"),
        blockNumber: 1,
      }),
    },
    reserve: { reserveAccount: jest.fn().mockResolvedValue(RESERVE) },
    fineract: { transfer: jest.fn().mockResolvedValue(501) },
    config: { allowFreeIssuance: true, maxPurchaseAmount: 1_000_000 },
    attestation: { tryAttest: jest.fn().mockResolvedValue(null) },
  };
}

export type IssuerMocks = ReturnType<typeof issuerMocks>;

export function asDependencies(mocks: IssuerMocks) {
  return [
    mocks.db,
    mocks.customers as unknown as CustomersService,
    mocks.stablecoin as unknown as StablecoinService,
    mocks.reserve as unknown as ReserveService,
    mocks.fineract as unknown as FineractClient,
    mocks.config as IssuerConfig,
    mocks.attestation as unknown as ReserveAttestationService,
  ] as const;
}
