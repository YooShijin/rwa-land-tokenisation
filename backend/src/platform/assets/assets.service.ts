import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { id as keccakId } from "ethers";
import { ChainService } from "../../libs/blockchain";
import { fromUnits, toUnits } from "../../libs/common/money";
import { BaseDocument, DatabaseService, Repository } from "../../libs/database";
import { CustodyService } from "../custody/custody.service";
import { PlatformConfig } from "../platform.config";
import { UsersService } from "../users/users.service";

export interface LandAssetRecord extends BaseDocument {
  tokenId: number;
  parcelId: string;
  name: string;
  location: string;
  areaSqm: number;
  valuation: string;
  totalUnits: number;
  description: string;
  imageUrl?: string;
  documentHash: string;
  metadataURI: string;
  txHash: string;
  createdAt: string;
}

export interface IssueAssetInput {
  parcelId: string;
  name: string;
  location: string;
  areaSqm: number;
  valuation: string;
  totalUnits: number;
  description: string;
  imageUrl?: string;
  titleDeedReference?: string;
}

@Injectable()
export class AssetsService implements OnModuleInit {
  private readonly assets: Repository<LandAssetRecord>;

  constructor(
    db: DatabaseService,
    private readonly chain: ChainService,
    private readonly custody: CustodyService,
    private readonly users: UsersService,
    private readonly config: PlatformConfig
  ) {
    this.assets = db.repository<LandAssetRecord>("land_assets");
  }

  async onModuleInit(): Promise<void> {
    await this.assets.createIndex({ parcelId: 1 }, { unique: true });
  }

  async issue(input: IssueAssetInput) {
    const landToken = this.chain.contract("LandToken", this.custody.firmSigner);
    const existing = await landToken.tokenIdOfParcel(input.parcelId);
    if (existing !== 0n) throw new BadRequestException(`Parcel ${input.parcelId} is already tokenised as asset #${existing}`);

    const decimals = this.chain.stablecoinDecimals;
    const valuation = toUnits(input.valuation, decimals, "valuation");
    const documentHash = keccakId(
      JSON.stringify({ parcelId: input.parcelId, location: input.location, areaSqm: input.areaSqm, deed: input.titleDeedReference ?? "" })
    );
    const metadataURI = `${this.config.publicBaseUrl}/api/assets/metadata/${encodeURIComponent(input.parcelId)}`;

    const tx = await this.chain.send(this.custody.firmSigner, "Land asset issuance", () =>
      landToken.issueLandAsset(input.parcelId, input.location, input.areaSqm, valuation, input.totalUnits, documentHash, metadataURI)
    );
    const issued = tx.events.find((event) => event.event === "LandAssetIssued");
    const tokenId = Number(issued!.args.tokenId);

    const record = await this.assets.insertOne({
      _id: String(tokenId),
      tokenId,
      parcelId: input.parcelId,
      name: input.name,
      location: input.location,
      areaSqm: input.areaSqm,
      valuation: input.valuation,
      totalUnits: input.totalUnits,
      description: input.description,
      imageUrl: input.imageUrl,
      documentHash,
      metadataURI,
      txHash: tx.txHash,
      createdAt: new Date().toISOString(),
    });
    return { ...record, txHash: tx.txHash };
  }

  records(): Promise<LandAssetRecord[]> {
    return this.assets.find({}, { sort: { tokenId: 1 } });
  }

  async record(tokenId: number): Promise<LandAssetRecord> {
    const record = await this.assets.findOne({ tokenId });
    if (!record) throw new NotFoundException(`Land asset ${tokenId} not found`);
    return record;
  }

  async list() {
    const records = await this.records();
    return Promise.all(records.map((record) => this.enrich(record)));
  }

  async detail(tokenId: number) {
    const record = await this.record(tokenId);
    return { ...(await this.enrich(record)), holders: await this.holders(tokenId) };
  }

  async holders(tokenId: number) {
    const landToken = this.chain.contract("LandToken");
    const treasury = this.chain.deployment.accounts.firmTreasury;
    const escrow = this.chain.address("LandMarketplace");
    const investors = await this.users.investors();
    const entries = [
      { name: `${this.config.firmName} (treasury)`, address: treasury, type: "TREASURY" },
      { name: "Marketplace escrow", address: escrow, type: "ESCROW" },
      ...investors
        .filter((investor) => investor.walletAddress)
        .map((investor) => ({ name: investor.fullName, address: investor.walletAddress!, type: "INVESTOR" })),
    ];
    const balances = await Promise.all(entries.map((entry) => landToken.balanceOf(entry.address, tokenId) as Promise<bigint>));
    return entries
      .map((entry, index) => ({ ...entry, units: Number(balances[index]) }))
      .filter((entry) => entry.units > 0);
  }

  async metadata(parcelId: string) {
    const record = await this.assets.findOne({ parcelId });
    if (!record) throw new NotFoundException(`No metadata for parcel ${parcelId}`);
    return {
      name: record.name,
      description: record.description,
      image: record.imageUrl,
      properties: {
        parcelId: record.parcelId,
        location: record.location,
        areaSqm: record.areaSqm,
        valuation: record.valuation,
        totalUnits: record.totalUnits,
        documentHash: record.documentHash,
      },
    };
  }

  private async enrich(record: LandAssetRecord) {
    const landToken = this.chain.contract("LandToken");
    const [supply, treasuryUnits, escrowUnits] = await Promise.all([
      landToken["totalSupply(uint256)"](record.tokenId) as Promise<bigint>,
      landToken.balanceOf(this.chain.deployment.accounts.firmTreasury, record.tokenId) as Promise<bigint>,
      landToken.balanceOf(this.chain.address("LandMarketplace"), record.tokenId) as Promise<bigint>,
    ]);
    const decimals = this.chain.stablecoinDecimals;
    const unitValue = toUnits(record.valuation, decimals) / BigInt(record.totalUnits);
    return {
      ...record,
      unitValuation: fromUnits(unitValue, decimals),
      circulatingUnits: Number(supply - treasuryUnits - escrowUnits),
      treasuryUnits: Number(treasuryUnits),
      escrowUnits: Number(escrowUnits),
      contractAddress: this.chain.address("LandToken"),
    };
  }
}
