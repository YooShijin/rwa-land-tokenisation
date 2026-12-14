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

async function signPermit(token, owner, spender, value, deadline, signer = owner) {
  const { chainId } = await ethers.provider.getNetwork();
  const domain = { name: await token.name(), version: "1", chainId, verifyingContract: await token.getAddress() };
  const types = {
    Permit: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  };
  const message = { owner: owner.address, spender, value, nonce: await token.nonces(owner.address), deadline };
  return ethers.Signature.from(await signer.signTypedData(domain, types, message));
}

module.exports = { usd, REF, fixture, approveMarket, signPermit };
