const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { usd, REF, fixture, approveMarket, signPermit } = require("./support/fixture");

const INVALID_SIGNATURE = [ethers.MaxUint256, 27, ethers.ZeroHash, ethers.ZeroHash];

async function market() {
  const system = await loadFixture(fixture);
  const { stablecoin, issuer, landToken, marketplace, firm, alice, bob } = system;
  const address = await marketplace.getAddress();
  for (const account of [alice, bob, firm]) await stablecoin.connect(issuer).mint(account.address, usd(50_000), REF);
  await landToken.connect(firm).safeTransferFrom(firm.address, alice.address, 1, 50, "0x");
  await landToken.connect(alice).setApprovalForAll(address, true);
  await marketplace.connect(firm).createOffering(1, 100, usd(100));
  await marketplace.connect(alice).createListing(1, 10, usd(110));
  const deadline = (await time.latest()) + 3600;
  const permit = async (owner, value, { expires = deadline, signer = owner } = {}) => {
    const { v, r, s } = await signPermit(stablecoin, owner, address, value, expires, signer);
    return [expires, v, r, s];
  };
  return { ...system, address, permit };
}

describe("One transaction DvP with permit", () => {
  it("settles a primary purchase with a single transaction from the buyer", async () => {
    const { marketplace, stablecoin, landToken, firm, bob, address, permit } = await market();
    const signature = await permit(bob, usd(2_000));
    const sent = await ethers.provider.getTransactionCount(bob.address);
    const tx = await marketplace.connect(bob).buyPrimaryWithPermit(1, 20, ...signature);

    await expect(tx).to.emit(marketplace, "PrimaryTrade").withArgs(1, bob.address, 1, 20, usd(100), usd(2_000));
    await expect(tx).to.changeTokenBalances(stablecoin, [bob, firm], [-usd(2_000), usd(2_000)]);
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(20);
    expect(await ethers.provider.getTransactionCount(bob.address)).to.equal(sent + 1);
    expect(await stablecoin.allowance(bob.address, address)).to.equal(0);
  });

  it("settles a secondary purchase and closes a sold out listing", async () => {
    const { marketplace, stablecoin, landToken, alice, bob, permit } = await market();
    const tx = await marketplace.connect(bob).buyListingWithPermit(1, 10, ...(await permit(bob, usd(1_100))));

    await expect(tx)
      .to.emit(marketplace, "SecondaryTrade")
      .withArgs(1, alice.address, bob.address, 1, 10, usd(110), usd(1_100));
    await expect(tx).to.changeTokenBalances(stablecoin, [bob, alice], [-usd(1_100), usd(1_100)]);
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(10);
    expect((await marketplace.getListing(1)).active).to.equal(false);
  });

  it("funds a redemption window in the transaction that opens it", async () => {
    const { marketplace, stablecoin, firm, permit } = await market();
    const signature = await permit(firm, usd(1_050));
    const open = marketplace.connect(firm).openRedemptionWithPermit;
    expect(await open.staticCall(1, usd(105), 10, ...signature)).to.equal(1);
    const tx = await open(1, usd(105), 10, ...signature);

    await expect(tx).to.emit(marketplace, "RedemptionOpened").withArgs(1, 1, usd(105), 10);
    await expect(tx).to.changeTokenBalances(stablecoin, [firm, marketplace], [-usd(1_050), usd(1_050)]);
    expect((await marketplace.getRedemption(1)).escrowedFunds).to.equal(usd(1_050));
  });

  it("moves nothing when the deadline has passed", async () => {
    const { marketplace, stablecoin, landToken, bob, permit } = await market();
    const signature = await permit(bob, usd(2_000), { expires: (await time.latest()) - 1 });
    await expect(marketplace.connect(bob).buyPrimaryWithPermit(1, 20, ...signature)).to.be.revertedWithCustomError(
      stablecoin,
      "ERC20InsufficientAllowance"
    );
    expect(await stablecoin.balanceOf(bob.address)).to.equal(usd(50_000));
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(0);
    expect((await marketplace.getOffering(1)).unitsAvailable).to.equal(100);
  });

  it("rejects a signature from another wallet or for another amount", async () => {
    const { marketplace, stablecoin, firm, bob, mallory, permit } = await market();
    const rejected = (call) => expect(call).to.be.revertedWithCustomError(stablecoin, "ERC20InsufficientAllowance");
    const foreign = await permit(bob, usd(2_000), { signer: mallory });
    await rejected(marketplace.connect(bob).buyPrimaryWithPermit(1, 20, ...foreign));
    await rejected(marketplace.connect(bob).buyPrimaryWithPermit(1, 20, ...(await permit(bob, usd(1_999)))));
    await rejected(marketplace.connect(bob).buyListingWithPermit(1, 1, ...(await permit(bob, usd(109)))));
    await rejected(marketplace.connect(firm).openRedemptionWithPermit(1, usd(105), 10, ...(await permit(firm, usd(1)))));
  });

  it("reports too many units before it looks at the payment", async () => {
    const { marketplace, bob } = await market();
    for (const units of [101n, ethers.MaxUint256]) {
      await expect(marketplace.connect(bob).buyPrimaryWithPermit(1, units, ...INVALID_SIGNATURE))
        .to.be.revertedWithCustomError(marketplace, "InsufficientUnits")
        .withArgs(units, 100);
    }
  });

  it("still settles when somebody submits the permit first", async () => {
    const { marketplace, stablecoin, landToken, bob, mallory, address, permit } = await market();
    const signature = await permit(bob, usd(2_000));
    await stablecoin.connect(mallory).permit(bob.address, address, usd(2_000), ...signature);
    expect(await stablecoin.nonces(bob.address)).to.equal(1);

    await marketplace.connect(bob).buyPrimaryWithPermit(1, 20, ...signature);
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(20);
    expect(await stablecoin.balanceOf(mallory.address)).to.equal(0);
  });

  it("does not accept the same signature twice", async () => {
    const { marketplace, stablecoin, bob, permit } = await market();
    const signature = await permit(bob, usd(2_000));
    await marketplace.connect(bob).buyPrimaryWithPermit(1, 20, ...signature);
    await expect(marketplace.connect(bob).buyPrimaryWithPermit(1, 20, ...signature)).to.be.revertedWithCustomError(
      stablecoin,
      "ERC20InsufficientAllowance"
    );
  });

  it("keeps the approve path working, also through the permit functions", async () => {
    const { marketplace, stablecoin, landToken, bob } = await market();
    await approveMarket(stablecoin, bob, marketplace, usd(2_000));
    await marketplace.connect(bob).buyPrimary(1, 10);
    await marketplace.connect(bob).buyPrimaryWithPermit(1, 10, ...INVALID_SIGNATURE);
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(20);
  });

  it("needs no signature when the price is zero", async () => {
    const { marketplace, stablecoin, landToken, firm, bob } = await market();
    await marketplace.connect(firm).createOffering(1, 5, 0);
    await marketplace.connect(bob).buyPrimaryWithPermit(2, 5, ...INVALID_SIGNATURE);
    expect(await landToken.balanceOf(bob.address, 1)).to.equal(5);
    expect(await stablecoin.nonces(bob.address)).to.equal(0);
  });

  it("applies the same access, pause and freeze rules as the approve path", async () => {
    const { marketplace, stablecoin, issuer, platform, firm, bob, mallory, permit } = await market();
    const buy = (buyer, signature) => marketplace.connect(buyer).buyPrimaryWithPermit(1, 1, ...signature);
    await expect(buy(mallory, INVALID_SIGNATURE)).to.be.revertedWithCustomError(marketplace, "NotVerified");
    await expect(
      marketplace.connect(mallory).buyListingWithPermit(1, 1, ...INVALID_SIGNATURE)
    ).to.be.revertedWithCustomError(marketplace, "NotVerified");
    await expect(
      marketplace.connect(bob).openRedemptionWithPermit(1, usd(1), 1, ...INVALID_SIGNATURE)
    ).to.be.revertedWithCustomError(marketplace, "AccessControlUnauthorizedAccount");

    const signature = await permit(bob, usd(100));
    await stablecoin.connect(issuer).freeze(bob.address);
    await expect(buy(bob, signature)).to.be.revertedWithCustomError(stablecoin, "AccountIsFrozen");
    await stablecoin.connect(issuer).unfreeze(bob.address);

    await marketplace.connect(platform).pause();
    await expect(buy(bob, signature)).to.be.revertedWithCustomError(marketplace, "EnforcedPause");
    await expect(
      marketplace.connect(bob).buyListingWithPermit(1, 1, ...INVALID_SIGNATURE)
    ).to.be.revertedWithCustomError(marketplace, "EnforcedPause");
    await expect(
      marketplace.connect(firm).openRedemptionWithPermit(1, usd(1), 1, ...INVALID_SIGNATURE)
    ).to.be.revertedWithCustomError(marketplace, "EnforcedPause");
    await marketplace.connect(platform).unpause();
    await expect(buy(bob, signature)).to.emit(marketplace, "PrimaryTrade");
  });
});
