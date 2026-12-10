import { existsSync, readFileSync } from "fs";
import { InterfaceAbi } from "ethers";

export type ContractName = "IdentityRegistry" | "Stablecoin" | "LandToken" | "LandMarketplace";

export interface ContractEntry {
  address: string;
  abi: InterfaceAbi;
}

export interface Deployment {
  network: string;
  chainId: number;
  deployedAt: string;
  blockNumber: number;
  accounts: { platform: string; firmTreasury: string; stablecoinIssuer: string };
  stablecoin: { stablecoinName: string; stablecoinSymbol: string; stablecoinDecimals: number };
  contracts: Record<ContractName, ContractEntry>;
}

export function loadDeployment(file: string): Deployment {
  if (!existsSync(file)) {
    throw new Error(`Deployment file not found at ${file}. Start the chain and run "npm run deploy" first.`);
  }
  return JSON.parse(readFileSync(file, "utf8")) as Deployment;
}
