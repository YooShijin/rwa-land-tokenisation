import { useMemo, useState } from "react";
import {
  Badge,
  Card,
  Field,
  Hash,
  PageHead,
  Segmented,
  Shell,
  Stat,
  Table,
  fmt,
  useAction,
  useData,
  useForm,
} from "../../shared/lib.jsx";
import { api } from "./api.js";
import ActivityFeed from "./ActivityFeed.jsx";

export default function InvestorApp({ user, config, onLogout, refreshUser }) {
  const [page, setPage] = useState("portfolio");
  const portfolio = useData(() => api.get("/portfolio"), [page], 5000);
  const symbol = config?.stablecoin?.symbol ?? "USDX";
  const currency = config?.fiatCurrency ?? "USD";
  const p = portfolio.data;

  const context = useMemo(() => {
    const people = { [user.walletAddress.toLowerCase()]: "You" };
    if (config?.accounts?.firmTreasury) people[config.accounts.firmTreasury.toLowerCase()] = "Firm treasury";
    if (config?.contracts?.LandMarketplace) people[config.contracts.LandMarketplace.toLowerCase()] = "Marketplace escrow";
    const names = Object.fromEntries((p?.holdings ?? []).map((holding) => [holding.tokenId, holding.name]));
    return { people, names, symbol };
  }, [user, config, p, symbol]);

  const nav = [
    { id: "portfolio", label: "Portfolio" },
    { id: "market", label: "Marketplace" },
    { id: "wallet", label: "Wallet & bank" },
    { id: "activity", label: "My activity" },
  ];

  const banner =
    user.kycStatus !== "VERIFIED" ? (
      <div className="notice">
        Your KYC is pending. The firm must approve your identity before your wallet can hold land units or stablecoins.
        <button className="btn ghost small" style={{ marginLeft: 12 }} onClick={refreshUser}>Check again</button>
      </div>
    ) : p?.wallet?.stablecoin?.frozen ? (
      <div className="notice danger">The stablecoin issuer has frozen your wallet. Payments in or out are blocked until it is released.</div>
    ) : null;

  return (
    <Shell brand={config?.firmName ?? "Horizon Land"} subtitle="Investor portal" mark="H" nav={nav} active={page} onNavigate={setPage} user={user} onLogout={onLogout}>
      {banner}
      {page === "portfolio" && <Portfolio portfolio={p} symbol={symbol} currency={currency} />}
      {page === "market" && <Market portfolio={p} reload={portfolio.reload} symbol={symbol} user={user} />}
      {page === "wallet" && <Wallet portfolio={p} reload={portfolio.reload} symbol={symbol} currency={currency} />}
      {page === "activity" && (
        <>
          <PageHead title="My activity" subtitle="On-chain events that involve your wallet" />
          <ActivityFeed context={context} />
        </>
      )}
    </Shell>
  );
}

function Portfolio({ portfolio: p, symbol, currency }) {
  return (
    <>
      <PageHead title="Portfolio" subtitle={p ? <>Custodial wallet <Hash value={p.wallet.address} size={10} /></> : ""} />
      <div className="grid cols-4">
        <Stat label="Land holdings" value={p ? fmt.money(p.holdingsValue, symbol) : "…"} hint={p ? `${p.holdings.length} parcel(s) at book value` : ""} />
        <Stat label={`${symbol} balance`} value={p ? fmt.money(p.wallet.stablecoin.balance, symbol) : "…"} hint="Spendable on the marketplace" />
        <Stat label="Bank balance" value={p?.bank ? fmt.money(p.bank.balance, currency) : "…"} hint={p?.bank ? `Fineract account ${p.bank.accountNo}` : ""} />
        <Stat label="Gas balance" value={p ? `${Number(p.wallet.ethBalance).toFixed(3)} ETH` : "…"} hint="Funded by the platform" />
      </div>
      <Card title="Land holdings" className="" >
        <Table
          rows={p?.holdings}
          rowKey={(row) => row.tokenId}
          empty="You do not own any land units yet. Visit the marketplace."
          columns={[
            { label: "Parcel", render: (h) => (<div><b>{h.name}</b><div className="faint">{h.parcelId} · {h.location}</div></div>) },
            { label: "Units", num: true, render: (h) => fmt.int(h.units) },
            { label: "Ownership", num: true, render: (h) => `${h.ownershipPercent}%` },
            { label: "Unit value", num: true, render: (h) => fmt.money(h.unitValuation, symbol) },
            { label: "Value", num: true, render: (h) => <b>{fmt.money(h.value, symbol)}</b> },
          ]}
        />
      </Card>
    </>
  );
}

