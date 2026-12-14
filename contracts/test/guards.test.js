const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { usd, REF, fixture, approveMarket } = require("./support/fixture");

const ZERO = ethers.ZeroAddress;
const DENIED = "AccessControlUnauthorizedAccount";

async function trading() {
  const system = await loadFixture(fixture);
  const { stablecoin, issuer, landToken, marketplace, firm, alice, bob } = system;
  const market = await marketplace.getAddress();
  for (const investor of [alice, bob]) {
    await stablecoin.connect(issuer).mint(investor.address, usd(50_000), REF);
    await approveMarket(stablecoin, investor, marketplace, usd(50_000));
    await landToken.connect(investor).setApprovalForAll(market, true);
    await landToken.connect(firm).safeTransferFrom(firm.address, investor.address, 1, 50, "0x");
  }
  await marketplace.connect(firm).createOffering(1, 100, usd(100));
  await marketplace.connect(alice).createListing(1, 10, usd(110));
  return { ...system, market };
}

describe("IdentityRegistry guards", () => {
  it("rejects a zero admin and a zero account", async () => {
    const { registry } = await loadFixture(fixture);
    await expect(ethers.deployContract("IdentityRegistry", [ZERO])).to.be.revertedWithCustomError(registry, "ZeroAddress");
    await expect(registry.verify(ZERO, 1)).to.be.revertedWithCustomError(registry, "ZeroAddress");
  });

  it("rejects verifying twice and revoking an unknown account", async () => {
    const { registry, alice, mallory } = await loadFixture(fixture);
    await expect(registry.verify(alice.address, 1)).to.be.revertedWithCustomError(registry, "AlreadyVerified");
    await expect(registry.revoke(mallory.address)).to.be.revertedWithCustomError(registry, "NotRegistered");
    await expect(registry.connect(mallory).revoke(alice.address)).to.be.revertedWithCustomError(registry, DENIED);
  });

  it("exposes the stored identity", async () => {
    const { registry, bob } = await loadFixture(fixture);
    const identity = await registry.identityOf(bob.address);
    expect(identity.verified).to.equal(true);
    expect(identity.countryCode).to.equal(840);
    expect(identity.verifiedAt).to.be.greaterThan(0);
  });
});

