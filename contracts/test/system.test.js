const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { deploySystem } = require("../lib/deploySystem");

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

describe("IdentityRegistry", () => {
  it("verifies and revokes investors through the KYC agent only", async () => {
    const { registry, alice, mallory } = await loadFixture(fixture);
    expect(await registry.isVerified(alice.address)).to.equal(true);
    await expect(registry.connect(mallory).verify(mallory.address, 1)).to.be.revertedWithCustomError(
      registry,
      "AccessControlUnauthorizedAccount"
    );
    await expect(registry.revoke(alice.address)).to.emit(registry, "IdentityRevoked").withArgs(alice.address);
    expect(await registry.isVerified(alice.address)).to.equal(false);
  });
});

describe("LandToken issuance", () => {
  it("mints all units of a new parcel to the firm treasury", async () => {
    const { landToken, firm } = await loadFixture(fixture);
    expect(await landToken.balanceOf(firm.address, 1)).to.equal(1000);
    const asset = await landToken.assetOf(1);
    expect(asset.parcelId).to.equal("PARCEL-KA-001");
    expect(asset.valuation).to.equal(usd(1_000_000));
    expect(await landToken.uri(1)).to.equal("ipfs://parcel-1");
  });

  it("rejects tokenising the same parcel twice and blocks non issuers", async () => {
    const { landToken, firm, alice } = await loadFixture(fixture);
    await expect(
      landToken.connect(firm).issueLandAsset("PARCEL-KA-001", "x", 1, 1, 1, ethers.ZeroHash, "")
    ).to.be.revertedWithCustomError(landToken, "ParcelAlreadyTokenised");
    await expect(
      landToken.connect(alice).issueLandAsset("PARCEL-2", "x", 1, 1, 1, ethers.ZeroHash, "")
    ).to.be.revertedWithCustomError(landToken, "AccessControlUnauthorizedAccount");
  });

  it("only lets tokens move between verified identities", async () => {
    const { landToken, firm, alice, mallory } = await loadFixture(fixture);
    await landToken.connect(firm).safeTransferFrom(firm.address, alice.address, 1, 10, "0x");
    await expect(
      landToken.connect(alice).safeTransferFrom(alice.address, mallory.address, 1, 1, "0x")
    ).to.be.revertedWithCustomError(landToken, "NotVerified");
  });
});

describe("Phase 1: free issuance and investment", () => {
  it("allocates units in a zero price primary offering and transfers them free on the secondary market", async () => {
    const { marketplace, landToken, stablecoin, firm, alice, bob } = await loadFixture(fixture);
    await expect(marketplace.connect(firm).createOffering(1, 200, 0))
      .to.emit(marketplace, "OfferingCreated")
      .withArgs(1, 1, 200, 0);
    await marketplace.connect(alice).buyPrimary(1, 50);
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(50);

    await landToken.connect(alice).setApprovalForAll(await marketplace.getAddress(), true);
    await marketplace.connect(alice).createListing(1, 20, 0);
    await expect(marketplace.connect(bob).buyListing(1, 20)).to.emit(marketplace, "SecondaryTrade");
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(20);
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(30);
    expect(await stablecoin.totalSupply()).to.equal(0);
  });
});

describe("Stablecoin regulation", () => {
  it("mints with a fiat reference and lets holders redeem by burning", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    await expect(stablecoin.connect(issuer).mint(alice.address, usd(500), REF))
      .to.emit(stablecoin, "Minted")
      .withArgs(alice.address, usd(500), REF);
    await expect(stablecoin.connect(alice).redeem(usd(200), REF))
      .to.emit(stablecoin, "Redeemed")
      .withArgs(alice.address, usd(200), REF);
    expect(await stablecoin.balanceOf(alice.address)).to.equal(usd(300));
    expect(await stablecoin.totalMinted()).to.equal(usd(500));
    expect(await stablecoin.totalRedeemed()).to.equal(usd(200));
  });

  it("prevents anyone except the issuer from minting", async () => {
    const { stablecoin, alice } = await loadFixture(fixture);
    await expect(stablecoin.connect(alice).mint(alice.address, 1, REF)).to.be.revertedWithCustomError(
      stablecoin,
      "AccessControlUnauthorizedAccount"
    );
  });

  it("freezes, wipes and unfreezes accounts", async () => {
    const { stablecoin, issuer, alice, bob } = await loadFixture(fixture);
    await stablecoin.connect(issuer).mint(alice.address, usd(100), REF);
    await stablecoin.connect(issuer).freeze(alice.address);
    await expect(stablecoin.connect(alice).transfer(bob.address, 1)).to.be.revertedWithCustomError(
      stablecoin,
      "AccountIsFrozen"
    );
    await expect(stablecoin.connect(issuer).mint(alice.address, 1, REF)).to.be.revertedWithCustomError(
      stablecoin,
      "AccountIsFrozen"
    );
    await expect(stablecoin.connect(issuer).wipeFrozenFunds(alice.address))
      .to.emit(stablecoin, "FrozenFundsWiped")
      .withArgs(alice.address, usd(100));
    await stablecoin.connect(issuer).unfreeze(alice.address);
    await stablecoin.connect(issuer).mint(alice.address, usd(5), REF);
    expect(await stablecoin.balanceOf(alice.address)).to.equal(usd(5));
  });

  it("halts all transfers while paused", async () => {
    const { stablecoin, issuer, alice, bob } = await loadFixture(fixture);
    await stablecoin.connect(issuer).mint(alice.address, usd(10), REF);
    await stablecoin.connect(issuer).pause();
    await expect(stablecoin.connect(alice).transfer(bob.address, 1)).to.be.revertedWithCustomError(
      stablecoin,
      "EnforcedPause"
    );
    await stablecoin.connect(issuer).unpause();
    await stablecoin.connect(alice).transfer(bob.address, 1);
  });
});

