const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { deploySystem } = require("../lib/deploySystem");

async function main() {
  const { ethers, network } = hre;
  const system = await deploySystem(ethers, {
    stablecoinName: process.env.STABLECOIN_NAME,
    stablecoinSymbol: process.env.STABLECOIN_SYMBOL,
    stablecoinDecimals: process.env.STABLECOIN_DECIMALS ? Number(process.env.STABLECOIN_DECIMALS) : undefined,
    reserveEnforced: ["1", "true", "yes", "on"].includes((process.env.RESERVE_ENFORCED || "").toLowerCase()),
  });

  const names = {
    IdentityRegistry: system.registry,
    Stablecoin: system.stablecoin,
    LandToken: system.landToken,
    LandMarketplace: system.marketplace,
  };

  const contracts = {};
  for (const [name, instance] of Object.entries(names)) {
    const artifact = await hre.artifacts.readArtifact(name);
    contracts[name] = { address: await instance.getAddress(), abi: artifact.abi };
  }

  const chain = await ethers.provider.getNetwork();
  const deployment = {
    network: network.name,
    chainId: Number(chain.chainId),
    deployedAt: new Date().toISOString(),
    blockNumber: await ethers.provider.getBlockNumber(),
    accounts: {
      platform: system.platform.address,
      firmTreasury: system.firm.address,
      stablecoinIssuer: system.issuer.address,
    },
    stablecoin: system.config,
    contracts,
  };

  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${network.name}.json`);
  fs.writeFileSync(outFile, JSON.stringify(deployment, null, 2));

  console.log(`Deployed to ${network.name} (chainId ${deployment.chainId})`);
  for (const [name, entry] of Object.entries(contracts)) console.log(`  ${name.padEnd(18)} ${entry.address}`);
  console.log(`Deployment written to ${outFile}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