describe("LandToken guards", () => {
  it("rejects zero addresses at deployment", async () => {
    const { registry, landToken, platform, firm } = await loadFixture(fixture);
    const registryAddress = await registry.getAddress();
    for (const args of [
      [ZERO, platform.address, firm.address],
      [registryAddress, ZERO, firm.address],
      [registryAddress, platform.address, ZERO],
    ]) {
      await expect(ethers.deployContract("LandToken", args)).to.be.revertedWithCustomError(landToken, "ZeroAddress");
    }
  });

  it("rejects an issuance without units and unknown asset ids", async () => {
    const { landToken, firm } = await loadFixture(fixture);
    await expect(
      landToken.connect(firm).issueLandAsset("PARCEL-2", "x", 1, 1, 0, ethers.ZeroHash, "")
    ).to.be.revertedWithCustomError(landToken, "InvalidUnits");
    await expect(landToken.assetOf(0)).to.be.revertedWithCustomError(landToken, "UnknownAsset").withArgs(0);
    await expect(landToken.assetOf(2)).to.be.revertedWithCustomError(landToken, "UnknownAsset").withArgs(2);
    expect(await landToken.tokenIdOfParcel("PARCEL-KA-001")).to.equal(1);
    expect(await landToken.tokenIdOfParcel("PARCEL-2")).to.equal(0);
  });

  it("sends new issuances to an updated treasury, which must be verified", async () => {
    const { landToken, firm, alice, mallory } = await loadFixture(fixture);
    const issue = (parcel) => landToken.connect(firm).issueLandAsset(parcel, "x", 1, 1, 7, ethers.ZeroHash, "");
    await expect(landToken.connect(alice).setTreasury(alice.address)).to.be.revertedWithCustomError(landToken, DENIED);
    await expect(landToken.setTreasury(ZERO)).to.be.revertedWithCustomError(landToken, "ZeroAddress");
    await expect(landToken.setTreasury(alice.address))
      .to.emit(landToken, "TreasuryUpdated")
      .withArgs(firm.address, alice.address);
    await issue("PARCEL-2");
    expect(await landToken.balanceOf(alice.address, 2)).to.equal(7);
    await landToken.setTreasury(mallory.address);
    await expect(issue("PARCEL-3")).to.be.revertedWithCustomError(landToken, "NotVerified").withArgs(mallory.address);
  });

  it("stops transfers and issuance while paused", async () => {
    const { landToken, platform, firm, alice } = await loadFixture(fixture);
    const transfer = () => landToken.connect(firm).safeTransferFrom(firm.address, alice.address, 1, 1, "0x");
    await expect(landToken.connect(alice).pause()).to.be.revertedWithCustomError(landToken, DENIED);
    await landToken.connect(platform).pause();
    await expect(transfer()).to.be.revertedWithCustomError(landToken, "EnforcedPause");
    await expect(
      landToken.connect(firm).issueLandAsset("PARCEL-2", "x", 1, 1, 1, ethers.ZeroHash, "")
    ).to.be.revertedWithCustomError(landToken, "EnforcedPause");
    await expect(landToken.connect(alice).unpause()).to.be.revertedWithCustomError(landToken, DENIED);
    await landToken.connect(platform).unpause();
    await transfer();
  });

  it("locks the units of a revoked holder, including batch transfers", async () => {
    const { registry, landToken, firm, alice, bob } = await loadFixture(fixture);
    await landToken.connect(firm).safeTransferFrom(firm.address, alice.address, 1, 5, "0x");
    await registry.revoke(alice.address);
    await expect(
      landToken.connect(alice).safeBatchTransferFrom(alice.address, bob.address, [1], [1], "0x")
    ).to.be.revertedWithCustomError(landToken, "NotVerified").withArgs(alice.address);
  });

  it("reports the interfaces it supports", async () => {
    const { landToken, marketplace } = await loadFixture(fixture);
    for (const id of ["0xd9b67a26", "0x7965db0b"]) expect(await landToken.supportsInterface(id)).to.equal(true);
    for (const id of ["0x4e2312e0", "0x7965db0b"]) expect(await marketplace.supportsInterface(id)).to.equal(true);
    expect(await landToken.supportsInterface("0xffffffff")).to.equal(false);
  });
});

describe("Stablecoin guards", () => {
  it("rejects zero addresses and zero amounts", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    const token = stablecoin.connect(issuer);
    await expect(ethers.deployContract("Stablecoin", ["n", "s", 6, ZERO])).to.be.revertedWithCustomError(token, "ZeroAddress");
    await expect(token.mint(ZERO, 1, REF)).to.be.revertedWithCustomError(token, "ZeroAddress");
    await expect(token.mint(alice.address, 0, REF)).to.be.revertedWithCustomError(token, "ZeroAmount");
    await expect(stablecoin.connect(alice).redeem(0, REF)).to.be.revertedWithCustomError(token, "ZeroAmount");
    await expect(token.freeze(ZERO)).to.be.revertedWithCustomError(token, "ZeroAddress");
    expect(await stablecoin.decimals()).to.equal(6);
  });

  it("only unfreezes and wipes frozen accounts that hold funds", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    const token = stablecoin.connect(issuer);
    await expect(token.unfreeze(alice.address)).to.be.revertedWithCustomError(token, "AccountNotFrozen");
    await expect(token.wipeFrozenFunds(alice.address)).to.be.revertedWithCustomError(token, "AccountNotFrozen");
    await token.freeze(alice.address);
    expect(await stablecoin.isFrozen(alice.address)).to.equal(true);
    await expect(token.wipeFrozenFunds(alice.address)).to.be.revertedWithCustomError(token, "ZeroAmount");
  });

  it("keeps compliance and pause powers with the issuer", async () => {
    const { stablecoin, issuer, alice, bob } = await loadFixture(fixture);
    const token = stablecoin.connect(alice);
    await expect(token.freeze(bob.address)).to.be.revertedWithCustomError(token, DENIED);
    await expect(token.unfreeze(bob.address)).to.be.revertedWithCustomError(token, DENIED);
    await expect(token.wipeFrozenFunds(bob.address)).to.be.revertedWithCustomError(token, DENIED);
    await expect(token.pause()).to.be.revertedWithCustomError(token, DENIED);
    await stablecoin.connect(issuer).pause();
    await expect(token.unpause()).to.be.revertedWithCustomError(token, DENIED);
  });

  it("blocks a frozen receiver, a frozen spender and a frozen holder redeeming", async () => {
    const { stablecoin, issuer, alice, bob, mallory } = await loadFixture(fixture);
    await stablecoin.connect(issuer).mint(alice.address, usd(100), REF);
    await stablecoin.connect(alice).approve(bob.address, usd(100));
    await stablecoin.connect(issuer).freeze(bob.address);
    await expect(stablecoin.connect(alice).transfer(bob.address, 1))
      .to.be.revertedWithCustomError(stablecoin, "AccountIsFrozen")
      .withArgs(bob.address);
    await expect(stablecoin.connect(bob).transferFrom(alice.address, mallory.address, 1))
      .to.be.revertedWithCustomError(stablecoin, "AccountIsFrozen")
      .withArgs(bob.address);
    await stablecoin.connect(issuer).freeze(alice.address);
    await expect(stablecoin.connect(alice).redeem(1, REF)).to.be.revertedWithCustomError(stablecoin, "AccountIsFrozen");
  });

  it("can wipe frozen funds while the token is paused", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    const token = stablecoin.connect(issuer);
    await token.mint(alice.address, usd(10), REF);
    await token.freeze(alice.address);
    await token.pause();
    await token.wipeFrozenFunds(alice.address);
    expect(await stablecoin.totalSupply()).to.equal(0);
  });
});

