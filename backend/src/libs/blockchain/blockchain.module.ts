import { DynamicModule, Global, Module } from "@nestjs/common";
import { env, envInt, repoPath } from "../config/env";
import { ChainService } from "./chain.service";

export const DEFAULT_MNEMONIC = "test test test test test test test test test test test junk";

@Global()
@Module({})
export class BlockchainModule {
  static forRoot(): DynamicModule {
    return {
      module: BlockchainModule,
      providers: [
        {
          provide: ChainService,
          useFactory: () =>
            new ChainService({
              rpcUrl: env("RPC_URL", "http://127.0.0.1:8545"),
              mnemonic: env("MNEMONIC", DEFAULT_MNEMONIC),
              deploymentFile: env("DEPLOYMENT_FILE", repoPath("contracts", "deployments", "localhost.json")),
              pollingIntervalMs: envInt("RPC_POLLING_MS", 250),
            }),
        },
      ],
      exports: [ChainService],
    };
  }
}