function BuyCell({ label, max, onBuy, busy }) {
  const [units, setUnits] = useState("1");
  return (
    <div className="btn-row" style={{ justifyContent: "flex-end" }}>
      <input type="number" min="1" max={max} value={units} onChange={(event) => setUnits(event.target.value)} style={{ width: 72, padding: "5px 8px", border: "1px solid var(--line)", borderRadius: 7 }} />
      <button className="btn small" disabled={busy} onClick={() => onBuy(Number(units))}>{label}</button>
    </div>
  );
}

function Market({ portfolio: p, reload, symbol, user }) {
  const [run, busy] = useAction();
  const offerings = useData(() => api.get("/market/offerings"), [], 5000);
  const listings = useData(() => api.get("/market/listings"), [], 5000);
  const windows = useData(() => api.get("/market/redemptions"), [], 5000);
  const form = useForm({ tokenId: "", units: "1", pricePerUnit: "" });
  const mine = (listings.data ?? []).filter((listing) => listing.seller.toLowerCase() === user.walletAddress.toLowerCase());
  const others = (listings.data ?? []).filter((listing) => listing.active && listing.seller.toLowerCase() !== user.walletAddress.toLowerCase());

  const refresh = () => {
    offerings.reload();
    listings.reload();
    windows.reload();
    reload();
  };
  const settle = (r) => `${r.settlementMode === "PERMIT_DVP" ? "Settled in one transaction · " : ""}${r.units} units · ${r.settlement === "DVP" ? `paid ${fmt.money(r.totalAmount, symbol)} DvP` : "free transfer"} · tx ${fmt.short(r.txHash, 8)}`;

  const buyPrimary = async (offering, units) => {
    if (await run("Units purchased from the firm", () => api.post(`/market/offerings/${offering.id}/buy`, { units }), settle)) refresh();
  };
  const buyListing = async (listing, units) => {
    if (await run("Units purchased from investor", () => api.post(`/market/listings/${listing.id}/buy`, { units }), settle)) refresh();
  };
  const redeem = async (window, units) => {
    if (await run("Units redeemed to the firm", () => api.post(`/market/redemptions/${window.id}/redeem`, { units }), (r) => `${r.units} units · received ${fmt.money(r.totalAmount, symbol)} · tx ${fmt.short(r.txHash, 8)}`)) refresh();
  };
  const list = async (event) => {
    event.preventDefault();
    const tokenId = Number(form.values.tokenId || p?.holdings?.[0]?.tokenId);
    const result = await run("Units listed for sale", () =>
      api.post("/market/listings", { tokenId, units: Number(form.values.units), pricePerUnit: form.values.pricePerUnit || "0" })
    );
    if (result) refresh();
  };
  const cancel = async (listing) => {
    if (await run("Listing cancelled", () => api.post(`/market/listings/${listing.id}/cancel`))) refresh();
  };
  const price = (value) => (Number(value) === 0 ? <Badge>Free</Badge> : fmt.money(value, symbol));

  return (
    <>
      <PageHead title="Marketplace" subtitle="Every purchase swaps land units and stablecoins in one transaction, or neither moves" />
      <Card title="Primary offerings from the firm">
        <Table
          rows={(offerings.data ?? []).filter((offering) => offering.active)}
          empty="No open offerings"
          columns={[
            { label: "Parcel", render: (o) => o.assetName },
            { label: "Price per unit", num: true, render: (o) => price(o.pricePerUnit) },
            { label: "Available", num: true, render: (o) => fmt.int(o.unitsAvailable) },
            { label: "", num: true, render: (o) => <BuyCell label="Buy" max={o.unitsAvailable} busy={busy} onBuy={(units) => buyPrimary(o, units)} /> },
          ]}
        />
      </Card>
      <Card title="Secondary market">
        <Table
          rows={others}
          empty="No listings from other investors"
          columns={[
            { label: "Parcel", render: (l) => l.assetName },
            { label: "Seller", render: (l) => l.sellerName },
            { label: "Price per unit", num: true, render: (l) => price(l.pricePerUnit) },
            { label: "Available", num: true, render: (l) => fmt.int(l.unitsAvailable) },
            { label: "", num: true, render: (l) => <BuyCell label="Buy" max={l.unitsAvailable} busy={busy} onBuy={(units) => buyListing(l, units)} /> },
          ]}
        />
      </Card>
      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <Card title="Sell my units">
          <form className="form" onSubmit={list}>
            <Field label="Parcel">
              <select {...form.bind("tokenId")}>
                {(p?.holdings ?? []).map((holding) => (<option key={holding.tokenId} value={holding.tokenId}>{holding.name} ({holding.units} units)</option>))}
              </select>
            </Field>
            <div className="form-grid">
              <Field label="Units"><input type="number" min="1" {...form.bind("units")} /></Field>
              <Field label={`Price per unit (${symbol})`}><input {...form.bind("pricePerUnit")} placeholder="0 for a free transfer" /></Field>
            </div>
            <button className="btn" disabled={busy || !p?.holdings?.length}>List on the secondary market</button>
          </form>
          <div style={{ marginTop: 14 }}>
            <Table
              rows={mine}
              empty="You have no listings"
              columns={[
                { label: "#", render: (l) => l.id },
                { label: "Parcel", render: (l) => l.assetName },
                { label: "Price", num: true, render: (l) => price(l.pricePerUnit) },
                { label: "Left", num: true, render: (l) => fmt.int(l.unitsAvailable) },
                { label: "", render: (l) => (l.active ? <button className="btn ghost small" disabled={busy} onClick={() => cancel(l)}>Cancel</button> : <Badge>Done</Badge>) },
              ]}
            />
          </div>
        </Card>
        <Card title="Redeem units with the firm">
          <Table
            rows={(windows.data ?? []).filter((window) => window.active)}
            empty="No open redemption windows"
            columns={[
              { label: "Parcel", render: (w) => w.assetName },
              { label: "Buyback price", num: true, render: (w) => fmt.money(w.pricePerUnit, symbol) },
              { label: "Capacity", num: true, render: (w) => fmt.int(w.unitsRemaining) },
              { label: "", num: true, render: (w) => <BuyCell label="Redeem" max={w.unitsRemaining} busy={busy} onBuy={(units) => redeem(w, units)} /> },
            ]}
          />
        </Card>
      </div>
    </>
  );
}

