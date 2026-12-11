import { BadRequestException, Injectable } from "@nestjs/common";
import { formatEther, id as keccakId } from "ethers";
import { ChainService } from "../../libs/blockchain";
import { fiatToTokenUnits, fromUnits, toUnits } from "../../libs/common/money";
import { AssetsService } from "../assets/assets.service";
import { BankingService } from "../banking/banking.service";
import { CustodyService } from "../custody/custody.service";
import { InvestorsService } from "../investors/investors.service";
import { IssuerClient } from "../issuer-client/issuer.client";
import { PlatformUser } from "../users/users.service";

export type FundingMethod = "FREE" | "BANK";
export type PayoutMethod = "NONE" | "BANK";

@Injectable()
export class PortfolioService {
  constructor(
    private readonly chain: ChainService,
    private readonly custody: CustodyService,
    private readonly assets: AssetsService,
    private readonly banking: BankingService,
    private readonly issuer: IssuerClient,
    private readonly investors: InvestorsService
  ) {}

  async portfolio(user: PlatformUser) {
    const address = user.walletAddress!;
    const decimals = this.chain.stablecoinDecimals;
    const stablecoin = this.chain.contract("Stablecoin");
    const landToken = this.chain.contract("LandToken");
    const records = await this.assets.records();

    const [ethBalance, tokenBalance, frozen, unitBalances, bank] = await Promise.all([
      this.chain.provider.getBalance(address),
      stablecoin.balanceOf(address) as Promise<bigint>,
      stablecoin.isFrozen(address) as Promise<boolean>,
      Promise.all(records.map((record) => landToken.balanceOf(address, record.tokenId) as Promise<bigint>)),
      user.bankAccountId ? this.banking.account(user.bankAccountId).catch(() => null) : Promise.resolve(null),
    ]);

    let holdingsValue = 0n;
    const holdings = records
      .map((record, index) => {
        const units = unitBalances[index];
        const unitValue = toUnits(record.valuation, decimals) / BigInt(record.totalUnits);
        const value = unitValue * units;
        holdingsValue += value;
        return {
          tokenId: record.tokenId,
          name: record.name,
          parcelId: record.parcelId,
          location: record.location,
          units: Number(units),
          ownershipPercent: Number(((Number(units) / record.totalUnits) * 100).toFixed(4)),
          unitValuation: fromUnits(unitValue, decimals),
          value: fromUnits(value, decimals),
        };
      })
      .filter((holding) => holding.units > 0);

    return {
      user: { id: user._id, fullName: user.fullName, role: user.role, kycStatus: user.kycStatus },
      wallet: {
        address,
        ethBalance: formatEther(ethBalance),
        stablecoin: {
          symbol: this.chain.stablecoinSymbol,
          address: this.chain.address("Stablecoin"),
          balance: fromUnits(tokenBalance, decimals),
          frozen,
        },
      },
      holdings,
      holdingsValue: fromUnits(holdingsValue, decimals),
      bank,
    };
  }

  async buyStablecoin(user: PlatformUser, amount: string, method: FundingMethod) {
    const investor = await this.investors.requireVerified(user);
    return this.issuer.post("/purchases", { walletAddress: investor.walletAddress, amount, method });
  }

  async sellStablecoin(user: PlatformUser, amount: string, method: PayoutMethod) {
    const investor = await this.investors.requireVerified(user);
    const signer = this.custody.signerFor(investor);
    const stablecoin = this.chain.contract("Stablecoin", signer);
    const units = fiatToTokenUnits(amount, this.chain.stablecoinDecimals);
    const balance: bigint = await stablecoin.balanceOf(signer.address);
    if (balance < units) {
      throw new BadRequestException(
        `Insufficient ${this.chain.stablecoinSymbol}: wallet holds ${fromUnits(balance, this.chain.stablecoinDecimals)}`
      );
    }
    const reference = keccakId(`redemption:${investor._id}:${Date.now()}`);
    const burn = await this.chain.send(signer, "Stablecoin redemption", () => stablecoin.redeem(units, reference));
    const settlement = await this.issuer.post("/redemptions", { txHash: burn.txHash, method });
    return { burnTxHash: burn.txHash, settlement };
  }

  async bankDeposit(user: PlatformUser, amount: string) {
    if (!user.bankAccountId) throw new BadRequestException("No bank account is linked to this user");
    return this.banking.depositCash(user.bankAccountId, amount);
  }

  async bankStatement(user: PlatformUser) {
    if (!user.bankAccountId) throw new BadRequestException("No bank account is linked to this user");
    const [account, transactions] = await Promise.all([
      this.banking.account(user.bankAccountId),
      this.banking.transactions(user.bankAccountId),
    ]);
    return { account, transactions };
  }

  async stablecoinHistory(user: PlatformUser) {
    const wallet = encodeURIComponent(user.walletAddress!);
    const [purchases, redemptions] = await Promise.all([
      this.issuer.get(`/purchases?walletAddress=${wallet}`),
      this.issuer.get(`/redemptions?walletAddress=${wallet}`),
    ]);
    return { purchases, redemptions };
  }
}
