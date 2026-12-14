import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Contract, Signer, getAddress, id as keccakId } from "ethers";
import { ChainService, TxResult } from "../../libs/blockchain";
import { fromUnits } from "../../libs/common/money";
import { IssuerConfig } from "../issuer.config";

export interface VerifiedRedemption {
  holder: string;
  units: bigint;
  reference: string;
  blockNumber: number;
}

export interface ReserveStatus {
  supply: bigint;
  attested: bigint;
  attestedAt: number;
  enforced: boolean;
}

@Injectable()
export class StablecoinService {
  readonly signer: Signer;
  private readonly token: Contract;

  constructor(
    private readonly chain: ChainService,
    config: IssuerConfig
  ) {
    this.signer = config.signerPrivateKey
      ? chain.walletFromKey(config.signerPrivateKey)
      : chain.walletAt(config.signerIndex);
    this.token = chain.contract("Stablecoin", this.signer);
  }

  get decimals(): number {
    return this.chain.stablecoinDecimals;
  }

  get symbol(): string {
    return this.chain.stablecoinSymbol;
  }

  reference(label: string): string {
    return keccakId(label);
  }

  mint(to: string, units: bigint, reference: string): Promise<TxResult> {
    return this.chain.send(this.signer, "Stablecoin mint", () => this.token.mint(getAddress(to), units, reference));
  }

  freeze(account: string): Promise<TxResult> {
    return this.chain.send(this.signer, "Freeze account", () => this.token.freeze(getAddress(account)));
  }

  unfreeze(account: string): Promise<TxResult> {
    return this.chain.send(this.signer, "Unfreeze account", () => this.token.unfreeze(getAddress(account)));
  }

  wipe(account: string): Promise<TxResult> {
    return this.chain.send(this.signer, "Wipe frozen funds", () => this.token.wipeFrozenFunds(getAddress(account)));
  }

  pause(): Promise<TxResult> {
    return this.chain.send(this.signer, "Pause stablecoin", () => this.token.pause());
  }

  unpause(): Promise<TxResult> {
    return this.chain.send(this.signer, "Unpause stablecoin", () => this.token.unpause());
  }

  attestReserve(units: bigint, reportHash: string): Promise<TxResult> {
    return this.chain.send(this.signer, "Reserve attestation", () => this.token.attestReserve(units, reportHash));
  }

  setReserveEnforcement(enforced: boolean): Promise<TxResult> {
    return this.chain.send(this.signer, "Reserve enforcement change", () => this.token.setReserveEnforcement(enforced));
  }

  async reserveStatus(): Promise<ReserveStatus> {
    const [supply, attested, attestedAt, enforced] = await this.token.reserveStatus();
    return { supply, attested, attestedAt: Number(attestedAt), enforced };
  }

  async balanceOf(account: string): Promise<bigint> {
    return this.token.balanceOf(getAddress(account));
  }

  async isFrozen(account: string): Promise<boolean> {
    return this.token.isFrozen(getAddress(account));
  }

  async stats() {
    const [totalSupply, totalMinted, totalRedeemed, paused] = await Promise.all([
      this.token.totalSupply() as Promise<bigint>,
      this.token.totalMinted() as Promise<bigint>,
      this.token.totalRedeemed() as Promise<bigint>,
      this.token.paused() as Promise<boolean>,
    ]);
    return {
      address: this.chain.address("Stablecoin"),
      symbol: this.symbol,
      decimals: this.decimals,
      totalSupplyUnits: totalSupply,
      totalSupply: fromUnits(totalSupply, this.decimals),
      totalMinted: fromUnits(totalMinted, this.decimals),
      totalRedeemed: fromUnits(totalRedeemed, this.decimals),
      paused,
      issuerAddress: await this.signer.getAddress(),
    };
  }

  async verifyRedemption(txHash: string): Promise<VerifiedRedemption> {
    const receipt = await this.chain.provider.getTransactionReceipt(txHash);
    if (!receipt) throw new NotFoundException(`Transaction ${txHash} was not found on chain`);
    if (receipt.status !== 1) throw new BadRequestException(`Transaction ${txHash} reverted`);
    const event = this.chain
      .decodeReceipt(receipt)
      .find((entry) => entry.contract === "Stablecoin" && entry.event === "Redeemed");
    if (!event) throw new BadRequestException(`Transaction ${txHash} does not contain a stablecoin redemption`);
    return {
      holder: getAddress(String(event.args.holder)),
      units: BigInt(String(event.args.amount)),
      reference: String(event.args.ref),
      blockNumber: receipt.blockNumber,
    };
  }
}
