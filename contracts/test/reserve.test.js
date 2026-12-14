const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { deploySystem } = require("../lib/deploySystem");
const { usd, REF, fixture, signPermit } = require("./support/fixture");

const REPORT = ethers.id("reserve-report-1");
const DENIED = "AccessControlUnauthorizedAccount";

async function status(stablecoin) {
  const [supply, reserve, attestedAt, enforced, coverageBps] = await stablecoin.reserveStatus();
  return { supply, reserve, attestedAt, enforced, coverageBps };
}

describe("Proof of reserve", () => {
  it("records an attestation with its report hash and block time", async () => {
    const { stablecoin, issuer } = await loadFixture(fixture);
    const timestamp = (await time.latest()) + 60;
    await time.setNextBlockTimestamp(timestamp);
    await expect(stablecoin.connect(issuer).attestReserve(usd(1000), REPORT))
      .to.emit(stablecoin, "ReserveAttested")
      .withArgs(usd(1000), REPORT, timestamp);
    expect(await stablecoin.attestedReserve()).to.equal(usd(1000));
    expect(await stablecoin.reserveReportHash()).to.equal(REPORT);
    expect(await stablecoin.reserveAttestedAt()).to.equal(timestamp);
  });

  it("replaces the previous attestation, including with a lower reserve", async () => {
    const { stablecoin, issuer } = await loadFixture(fixture);
    await stablecoin.connect(issuer).attestReserve(usd(1000), REPORT);
    await stablecoin.connect(issuer).attestReserve(usd(400), ethers.id("reserve-report-2"));
    expect(await stablecoin.attestedReserve()).to.equal(usd(400));
    expect(await stablecoin.reserveReportHash()).to.equal(ethers.id("reserve-report-2"));
  });

  it("only lets the attestor attest and only lets the admin change enforcement", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    await expect(stablecoin.connect(alice).attestReserve(1, REPORT)).to.be.revertedWithCustomError(stablecoin, DENIED);
    await expect(stablecoin.connect(alice).setReserveEnforcement(true)).to.be.revertedWithCustomError(stablecoin, DENIED);

    await stablecoin.connect(issuer).grantRole(await stablecoin.ATTESTOR_ROLE(), alice.address);
    await stablecoin.connect(alice).attestReserve(usd(5), REPORT);
    await expect(stablecoin.connect(alice).setReserveEnforcement(true)).to.be.revertedWithCustomError(stablecoin, DENIED);
    await expect(stablecoin.connect(alice).mint(alice.address, 1, REF)).to.be.revertedWithCustomError(stablecoin, DENIED);
  });

  it("allows free minting while enforcement is off", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    expect(await stablecoin.reserveEnforced()).to.equal(false);
    await stablecoin.connect(issuer).mint(alice.address, usd(50_000), REF);
    expect(await stablecoin.totalSupply()).to.equal(usd(50_000));
  });

  it("never mints past the attested reserve while enforcement is on", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    const token = stablecoin.connect(issuer);
    await expect(token.setReserveEnforcement(true)).to.emit(stablecoin, "ReserveEnforcementChanged").withArgs(true);
    await expect(token.mint(alice.address, 1, REF)).to.be.revertedWithCustomError(stablecoin, "ReserveExceeded").withArgs(1, 0);

    await token.attestReserve(usd(1000), REPORT);
    await token.mint(alice.address, usd(600), REF);
    await expect(token.mint(alice.address, usd(400) + 1n, REF))
      .to.be.revertedWithCustomError(stablecoin, "ReserveExceeded")
      .withArgs(usd(1000) + 1n, usd(1000));
    expect(await stablecoin.totalMinted()).to.equal(usd(600));

    await token.mint(alice.address, usd(400), REF);
    expect(await stablecoin.totalSupply()).to.equal(await stablecoin.attestedReserve());
  });

  it("frees minting capacity after a redemption and after enforcement is switched off", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    const token = stablecoin.connect(issuer);
    await token.attestReserve(usd(100), REPORT);
    await token.setReserveEnforcement(true);
    await token.mint(alice.address, usd(100), REF);
    await stablecoin.connect(alice).redeem(usd(30), REF);
    await token.mint(alice.address, usd(30), REF);
    await expect(token.mint(alice.address, 1, REF)).to.be.revertedWithCustomError(stablecoin, "ReserveExceeded");
    await expect(token.setReserveEnforcement(false)).to.emit(stablecoin, "ReserveEnforcementChanged").withArgs(false);
    await token.mint(alice.address, 1, REF);
  });

  it("blocks only new minting when the reserve falls below the supply", async () => {
    const { stablecoin, issuer, alice, bob } = await loadFixture(fixture);
    const token = stablecoin.connect(issuer);
    await token.mint(alice.address, usd(100), REF);
    await token.attestReserve(usd(40), REPORT);
    await token.setReserveEnforcement(true);
    await expect(token.mint(alice.address, 1, REF)).to.be.revertedWithCustomError(stablecoin, "ReserveExceeded");
    await stablecoin.connect(alice).transfer(bob.address, usd(10));
    await stablecoin.connect(bob).redeem(usd(10), REF);
    expect(await stablecoin.totalSupply()).to.equal(usd(90));
  });

  it("reports coverage in basis points", async () => {
    const { stablecoin, issuer, alice } = await loadFixture(fixture);
    const token = stablecoin.connect(issuer);
    expect(await status(stablecoin)).to.deep.equal({ supply: 0n, reserve: 0n, attestedAt: 0n, enforced: false, coverageBps: 10_000n });
    await token.mint(alice.address, usd(300), REF);
    expect((await status(stablecoin)).coverageBps).to.equal(0);
    for (const [reserve, bps] of [
      [300, 10_000],
      [100, 3333],
      [450, 15_000],
    ]) {
      await token.attestReserve(usd(reserve), REPORT);
      expect((await status(stablecoin)).coverageBps).to.equal(bps);
    }
    const attestedAt = BigInt(await time.latest());
    await token.setReserveEnforcement(true);
    const current = await status(stablecoin);
    expect(current).to.include({ supply: usd(300), reserve: usd(450), enforced: true, attestedAt });
  });

  it("can be deployed with enforcement already on", async () => {
    const { stablecoin, issuer } = await deploySystem(ethers, { reserveEnforced: true });
    const investor = (await ethers.getSigners())[10];
    expect(await stablecoin.reserveEnforced()).to.equal(true);
    await expect(stablecoin.connect(issuer).mint(investor.address, 1, REF)).to.be.revertedWithCustomError(
      stablecoin,
      "ReserveExceeded"
    );
  });
});

