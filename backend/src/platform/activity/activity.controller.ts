import { Controller, Get, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { AuthUser, CurrentUser, Public, Roles } from "../../libs/auth/auth";
import { ChainService, EventIndexer, IndexedEvent, IndexerState } from "../../libs/blockchain";
import { fromUnits } from "../../libs/common/money";
import { DatabaseService } from "../../libs/database";
import { FineractClient } from "../../libs/fineract";
import { AssetsService } from "../assets/assets.service";
import { PlatformConfig } from "../platform.config";
import { UsersService } from "../users/users.service";

@ApiTags("activity")
@Controller()
export class ActivityController implements OnModuleInit, OnModuleDestroy {
  private readonly indexer: EventIndexer;

  constructor(
    db: DatabaseService,
    private readonly chain: ChainService,
    private readonly users: UsersService,
    private readonly assets: AssetsService,
    private readonly fineract: FineractClient,
    private readonly config: PlatformConfig
  ) {
    this.indexer = new EventIndexer(
      chain,
      db.repository<IndexedEvent>("chain_events"),
      db.repository<IndexerState>("indexer_state"),
      ["LandMarketplace", "LandToken", "Stablecoin", "IdentityRegistry"],
      "platform"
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
    return {
      status: "ok",
      service: "rwa-platform",
      chainId: this.chain.deployment.chainId,
      block: await this.chain.provider.getBlockNumber(),
      fineract: await this.fineract.health(),
    };
  }

  @Public()
  @Get("config")
  config_() {
    return {
      firmName: this.config.firmName,
      chainId: this.chain.deployment.chainId,
      stablecoin: { symbol: this.chain.stablecoinSymbol, decimals: this.chain.stablecoinDecimals },
      fiatCurrency: this.fineract.currency,
      accounts: this.chain.deployment.accounts,
      contracts: Object.fromEntries(
        Object.entries(this.chain.deployment.contracts).map(([name, entry]) => [name, entry.address])
      ),
    };
  }

  @ApiBearerAuth()
  @Get("activity")
  async activity(@CurrentUser() authUser: AuthUser) {
    await this.indexer.syncOnce();
    if (authUser.role === "FIRM_ADMIN") return this.indexer.recent({}, 100);
    const user = await this.users.byId(authUser.sub);
    return this.indexer.recent({ addresses: user.walletAddress!.toLowerCase() }, 100);
  }

  @ApiBearerAuth()
  @Roles("FIRM_ADMIN")
  @Get("firm/overview")
  async overview() {
    await this.indexer.syncOnce();
    const decimals = this.chain.stablecoinDecimals;
    const treasury = this.chain.deployment.accounts.firmTreasury;
    const stablecoin = this.chain.contract("Stablecoin");
    const [assets, investors, trades, treasuryBalance] = await Promise.all([
      this.assets.list(),
      this.users.investors(),
      this.indexer.recent({ event: { $in: ["PrimaryTrade", "SecondaryTrade", "AssetRedeemed"] } }, 10000),
      stablecoin.balanceOf(treasury) as Promise<bigint>,
    ]);
    const volume = (name: string) =>
      trades.filter((trade) => trade.event === name).reduce((sum, trade) => sum + BigInt(String(trade.args.totalPaid)), 0n);
    const totalValuation = assets.reduce((sum, asset) => sum + Number(asset.valuation), 0);
    return {
      firmName: this.config.firmName,
      treasuryAddress: treasury,
      treasuryStablecoinBalance: fromUnits(treasuryBalance, decimals),
      assetCount: assets.length,
      totalValuation: totalValuation.toFixed(2),
      investorCount: investors.length,
      verifiedInvestors: investors.filter((investor) => investor.kycStatus === "VERIFIED").length,
      pendingKyc: investors.filter((investor) => investor.kycStatus === "PENDING").length,
      primaryVolume: fromUnits(volume("PrimaryTrade"), decimals),
      secondaryVolume: fromUnits(volume("SecondaryTrade"), decimals),
      redemptionVolume: fromUnits(volume("AssetRedeemed"), decimals),
      tradeCount: trades.length,
    };
  }
}
