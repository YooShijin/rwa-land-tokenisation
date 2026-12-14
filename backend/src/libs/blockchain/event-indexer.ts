import { Logger } from "@nestjs/common";
import { BaseDocument, Repository } from "../database";
import { ChainService } from "./chain.service";
import { ContractName } from "./deployment";

export interface IndexedEvent extends BaseDocument {
  contract: ContractName;
  event: string;
  args: Record<string, unknown>;
  addresses: string[];
  blockNumber: number;
  logIndex: number;
  txHash: string;
  timestamp: string;
}

export interface IndexerState extends BaseDocument {
  lastBlock: number;
  deploymentKey: string;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BATCH = 2000;

export class EventIndexer {
  private readonly logger = new Logger(EventIndexer.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly chain: ChainService,
    private readonly events: Repository<IndexedEvent>,
    private readonly state: Repository<IndexerState>,
    private readonly contracts: ContractName[],
    private readonly stateKey: string
  ) {}

  async init(): Promise<void> {
    await this.events.createIndex({ blockNumber: -1, logIndex: -1 });
    await this.events.createIndex({ addresses: 1 });
  }

  start(intervalMs: number): void {
    const tick = async () => {
      await this.syncOnce().catch((error) => this.logger.warn(`Indexer sync failed: ${error.message}`));
      this.timer = setTimeout(tick, intervalMs);
    };
    void tick();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  async syncOnce(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const deploymentKey = `${this.chain.deployment.chainId}:${this.chain.address(this.contracts[0])}`;
      const latest = await this.chain.provider.getBlockNumber();
      const saved = await this.state.findOne({ _id: this.stateKey });
      let from = this.chain.deployment.blockNumber;
      if (saved && saved.deploymentKey === deploymentKey && saved.lastBlock <= latest) from = saved.lastBlock + 1;
      if (from > latest) return 0;

      const addresses = this.contracts.map((name) => this.chain.address(name));
      const timestamps = new Map<number, string>();
      let stored = 0;
      for (let start = from; start <= latest; start += BATCH) {
        const end = Math.min(latest, start + BATCH - 1);
        const logs = await this.chain.provider.getLogs({ address: addresses, fromBlock: start, toBlock: end });
        for (const log of logs) {
          const decoded = this.chain.decodeLog(log);
          if (!decoded) continue;
          if (!timestamps.has(log.blockNumber)) {
            const block = await this.chain.provider.getBlock(log.blockNumber);
            timestamps.set(log.blockNumber, new Date(Number(block?.timestamp ?? 0) * 1000).toISOString());
          }
          const involved = Object.values(decoded.args)
            .filter((value): value is string => typeof value === "string" && ADDRESS.test(value))
            .map((value) => value.toLowerCase());
          await this.events.updateOne(
            { _id: `${log.transactionHash}:${log.index}` },
            {
              $set: {
                contract: decoded.contract,
                event: decoded.event,
                args: decoded.args,
                addresses: [...new Set(involved)],
                blockNumber: log.blockNumber,
                logIndex: log.index,
                txHash: log.transactionHash,
                timestamp: timestamps.get(log.blockNumber)!,
              },
            },
            { upsert: true }
          );
          stored += 1;
        }
        await this.state.updateOne(
          { _id: this.stateKey },
          { $set: { lastBlock: end, deploymentKey } },
          { upsert: true }
        );
      }
      return stored;
    } finally {
      this.running = false;
    }
  }

  async recent(filter: Record<string, unknown> = {}, limit = 50): Promise<IndexedEvent[]> {
    return this.events.find(filter, { sort: { blockNumber: -1, logIndex: -1 }, limit });
  }

  async feed(limit: number): Promise<IndexedEvent[]> {
    const [events, attestations] = await Promise.all([
      this.recent({ event: { $ne: "ReserveAttested" } }, limit),
      this.recent({ event: "ReserveAttested" }, 1),
    ]);
    return [...events, ...attestations].sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex);
  }
}
