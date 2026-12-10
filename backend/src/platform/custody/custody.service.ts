import { Injectable, Logger } from "@nestjs/common";
import { HDNodeWallet, parseEther } from "ethers";
import { ChainService } from "../../libs/blockchain";
import { PlatformConfig } from "../platform.config";
import { PlatformUser } from "../users/users.service";

@Injectable()
export class CustodyService {
  private readonly logger = new Logger(CustodyService.name);
  readonly platformSigner: HDNodeWallet;
  readonly firmSigner: HDNodeWallet;

  constructor(
    private readonly chain: ChainService,
    private readonly config: PlatformConfig
  ) {
    this.platformSigner = chain.walletAt(config.platformKeyIndex);
    this.firmSigner = chain.walletAt(config.firmKeyIndex);
  }

  walletForIndex(index: number): HDNodeWallet {
    return this.chain.walletAt(index);
  }

  signerFor(user: PlatformUser): HDNodeWallet {
    if (user.role === "FIRM_ADMIN") return this.firmSigner;
    if (user.walletIndex === undefined) throw new Error(`User ${user.username} has no custodial wallet`);
    return this.chain.walletAt(user.walletIndex);
  }

  async ensureGas(address: string): Promise<void> {
    const balance = await this.chain.provider.getBalance(address);
    const minimum = parseEther(this.config.gasTopUpEth) / 5n;
    if (balance >= minimum) return;
    const hash = await this.chain.sendValue(this.platformSigner, address, parseEther(this.config.gasTopUpEth));
    this.logger.log(`Funded ${address} with ${this.config.gasTopUpEth} ETH for gas (${hash})`);
  }
}
