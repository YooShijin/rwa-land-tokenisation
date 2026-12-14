const ROLE = (ethers, name) => ethers.id(name);

async function deploySystem(ethers, options = {}) {
  const config = {
    stablecoinName: options.stablecoinName || "Digital US Dollar",
    stablecoinSymbol: options.stablecoinSymbol || "USDX",
    stablecoinDecimals: options.stablecoinDecimals ?? 6,
    reserveEnforced: options.reserveEnforced ?? false,
  };
  const [platform, firm, issuer] = await ethers.getSigners();

  const registry = await ethers.deployContract("IdentityRegistry", [platform.address], platform);
  await registry.waitForDeployment();

  const stablecoin = await ethers.deployContract(
    "Stablecoin",
    [config.stablecoinName, config.stablecoinSymbol, config.stablecoinDecimals, issuer.address],
    issuer
  );
  await stablecoin.waitForDeployment();
  if (config.reserveEnforced) await (await stablecoin.setReserveEnforcement(true)).wait();

  const landToken = await ethers.deployContract(
    "LandToken",
    [await registry.getAddress(), platform.address, firm.address],
    platform
  );
  await landToken.waitForDeployment();

  const marketplace = await ethers.deployContract(
    "LandMarketplace",
    [await landToken.getAddress(), await stablecoin.getAddress(), await registry.getAddress(), platform.address],
    platform
  );
  await marketplace.waitForDeployment();

  await (await landToken.connect(platform).grantRole(ROLE(ethers, "ISSUER_ROLE"), firm.address)).wait();
  await (await marketplace.connect(platform).grantRole(ROLE(ethers, "OPERATOR_ROLE"), firm.address)).wait();
  await (await registry.connect(platform).verify(firm.address, 356)).wait();
  await (await registry.connect(platform).verify(await marketplace.getAddress(), 0)).wait();
  await (await landToken.connect(firm).setApprovalForAll(await marketplace.getAddress(), true)).wait();

  return { platform, firm, issuer, registry, stablecoin, landToken, marketplace, config };
}

module.exports = { deploySystem };
