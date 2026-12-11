import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

export function createApi(storageKey) {
  let token = sessionStorage.getItem(storageKey);
  const listeners = new Set();

  async function request(method, path, body) {
    const response = await fetch(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 && token) {
      setToken(null);
    }
    if (!response.ok) {
      const message = Array.isArray(payload.message) ? payload.message.join("; ") : payload.message;
      throw new Error(message || response.statusText);
    }
    return payload;
  }

  function setToken(next) {
    token = next;
    if (next) sessionStorage.setItem(storageKey, next);
    else sessionStorage.removeItem(storageKey);
    listeners.forEach((listener) => listener(next));
  }

  return {
    get: (path) => request("GET", path),
    post: (path, body = {}) => request("POST", path, body),
    setToken,
    hasToken: () => Boolean(token),
    onToken: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const fmt = {
  money(value, unit = "", digits = 2) {
    const number = Number(value ?? 0);
    const text = number.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return unit ? `${text} ${unit}` : text;
  },
  int(value) {
    return Number(value ?? 0).toLocaleString("en-US");
  },
  short(value, size = 6) {
    if (!value) return "";
    return `${value.slice(0, size + 2)}…${value.slice(-4)}`;
  },
  units(raw, decimals = 6) {
    return Number(BigInt(raw ?? 0)) / 10 ** decimals;
  },
  time(iso) {
    return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  },
};

const ToastContext = createContext(() => undefined);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((toast) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((current) => [...current, { ...toast, id }]);
    setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), toast.kind === "error" ? 9000 : 6000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.kind === "error" ? "error" : ""}`}>
            <div className="toast-title">{toast.title}</div>
            {toast.body && <div className="toast-body">{toast.body}</div>}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

export function useData(loader, deps = [], intervalMs = 0) {
  const [state, setState] = useState({ data: undefined, error: undefined, loading: true });
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const reload = useCallback(async () => {
    try {
      const data = await loaderRef.current();
      setState({ data, error: undefined, loading: false });
    } catch (error) {
      setState((current) => ({ ...current, error, loading: false }));
    }
  }, []);
  useEffect(() => {
    reload();
    if (!intervalMs) return undefined;
    const timer = setInterval(reload, intervalMs);
    return () => clearInterval(timer);
  }, deps);
  return { ...state, reload };
}

export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (title, action, describe) => {
      setBusy(true);
      try {
        const result = await action();
        toast({ title, body: describe ? describe(result) : txSummary(result) });
        return result;
      } catch (error) {
        toast({ kind: "error", title: `${title} failed`, body: error.message });
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast]
  );
  return [run, busy];
}

function txSummary(result) {
  const hash = result?.txHash || result?.mintTxHash || result?.burnTxHash;
  return hash ? `Transaction ${fmt.short(hash, 10)}` : undefined;
}

export function Card({ title, action, children, className = "" }) {
  return (
    <section className={`card ${className}`}>
      {title && (
        <h2>
          <span>{title}</span>
          {action}
        </h2>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function PageHead({ title, subtitle, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Badge({ tone = "", children }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Hash({ value, size = 6 }) {
  if (!value) return null;
  return (
    <span className="hash" title={value}>
      {fmt.short(value, size)}
    </span>
  );
}

export function Table({ columns, rows, empty = "Nothing here yet", rowKey = (row, index) => row.id ?? row._id ?? index }) {
  return (
    <table>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column.label} className={column.num ? "num" : ""}>
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows && rows.length > 0 ? (
          rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((column) => (
                <td key={column.label} className={column.num ? "num" : ""}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))
        ) : (
          <tr>
            <td className="empty" colSpan={columns.length}>
              {rows ? empty : "Loading…"}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

export function Segmented({ value, options, onChange }) {
  return (
    <div className="segmented">
      {options.map((option) => (
        <button type="button" key={option.value} className={value === option.value ? "on" : ""} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function useForm(initial) {
  const [values, setValues] = useState(initial);
  const bind = (name) => ({
    value: values[name],
    onChange: (event) => setValues((current) => ({ ...current, [name]: event.target.value })),
  });
  return { values, setValues, bind, reset: () => setValues(initial) };
}

export function Shell({ brand, subtitle, mark, nav, active, onNavigate, user, onLogout, children }) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">{mark}</div>
          <div>
            <div className="brand-name">{brand}</div>
            <div className="brand-sub">{subtitle}</div>
          </div>
        </div>
        {nav.map((item) => (
          <button key={item.id} className={`nav-item ${active === item.id ? "active" : ""}`} onClick={() => onNavigate(item.id)}>
            <span>{item.label}</span>
            {item.count ? <span className="nav-count">{item.count}</span> : null}
          </button>
        ))}
        <div className="sidebar-foot">
          <div>{user.displayName ?? user.fullName}</div>
          <div style={{ opacity: 0.7 }}>{user.role.replace("_", " ").toLowerCase()}</div>
          <button onClick={onLogout}>Sign out</button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
