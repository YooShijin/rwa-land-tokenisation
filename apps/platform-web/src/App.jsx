import { useEffect, useState } from "react";
import { Field, Segmented, useAction, useForm } from "../../shared/lib.jsx";
import { api } from "./api.js";
import FirmApp from "./FirmApp.jsx";
import InvestorApp from "./InvestorApp.jsx";

export default function App() {
  const [user, setUser] = useState(null);
  const [config, setConfig] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    api.get("/config").then(setConfig).catch(() => undefined);
    const unsubscribe = api.onToken((token) => !token && setUser(null));
    if (api.hasToken()) {
      api.get("/auth/me").then(setUser).catch(() => api.setToken(null)).finally(() => setReady(true));
    } else {
      setReady(true);
    }
    return unsubscribe;
  }, []);

  if (!ready) return null;
  if (!user) return <Login config={config} onLogin={setUser} />;

  const logout = () => {
    api.setToken(null);
    setUser(null);
  };
  const refreshUser = () => api.get("/auth/me").then(setUser);
  return user.role === "FIRM_ADMIN" ? (
    <FirmApp user={user} config={config} onLogout={logout} />
  ) : (
    <InvestorApp user={user} config={config} onLogout={logout} refreshUser={refreshUser} />
  );
}

function Login({ config, onLogin }) {
  const [mode, setMode] = useState("login");
  const [run, busy] = useAction();
  const form = useForm({ username: "", password: "", fullName: "", country: "IN" });

  const submit = async (event) => {
    event.preventDefault();
    const { username, password, fullName, country } = form.values;
    const result =
      mode === "login"
        ? await run("Signed in", () => api.post("/auth/login", { username, password }), (r) => `Welcome ${r.user.fullName}`)
        : await run(
            "Investor account created",
            () => api.post("/auth/register", { username, password, fullName, country }),
            (r) => `Wallet ${r.user.walletAddress.slice(0, 10)}… and bank account ${r.user.bankAccountId} opened`
          );
    if (result) {
      api.setToken(result.token);
      onLogin(result.user);
    }
  };

  return (
    <div className="login">
      <div className="login-hero">
        <div className="brand">
          <div className="brand-mark">H</div>
          <div>
            <div className="brand-name">{config?.firmName ?? "Horizon Land & Realty"}</div>
            <div className="brand-sub">Tokenised land platform</div>
          </div>
        </div>
        <div>
          <h1>Fractional ownership of land, settled on Ethereum.</h1>
          <p>
            Each parcel is tokenised into units that investors buy from the firm or from each other. Every trade settles
            delivery versus payment against the {config?.stablecoin?.symbol ?? "USDX"} stablecoin, which investors fund from
            their bank account.
          </p>
        </div>
        <div className="faint" style={{ color: "rgba(255,255,255,0.55)" }}>
          Chain {config?.chainId ?? "…"} · Land token {config?.contracts?.LandToken?.slice(0, 10)}…
        </div>
      </div>
      <div className="login-panel">
        <form className="login-card form" onSubmit={submit}>
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "login", label: "Sign in" },
              { value: "register", label: "Open investor account" },
            ]}
          />
          <Field label="Username">
            <input {...form.bind("username")} autoComplete="username" required />
          </Field>
          <Field label="Password">
            <input type="password" {...form.bind("password")} autoComplete="current-password" required />
          </Field>
          {mode === "register" && (
            <>
              <Field label="Full legal name">
                <input {...form.bind("fullName")} required />
              </Field>
              <Field label="Country of residence">
                <select {...form.bind("country")}>
                  {["IN", "US", "GB", "SG", "AE", "DE", "JP", "AU"].map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </Field>
            </>
          )}
          <button className="btn" disabled={busy}>
            {mode === "login" ? "Sign in" : "Create account"}
          </button>
          <div className="hint">
            Firm administrator: <b>firm.admin</b> / <b>firm123</b>. Investors open an account here, then the firm approves
            their KYC.
          </div>
        </form>
      </div>
    </div>
  );
}