describe("Stablecoin permit", () => {
  async function permitted() {
    const system = await loadFixture(fixture);
    await system.stablecoin.connect(system.issuer).mint(system.alice.address, usd(100), REF);
    return { ...system, deadline: (await time.latest()) + 3600 };
  }

  it("sets an allowance from a signature that someone else submits", async () => {
    const { stablecoin, alice, bob, mallory, deadline } = await permitted();
    const { v, r, s } = await signPermit(stablecoin, alice, bob.address, usd(40), deadline);
    await expect(stablecoin.connect(mallory).permit(alice.address, bob.address, usd(40), deadline, v, r, s))
      .to.emit(stablecoin, "Approval")
      .withArgs(alice.address, bob.address, usd(40));
    await stablecoin.connect(bob).transferFrom(alice.address, bob.address, usd(40));
    expect(await stablecoin.balanceOf(bob.address)).to.equal(usd(40));
    expect(await stablecoin.nonces(alice.address)).to.equal(1);
  });

  it("rejects an expired, replayed, altered or foreign signature", async () => {
    const { stablecoin, alice, bob, mallory, deadline } = await permitted();
    const submit = (value, until, { v, r, s }) => stablecoin.permit(alice.address, bob.address, value, until, v, r, s);
    const past = (await time.latest()) - 1;
    await expect(submit(1, past, await signPermit(stablecoin, alice, bob.address, 1, past))).to.be.revertedWithCustomError(
      stablecoin,
      "ERC2612ExpiredSignature"
    );
    const foreign = await signPermit(stablecoin, alice, bob.address, 1, deadline, mallory);
    await expect(submit(1, deadline, foreign)).to.be.revertedWithCustomError(stablecoin, "ERC2612InvalidSigner");
    const valid = await signPermit(stablecoin, alice, bob.address, 1, deadline);
    await expect(submit(2, deadline, valid)).to.be.revertedWithCustomError(stablecoin, "ERC2612InvalidSigner");
    await submit(1, deadline, valid);
    await expect(submit(1, deadline, valid)).to.be.revertedWithCustomError(stablecoin, "ERC2612InvalidSigner");
  });

  it("does not let a permit move frozen funds", async () => {
    const { stablecoin, issuer, alice, bob, deadline } = await permitted();
    await stablecoin.connect(issuer).freeze(alice.address);
    const { v, r, s } = await signPermit(stablecoin, alice, bob.address, usd(40), deadline);
    await stablecoin.permit(alice.address, bob.address, usd(40), deadline, v, r, s);
    await expect(stablecoin.connect(bob).transferFrom(alice.address, bob.address, 1))
      .to.be.revertedWithCustomError(stablecoin, "AccountIsFrozen")
      .withArgs(alice.address);
  });
});
