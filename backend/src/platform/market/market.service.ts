import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Contract, HDNodeWallet } from "ethers";
import { ChainService, TxResult } from "../../libs/blockchain";
import { fromUnits, toUnitsAllowZero } from "../../libs/common/money";
import { AssetsService } from "../assets/assets.service";
import { CustodyService } from "../custody/custody.service";
import { InvestorsService } from "../investors/investors.service";
import { PlatformConfig } from "../platform.config";
import { PlatformUser, UsersService } from "../users/users.service";
import { signPermit } from "./permit";

type SettlementMode = "PERMIT_DVP" | "APPROVE_DVP";
type PaidFunction = "buyPrimary" | "buyListing" | "openRedemption";

interface Payment {
  tx: TxResult;
  approvalTxHash?: string;
  settlementMode?: SettlementMode;
}

export interface TradeReceipt {
  txHash: string;
  approvalTxHash?: string;
  units: number;
  pricePerUnit: string;
  totalAmount: string;
  settlement: "FREE_TRANSFER" | "DVP";
  settlementMode?: SettlementMode;
}

@Injectable()
export class MarketService {
  constructor(
    private readonly chain: ChainService,
    private readonly custody: CustodyService,
    private readonly assets: AssetsService,
    private readonly investors: InvestorsService,
    private readonly users: UsersService,
    private readonly config: PlatformConfig
  ) {}

  private get decimals(): number {
    return this.chain.stablecoinDecimals;
  }

  private marketplace(runner?: HDNodeWallet): Contract {
    return this.chain.contract("LandMarketplace", runner);
  }

  private price(value: string, field = "pricePerUnit"): bigint {
    return toUnitsAllowZero(value, this.decimals, field);
  }

  private format(value: bigint): string {
    return fromUnits(value, this.decimals);
  }

  private async assetNames(): Promise<Map<number, string>> {
    return new Map((await this.assets.records()).map((record) => [record.tokenId, record.name]));
  }

  private async pay(
    signer: HDNodeWallet,
    label: string,
    amount: bigint,
    method: PaidFunction,
    args: (number | bigint)[]
  ): Promise<Payment> {
    const marketplace = this.marketplace(signer);
    const submit = () => marketplace[method](...args);
    if (amount === 0n) return { tx: await this.chain.send(signer, label, submit) };

    const stablecoin = this.chain.contract("Stablecoin", signer);
    const spender = this.chain.address("LandMarketplace");
    await this.requireBalance(stablecoin, signer.address, amount);

    if (!this.config.usePermit) {
      const approval = await this.chain.send(signer, "Stablecoin payment approval", () => stablecoin.approve(spender, amount));
      const tx = await this.chain.send(signer, label, submit);
      return { tx, approvalTxHash: approval.txHash, settlementMode: "APPROVE_DVP" };
    }

    const tx = await this.chain.send(signer, label, async () => {
      const permit = await signPermit(signer, {
        token: stablecoin,
        tokenName: this.chain.deployment.stablecoin.stablecoinName,
        tokenAddress: this.chain.address("Stablecoin"),
        chainId: this.chain.deployment.chainId,
        spender,
        value: amount,
      });
      return marketplace[`${method}WithPermit`](...args, ...permit);
    });
    return { tx, settlementMode: "PERMIT_DVP" };
  }

  private async requireBalance(stablecoin: Contract, owner: string, amount: bigint): Promise<void> {
    const balance: bigint = await stablecoin.balanceOf(owner);
    if (balance < amount) {
      throw new BadRequestException(
        `Insufficient ${this.chain.stablecoinSymbol}: need ${this.format(amount)}, wallet holds ${this.format(balance)}`
      );
    }
  }

  private receipt({ tx, approvalTxHash, settlementMode }: Payment, units: number, pricePerUnit: bigint): TradeReceipt {
    return {
      txHash: tx.txHash,
      approvalTxHash,
      units,
      pricePerUnit: this.format(pricePerUnit),
      totalAmount: this.format(pricePerUnit * BigInt(units)),
      settlement: pricePerUnit === 0n ? "FREE_TRANSFER" : "DVP",
      settlementMode,
    };
  }

  async offerings() {
    const marketplace = this.marketplace();
    const names = await this.assetNames();
    const count = Number(await marketplace.offeringCount());
    const result = [];
    for (let id = count; id >= 1; id -= 1) {
      const offering = await marketplace.getOffering(id);
      result.push({
        id,
        tokenId: Number(offering.tokenId),
        assetName: names.get(Number(offering.tokenId)) ?? `Asset #${offering.tokenId}`,
        pricePerUnit: this.format(offering.pricePerUnit),
        unitsAvailable: Number(offering.unitsAvailable),
        unitsSold: Number(offering.unitsSold),
        active: offering.active,
      });
    }
    return result;
  }

  async createOffering(tokenId: number, units: number, pricePerUnit: string) {
    await this.assets.record(tokenId);
    const marketplace = this.marketplace(this.custody.firmSigner);
    const tx = await this.chain.send(this.custody.firmSigner, "Primary offering", () =>
      marketplace.createOffering(tokenId, units, this.price(pricePerUnit))
    );
    const created = tx.events.find((event) => event.event === "OfferingCreated");
    return { offeringId: Number(created!.args.offeringId), txHash: tx.txHash };
  }