describe("LandMarketplace guards", () => {
  it("rejects zero addresses at deployment", async () => {
    const { marketplace, landToken, stablecoin, registry, platform } = await loadFixture(fixture);
    const valid = [await landToken.getAddress(), await stablecoin.getAddress(), await registry.getAddress(), platform.address];
    for (let position = 0; position < valid.length; position += 1) {
      const args = valid.map((value, index) => (index === position ? ZERO : value));
      await expect(ethers.deployContract("LandMarketplace", args)).to.be.revertedWithCustomError(marketplace, "ZeroAddress");
    }
  });

  it("reserves offerings, redemption windows, recovery and pause for their roles", async () => {
    const { marketplace, alice, platform } = await trading();
    const market = marketplace.connect(alice);
    for (const call of [
      () => market.createOffering(1, 1, 0),
      () => market.closeOffering(1),
      () => market.openRedemption(1, 1, 1),
      () => market.closeRedemption(1),
      () => market.recoverListing(1),
      () => market.pause(),
    ]) {
      await expect(call()).to.be.revertedWithCustomError(marketplace, DENIED);
    }
    await marketplace.connect(platform).pause();
    await expect(market.unpause()).to.be.revertedWithCustomError(marketplace, DENIED);
  });

  it("rejects zero units everywhere", async () => {
    const { marketplace, firm, alice, bob } = await trading();
    await marketplace.connect(firm).openRedemption(1, 0, 5);
    for (const call of [
      () => marketplace.connect(firm).createOffering(1, 0, 1),
      () => marketplace.connect(firm).openRedemption(1, 1, 0),
      () => marketplace.connect(alice).buyPrimary(1, 0),
      () => marketplace.connect(alice).createListing(1, 0, 1),
      () => marketplace.connect(bob).buyListing(1, 0),
      () => marketplace.connect(alice).redeem(1, 0),
    ]) {
      await expect(call()).to.be.revertedWithCustomError(marketplace, "ZeroAmount");
    }
  });

  it("rejects more units than are available", async () => {
    const { marketplace, firm, alice, bob } = await trading();
    await marketplace.connect(firm).openRedemption(1, 0, 5);
    const rejected = (call, requested, available) =>
      expect(call).to.be.revertedWithCustomError(marketplace, "InsufficientUnits").withArgs(requested, available);
    await rejected(marketplace.connect(alice).buyPrimary(1, 101), 101, 100);
    await rejected(marketplace.connect(bob).buyListing(1, 11), 11, 10);
    await rejected(marketplace.connect(alice).redeem(1, 6), 6, 5);
  });

  it("rejects unknown ids and ids that are already closed", async () => {
    const { marketplace, firm, alice, bob } = await trading();
    const operator = marketplace.connect(firm);
    await operator.openRedemption(1, 0, 5);
    await operator.closeOffering(1);
    await marketplace.connect(alice).cancelListing(1);
    await operator.closeRedemption(1);
    for (const id of [0, 1, 99]) {
      for (const call of [() => operator.closeOffering(id), () => marketplace.connect(alice).buyPrimary(id, 1)]) {
        await expect(call()).to.be.revertedWithCustomError(marketplace, "InactiveOffering").withArgs(id);
      }
      for (const call of [
        () => marketplace.connect(alice).cancelListing(id),
        () => marketplace.connect(bob).buyListing(id, 1),
        () => operator.recoverListing(id),
      ]) {
        await expect(call()).to.be.revertedWithCustomError(marketplace, "InactiveListing").withArgs(id);
      }
      for (const call of [() => operator.closeRedemption(id), () => marketplace.connect(alice).redeem(id, 1)]) {
        await expect(call()).to.be.revertedWithCustomError(marketplace, "InactiveRedemption").withArgs(id);
      }
    }
  });

  it("stops new trades while paused but still lets owners take units out", async () => {
    const { marketplace, landToken, platform, firm, alice, bob } = await trading();
    await marketplace.connect(firm).openRedemption(1, 0, 5);
    await marketplace.connect(platform).pause();
    for (const call of [
      () => marketplace.connect(firm).createOffering(1, 1, 0),
      () => marketplace.connect(firm).openRedemption(1, 0, 1),
      () => marketplace.connect(alice).buyPrimary(1, 1),
      () => marketplace.connect(alice).createListing(1, 1, 0),
      () => marketplace.connect(bob).buyListing(1, 1),
      () => marketplace.connect(alice).redeem(1, 1),
    ]) {
      await expect(call()).to.be.revertedWithCustomError(marketplace, "EnforcedPause");
    }
    await marketplace.connect(alice).cancelListing(1);
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(50);
    await marketplace.connect(platform).unpause();
    await marketplace.connect(alice).buyPrimary(1, 1);
  });

  it("rejects every investor action from an unverified wallet", async () => {
    const { marketplace, firm, mallory } = await trading();
    await marketplace.connect(firm).openRedemption(1, 0, 5);
    const market = marketplace.connect(mallory);
    for (const call of [() => market.buyPrimary(1, 1), () => market.createListing(1, 1, 0), () => market.buyListing(1, 1), () => market.redeem(1, 1)]) {
      await expect(call()).to.be.revertedWithCustomError(marketplace, "NotVerified").withArgs(mallory.address);
    }
  });

  it("lets the operator cancel a listing for its seller, but not another investor", async () => {
    const { marketplace, landToken, firm, alice, bob } = await trading();
    await expect(marketplace.connect(bob).cancelListing(1))
      .to.be.revertedWithCustomError(marketplace, "NotSeller")
      .withArgs(bob.address);
    await expect(marketplace.connect(firm).cancelListing(1)).to.emit(marketplace, "ListingCancelled").withArgs(1, 10);
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(50);
  });

  it("closes a sold out listing on its own and returns nothing from a sold out offering", async () => {
    const { marketplace, firm, alice, bob } = await trading();
    await marketplace.connect(bob).buyListing(1, 10);
    expect((await marketplace.getListing(1)).active).to.equal(false);
    await marketplace.connect(alice).buyPrimary(1, 100);
    await expect(marketplace.connect(firm).closeOffering(1)).to.emit(marketplace, "OfferingClosed").withArgs(1, 0);
  });

  it("redeems without payment in a free window and refunds nothing when it closes", async () => {
    const { marketplace, stablecoin, landToken, firm, alice } = await trading();
    await marketplace.connect(firm).openRedemption(1, 0, 5);
    const before = await stablecoin.balanceOf(alice.address);
    await expect(marketplace.connect(alice).redeem(1, 5)).to.emit(marketplace, "AssetRedeemed").withArgs(1, alice.address, 1, 5, 0);
    expect(await stablecoin.balanceOf(alice.address)).to.equal(before);
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(35);
    expect((await marketplace.getRedemption(1)).unitsRemaining).to.equal(0);
    await expect(marketplace.connect(firm).closeRedemption(1)).to.emit(marketplace, "RedemptionClosed").withArgs(1, 0);
  });
});