function Wallet({ portfolio: p, reload, symbol, currency }) {
  const [run, busy] = useAction();
  const statement = useData(() => api.get("/bank/statement"), [], 5000);
  const history = useData(() => api.get("/wallet/stablecoin/history"), [], 5000);
  const [buyMethod, setBuyMethod] = useState("BANK");
  const [sellMethod, setSellMethod] = useState("BANK");
  const buy = useForm({ amount: "" });
  const sell = useForm({ amount: "" });
  const deposit = useForm({ amount: "" });

  const refresh = () => {
    reload();
    statement.reload();
    history.reload();
  };

  const doBuy = async (event) => {
    event.preventDefault();
    const result = await run(`${symbol} purchased`, () => api.post("/wallet/stablecoin/buy", { amount: buy.values.amount, method: buyMethod }), (r) =>
      r.method === "BANK" ? `Fineract transfer #${r.fiatTransferId} then mint ${fmt.short(r.mintTxHash, 8)}` : `Minted ${fmt.short(r.mintTxHash, 8)}`
    );
    if (result) {
      buy.reset();
      refresh();
    }
  };
  const doSell = async (event) => {
    event.preventDefault();
    const result = await run(`${symbol} redeemed`, () => api.post("/wallet/stablecoin/sell", { amount: sell.values.amount, method: sellMethod }), (r) =>
      r.settlement.status === "PAID" ? `Burned ${fmt.short(r.burnTxHash, 8)}, Fineract payout #${r.settlement.payoutTransferId}` : `Burned ${fmt.short(r.burnTxHash, 8)}`
    );
    if (result) {
      sell.reset();
      refresh();
    }
  };
  const doDeposit = async (event) => {
    event.preventDefault();
    const result = await run("Cash loaded by core banking", () => api.post("/bank/deposit", { amount: deposit.values.amount }), (r) => `New balance ${fmt.money(r.balance, currency)}`);
    if (result) {
      deposit.reset();
      refresh();
    }
  };

  const purchases = (history.data?.purchases ?? []).map((row) => ({ ...row, kind: "Buy" }));
  const redemptions = (history.data?.redemptions ?? []).map((row) => ({ ...row, kind: "Sell" }));
  const combined = [...purchases, ...redemptions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <>
      <PageHead title="Wallet & bank" subtitle={`Buy ${symbol} from the issuer with cash in your bank account, or sell it back for cash`} />
      <div className="grid cols-3">
        <Stat label={`${symbol} balance`} value={p ? fmt.money(p.wallet.stablecoin.balance, symbol) : "…"} hint={p?.wallet?.stablecoin?.frozen ? "Frozen by issuer" : "1 : 1 with USD"} />
        <Stat label="Bank balance" value={statement.data ? fmt.money(statement.data.account.balance, currency) : "…"} hint={statement.data ? `Fineract savings ${statement.data.account.accountNo}` : ""} />
        <Stat label="Settlement wallet" value={p ? <Hash value={p.wallet.address} size={8} /> : "…"} hint="Custodial, held by the platform" />
      </div>
      <div className="grid cols-3" style={{ marginTop: 16 }}>
        <Card title={`Buy ${symbol}`}>
          <form className="form" onSubmit={doBuy}>
            <Segmented value={buyMethod} onChange={setBuyMethod} options={[{ value: "BANK", label: "Pay from bank" }, { value: "FREE", label: "Test issuance" }]} />
            <Field label={`Amount (${currency})`}><input {...buy.bind("amount")} placeholder="25000" required /></Field>
            <button className="btn" disabled={busy}>Buy {symbol}</button>
            <div className="faint">{buyMethod === "BANK" ? "Debits your Fineract account into the issuer reserve, then mints on chain." : "Phase 2 mode: the issuer mints without collecting fiat."}</div>
          </form>
        </Card>
        <Card title={`Sell ${symbol}`}>
          <form className="form" onSubmit={doSell}>
            <Segmented value={sellMethod} onChange={setSellMethod} options={[{ value: "BANK", label: "Pay to bank" }, { value: "NONE", label: "Burn only" }]} />
            <Field label={`Amount (${symbol})`}><input {...sell.bind("amount")} placeholder="5000" required /></Field>
            <button className="btn" disabled={busy}>Sell {symbol}</button>
            <div className="faint">{sellMethod === "BANK" ? "Burns on chain; the issuer verifies the burn and pays out from its reserve." : "Phase 2 mode: burn without a fiat payout."}</div>
          </form>
        </Card>
        <Card title="Core banking (simulated cash)">
          <form className="form" onSubmit={doDeposit}>
            <Field label={`Cash deposit (${currency})`}><input {...deposit.bind("amount")} placeholder="100000" required /></Field>
            <button className="btn warn" disabled={busy}>Load cash</button>
            <div className="faint">Stands in for a branch or payment gateway deposit. Posts a deposit in Apache Fineract.</div>
          </form>
        </Card>
      </div>
      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <Card title={`${symbol} orders`}>
          <Table
            rows={combined}
            empty="No stablecoin orders yet"
            columns={[
              { label: "Time", render: (r) => <span className="faint">{fmt.time(r.createdAt)}</span> },
              { label: "Side", render: (r) => <Badge tone={r.kind === "Buy" ? "accent" : ""}>{r.kind}</Badge> },
              { label: "Amount", num: true, render: (r) => fmt.money(r.amount, currency) },
              { label: "Rail", render: (r) => (r.method === "BANK" ? "Fineract" : "None") },
              { label: "Status", render: (r) => <Badge tone={["COMPLETED", "PAID"].includes(r.status) ? "ok" : "danger"}>{r.status}</Badge> },
            ]}
          />
        </Card>
        <Card title="Bank statement">
          <Table
            rows={statement.data?.transactions}
            empty="No bank transactions yet"
            columns={[
              { label: "Date", render: (t) => t.date },
              { label: "Type", render: (t) => t.type },
              { label: "Amount", num: true, render: (t) => (t.type === "Withdrawal" ? `-${fmt.money(t.amount)}` : fmt.money(t.amount)) },
              { label: "Balance", num: true, render: (t) => fmt.money(t.runningBalance) },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
