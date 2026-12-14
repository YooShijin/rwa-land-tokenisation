import { ComplianceService } from "../src/issuer/compliance/compliance.service";
import { IssuerConfig } from "../src/issuer/issuer.config";
import { ReserveAttestationService } from "../src/issuer/reserve-attestation/reserve-attestation.service";
import { hashReport } from "../src/issuer/reserve-attestation/reserve-report";
import { ReserveService } from "../src/issuer/reserve/reserve.service";
import { StablecoinService } from "../src/issuer/token/stablecoin.service";
import { DatabaseService } from "../src/libs/database";

const INTERVAL = 60_000;
const account = { id: 10, accountNo: "000000010", clientId: 1, clientName: "Reserve", currency: "USD", active: true };

describe("ReserveAttestationService", () => {
  let bank: string;
  let chain: { supply: bigint; attested: bigint; attestedAt: number; enforced: boolean };
  let reserve: { account: jest.Mock; balance: jest.Mock };
  let stablecoin: { decimals: number; attestReserve: jest.Mock; setReserveEnforcement: jest.Mock; reserveStatus: jest.Mock };
  let config: { allowFreeIssuance: boolean; reserveAttestationIntervalMs: number };
  let compliance: ComplianceService;
  let service: ReserveAttestationService;

  beforeEach(async () => {
    bank = "25000.00";
    chain = { supply: 25_000_000_000n, attested: 0n, attestedAt: 0, enforced: false };
    reserve = {
      account: jest.fn(async () => ({ ...account, balance: bank })),
      balance: jest.fn(async () => bank),
    };
    stablecoin = {
      decimals: 6,
      attestReserve: jest.fn(async (units: bigint) => {
        Object.assign(chain, { attested: units, attestedAt: 1_800_000_000 });
        return { txHash: `0xattest${stablecoin.attestReserve.mock.calls.length}` };
      }),
      setReserveEnforcement: jest.fn(async (enforced: boolean) => {
        chain.enforced = enforced;
        return { txHash: "0xenforce" };
      }),
      reserveStatus: jest.fn(async () => ({ ...chain })),
    };
    config = { allowFreeIssuance: true, reserveAttestationIntervalMs: INTERVAL };
    const db = new DatabaseService({ driver: "memory", uri: "", dbName: "test" });
    compliance = new ComplianceService(db, stablecoin as unknown as StablecoinService);
    service = new ReserveAttestationService(
      db,
      reserve as unknown as ReserveService,
      stablecoin as unknown as StablecoinService,
      compliance,
      config as IssuerConfig
    );
    await service.onModuleInit();
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  const start = async () => {
    jest.useFakeTimers();
    service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(0);
  };
  const reasons = async () => (await service.listAttestations()).map((item) => item.report.reason).reverse();

  describe("attest", () => {
    it("publishes the bank balance in token units with the hash of the stored report", async () => {
      const attestation = await service.attest("Quarterly audit");
      expect(attestation.report).toMatchObject({
        accountNumber: "000000010",
        balance: "25000.00",
        currency: "USD",
        fineractAccountId: 10,
        reason: "Quarterly audit",
      });
      expect(attestation.reportHash).toBe(hashReport(attestation.report));
      expect(stablecoin.attestReserve).toHaveBeenCalledWith(25_000_000_000n, attestation.reportHash);
      expect(await service.listAttestations()).toEqual([attestation]);
    });

    it("attests an empty reserve as zero", async () => {
      bank = "0.00";
      await expect(service.attest("Empty")).resolves.toMatchObject({ tokenUnits: "0" });
    });

    it("never publishes an older balance after a newer one", async () => {
      const order: string[] = [];
      reserve.account.mockImplementation(async () => {
        order.push(`read ${bank}`);
        return { ...account, balance: bank };
      });
      stablecoin.attestReserve.mockImplementation(async (units: bigint) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`sent ${units / 1_000_000n}`);
        return { txHash: "0x1" };
      });
      const first = service.attest("First");
      await new Promise((resolve) => setImmediate(resolve));
      bank = "30000.00";
      await Promise.all([first, service.attest("Second")]);
      expect(order).toEqual(["read 25000.00", "sent 25000", "read 30000.00", "sent 30000"]);
    });

    it("stores nothing and returns null from tryAttest when the chain rejects it", async () => {
      stablecoin.attestReserve.mockRejectedValueOnce(new Error("chain offline"));
      await expect(service.tryAttest("Purchase")).resolves.toBeNull();
      expect(await service.listAttestations()).toHaveLength(0);
      await expect(service.tryAttest("Purchase")).resolves.toMatchObject({ txHash: "0xattest2" });
    });

    it("reconciles after a manual attestation", async () => {
      await service.attestNow("Manual check");
      expect(await service.listReconciliations()).toMatchObject([{ status: "BALANCED", attestationDrift: "0.0" }]);
    });
  });

  describe("reconcile", () => {
    it("records the shortfall and the attestation drift without changing anything", async () => {
      Object.assign(chain, { supply: 99_000_000_000n, attested: 30_000_000_000n });
      await expect(service.reconcile()).resolves.toMatchObject({
        status: "UNDER_COLLATERALISED",
        totalSupply: "99000.0",
        attestedReserve: "30000.0",
        fiatBalance: "25000.00",
        difference: "-74000.0",
        attestationDrift: "5000.0",
      });
      expect(stablecoin.attestReserve).not.toHaveBeenCalled();
      expect(stablecoin.setReserveEnforcement).not.toHaveBeenCalled();
    });

    it("reads again when an order settles in the middle", async () => {
      reserve.balance.mockImplementationOnce(async () => {
        chain.supply = 20_000_000_000n;
        bank = "20000.00";
        return "20000.00";
      });
      await expect(service.reconcile()).resolves.toMatchObject({ status: "BALANCED", totalSupply: "20000.0" });
      expect(reserve.balance).toHaveBeenCalledTimes(2);
    });

    it("records nothing when the chain never settles", async () => {
      reserve.balance.mockImplementation(async () => {
        chain.supply += 1n;
        return bank;
      });
      await expect(service.reconcile()).resolves.toBeNull();
      expect(await service.listReconciliations()).toHaveLength(0);
    });
  });

  describe("schedule", () => {
    it("attests at startup and then at every interval", async () => {
      await start();
      expect(await reasons()).toEqual(["Service startup"]);
      expect(await service.listReconciliations()).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(INTERVAL * 2);
      expect(await reasons()).toEqual(["Service startup", "Scheduled attestation", "Scheduled attestation"]);
      expect(await service.listReconciliations()).toHaveLength(3);
    });

    it("compares before it attests, so a stale attestation is recorded", async () => {
      await start();
      bank = "24000.00";
      await jest.advanceTimersByTimeAsync(INTERVAL);
      const [latest] = await service.listReconciliations();
      expect(latest).toMatchObject({ status: "UNDER_COLLATERALISED", attestationDrift: "1000.0" });
      expect(chain.attested).toBe(24_000_000_000n);
    });

    it("keeps trying when the bank is not ready at startup", async () => {
      reserve.account.mockRejectedValueOnce(new Error("Fineract is unreachable"));
      await start();
      expect(await reasons()).toEqual([]);
      await jest.advanceTimersByTimeAsync(INTERVAL);
      expect(await reasons()).toEqual(["Service startup"]);
    });

    it("stops with the service and does not repeat when the interval is zero", async () => {
      await start();
      service.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(INTERVAL * 3);
      expect(await reasons()).toHaveLength(1);

      config.reserveAttestationIntervalMs = 0;
      service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(INTERVAL * 3);
      expect(await reasons()).toHaveLength(2);
    });
  });

  describe("enforcement", () => {
    it("logs every change as a compliance action", async () => {
      await service.setEnforcement(true, "issuer.admin", "Audit period");
      await service.setEnforcement(false, "issuer.admin", "Audit finished");
      expect(stablecoin.setReserveEnforcement.mock.calls).toEqual([[true], [false]]);
      const actions = (await compliance.list()).map(({ action, actor }) => `${action} ${actor}`).sort();
      expect(actions).toEqual(["ENFORCE_RESERVE issuer.admin", "RELEASE_RESERVE issuer.admin"]);
    });

    it("is switched on at startup when free issuance is disabled, even if the bank is down", async () => {
      config.allowFreeIssuance = false;
      reserve.account.mockRejectedValue(new Error("Fineract is unreachable"));
      await start();
      expect(chain.enforced).toBe(true);
      expect(await compliance.list()).toMatchObject([{ action: "ENFORCE_RESERVE", actor: "system" }]);
    });

    it("is left alone at startup when it is already on or free issuance is allowed", async () => {
      await start();
      expect(stablecoin.setReserveEnforcement).not.toHaveBeenCalled();
      service.onModuleDestroy();
      config.allowFreeIssuance = false;
      chain.enforced = true;
      service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(0);
      expect(stablecoin.setReserveEnforcement).not.toHaveBeenCalled();
    });
  });

  it("summarises the chain state with the latest records", async () => {
    expect(await service.summary()).toEqual({
      attestedReserve: "0.0",
      attestedAt: null,
      attestationTxHash: null,
      enforced: false,
      reconciliation: null,
    });
    await service.attestNow("Manual check");
    expect(await service.summary()).toMatchObject({
      attestedReserve: "25000.0",
      attestedAt: new Date(1_800_000_000_000).toISOString(),
      attestationTxHash: "0xattest1",
      reconciliation: { status: "BALANCED" },
    });
  });
});