describe("Revoked sellers", () => {
  it("stops selling the units of a revoked seller and pays them nothing", async () => {
    const { registry, marketplace, stablecoin, landToken, alice, bob, market } = await trading();
    await registry.revoke(alice.address);
    const before = await stablecoin.balanceOf(alice.address);
    await expect(marketplace.connect(bob).buyListing(1, 3))
      .to.be.revertedWithCustomError(marketplace, "NotVerified")
      .withArgs(alice.address);
    expect(await stablecoin.balanceOf(alice.address)).to.equal(before);
    expect(await landToken.balanceOf(market, 1)).to.equal(110);
  });

  it("lets the operator move the escrowed units of a revoked seller to the treasury", async () => {
    const { registry, marketplace, landToken, firm, alice, bob, market } = await trading();
    await marketplace.connect(bob).buyListing(1, 4);
    await registry.revoke(alice.address);
    const before = await landToken.balanceOf(firm.address, 1);
    await expect(marketplace.connect(firm).recoverListing(1))
      .to.emit(marketplace, "ListingRecovered")
      .withArgs(1, alice.address, firm.address, 1, 6);
    expect(await landToken.balanceOf(firm.address, 1)).to.equal(before + 6n);
    expect(await landToken.balanceOf(market, 1)).to.equal(100);
    expect((await marketplace.getListing(1)).active).to.equal(false);
  });

  it("does not let the operator take units from a verified seller", async () => {
    const { marketplace, firm, alice } = await trading();
    await expect(marketplace.connect(firm).recoverListing(1))
      .to.be.revertedWithCustomError(marketplace, "SellerStillVerified")
      .withArgs(alice.address);
  });

  it("lets the seller cancel normally once verified again", async () => {
    const { registry, marketplace, landToken, alice } = await trading();
    await registry.revoke(alice.address);
    await expect(marketplace.connect(alice).cancelListing(1)).to.be.revertedWithCustomError(landToken, "NotVerified");
    await registry.verify(alice.address, 356);
    await marketplace.connect(alice).cancelListing(1);
    expect(await landToken.balanceOf(alice.address, 1)).to.equal(50);
  });
});

