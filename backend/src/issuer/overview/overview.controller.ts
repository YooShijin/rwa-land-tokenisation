import { Controller, Get, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Public, Roles } from "../../libs/auth/auth";
import { ChainService, EventIndexer, IndexedEvent, IndexerState } from "../../libs/blockchain";
import { DatabaseService } from "../../libs/database";
import { FineractClient } from "../../libs/fineract";
import { CustomersService } from "../customers/customers.service";
import { IssuerConfig } from "../issuer.config";
import { ReserveAttestationService } from "../reserve-attestation/reserve-attestation.service";
import { ReserveService } from "../reserve/reserve.service";
import { StablecoinService } from "../token/stablecoin.service";

@ApiTags("overview")
@Controller()
export class OverviewController implements OnModuleInit, OnModuleDestroy {
  private readonly indexer: EventIndexer;

  constructor(
    db: DatabaseService,
    chain: ChainService,
    private readonly stablecoin: StablecoinService,
    private readonly reserve: ReserveService,
    private readonly customers: CustomersService,
    private readonly fineract: FineractClient,
    private readonly config: IssuerConfig,
    private readonly attestation: ReserveAttestationService
  ) {
    this.indexer = new EventIndexer(
      chain,
      db.repository<IndexedEvent>("chain_events"),
      db.repository<IndexerState>("indexer_state"),
      ["Stablecoin"],
      "stablecoin"
    );
  }

  async onModuleInit(): Promise<void> {
    await this.indexer.init();
    this.indexer.start(this.config.indexerIntervalMs);
  }

  onModuleDestroy(): void {
    this.indexer.stop();
  }

  @Public()
  @Get("health")
  async health() {
    return { status: "ok", service: "stablecoin-issuer", fineract: await this.fineract.health() };
  }

  @ApiBearerAuth()
  @Roles("ISSUER_ADMIN")
  @Get("overview")
  async overview() {
    const [stats, reserveBalance, customers, proofOfReserve] = await Promise.all([
      this.stablecoin.stats(),
      this.reserve.balance().catch(() => null),
      this.customers.count(),
      this.attestation.summary(),
    ]);
    const { totalSupplyUnits, ...token } = stats;
    const supply = Number(token.totalSupply);
    const reserve = reserveBalance === null ? null : Number(reserveBalance);
    return {
      token,
      fiatCurrency: this.fineract.currency,
      reserveBalance,
      collateralRatio: reserve === null || supply === 0 ? null : Number((reserve / supply).toFixed(4)),
      customers,
      proofOfReserve,
      freeIssuanceEnabled: this.config.allowFreeIssuance,
    };
  }

  @ApiBearerAuth()
  @Roles("ISSUER_ADMIN")
  @Get("activity")
  async activity() {
    await this.indexer.syncOnce();
    return this.indexer.feed(100);
  }
}
