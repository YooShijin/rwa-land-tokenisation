import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Card,
  Field,
  Hash,
  PageHead,
  Shell,
  Stat,
  Table,
  createApi,
  fmt,
  useAction,
  useData,
  useForm,
} from "../../shared/lib.jsx";
import { describeEvent } from "../../shared/events.js";

const api = createApi("rwa-issuer-token");

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const unsubscribe = api.onToken((token) => !token && setUser(null));
    if (api.hasToken()) {
      api.get("/auth/me").then((me) => setUser({ ...me, displayName: me.username })).catch(() => api.setToken(null)).finally(() => setReady(true));
    } else {
      setReady(true);
    }
    return unsubscribe;
  }, []);

  if (!ready) return null;
  if (!user) return <Login onLogin={setUser} />;
  return (
    <Console
      user={user}
      onLogout={() => {
        api.setToken(null);
        setUser(null);
      }}
    />
  );
}

function Login({ onLogin }) {
  const [run, busy] = useAction();
  const form = useForm({ username: "", password: "" });
  const submit = async (event) => {
    event.preventDefault();
    const result = await run("Signed in", () => api.post("/auth/login", form.values), (r) => r.user.displayName);
    if (result) {
      api.setToken(result.token);
      onLogin(result.user);
    }
  };
  return (
    <div className="login">
      <div className="login-hero">
        <div className="brand">
          <div className="brand-mark">$</div>
          <div>
            <div className="brand-name">Digital US Dollar</div>
            <div className="brand-sub">Issuer treasury console</div>
          </div>
        </div>
        <div>
          <h1>Issue, redeem and regulate a fully reserved stablecoin.</h1>
          <p>
            Every USDX in circulation is minted against cash received into the issuer reserve account in Apache Fineract
            and burned before cash is paid back out. Compliance can freeze wallets, seize frozen balances or halt the token.
          </p>
        </div>
        <div className="faint" style={{ color: "rgba(255,255,255,0.55)" }}>Restricted access · actions are recorded on chain</div>
      </div>
      <div className="login-panel">
        <form className="login-card form" onSubmit={submit}>
          <h2 style={{ margin: 0 }}>Treasury sign in</h2>
          <Field label="Username"><input {...form.bind("username")} required /></Field>
          <Field label="Password"><input type="password" {...form.bind("password")} required /></Field>
          <button className="btn" disabled={busy}>Sign in</button>
          <div className="hint">Demo officer: <b>issuer.admin</b> / <b>issuer123</b></div>
        </form>
      </div>
    </div>
  );
}

function Console({ user, onLogout }) {
  const [page, setPage] = useState("overview");
  const overview = useData(() => api.get("/overview"), [page], 4000);
  const customers = useData(() => api.get("/customers"), [page], 5000);
  const symbol = overview.data?.token?.symbol ?? "USDX";
  const context = useMemo(() => {
    const people = {};
    for (const customer of customers.data ?? []) people[customer.walletAddress.toLowerCase()] = customer.name;
    if (overview.data?.token?.issuerAddress) people[overview.data.token.issuerAddress.toLowerCase()] = "Issuer";
    return { people, symbol };
  }, [customers.data, overview.data, symbol]);

  const nav = [
    { id: "overview", label: "Overview" },
    { id: "customers", label: "Holders & compliance" },
    { id: "orders", label: "Mint & redeem orders" },
    { id: "reserve", label: "Fiat reserve" },
    { id: "audit", label: "Audit trail" },
  ];
  return (
    <Shell brand="Digital US Dollar" subtitle="Issuer console" mark="$" nav={nav} active={page} onNavigate={setPage} user={user} onLogout={onLogout}>
      {overview.data?.token?.paused && <div className="notice danger">The stablecoin is paused. No transfers, mints or burns can settle.</div>}
      {page === "overview" && <Overview overview={overview} context={context} />}
      {page === "customers" && <Customers customers={customers} symbol={symbol} reloadOverview={overview.reload} />}
      {page === "orders" && <Orders symbol={symbol} />}
      {page === "reserve" && <Reserve />}
      {page === "audit" && <Audit context={context} />}
    </Shell>
  );
}