describe("Reentrancy", () => {
  const SIGNATURE = [0, 27, ethers.ZeroHash, ethers.ZeroHash];
  const CALLS = [
    ["createOffering", [1, 1, 0]],
    ["closeOffering", [1]],
    ["buyPrimary", [1, 1]],
    ["buyPrimaryWithPermit", [1, 1, ...SIGNATURE]],
    ["createListing", [1, 1, 0]],
    ["cancelListing", [1]],
    ["recoverListing", [1]],
    ["buyListing", [1, 1]],
    ["buyListingWithPermit", [1, 1, ...SIGNATURE]],
    ["openRedemption", [1, 0, 1]],
    ["openRedemptionWithPermit", [1, 0, 1, ...SIGNATURE]],
    ["redeem", [1, 1]],
    ["closeRedemption", [1]],
  ];

  for (const [name, args] of CALLS) {
    it(`blocks ${name} from the token callback of a purchase`, async () => {
      const { registry, marketplace, landToken, firm, market } = await trading();
      await marketplace.connect(firm).createOffering(1, 10, 0);
      const attacker = await ethers.deployContract("ReentrantTrader");
      const address = await attacker.getAddress();
      await registry.verify(address, 1);
      await marketplace.grantRole(await marketplace.OPERATOR_ROLE(), address);

      await attacker.arm(market, marketplace.interface.encodeFunctionData(name, args));
      await attacker.execute(market, marketplace.interface.encodeFunctionData("buyPrimary", [2, 1]));

      expect(await attacker.attempted()).to.equal(true);
      expect(await attacker.succeeded()).to.equal(false);
      expect(marketplace.interface.parseError(await attacker.result()).name).to.equal("ReentrancyGuardReentrantCall");
      expect(await landToken.balanceOf(address, 1)).to.equal(1);
    });
  }
});
