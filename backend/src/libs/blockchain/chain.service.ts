import { BadGatewayException, BadRequestException, Injectable, Logger } from "@nestjs/common";
import {
  Contract,
  ContractRunner,
  ContractTransactionResponse,
  HDNodeWallet,
  Interface,
  JsonRpcProvider,
  Log,
  Signer,
  TransactionReceipt,
  Wallet,
  getAddress,
} from "ethers";
import { toPlain } from "../common/serialize";
import { ContractName, Deployment, loadDeployment } from "./deployment";
import { KeyedQueue } from "./tx-queue";

export interface ChainOptions {
  rpcUrl: string;
  mnemonic: string;
  deploymentFile: string;
  pollingIntervalMs: number;
}

export interface DecodedEvent {
  contract: ContractName;
  event: string;
  args: Record<string, unknown>;
  logIndex: number;
}

export interface TxResult {
  txHash: string;
  blockNumber: number;
  events: DecodedEvent[];
}

const DERIVATION_PREFIX = "m/44'/60'/0'/0/";

function findRevertData(error: any, depth = 0): string | undefined {
  if (!error || depth > 6) return undefined;
  if (typeof error.data === "string" && error.data.startsWith("0x") && error.data.length >= 10) return error.data;
  if (typeof error.data?.data === "string") return error.data.data;
  return findRevertData(error.info?.error, depth + 1) ?? findRevertData(error.error, depth + 1);
}

@Injectable()
export class ChainService {
  private readonly logger = new Logger(ChainService.name);
  readonly provider: JsonRpcProvider;
  readonly deployment: Deployment;
  private readonly interfaces = new Map<ContractName, Interface>();
  private readonly byAddress = new Map<string, ContractName>();
  private readonly queue = new KeyedQueue();

  constructor(private readonly options: ChainOptions) {
    this.provider = new JsonRpcProvider(options.rpcUrl, undefined, { staticNetwork: true, cacheTimeout: -1 });
    this.provider.pollingInterval = options.pollingIntervalMs;
    this.deployment = loadDeployment(options.deploymentFile);
    for (const [name, entry] of Object.entries(this.deployment.contracts) as [ContractName, { address: string; abi: any }][]) {
      this.interfaces.set(name, new Interface(entry.abi));
      this.byAddress.set(getAddress(entry.address), name);
    }
  }

  get stablecoinDecimals(): number {
    return this.deployment.stablecoin.stablecoinDecimals;
  }

  get stablecoinSymbol(): string {
    return this.deployment.stablecoin.stablecoinSymbol;
  }

  address(name: ContractName): string {
    return this.deployment.contracts[name].address;
  }

  contract(name: ContractName, runner: ContractRunner = this.provider): Contract {
    const entry = this.deployment.contracts[name];
    return new Contract(entry.address, entry.abi, runner);
  }

  contractName(address: string): ContractName | undefined {
    return this.byAddress.get(getAddress(address));
  }

  iface(name: ContractName): Interface {
    return this.interfaces.get(name)!;
  }

  walletAt(index: number): HDNodeWallet {
    return HDNodeWallet.fromPhrase(this.options.mnemonic, undefined, `${DERIVATION_PREFIX}${index}`).connect(this.provider);
  }

  walletFromKey(privateKey: string): Wallet {
    return new Wallet(privateKey, this.provider);
  }

  async send(signer: Signer, label: string, build: () => Promise<ContractTransactionResponse>): Promise<TxResult> {
    const from = await signer.getAddress();
    return this.queue.run(from, async () => {
      try {
        const response = await build();
        const receipt = await response.wait();
        if (!receipt || receipt.status !== 1) throw new Error(`Transaction ${response.hash} failed`);
        this.logger.debug(`${label} mined in block ${receipt.blockNumber} (${receipt.hash})`);
        return { txHash: receipt.hash, blockNumber: receipt.blockNumber, events: this.decodeReceipt(receipt) };
      } catch (error) {
        throw this.toHttpError(error, label);
      }
    });
  }

  async sendValue(signer: Signer, to: string, value: bigint): Promise<string> {
    const from = await signer.getAddress();
    return this.queue.run(from, async () => {
      const tx = await signer.sendTransaction({ to, value });
      const receipt = await tx.wait();
      return receipt!.hash;
    });
  }

  decodeReceipt(receipt: TransactionReceipt): DecodedEvent[] {
    return receipt.logs.map((log) => this.decodeLog(log)).filter((event): event is DecodedEvent => event !== null);
  }

  decodeLog(log: Log): DecodedEvent | null {
    const contract = this.contractName(log.address);
    if (!contract) return null;
    const parsed = this.iface(contract).parseLog({ topics: [...log.topics], data: log.data });
    if (!parsed) return null;
    const args: Record<string, unknown> = {};
    parsed.fragment.inputs.forEach((input, position) => {
      args[input.name || `arg${position}`] = toPlain(parsed.args[position]);
    });
    return { contract, event: parsed.name, args, logIndex: log.index };
  }

  describeError(error: any): string {
    const data = findRevertData(error);
    if (data) {
      for (const iface of this.interfaces.values()) {
        try {
          const parsed = iface.parseError(data);
          if (parsed) {
            const args = parsed.args.map((value) => (typeof value === "bigint" ? value.toString() : String(value)));
            return `${parsed.name}(${args.join(", ")})`;
          }
        } catch {
          continue;
        }
      }
    }
    if (error?.revert?.name) return `${error.revert.name}(${(error.revert.args ?? []).join(", ")})`;
    return error?.shortMessage ?? error?.reason ?? error?.message ?? "Unknown blockchain error";
  }

  private toHttpError(error: any, label: string): Error {
    if (error instanceof BadRequestException || error instanceof BadGatewayException) return error;
    const reason = this.describeError(error);
    const isRevert = Boolean(findRevertData(error)) || error?.code === "CALL_EXCEPTION";
    this.logger.warn(`${label} failed: ${reason}`);
    if (isRevert) return new BadRequestException({ message: `${label} was rejected on chain: ${reason}`, reason });
    return new BadGatewayException({ message: `${label} could not be submitted: ${reason}`, reason });
  }
}