describe("Phase 2: delivery versus payment", () => {
  async function funded() {
    const system = await loadFixture(fixture);
    const { stablecoin, issuer, alice, bob, marketplace, firm } = system;
    await stablecoin.connect(issuer).mint(alice.address, usd(50_000), REF);
    await stablecoin.connect(issuer).mint(bob.address, usd(50_000), REF);
    await marketplace.connect(firm).createOffering(1, 500, usd(1000));
    return system;
  }

  it("settles a primary purchase atomically against stablecoins", async () => {
    const { marketplace, stablecoin, landToken, firm, alice } = await funded();
    await approveMarket(stablecoin, alice, marketplace, usd(10_000));
    await expect(marketplace.connect(alice).buyPrimary(1, 10))
      .to.emit(marketplace, "PrimaryTrade")
      .withArgs(1, alice.address, 1, 10, usd(1000), usd(10_000));
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(10);
    expect(await stablecoin.balanceOf(firm.address)).to.equal(usd(10_000));
  });

  it("delivers nothing when payment fails", async () => {
    const { marketplace, stablecoin, landToken, alice } = await funded();
    await approveMarket(stablecoin, alice, marketplace, usd(1000));
    await expect(marketplace.connect(alice).buyPrimary(1, 10)).to.be.reverted;
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(0);
    expect((await marketplace.getOffering(1)).unitsAvailable).to.equal(500);
  });

  it("delivers nothing when the buyer stablecoin account is frozen", async () => {
    const { marketplace, stablecoin, landToken, issuer, alice } = await funded();
    await approveMarket(stablecoin, alice, marketplace, usd(10_000));
    await stablecoin.connect(issuer).freeze(alice.address);
    await expect(marketplace.connect(alice).buyPrimary(1, 1)).to.be.revertedWithCustomError(
      stablecoin,
      "AccountIsFrozen"
    );
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(0);
  });

  it("settles secondary trades between investors with partial fills", async () => {
    const { marketplace, stablecoin, landToken, alice, bob } = await funded();
    await approveMarket(stablecoin, alice, marketplace, usd(20_000));
    await marketplace.connect(alice).buyPrimary(1, 20);
    await landToken.connect(alice).setApprovalForAll(await marketplace.getAddress(), true);
    await marketplace.connect(alice).createListing(1, 10, usd(1200));
    expect(await landToken.balanceOf(await marketplace.getAddress(), 1)).to.equal(490);

    await approveMarket(stablecoin, bob, marketplace, usd(6000));
    await expect(marketplace.connect(bob).buyListing(1, 5))
      .to.emit(marketplace, "SecondaryTrade")
      .withArgs(1, alice.address, bob.address, 1, 5, usd(1200), usd(6000));
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(5);
    expect(await stablecoin.balanceOf(alice.address)).to.equal(usd(50_000 - 20_000 + 6000));

    await expect(marketplace.connect(alice).buyListing(1, 1)).to.be.revertedWithCustomError(marketplace, "SelfTrade");
    await expect(marketplace.connect(alice).cancelListing(1))
      .to.emit(marketplace, "ListingCancelled")
      .withArgs(1, 5);
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(15);
  });

  it("redeems land units back to the firm for stablecoins and refunds the unused escrow", async () => {
    const { marketplace, stablecoin, landToken, firm, alice } = await funded();
    await approveMarket(stablecoin, alice, marketplace, usd(10_000));
    await marketplace.connect(alice).buyPrimary(1, 10);

    await approveMarket(stablecoin, firm, marketplace, usd(9000));
    await marketplace.connect(firm).openRedemption(1, usd(900), 10);

    await landToken.connect(alice).setApprovalForAll(await marketplace.getAddress(), true);
    await expect(marketplace.connect(alice).redeem(1, 4))
      .to.emit(marketplace, "AssetRedeemed")
      .withArgs(1, alice.address, 1, 4, usd(3600));
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(6);
    expect(await stablecoin.balanceOf(alice.address)).to.equal(usd(50_000 - 10_000 + 3600));

    const firmBefore = await stablecoin.balanceOf(firm.address);
    await expect(marketplace.connect(firm).closeRedemption(1))
      .to.emit(marketplace, "RedemptionClosed")
      .withArgs(1, usd(5400));
    expect(await stablecoin.balanceOf(firm.address)).to.equal(firmBefore + usd(5400));
    await expect(marketplace.connect(alice).redeem(1, 1)).to.be.revertedWithCustomError(
      marketplace,
      "InactiveRedemption"
    );
  });

  it("returns unsold offering units to the treasury when an offering closes", async () => {
    const { marketplace, landToken, firm } = await funded();
    await marketplace.connect(firm).closeOffering(1);
    expect(await landToken.balanceOf(firm.address, 1)).to.equal(1000);
  });

  it("rejects trades from unverified wallets", async () => {
    const { marketplace, mallory } = await funded();
    await expect(marketplace.connect(mallory).buyPrimary(1, 1)).to.be.revertedWithCustomError(
      marketplace,
      "NotVerified"
    );
  });
});
