const { ethers } = require("hardhat");
const { deploySystem } = require("../../lib/deploySystem");

const usd = (value) => ethers.parseUnits(String(value), 6);
const REF = ethers.id("fineract-txn-1");

async function fixture() {
  const system = await deploySystem(ethers);
  const signers = await ethers.getSigners();
  const [alice, bob, mallory] = signers.slice(10, 13);
  await system.registry.verify(alice.address, 356);
  await system.registry.verify(bob.address, 840);
  const tx = await system.landToken
    .connect(system.firm)
    .issueLandAsset("PARCEL-KA-001", "Whitefield, Bengaluru", 4000, usd(1_000_000), 1000, ethers.id("deed"), "ipfs://parcel-1");
  await tx.wait();
  return { ...system, alice, bob, mallory };
}

async function approveMarket(token, owner, marketplace, amount) {
  await token.connect(owner).approve(await marketplace.getAddress(), amount);
}

module.exports = { usd, REF, fixture, approveMarket };