function Overview({ overview, context }) {
  const [run, busy] = useAction();
  const o = overview.data;
  const symbol = o?.token?.symbol ?? "USDX";
  const ratio = o?.collateralRatio;
  const togglePause = async () => {
    const action = o.token.paused ? "unpause" : "pause";
    const reason = o.token.paused ? "Incident resolved, resuming operations" : "Emergency halt requested by treasury";
    if (await run(o.token.paused ? "Token unpaused" : "Token paused", () => api.post(`/compliance/${action}`, { reason }))) overview.reload();
  };
  return (
    <>
      <PageHead title="Supply and reserves" subtitle={o ? <>Token contract <Hash value={o.token.address} size={10} /></> : ""}>
        {o && (
          <button className={`btn ${o.token.paused ? "" : "danger"}`} disabled={busy} onClick={togglePause}>
            {o.token.paused ? "Unpause token" : "Pause token"}
          </button>
        )}
      </PageHead>
      <div className="grid cols-4">
        <Stat label="Circulating supply" value={o ? fmt.money(o.token.totalSupply, symbol) : "…"} hint={o ? `${fmt.money(o.token.totalMinted, "")} minted · ${fmt.money(o.token.totalRedeemed, "")} redeemed` : ""} />
        <Stat label="Fiat reserve" value={o ? (o.reserveBalance === null ? "Unavailable" : fmt.money(o.reserveBalance, o.fiatCurrency)) : "…"} hint="Apache Fineract reserve account" />
        <Stat label="Reserve coverage" value={ratio === null || ratio === undefined ? "n/a" : `${(ratio * 100).toFixed(1)}%`} hint={o?.freeIssuanceEnabled ? "Test issuance is enabled, so coverage can be under 100%" : "Every mint is cash backed"} />
        <Stat label="Holders" value={o ? o.customers : "…"} hint={o?.token?.paused ? "Token paused" : "Token live"} />
      </div>
      <Card title="Recent token events">
        <Feed context={context} limit={12} />
      </Card>
    </>
  );
}

function Feed({ context, limit }) {
  const events = useData(() => api.get("/activity"), [], 4000);
  const rows = (events.data ?? []).filter((event) => !["Approval", "RoleGranted"].includes(event.event)).slice(0, limit);
  if (!events.data) return <div className="empty">Loading…</div>;
  if (rows.length === 0) return <div className="empty">No token events yet</div>;
  return rows.map((event) => {
    const view = describeEvent(event, context);
    return (
      <div className="event" key={event._id}>
        <div>
          <Badge tone={view.tone}>{view.title}</Badge>
          <div className="faint" style={{ marginTop: 4 }}>{fmt.time(event.timestamp)}</div>
        </div>
        <div>{view.text}</div>
        <div style={{ textAlign: "right" }}>
          <Hash value={event.txHash} />
          <div className="faint">block {event.blockNumber}</div>
        </div>
      </div>
    );
  });
}