  async closeOffering(offeringId: number) {
    const marketplace = this.marketplace(this.custody.firmSigner);
    const tx = await this.chain.send(this.custody.firmSigner, "Close offering", () => marketplace.closeOffering(offeringId));
    return { txHash: tx.txHash };
  }

  async buyPrimary(user: PlatformUser, offeringId: number, units: number): Promise<TradeReceipt> {
    const investor = await this.investors.requireVerified(user);
    const offering = await this.marketplace().getOffering(offeringId);
    if (!offering.active) throw new NotFoundException(`Offering ${offeringId} is not open`);
    const signer = this.custody.signerFor(investor);
    const cost = offering.pricePerUnit * BigInt(units);
    const payment = await this.pay(signer, "Primary purchase", cost, "buyPrimary", [offeringId, units]);
    return this.receipt(payment, units, offering.pricePerUnit);
  }

  async listings() {
    const marketplace = this.marketplace();
    const names = await this.assetNames();
    const owners = new Map(
      (await this.users.investors()).map((investor) => [investor.walletAddress?.toLowerCase(), investor.fullName])
    );
    const count = Number(await marketplace.listingCount());
    const result = [];
    for (let id = count; id >= 1; id -= 1) {
      const listing = await marketplace.getListing(id);
      result.push({
        id,
        seller: listing.seller,
        sellerName: owners.get(listing.seller.toLowerCase()) ?? listing.seller,
        tokenId: Number(listing.tokenId),
        assetName: names.get(Number(listing.tokenId)) ?? `Asset #${listing.tokenId}`,
        pricePerUnit: this.format(listing.pricePerUnit),
        unitsAvailable: Number(listing.unitsAvailable),
        active: listing.active,
      });
    }
    return result;
  }

  async createListing(user: PlatformUser, tokenId: number, units: number, pricePerUnit: string) {
    const investor = await this.investors.requireVerified(user);
    const signer = this.custody.signerFor(investor);
    const landToken = this.chain.contract("LandToken");
    const held: bigint = await landToken.balanceOf(signer.address, tokenId);
    if (held < BigInt(units)) throw new BadRequestException(`You hold ${held} units of asset ${tokenId}`);
    const tx = await this.chain.send(signer, "Secondary listing", () =>
      this.marketplace(signer).createListing(tokenId, units, this.price(pricePerUnit))
    );
    const created = tx.events.find((event) => event.event === "ListingCreated");
    return { listingId: Number(created!.args.listingId), txHash: tx.txHash };
  }

  async cancelListing(user: PlatformUser, listingId: number) {
    const signer = this.custody.signerFor(await this.users.byId(user._id));
    const tx = await this.chain.send(signer, "Cancel listing", () => this.marketplace(signer).cancelListing(listingId));
    return { txHash: tx.txHash };
  }

  async buyListing(user: PlatformUser, listingId: number, units: number): Promise<TradeReceipt> {
    const investor = await this.investors.requireVerified(user);
    const listing = await this.marketplace().getListing(listingId);
    if (!listing.active) throw new NotFoundException(`Listing ${listingId} is not open`);
    const signer = this.custody.signerFor(investor);
    const cost = listing.pricePerUnit * BigInt(units);
    const payment = await this.pay(signer, "Secondary purchase", cost, "buyListing", [listingId, units]);
    return this.receipt(payment, units, listing.pricePerUnit);
  }

  async redemptionWindows() {
    const marketplace = this.marketplace();
    const names = await this.assetNames();
    const count = Number(await marketplace.redemptionCount());
    const result = [];
    for (let id = count; id >= 1; id -= 1) {
      const window = await marketplace.getRedemption(id);
      result.push({
        id,
        tokenId: Number(window.tokenId),
        assetName: names.get(Number(window.tokenId)) ?? `Asset #${window.tokenId}`,
        pricePerUnit: this.format(window.pricePerUnit),
        unitsRemaining: Number(window.unitsRemaining),
        unitsRedeemed: Number(window.unitsRedeemed),
        escrowedFunds: this.format(window.escrowedFunds),
        active: window.active,
      });
    }
    return result;
  }

  async openRedemption(tokenId: number, pricePerUnit: string, maxUnits: number) {
    await this.assets.record(tokenId);
    const signer = this.custody.firmSigner;
    const price = this.price(pricePerUnit);
    const funds = price * BigInt(maxUnits);
    const { tx, approvalTxHash, settlementMode } = await this.pay(signer, "Open redemption window", funds, "openRedemption", [
      tokenId,
      price,
      maxUnits,
    ]);
    const opened = tx.events.find((event) => event.event === "RedemptionOpened");
    return { windowId: Number(opened!.args.windowId), txHash: tx.txHash, approvalTxHash, settlementMode };
  }

  async closeRedemption(windowId: number) {
    const signer = this.custody.firmSigner;
    const tx = await this.chain.send(signer, "Close redemption window", () => this.marketplace(signer).closeRedemption(windowId));
    return { txHash: tx.txHash };
  }

  async redeem(user: PlatformUser, windowId: number, units: number): Promise<TradeReceipt> {
    const investor = await this.investors.requireVerified(user);
    const window = await this.marketplace().getRedemption(windowId);
    if (!window.active) throw new NotFoundException(`Redemption window ${windowId} is closed`);
    const signer = this.custody.signerFor(investor);
    const tx = await this.chain.send(signer, "Asset redemption", () => this.marketplace(signer).redeem(windowId, units));
    return this.receipt({ tx }, units, window.pricePerUnit);
  }
}
