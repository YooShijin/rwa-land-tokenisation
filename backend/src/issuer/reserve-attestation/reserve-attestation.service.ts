import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { KeyedQueue } from "../../libs/blockchain";
import { fromUnits, toUnitsAllowZero } from "../../libs/common/money";
import { BaseDocument, DatabaseService, Repository } from "../../libs/database";
import { ComplianceRecord, ComplianceService } from "../compliance/compliance.service";
import { IssuerConfig } from "../issuer.config";
import { ReserveService } from "../reserve/reserve.service";
import { StablecoinService } from "../token/stablecoin.service";
import { ReconciliationStatus, ReserveReport, compareReserve, hashReport } from "./reserve-report";

export interface ReserveAttestation extends BaseDocument {
  report: ReserveReport;
  reportHash: string;
  tokenUnits: string;
  txHash: string;
  createdAt: string;
}

export interface Reconciliation extends BaseDocument {
  status: ReconciliationStatus;
  totalSupply: string;
  attestedReserve: string;
  fiatBalance: string;
  difference: string;
  attestationDrift: string;
  createdAt: string;
}

const STABLE_READ_ATTEMPTS = 3;

@Injectable()
export class ReserveAttestationService implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReserveAttestationService.name);
  private readonly attestations: Repository<ReserveAttestation>;
  private readonly reconciliations: Repository<Reconciliation>;
  private readonly queue = new KeyedQueue();
  private timer?: NodeJS.Timeout;
  private started = false;
  private stopped = false;

  constructor(
    db: DatabaseService,
    private readonly reserve: ReserveService,
    private readonly stablecoin: StablecoinService,
    private readonly compliance: ComplianceService,
    private readonly config: IssuerConfig
  ) {
    this.attestations = db.repository<ReserveAttestation>("reserve_attestations");
    this.reconciliations = db.repository<Reconciliation>("reconciliations");
  }

  async onModuleInit(): Promise<void> {
    await this.attestations.createIndex({ createdAt: -1 });
    await this.reconciliations.createIndex({ createdAt: -1 });
  }

  onApplicationBootstrap(): void {
    void this.tick();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  listAttestations(): Promise<ReserveAttestation[]> {
    return this.attestations.find({}, { sort: { createdAt: -1 }, limit: 200 });
  }

  listReconciliations(): Promise<Reconciliation[]> {
    return this.reconciliations.find({}, { sort: { createdAt: -1 }, limit: 200 });
  }

  attest(reason: string): Promise<ReserveAttestation> {
    return this.queue.run("attest", async () => {
      const account = await this.reserve.account();
      const timestamp = new Date().toISOString();
      const report: ReserveReport = {
        accountNumber: account.accountNo,
        balance: account.balance,
        currency: account.currency,
        fineractAccountId: account.id,
        reason,
        timestamp,
      };
      const reportHash = hashReport(report);
      const units = toUnitsAllowZero(account.balance, this.stablecoin.decimals, "reserve balance");
      const tx = await this.stablecoin.attestReserve(units, reportHash);
      return this.attestations.insertOne({
        _id: crypto.randomUUID(),
        report,
        reportHash,
        tokenUnits: units.toString(),
        txHash: tx.txHash,
        createdAt: timestamp,
      });
    });
  }

  async tryAttest(reason: string): Promise<ReserveAttestation | null> {
    try {
      return await this.attest(reason);
    } catch (error) {
      this.logger.error(`Reserve attestation failed (${reason}): ${error.message}`);
      return null;
    }
  }

  async attestNow(reason: string): Promise<ReserveAttestation> {
    const attestation = await this.attest(reason);
    await this.reconcile();
    return attestation;
  }

  async reconcile(): Promise<Reconciliation | null> {
    for (let attempt = 0; attempt < STABLE_READ_ATTEMPTS; attempt += 1) {
      const before = await this.stablecoin.reserveStatus();
      const balance = await this.reserve.balance();
      const after = await this.stablecoin.reserveStatus();
      if (before.supply !== after.supply || before.attested !== after.attested) continue;

      const { decimals } = this.stablecoin;
      const fiat = toUnitsAllowZero(balance, decimals, "reserve balance");
      const result = compareReserve({ supply: after.supply, attested: after.attested, fiat });
      return this.reconciliations.insertOne({
        _id: crypto.randomUUID(),
        status: result.status,
        totalSupply: fromUnits(after.supply, decimals),
        attestedReserve: fromUnits(after.attested, decimals),
        fiatBalance: balance,
        difference: fromUnits(result.difference, decimals),
        attestationDrift: fromUnits(result.attestationDrift, decimals),
        createdAt: new Date().toISOString(),
      });
    }
    this.logger.warn("Reconciliation skipped because orders were settling. It runs again at the next interval.");
    return null;
  }

  setEnforcement(enforced: boolean, actor: string, reason: string): Promise<ComplianceRecord> {
    return this.compliance.execute(enforced ? "ENFORCE_RESERVE" : "RELEASE_RESERVE", actor, reason);
  }

  async summary() {
    const [status, [attestation], [reconciliation]] = await Promise.all([
      this.stablecoin.reserveStatus(),
      this.attestations.find({}, { sort: { createdAt: -1 }, limit: 1 }),
      this.reconciliations.find({}, { sort: { createdAt: -1 }, limit: 1 }),
    ]);
    return {
      attestedReserve: fromUnits(status.attested, this.stablecoin.decimals),
      attestedAt: status.attestedAt ? new Date(status.attestedAt * 1000).toISOString() : null,
      attestationTxHash: attestation?.txHash ?? null,
      enforced: status.enforced,
      reconciliation: reconciliation ?? null,
    };
  }

  private async tick(): Promise<void> {
    await this.runCycle().catch((error) => this.logger.warn(`Reserve check failed: ${error.message}`));
    const interval = this.config.reserveAttestationIntervalMs;
    if (!this.stopped && interval > 0) this.timer = setTimeout(() => void this.tick(), interval);
  }

  private async runCycle(): Promise<void> {
    if (this.started) {
      await this.reconcile();
      await this.attest("Scheduled attestation");
      return;
    }
    if (!this.config.allowFreeIssuance && !(await this.stablecoin.reserveStatus()).enforced) {
      await this.setEnforcement(true, "system", "Free issuance is disabled, so every mint must be covered by the reserve");
    }
    await this.attest("Service startup");
    this.started = true;
    await this.reconcile();
  }
}