function Customers({ customers, symbol, reloadOverview }) {
  const [run, busy] = useAction();
  const mint = useForm({ walletAddress: "", amount: "", note: "" });
  const act = async (action, customer) => {
    const reasons = {
      freeze: "Suspicious activity under review",
      unfreeze: "Review completed, account cleared",
      wipe: "Court order: seize frozen balance",
    };
    const titles = { freeze: "Wallet frozen", unfreeze: "Wallet unfrozen", wipe: "Frozen balance wiped" };
    if (await run(titles[action], () => api.post(`/compliance/${action}`, { walletAddress: customer.walletAddress, reason: reasons[action] }))) {
      customers.reload();
      reloadOverview();
    }
  };
  const doMint = async (event) => {
    event.preventDefault();
    if (await run(`${symbol} issued`, () => api.post("/treasury/mint", mint.values))) {
      mint.reset();
      customers.reload();
      reloadOverview();
    }
  };
  return (
    <>
      <PageHead title="Holders & compliance" subtitle="Customers onboarded by the land platform, with live on-chain balances" />
      <Card>
        <Table
          rows={customers.data}
          empty="No customers yet. They appear when the platform approves an investor's KYC."
          columns={[
            { label: "Customer", render: (c) => (<div><b>{c.name}</b><div className="faint">ref {c.externalRef.slice(0, 8)}</div></div>) },
            { label: "Wallet", render: (c) => <Hash value={c.walletAddress} /> },
            { label: "Bank account", render: (c) => <span className="mono">Fineract #{c.bankAccountId}</span> },
            { label: "Balance", num: true, render: (c) => fmt.money(c.tokenBalance, symbol) },
            { label: "State", render: (c) => (c.frozen ? <Badge tone="danger">Frozen</Badge> : <Badge tone="ok">Active</Badge>) },
            {
              label: "",
              render: (c) => (
                <div className="btn-row" style={{ justifyContent: "flex-end" }}>
                  {c.frozen ? (
                    <>
                      <button className="btn ghost small" disabled={busy} onClick={() => act("unfreeze", c)}>Unfreeze</button>
                      <button className="btn danger small" disabled={busy || Number(c.tokenBalance) === 0} onClick={() => act("wipe", c)}>Wipe</button>
                    </>
                  ) : (
                    <button className="btn warn small" disabled={busy} onClick={() => act("freeze", c)}>Freeze</button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>
      <Card title="Direct issuance">
        <form className="form inline" onSubmit={doMint}>
          <Field label="Wallet">
            <select {...mint.bind("walletAddress")} required>
              <option value="">Choose a holder</option>
              {(customers.data ?? []).map((c) => (<option key={c._id} value={c.walletAddress}>{c.name}</option>))}
            </select>
          </Field>
          <Field label={`Amount (${symbol})`}><input {...mint.bind("amount")} style={{ width: 140 }} required /></Field>
          <Field label="Memo"><input {...mint.bind("note")} placeholder="Promotional credit" style={{ width: 220 }} /></Field>
          <button className="btn" disabled={busy}>Mint</button>
        </form>
        <div className="faint" style={{ marginTop: 10 }}>Issuance without a fiat leg, as in Phase 2. Disabled when ALLOW_FREE_ISSUANCE is false.</div>
      </Card>
    </>
  );
}

function Orders({ symbol }) {
  const [run, busy] = useAction();
  const purchases = useData(() => api.get("/purchases"), [], 4000);
  const redemptions = useData(() => api.get("/redemptions"), [], 4000);
  const tone = (status) => (["COMPLETED", "PAID"].includes(status) ? "ok" : ["PENDING", "FIAT_RECEIVED", "BURN_VERIFIED"].includes(status) ? "warn" : "danger");
  const retry = async (row) => {
    if (await run("Payout retried", () => api.post(`/redemptions/${row._id}/retry`))) redemptions.reload();
  };
  return (
    <>
      <PageHead title="Mint & redeem orders" subtitle="On-ramp debits the customer's bank before minting. Off-ramp verifies the burn on chain before paying" />
      <Card title="Purchases (mint)">
        <Table
          rows={purchases.data}
          empty="No purchases yet"
          columns={[
            { label: "Time", render: (r) => <span className="faint">{fmt.time(r.createdAt)}</span> },
            { label: "Wallet", render: (r) => <Hash value={r.walletAddress} /> },
            { label: "Amount", num: true, render: (r) => fmt.money(r.amount, symbol) },
            { label: "Funding", render: (r) => (r.method === "BANK" ? <span>Fineract #{r.fiatTransferId ?? "…"}</span> : <Badge>Free</Badge>) },
            { label: "Mint tx", render: (r) => <Hash value={r.mintTxHash} /> },
            { label: "Status", render: (r) => <Badge tone={tone(r.status)}>{r.status}</Badge> },
            { label: "Note", render: (r) => <span className="faint">{r.error ?? r.note ?? ""}</span> },
          ]}
        />
      </Card>
      <Card title="Redemptions (burn)">
        <Table
          rows={redemptions.data}
          empty="No redemptions yet"
          columns={[
            { label: "Time", render: (r) => <span className="faint">{fmt.time(r.createdAt)}</span> },
            { label: "Wallet", render: (r) => <Hash value={r.walletAddress} /> },
            { label: "Burned", num: true, render: (r) => fmt.money(r.tokenAmount, symbol) },
            { label: "Burn tx", render: (r) => <Hash value={r.burnTxHash} /> },
            { label: "Payout", render: (r) => (r.method === "BANK" ? <span>Fineract #{r.payoutTransferId ?? "…"}</span> : <Badge>None</Badge>) },
            { label: "Status", render: (r) => <Badge tone={tone(r.status)}>{r.status}</Badge> },
            { label: "", render: (r) => r.status === "PAYOUT_FAILED" && <button className="btn small" disabled={busy} onClick={() => retry(r)}>Retry payout</button> },
          ]}
        />
      </Card>
    </>
  );
}

function Reserve() {
  const reserve = useData(() => api.get("/reserve"), [], 4000);
  const r = reserve.data;
  return (
    <>
      <PageHead title="Fiat reserve" subtitle="Issuer reserve savings account held in Apache Fineract" />
      {reserve.error && <div className="notice danger">{reserve.error.message}</div>}
      <div className="grid cols-3">
        <Stat label="Reserve balance" value={r ? fmt.money(r.account.balance, r.account.currency) : "…"} />
        <Stat label="Account" value={r ? r.account.accountNo : "…"} hint={r ? r.account.clientName : ""} />
        <Stat label="Status" value={r ? (r.account.active ? "Active" : "Inactive") : "…"} hint="Fineract savings account" />
      </div>
      <Card title="Reserve ledger">
        <Table
          rows={r?.transactions}
          empty="No reserve movements yet"
          columns={[
            { label: "Id", render: (t) => t.id },
            { label: "Date", render: (t) => t.date },
            { label: "Type", render: (t) => <Badge tone={t.type === "Deposit" ? "ok" : ""}>{t.type === "Deposit" ? "Cash in" : "Cash out"}</Badge> },
            { label: "Amount", num: true, render: (t) => fmt.money(t.amount) },
            { label: "Running balance", num: true, render: (t) => fmt.money(t.runningBalance) },
          ]}
        />
      </Card>
    </>
  );
}

function Audit({ context }) {
  const actions = useData(() => api.get("/compliance/actions"), [], 4000);
  return (
    <>
      <PageHead title="Audit trail" subtitle="Compliance actions with the on-chain transaction that enforced them" />
      <Card title="Compliance actions">
        <Table
          rows={actions.data}
          empty="No compliance actions taken"
          columns={[
            { label: "Time", render: (a) => <span className="faint">{fmt.time(a.createdAt)}</span> },
            { label: "Action", render: (a) => <Badge tone={["FREEZE", "WIPE", "PAUSE"].includes(a.action) ? "danger" : "ok"}>{a.action}</Badge> },
            { label: "Wallet", render: (a) => (a.walletAddress ? <Hash value={a.walletAddress} /> : <span className="faint">all holders</span>) },
            { label: "Reason", render: (a) => a.reason },
            { label: "Officer", render: (a) => a.actor },
            { label: "Tx", render: (a) => <Hash value={a.txHash} /> },
          ]}
        />
      </Card>
      <Card title="All token events">
        <Feed context={context} limit={100} />
      </Card>
    </>
  );
}
