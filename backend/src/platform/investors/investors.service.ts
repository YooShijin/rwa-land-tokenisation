import { BadRequestException, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ChainService } from "../../libs/blockchain";
import { BankingService } from "../banking/banking.service";
import { CustodyService } from "../custody/custody.service";
import { IssuerClient } from "../issuer-client/issuer.client";
import { PlatformConfig } from "../platform.config";
import { PlatformUser, UsersService, toPublicUser } from "../users/users.service";

const COUNTRY_CODES: Record<string, number> = { IN: 356, US: 840, GB: 826, SG: 702, AE: 784, DE: 276, JP: 392, AU: 36 };

export interface RegisterInvestorInput {
  username: string;
  password: string;
  fullName: string;
  country: string;
}

@Injectable()
export class InvestorsService implements OnModuleInit {
  private readonly logger = new Logger(InvestorsService.name);

  constructor(
    private readonly users: UsersService,
    private readonly chain: ChainService,
    private readonly custody: CustodyService,
    private readonly banking: BankingService,
    private readonly issuer: IssuerClient,
    private readonly config: PlatformConfig
  ) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.users.findByUsername(this.config.firmUsername);
    if (!existing) {
      await this.users.create({
        username: this.config.firmUsername,
        password: this.config.firmPassword,
        role: "FIRM_ADMIN",
        fullName: this.config.firmName,
        country: "IN",
        walletAddress: this.custody.firmSigner.address,
        kycStatus: "VERIFIED",
      });
      this.logger.log(`Seeded firm administrator "${this.config.firmUsername}"`);
    }
  }

  async register(input: RegisterInvestorInput) {
    const country = input.country.toUpperCase();
    if (!COUNTRY_CODES[country]) {
      throw new BadRequestException(`Unsupported country ${input.country}. Use one of ${Object.keys(COUNTRY_CODES).join(", ")}`);
    }
    await this.users.assertUsernameFree(input.username);
    const walletIndex = await this.users.nextWalletIndex();
    const wallet = this.custody.walletForIndex(walletIndex);
    const bank = await this.banking.openAccount(input.fullName, `RWA-${input.username.toUpperCase()}`);
    const user = await this.users.create({
      username: input.username,
      password: input.password,
      role: "INVESTOR",
      fullName: input.fullName,
      country,
      walletIndex,
      walletAddress: wallet.address,
      bankClientId: bank.clientId,
      bankAccountId: bank.accountId,
      kycStatus: "PENDING",
    });
    return this.users.issueToken(user);
  }

  async list() {
    const registry = this.chain.contract("IdentityRegistry");
    const investors = await this.users.investors();
    return Promise.all(
      investors.map(async (investor) => ({
        ...toPublicUser(investor),
        onChainVerified: investor.walletAddress ? await registry.isVerified(investor.walletAddress) : false,
      }))
    );
  }

  async approve(id: string) {
    const investor = await this.users.byId(id);
    if (investor.role !== "INVESTOR") throw new BadRequestException("Only investors go through KYC approval");
    const address = investor.walletAddress!;
    const registry = this.chain.contract("IdentityRegistry", this.custody.platformSigner);

    if (!(await registry.isVerified(address))) {
      await this.chain.send(this.custody.platformSigner, "KYC verification", () =>
        registry.verify(address, COUNTRY_CODES[investor.country] ?? 0)
      );
    }
    await this.custody.ensureGas(address);

    const signer = this.custody.signerFor(investor);
    const landToken = this.chain.contract("LandToken", signer);
    const marketplace = this.chain.address("LandMarketplace");
    if (!(await landToken.isApprovedForAll(address, marketplace))) {
      await this.chain.send(signer, "Marketplace approval", () => landToken.setApprovalForAll(marketplace, true));
    }

    await this.issuer.post("/customers", {
      externalRef: investor._id,
      name: investor.fullName,
      walletAddress: address,
      bankClientId: investor.bankClientId,
      bankAccountId: investor.bankAccountId,
    });

    const updated = await this.users.update(id, { kycStatus: "VERIFIED", verifiedAt: new Date().toISOString() });
    return toPublicUser(updated);
  }

  async requireVerified(user: PlatformUser): Promise<PlatformUser> {
    const fresh = await this.users.byId(user._id);
    if (fresh.kycStatus !== "VERIFIED") throw new BadRequestException("Investor KYC is still pending approval by the firm");
    return fresh;
  }
}
