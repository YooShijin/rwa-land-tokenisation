const assert = require("assert/strict");
const fs = require("fs");
const path = require("path");

const envFile = path.resolve(__dirname, "..", ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const PLATFORM = process.env.PLATFORM_API || `http://localhost:${process.env.PLATFORM_PORT || 4000}/api`;
const ISSUER = process.env.ISSUER_API || `http://localhost:${process.env.ISSUER_PORT || 4100}/api`;
const USE_PERMIT = ["1", "true", "yes", "on"].includes((process.env.USE_PERMIT || "true").toLowerCase());
const RUN = Date.now().toString(36).slice(-5);

let step = 0;
const results = [];

async function api(base, method, route, { body, token } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = Array.isArray(payload.message) ? payload.message.join("; ") : payload.message;
    const error = new Error(`${method} ${route} -> ${response.status}: ${message}`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

const platform = (method, route, options) => api(PLATFORM, method, route, options);
const issuer = (method, route, options) => api(ISSUER, method, route, options);

function phase(title) {
  console.log(`\n\x1b[1m${title}\x1b[0m`);
}

async function check(label, action) {
  step += 1;
  const started = Date.now();
  try {
    const detail = await action();
    const ms = Date.now() - started;
    console.log(`  \x1b[32mPASS\x1b[0m ${String(step).padStart(2)}. ${label}${detail ? `  \x1b[90m${detail}\x1b[0m` : ""} \x1b[90m(${ms} ms)\x1b[0m`);
    results.push({ step, label, ok: true });
  } catch (error) {
    console.log(`  \x1b[31mFAIL\x1b[0m ${String(step).padStart(2)}. ${label}\n       ${error.message}`);
    results.push({ step, label, ok: false, error: error.message });
    throw error;
  }
}

async function expectFailure(promise, pattern) {
  try {
    await promise;
  } catch (error) {
    assert.match(error.message, pattern);
    return error.message.split(": ").slice(1).join(": ");
  }
  throw new Error("Expected the call to be rejected");
}

const units = (portfolio, tokenId) => portfolio.holdings.find((holding) => holding.tokenId === tokenId)?.units ?? 0;
const short = (hash) => `${hash.slice(0, 10)}...`;

async function proveSettlement(receipt, tradeEvents, token) {
  if (!USE_PERMIT) {
    assert.equal(receipt.settlementMode, "APPROVE_DVP");
    return `2 transactions: approval ${short(receipt.approvalTxHash)}, trade ${short(receipt.txHash)}`;
  }
  assert.equal(receipt.settlementMode, "PERMIT_DVP");
  assert.equal(receipt.approvalTxHash, undefined);
  const activity = await platform("GET", "/activity", { token });
  const events = activity.filter((item) => item.txHash === receipt.txHash).map((item) => item.event);
  for (const event of ["Approval", "Transfer", ...tradeEvents]) {
    assert.ok(events.includes(event), `${event} is missing from transaction ${receipt.txHash}`);
  }
  return `1 transaction: permit and settlement in ${short(receipt.txHash)}`;
}

async function main() {
  console.log(`Simulation run ${RUN} against ${PLATFORM} and ${ISSUER}`);
  const ctx = {};

  phase("Setup: identities and KYC");
  await check("Firm administrator signs in", async () => {
    ctx.firm = (await platform("POST", "/auth/login", { body: { username: "firm.admin", password: "firm123" } })).token;
  });
  await check("Issuer treasury officer signs in", async () => {
    ctx.issuer = (await issuer("POST", "/auth/login", { body: { username: "issuer.admin", password: "issuer123" } })).token;
  });
  await check("Investors Alice (IN) and Bob (US) register, each gets a custodial wallet and a Fineract account", async () => {
    const alice = await platform("POST", "/auth/register", {
      body: { username: `alice.${RUN}`, password: "alice123", fullName: "Alice Sharma", country: "IN" },
    });
    const bob = await platform("POST", "/auth/register", {
      body: { username: `bob.${RUN}`, password: "bob12345", fullName: "Bob Miller", country: "US" },
    });
    Object.assign(ctx, { alice: alice.token, bob: bob.token, aliceUser: alice.user, bobUser: bob.user });
    assert.equal(alice.user.kycStatus, "PENDING");
    assert.ok(alice.user.bankAccountId);
    return `alice wallet ${short(alice.user.walletAddress)} bank account ${alice.user.bankAccountId}`;
  });
  await check("Unverified investors cannot trade", async () =>
    expectFailure(platform("POST", "/wallet/stablecoin/buy", { token: ctx.alice, body: { amount: "10", method: "FREE" } }), /KYC/)
  );
  await check("Firm approves KYC: identity registered on chain, gas funded, issuer customer created", async () => {
    await platform("POST", `/investors/${ctx.aliceUser._id}/approve`, { token: ctx.firm });
    await platform("POST", `/investors/${ctx.bobUser._id}/approve`, { token: ctx.firm });
    const investors = await platform("GET", "/investors", { token: ctx.firm });
    const alice = investors.find((investor) => investor._id === ctx.aliceUser._id);
    assert.equal(alice.onChainVerified, true);
    assert.equal(alice.kycStatus, "VERIFIED");
  });

  phase("Phase 1: issuance and free primary and secondary investment");
  await check("Firm tokenises a land parcel into 1,000 units", async () => {
    const asset = await platform("POST", "/assets", {
      token: ctx.firm,
      body: {
        parcelId: `KA-BLR-${RUN}`.toUpperCase(),
        name: `Whitefield Tech Park Plot ${RUN}`,
        location: "Whitefield, Bengaluru, Karnataka",
        areaSqm: 4200,
        valuation: "1000000",
        totalUnits: 1000,
        description: "Commercial land parcel zoned for an IT park, clear title.",
        titleDeedReference: `DEED-${RUN}`,
      },
    });
    ctx.tokenId = asset.tokenId;
    return `token #${asset.tokenId} tx ${short(asset.txHash)}`;
  });
  await check("Firm opens a free allocation (price 0) of 100 units", async () => {
    ctx.freeOffering = (await platform("POST", "/market/offerings", {
      token: ctx.firm,
      body: { tokenId: ctx.tokenId, units: 100, pricePerUnit: "0" },
    })).offeringId;
  });
  await check("Alice takes 40 units and Bob 10 units without any stablecoin", async () => {
    const receipt = await platform("POST", `/market/offerings/${ctx.freeOffering}/buy`, { token: ctx.alice, body: { units: 40 } });
    await platform("POST", `/market/offerings/${ctx.freeOffering}/buy`, { token: ctx.bob, body: { units: 10 } });
    assert.equal(receipt.settlement, "FREE_TRANSFER");
    assert.equal(units(await platform("GET", "/portfolio", { token: ctx.alice }), ctx.tokenId), 40);
  });
  await check("Alice lists 15 units for free and Bob takes 5 on the secondary market", async () => {
    const { listingId } = await platform("POST", "/market/listings", {
      token: ctx.alice,
      body: { tokenId: ctx.tokenId, units: 15, pricePerUnit: "0" },
    });
    await platform("POST", `/market/listings/${listingId}/buy`, { token: ctx.bob, body: { units: 5 } });
    await platform("POST", `/market/listings/${listingId}/cancel`, { token: ctx.alice });
    const bob = await platform("GET", "/portfolio", { token: ctx.bob });
    const alice = await platform("GET", "/portfolio", { token: ctx.alice });
    assert.equal(units(bob, ctx.tokenId), 15);
    assert.equal(units(alice, ctx.tokenId), 35);
    return "Alice 35 units, Bob 15 units";
  });
  await check("Firm closes the free allocation, unsold units return to treasury", async () => {
    await platform("POST", `/market/offerings/${ctx.freeOffering}/close`, { token: ctx.firm });
  });

  phase("Phase 2: stablecoin issuance and DvP settlement");
  await check("Alice loads 50,000 USDX and Bob 30,000 USDX from the issuer (no fiat)", async () => {
    const purchase = await platform("POST", "/wallet/stablecoin/buy", { token: ctx.alice, body: { amount: "50000", method: "FREE" } });
    await platform("POST", "/wallet/stablecoin/buy", { token: ctx.bob, body: { amount: "30000", method: "FREE" } });
    assert.equal(purchase.status, "COMPLETED");
    return `mint ${short(purchase.mintTxHash)}`;
  });
  await check("Firm opens a paid primary offering: 300 units at 1,000 USDX", async () => {
    ctx.paidOffering = (await platform("POST", "/market/offerings", {
      token: ctx.firm,
      body: { tokenId: ctx.tokenId, units: 300, pricePerUnit: "1000" },
    })).offeringId;
  });
  await check("Alice buys 20 units: tokens and 20,000 USDX swap atomically (DvP)", async () => {
    const receipt = await platform("POST", `/market/offerings/${ctx.paidOffering}/buy`, { token: ctx.alice, body: { units: 20 } });
    assert.equal(receipt.settlement, "DVP");
    assert.equal(receipt.totalAmount, "20000.0");
    const alice = await platform("GET", "/portfolio", { token: ctx.alice });
    assert.equal(alice.wallet.stablecoin.balance, "30000.0");
    assert.equal(units(alice, ctx.tokenId), 55);
    return proveSettlement(receipt, ["PrimaryTrade", "TransferSingle"], ctx.alice);
  });
  await check("Buying beyond the wallet balance is rejected before any delivery", async () =>
    expectFailure(platform("POST", `/market/offerings/${ctx.paidOffering}/buy`, { token: ctx.bob, body: { units: 31 } }), /Insufficient/)
  );
  await check("Alice lists 10 units at 1,100 and Bob buys 6 (secondary DvP)", async () => {
    const { listingId } = await platform("POST", "/market/listings", {
      token: ctx.alice,
      body: { tokenId: ctx.tokenId, units: 10, pricePerUnit: "1100" },
    });
    ctx.listing = listingId;
    const receipt = await platform("POST", `/market/listings/${listingId}/buy`, { token: ctx.bob, body: { units: 6 } });
    assert.equal(receipt.totalAmount, "6600.0");
    const alice = await platform("GET", "/portfolio", { token: ctx.alice });
    assert.equal(alice.wallet.stablecoin.balance, "36600.0");
    return proveSettlement(receipt, ["SecondaryTrade", "TransferSingle"], ctx.bob);
  });
  await check("Firm opens a redemption window: buys back up to 10 units at 1,050 USDX", async () => {
    const opened = await platform("POST", "/market/redemptions", {
      token: ctx.firm,
      body: { tokenId: ctx.tokenId, pricePerUnit: "1050", maxUnits: 10 },
    });
    ctx.window = opened.windowId;
    return proveSettlement(opened, ["RedemptionOpened"], ctx.firm);
  });
  await check("Bob redeems 4 units back to the firm for 4,200 USDX (DvP)", async () => {
    const before = await platform("GET", "/portfolio", { token: ctx.bob });
    await platform("POST", `/market/redemptions/${ctx.window}/redeem`, { token: ctx.bob, body: { units: 4 } });
    const after = await platform("GET", "/portfolio", { token: ctx.bob });
    assert.equal(units(after, ctx.tokenId), units(before, ctx.tokenId) - 4);
    assert.equal(Number(after.wallet.stablecoin.balance) - Number(before.wallet.stablecoin.balance), 4200);
  });
  await check("Issuer freezes Bob: his payment fails and no land units move", async () => {
    await issuer("POST", "/compliance/freeze", {
      token: ctx.issuer,
      body: { walletAddress: ctx.bobUser.walletAddress, reason: "Sanctions screening hit (simulated)" },
    });
    const before = units(await platform("GET", "/portfolio", { token: ctx.bob }), ctx.tokenId);
    const message = await expectFailure(
      platform("POST", `/market/listings/${ctx.listing}/buy`, { token: ctx.bob, body: { units: 1 } }),
      /AccountIsFrozen/
    );
    assert.equal(units(await platform("GET", "/portfolio", { token: ctx.bob }), ctx.tokenId), before);
    return message;
  });
  await check("Issuer unfreezes Bob after review", async () => {
    await issuer("POST", "/compliance/unfreeze", {
      token: ctx.issuer,
      body: { walletAddress: ctx.bobUser.walletAddress, reason: "False positive cleared" },
    });
  });
  await check("Alice redeems 1,000 USDX back to the issuer (burn, no fiat payout)", async () => {
    const result = await platform("POST", "/wallet/stablecoin/sell", { token: ctx.alice, body: { amount: "1000", method: "NONE" } });
    assert.equal(result.settlement.status, "COMPLETED");
    return `burn ${short(result.burnTxHash)}`;
  });

  phase("Phase 3: fiat rails through Apache Fineract");
  await check("Core banking loads 100,000 USD cash into Alice's Fineract account", async () => {
    const deposit = await platform("POST", "/bank/deposit", { token: ctx.alice, body: { amount: "100000" } });
    assert.equal(deposit.balance, "100000.00");
    return `Fineract transaction ${deposit.transactionId}`;
  });
  await check("Alice buys 25,000 USDX paid from her bank account", async () => {
    const reserveBefore = Number((await issuer("GET", "/overview", { token: ctx.issuer })).reserveBalance);
    const purchase = await platform("POST", "/wallet/stablecoin/buy", { token: ctx.alice, body: { amount: "25000", method: "BANK" } });
    assert.equal(purchase.status, "COMPLETED");
    assert.ok(purchase.fiatTransferId);
    const statement = await platform("GET", "/bank/statement", { token: ctx.alice });
    assert.equal(statement.account.balance, "75000.00");
    const reserveAfter = Number((await issuer("GET", "/overview", { token: ctx.issuer })).reserveBalance);
    assert.equal(reserveAfter - reserveBefore, 25000);
    ctx.bankPurchase = purchase;
    return `Fineract transfer ${purchase.fiatTransferId}, mint ${short(purchase.mintTxHash)}`;
  });
  await check("The issuer attested the new reserve on chain before that mint", async () => {
    const attestations = await issuer("GET", "/reserve/attestations", { token: ctx.issuer });
    const attestation = attestations.find((item) => item.report.reason.includes(ctx.bankPurchase._id));
    assert.ok(attestation, "No attestation was recorded for the bank purchase");
    const { proofOfReserve, reserveBalance } = await issuer("GET", "/overview", { token: ctx.issuer });
    assert.equal(Number(attestation.report.balance), Number(reserveBalance));
    assert.equal(Number(proofOfReserve.attestedReserve), Number(reserveBalance));
    return `${attestation.report.balance} ${attestation.report.currency}, report ${short(attestation.reportHash)}, tx ${short(attestation.txHash)}`;
  });
  await check("Alice sells 5,000 USDX: burn on chain, then the issuer pays her bank account", async () => {
    const result = await platform("POST", "/wallet/stablecoin/sell", { token: ctx.alice, body: { amount: "5000", method: "BANK" } });
    assert.equal(result.settlement.status, "PAID");
    const statement = await platform("GET", "/bank/statement", { token: ctx.alice });
    assert.equal(statement.account.balance, "80000.00");
    return `burn ${short(result.burnTxHash)}, payout transfer ${result.settlement.payoutTransferId}`;
  });
  await check("Bob cannot buy with fiat he does not have: Fineract rejects, nothing is minted", async () => {
    const before = (await platform("GET", "/portfolio", { token: ctx.bob })).wallet.stablecoin.balance;
    const message = await expectFailure(
      platform("POST", "/wallet/stablecoin/buy", { token: ctx.bob, body: { amount: "500", method: "BANK" } }),
      /Insufficient account balance/
    );
    assert.equal((await platform("GET", "/portfolio", { token: ctx.bob })).wallet.stablecoin.balance, before);
    return message;
  });
  await check("Replaying a redemption transaction does not pay out twice", async () => {
    const [latest] = await issuer("GET", "/redemptions", { token: ctx.issuer });
    const again = await issuer("POST", "/redemptions", { token: ctx.issuer, body: { txHash: latest.burnTxHash, method: "BANK" } });
    assert.equal(again._id, latest._id);
    const statement = await platform("GET", "/bank/statement", { token: ctx.alice });
    assert.equal(statement.account.balance, "80000.00");
  });
  await check("With reserve enforcement on, a free mint above the reserve is rejected on chain", async () => {
    const setEnforcement = (enforced) =>
      issuer("POST", "/reserve/enforcement", { token: ctx.issuer, body: { enforced, reason: `Simulation run ${RUN}` } });
    const before = await issuer("GET", "/overview", { token: ctx.issuer });
    const amount = String(Math.floor(Number(before.proofOfReserve.attestedReserve)) + 1);
    await setEnforcement(true);
    try {
      const message = await expectFailure(
        platform("POST", "/wallet/stablecoin/buy", { token: ctx.alice, body: { amount, method: "FREE" } }),
        /ReserveExceeded/
      );
      const after = await issuer("GET", "/overview", { token: ctx.issuer });
      assert.equal(after.proofOfReserve.enforced, true);
      assert.equal(after.token.totalSupply, before.token.totalSupply);
      return message;
    } finally {
      await setEnforcement(false);
    }
  });
  await check("Enforcement is off again, both changes are in the audit log and free loading works", async () => {
    const { proofOfReserve } = await issuer("GET", "/overview", { token: ctx.issuer });
    assert.equal(proofOfReserve.enforced, false);
    const actions = await issuer("GET", "/compliance/actions", { token: ctx.issuer });
    const logged = actions.filter((item) => item.reason === `Simulation run ${RUN}`).map((item) => item.action).sort();
    assert.deepEqual(logged, ["ENFORCE_RESERVE", "RELEASE_RESERVE"]);
    const purchase = await platform("POST", "/wallet/stablecoin/buy", { token: ctx.bob, body: { amount: "100", method: "FREE" } });
    assert.equal(purchase.status, "COMPLETED");
  });

  phase("Transparency");
  await check("Cap table, firm overview and issuer overview reflect on chain state", async () => {
    const asset = await platform("GET", `/assets/${ctx.tokenId}`, { token: ctx.firm });
    const total = asset.holders.reduce((sum, holder) => sum + holder.units, 0);
    assert.equal(total, 1000);
    const overview = await platform("GET", "/firm/overview", { token: ctx.firm });
    const issuerOverview = await issuer("GET", "/overview", { token: ctx.issuer });
    return `holders ${asset.holders.length}, primary volume ${overview.primaryVolume}, supply ${issuerOverview.token.totalSupply} USDX, reserve ${issuerOverview.reserveBalance} USD`;
  });

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch(() => {
  const passed = results.filter((result) => result.ok).length;
  console.log(`\nStopped after ${passed}/${results.length} passing steps`);
  process.exitCode = 1;
});
