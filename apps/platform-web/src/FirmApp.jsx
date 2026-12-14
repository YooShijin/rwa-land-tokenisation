import { useMemo, useState } from "react";
import {
  Badge,
  Card,
  Field,
  Hash,
  PageHead,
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

export default function FirmApp({ user, config, onLogout }) {
  const [page, setPage] = useState("dashboard");
  const investors = useData(() => api.get("/investors"), [], 8000);
  const assets = useData(() => api.get("/assets"), [page], 0);
  const symbol = config?.stablecoin?.symbol ?? "USDX";
  const pending = (investors.data ?? []).filter((investor) => investor.kycStatus === "PENDING").length;

  const context = useMemo(() => {
    const people = { [user.walletAddress.toLowerCase()]: "Firm treasury" };
    if (config?.contracts?.LandMarketplace) people[config.contracts.LandMarketplace.toLowerCase()] = "Marketplace escrow";
    for (const investor of investors.data ?? []) people[investor.walletAddress?.toLowerCase()] = investor.fullName;
    const names = Object.fromEntries((assets.data ?? []).map((asset) => [asset.tokenId, asset.name]));
    return { people, names, symbol };
  }, [investors.data, assets.data, user, config, symbol]);

  const nav = [
    { id: "dashboard", label: "Dashboard" },
    { id: "assets", label: "Land assets" },
    { id: "offerings", label: "Primary market" },
    { id: "redemptions", label: "Redemptions" },
    { id: "investors", label: "Investors & KYC", count: pending },
    { id: "activity", label: "On-chain activity" },
  ];

  return (
    <Shell brand={config?.firmName ?? "Horizon Land"} subtitle="Firm console" mark="H" nav={nav} active={page} onNavigate={setPage} user={user} onLogout={onLogout}>
      {page === "dashboard" && <Dashboard symbol={symbol} context={context} assets={assets} />}
      {page === "assets" && <Assets symbol={symbol} assets={assets} />}
      {page === "offerings" && <Offerings symbol={symbol} assets={assets.data ?? []} />}
      {page === "redemptions" && <Redemptions symbol={symbol} assets={assets.data ?? []} />}
      {page === "investors" && <Investors investors={investors} />}
      {page === "activity" && (
        <>
          <PageHead title="On-chain activity" subtitle="Every event emitted by the land token, marketplace, stablecoin and identity registry" />
          <ActivityFeed context={context} limit={100} />
        </>
      )}
    </Shell>
  );
}

function Distribution({ asset }) {
  const total = asset.totalUnits;
  const parts = [
    { label: "Treasury", value: asset.treasuryUnits, color: "#c9c5b8" },
    { label: "In escrow", value: asset.escrowUnits, color: "#d9a441" },
    { label: "Investors", value: asset.circulatingUnits, color: "var(--accent)" },
  ];
  return (
    <div>
      <div className="bar">
        {parts.map((part) => (
          <div key={part.label} style={{ width: `${(part.value / total) * 100}%`, background: part.color }} />
        ))}
      </div>
      <div className="legend">
        {parts.map((part) => (
          <span key={part.label}>
            <i style={{ background: part.color }} />
            {part.label} {fmt.int(part.value)}
          </span>
        ))}
      </div>
    </div>
  );
}

function Dashboard({ symbol, context, assets }) {
  const overview = useData(() => api.get("/firm/overview"), [], 5000);
  const o = overview.data;
  return (
    <>
      <PageHead title="Portfolio overview" subtitle="Live view of tokenised land, investor ownership and settlement volumes" />
      <div className="grid cols-4">
        <Stat label="Tokenised parcels" value={o ? o.assetCount : "…"} hint={o ? `${fmt.money(o.totalValuation, "USD", 0)} valuation` : ""} />
        <Stat label="Investors" value={o ? o.verifiedInvestors : "…"} hint={o ? `${o.pendingKyc} awaiting KYC` : ""} />
        <Stat label="Treasury balance" value={o ? fmt.money(o.treasuryStablecoinBalance, symbol) : "…"} hint="Proceeds from DvP sales" />
        <Stat label="Settled volume" value={o ? fmt.money(Number(o.primaryVolume) + Number(o.secondaryVolume), symbol) : "…"} hint={o ? `${fmt.money(o.redemptionVolume, symbol)} redeemed` : ""} />
      </div>
      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <Card title="Ownership by parcel">
          {(assets.data ?? []).length === 0 && <div className="empty">No parcels tokenised yet</div>}
          {(assets.data ?? []).map((asset) => (
            <div key={asset.tokenId} style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                <b>{asset.name}</b>
                <span className="faint">#{asset.tokenId} · {fmt.int(asset.totalUnits)} units</span>
              </div>
              <Distribution asset={asset} />
            </div>
          ))}
        </Card>
        <Card title="Latest activity">
          <ActivityFeed context={context} limit={8} compact />
        </Card>
      </div>
    </>
  );
}

function Assets({ symbol, assets }) {
  const [run, busy] = useAction();
  const [selected, setSelected] = useState(null);
  const form = useForm({
    parcelId: "",
    name: "",
    location: "",
    areaSqm: "",
    valuation: "",
    totalUnits: "1000",
    description: "",
    titleDeedReference: "",
  });

  const submit = async (event) => {
    event.preventDefault();
    const v = form.values;
    const result = await run(
      "Land parcel tokenised",
      () => api.post("/assets", { ...v, areaSqm: Number(v.areaSqm), totalUnits: Number(v.totalUnits) }),
      (r) => `Token #${r.tokenId} minted to treasury · tx ${fmt.short(r.txHash, 8)}`
    );
    if (result) {
      form.reset();
      assets.reload();
    }
  };

  return (
    <>
      <PageHead title="Land assets" subtitle="Tokenise parcels as ERC-1155 units held in the firm treasury until sold" />
      <div className="grid cols-3">
        <Card title="Tokenise a parcel" className="">
          <form className="form" onSubmit={submit}>
            <Field label="Parcel id (survey number)"><input {...form.bind("parcelId")} placeholder="KA-BLR-0042" required /></Field>
            <Field label="Name"><input {...form.bind("name")} placeholder="Whitefield Tech Park Plot" required /></Field>
            <Field label="Location"><input {...form.bind("location")} placeholder="Whitefield, Bengaluru" required /></Field>
            <div className="form-grid">
              <Field label="Area (sq m)"><input type="number" min="1" {...form.bind("areaSqm")} required /></Field>
              <Field label="Units to issue"><input type="number" min="1" {...form.bind("totalUnits")} required /></Field>
            </div>
            <Field label="Valuation (USD)"><input {...form.bind("valuation")} placeholder="1000000" required /></Field>
            <Field label="Title deed reference"><input {...form.bind("titleDeedReference")} placeholder="Registered deed number" /></Field>
            <Field label="Description"><input {...form.bind("description")} placeholder="Zoning, title status, highlights" /></Field>
            <button className="btn" disabled={busy}>Issue land token</button>
          </form>
        </Card>
        <div className="span-2">
          <Card title="Tokenised parcels">
            <Table
              rows={assets.data}
              empty="No parcels tokenised yet"
              rowKey={(row) => row.tokenId}
              columns={[
                { label: "Token", render: (a) => <b>#{a.tokenId}</b> },
                { label: "Parcel", render: (a) => (<div><div>{a.name}</div><div className="faint">{a.parcelId} · {a.location}</div></div>) },
                { label: "Valuation", num: true, render: (a) => fmt.money(a.valuation, "USD", 0) },
                { label: "Unit value", num: true, render: (a) => fmt.money(a.unitValuation, symbol) },
                { label: "Investors hold", num: true, render: (a) => `${fmt.int(a.circulatingUnits)} / ${fmt.int(a.totalUnits)}` },
                { label: "", render: (a) => <button className="btn ghost small" onClick={() => setSelected(a.tokenId)}>Cap table</button> },
              ]}
            />
          </Card>
          {selected && <CapTable tokenId={selected} onClose={() => setSelected(null)} />}
        </div>
      </div>
    </>
  );
}

function CapTable({ tokenId, onClose }) {
  const detail = useData(() => api.get(`/assets/${tokenId}`), [tokenId], 5000);
  const asset = detail.data;
  return (
    <Card title={`Cap table · ${asset?.name ?? `#${tokenId}`}`} action={<button className="btn ghost small" onClick={onClose}>Close</button>}>
      {asset && (
        <dl className="kv" style={{ marginBottom: 14 }}>
          <dt>Contract</dt><dd className="mono">{asset.contractAddress} (id {asset.tokenId})</dd>
          <dt>Document hash</dt><dd className="mono">{asset.documentHash}</dd>
          <dt>Issuance tx</dt><dd><Hash value={asset.txHash} size={18} /></dd>
        </dl>
      )}
      <Table
        rows={asset?.holders}
        rowKey={(row) => row.address}
        columns={[
          { label: "Holder", render: (h) => h.name },
          { label: "Type", render: (h) => <Badge tone={h.type === "INVESTOR" ? "accent" : ""}>{h.type}</Badge> },
          { label: "Wallet", render: (h) => <Hash value={h.address} /> },
          { label: "Units", num: true, render: (h) => fmt.int(h.units) },
          { label: "Share", num: true, render: (h) => `${((h.units / asset.totalUnits) * 100).toFixed(2)}%` },
        ]}
      />
    </Card>
  );
}

function Offerings({ symbol, assets }) {
  const [run, busy] = useAction();
  const offerings = useData(() => api.get("/market/offerings"), [], 5000);
  const listings = useData(() => api.get("/market/listings"), [], 5000);
  const form = useForm({ tokenId: "", units: "100", pricePerUnit: "1000" });

  const submit = async (event) => {
    event.preventDefault();
    const tokenId = Number(form.values.tokenId || assets[0]?.tokenId);
    const result = await run("Primary offering opened", () =>
      api.post("/market/offerings", { tokenId, units: Number(form.values.units), pricePerUnit: form.values.pricePerUnit })
    );
    if (result) offerings.reload();
  };

  const close = async (id) => {
    if (await run("Offering closed", () => api.post(`/market/offerings/${id}/close`))) offerings.reload();
  };

  return (
    <>
      <PageHead title="Primary market" subtitle="Units move from treasury into marketplace escrow and settle against payment on purchase" />
      <Card title="Open an offering">
        <form className="form inline" onSubmit={submit}>
          <Field label="Parcel">
            <select {...form.bind("tokenId")}>
              {assets.map((asset) => (<option key={asset.tokenId} value={asset.tokenId}>#{asset.tokenId} {asset.name} ({fmt.int(asset.treasuryUnits)} in treasury)</option>))}
            </select>
          </Field>
          <Field label="Units"><input type="number" min="1" {...form.bind("units")} style={{ width: 110 }} /></Field>
          <Field label={`Price per unit (${symbol})`}><input {...form.bind("pricePerUnit")} style={{ width: 150 }} /></Field>
          <button className="btn" disabled={busy || assets.length === 0}>Open offering</button>
        </form>
        <div className="faint" style={{ marginTop: 10 }}>A price of 0 runs a free allocation with no stablecoin leg (Phase 1). Any other price settles delivery versus payment.</div>
      </Card>
      <Card title="Offerings">
        <Table
          rows={offerings.data}
          columns={[
            { label: "#", render: (o) => o.id },
            { label: "Parcel", render: (o) => o.assetName },
            { label: "Price", num: true, render: (o) => (Number(o.pricePerUnit) === 0 ? <Badge>Free</Badge> : fmt.money(o.pricePerUnit, symbol)) },
            { label: "Available", num: true, render: (o) => fmt.int(o.unitsAvailable) },
            { label: "Sold", num: true, render: (o) => fmt.int(o.unitsSold) },
            { label: "Status", render: (o) => <Badge tone={o.active ? "ok" : ""}>{o.active ? "Open" : "Closed"}</Badge> },
            { label: "", render: (o) => o.active && <button className="btn ghost small" disabled={busy} onClick={() => close(o.id)}>Close</button> },
          ]}
        />
      </Card>
      <Card title="Secondary market listings">
        <Table
          rows={listings.data}
          empty="No investor listings"
          columns={[
            { label: "#", render: (l) => l.id },
            { label: "Seller", render: (l) => l.sellerName },
            { label: "Parcel", render: (l) => l.assetName },
            { label: "Price", num: true, render: (l) => (Number(l.pricePerUnit) === 0 ? <Badge>Free</Badge> : fmt.money(l.pricePerUnit, symbol)) },
            { label: "Units left", num: true, render: (l) => fmt.int(l.unitsAvailable) },
            { label: "Status", render: (l) => <Badge tone={l.active ? "ok" : ""}>{l.active ? "Open" : "Done"}</Badge> },
          ]}
        />
      </Card>
    </>
  );
}

function Redemptions({ symbol, assets }) {
  const [run, busy] = useAction();
  const windows = useData(() => api.get("/market/redemptions"), [], 5000);
  const overview = useData(() => api.get("/firm/overview"), [], 5000);
  const form = useForm({ tokenId: "", pricePerUnit: "1050", maxUnits: "10" });
  const escrow = Number(form.values.pricePerUnit || 0) * Number(form.values.maxUnits || 0);

  const submit = async (event) => {
    event.preventDefault();
    const tokenId = Number(form.values.tokenId || assets[0]?.tokenId);
    const result = await run(
      "Redemption window opened",
      () => api.post("/market/redemptions", { tokenId, pricePerUnit: form.values.pricePerUnit, maxUnits: Number(form.values.maxUnits) }),
      (r) => `${r.settlementMode === "PERMIT_DVP" ? "Settled in one transaction · " : ""}window #${r.windowId} · tx ${fmt.short(r.txHash, 8)}`
    );
    if (result) {
      windows.reload();
      overview.reload();
    }
  };

  const close = async (id) => {
    if (await run("Redemption window closed", () => api.post(`/market/redemptions/${id}/close`))) windows.reload();
  };

  return (
    <>
      <PageHead title="Redemptions" subtitle="Buy units back from investors. Stablecoins are escrowed up front so every redemption settles DvP" />
      <Card title="Open a redemption window">
        <form className="form inline" onSubmit={submit}>
          <Field label="Parcel">
            <select {...form.bind("tokenId")}>
              {assets.map((asset) => (<option key={asset.tokenId} value={asset.tokenId}>#{asset.tokenId} {asset.name}</option>))}
            </select>
          </Field>
          <Field label={`Buyback price (${symbol})`}><input {...form.bind("pricePerUnit")} style={{ width: 140 }} /></Field>
          <Field label="Max units"><input type="number" min="1" {...form.bind("maxUnits")} style={{ width: 100 }} /></Field>
          <button className="btn" disabled={busy || assets.length === 0}>Fund and open</button>
        </form>
        <div className="faint" style={{ marginTop: 10 }}>
          Escrow needed {fmt.money(escrow, symbol)} · treasury holds {overview.data ? fmt.money(overview.data.treasuryStablecoinBalance, symbol) : "…"}
        </div>
      </Card>
      <Card title="Redemption windows">
        <Table
          rows={windows.data}
          empty="No redemption windows yet"
          columns={[
            { label: "#", render: (w) => w.id },
            { label: "Parcel", render: (w) => w.assetName },
            { label: "Price", num: true, render: (w) => fmt.money(w.pricePerUnit, symbol) },
            { label: "Redeemed", num: true, render: (w) => fmt.int(w.unitsRedeemed) },
            { label: "Remaining", num: true, render: (w) => fmt.int(w.unitsRemaining) },
            { label: "Escrow", num: true, render: (w) => fmt.money(w.escrowedFunds, symbol) },
            { label: "Status", render: (w) => <Badge tone={w.active ? "ok" : ""}>{w.active ? "Open" : "Closed"}</Badge> },
            { label: "", render: (w) => w.active && <button className="btn ghost small" disabled={busy} onClick={() => close(w.id)}>Close and refund</button> },
          ]}
        />
      </Card>
    </>
  );
}

function Investors({ investors }) {
  const [run, busy] = useAction();
  const approve = async (investor) => {
    const result = await run(
      "KYC approved",
      () => api.post(`/investors/${investor._id}/approve`),
      () => `${investor.fullName} registered on chain and with the stablecoin issuer`
    );
    if (result) investors.reload();
  };
  return (
    <>
      <PageHead title="Investors & KYC" subtitle="Approval writes the wallet to the on-chain identity registry, which gates every land token transfer" />
      <Card>
        <Table
          rows={investors.data}
          empty="No investors have registered yet"
          columns={[
            { label: "Investor", render: (i) => (<div><div><b>{i.fullName}</b></div><div className="faint">{i.username} · {i.country}</div></div>) },
            { label: "Custodial wallet", render: (i) => <Hash value={i.walletAddress} /> },
            { label: "Bank account", render: (i) => <span className="mono">Fineract #{i.bankAccountId}</span> },
            { label: "KYC", render: (i) => <Badge tone={i.kycStatus === "VERIFIED" ? "ok" : "warn"}>{i.kycStatus}</Badge> },
            { label: "Registry", render: (i) => (i.onChainVerified ? <Badge tone="ok">On chain</Badge> : <Badge>Not listed</Badge>) },
            { label: "", render: (i) => i.kycStatus === "PENDING" && <button className="btn small" disabled={busy} onClick={() => approve(i)}>Approve KYC</button> },
          ]}
        />
      </Card>
    </>
  );
}
