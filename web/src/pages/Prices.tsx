import { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../App";
import { HOST_NAMES, daysAgo, inr } from "../format";

const SELF_FIELDS: [string, string][] = [
  ["serverCostInr", "Server price (₹)"],
  ["serverLifeMonths", "Server life (months)"],
  ["serverWatts", "Power draw (W)"],
  ["powerInrPerKwh", "Power (₹ per unit)"],
  ["internetInrMonth", "Business internet (₹ a month)"],
  ["backupInrMonth", "Off-site backup (₹ a month)"],
  ["adminHoursPerServer", "Admin hours per server a month"],
  ["adminInrPerHour", "Admin rate (₹ an hour)"],
  ["serverVcpu", "vCPU one server offers"],
  ["serverDiskGb", "Usable disk per server (GB)"],
];

export default function PricesPage() {
  const { toast, meta } = useApp();
  const [prices, setPrices] = useState<any[]>([]);
  const [fx, setFx] = useState<any>(null);
  const [features, setFeatures] = useState<any[]>([]);
  const [self, setSelf] = useState<any>(null);
  const [showAll, setShowAll] = useState(false);
  const [loadJob, setLoadJob] = useState<any>(null);

  const load = async () => {
    const p = await api.get("/api/prices");
    setPrices(p.prices);
    setFx(p.fx);
    setFeatures(await api.get("/api/host-features"));
    setSelf(await api.get("/api/self-hosted"));
  };
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if (!loadJob || loadJob.status === "done" || loadJob.status === "failed") return;
    const t = setInterval(async () => {
      const j = await api.get(`/api/jobs/${loadJob.id}`);
      setLoadJob(j);
      if (j.status === "done" || j.status === "failed") {
        load();
        toast(j.status === "done" ? `Prices loaded: ${(j.result ?? []).map((r: any) => `${r.provider} ${r.loaded}${r.error ? ` (${r.error})` : ""}`).join(", ")}` : `Price load failed: ${j.error}`, j.status === "failed");
      }
    }, 1000);
    return () => clearInterval(t);
  }, [loadJob]);

  // Latest price per provider+item is what estimates use.
  const latest = new Map<string, any>();
  for (const p of prices) {
    const k = `${p.provider}|${p.item}`;
    if (!latest.has(k)) latest.set(k, p);
  }
  const rows = showAll ? prices : [...latest.values()];
  const featureKeys = [...new Set(features.map((f) => f.feature))];
  const hosts = ["aws", "azure", "gcp", "self"];

  return (
    <>
      <h1>Prices & host features</h1>
      <div className="muted mb">Stored official prices with the date they were checked. The newest price for each item is used. Warnings appear after 30 days.</div>

      <div className="card">
        <div className="row between mb">
          <h2 style={{ margin: 0 }}>Stored prices</h2>
          <div className="row">
            <label className="row small">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show history
            </label>
            <span className="small">₹ per dollar</span>
            <input
              type="number"
              step="0.01"
              value={fx?.inrPerUsd ?? ""}
              style={{ width: 90 }}
              onChange={(e) => setFx({ ...fx, inrPerUsd: e.target.value })}
              onBlur={async () => {
                await api.put("/api/fx", { inrPerUsd: Number(fx.inrPerUsd) });
                toast("Exchange rate saved");
              }}
            />
            <button
              className="btn primary sm"
              disabled={loadJob && (loadJob.status === "queued" || loadJob.status === "running")}
              onClick={async () => {
                const r = await api.post("/api/prices/refresh");
                setLoadJob({ id: r.jobId, status: "queued" });
              }}
            >
              {loadJob && (loadJob.status === "queued" || loadJob.status === "running") ? <span className="spinner" /> : null} Load live prices
            </button>
          </div>
        </div>
        <div className="tiny muted mb">
          Live loading: Azure Retail Prices (no sign-in), Google Cloud Billing Catalog (needs <code>GCP_API_KEY</code>), AWS through Infracost's Cloud Pricing API (needs <code>INFRACOST_API_KEY</code>). Items a loader cannot fetch keep the stored price.
        </div>
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Item</th>
              <th>SKU</th>
              <th className="num">Unit price</th>
              <th>Region</th>
              <th>Checked</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const age = daysAgo(p.effectiveDate);
              return (
                <tr key={p.id}>
                  <td>{HOST_NAMES[p.provider as keyof typeof HOST_NAMES] ?? p.provider}</td>
                  <td className="mono small">{p.item}</td>
                  <td className="small">{p.sku}</td>
                  <td className="num">
                    {p.currency === "USD" ? `$${p.unitPrice}` : inr(p.unitPrice)} <span className="tiny muted">/{p.unit}</span>
                  </td>
                  <td className="small">{p.region}</td>
                  <td className="small">
                    {p.effectiveDate} {age != null && age > 30 && <span className="badge warn">{age} days old</span>}
                  </td>
                  <td className="tiny muted">
                    {/APPROX/.test(p.source ?? "") ? <span className="badge warn">approximate</span> : null} {p.source}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid g2" style={{ alignItems: "start", marginTop: 16 }}>
        <div className="card">
          <h2>Host features</h2>
          <div className="small muted mb">Used by the gate (must-haves) and the features score (nice-to-haves). Change a value to mark it checked today.</div>
          <table>
            <thead>
              <tr>
                <th>Feature</th>
                {hosts.map((h) => (
                  <th key={h}>{HOST_NAMES[h as keyof typeof HOST_NAMES]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {featureKeys.map((k) => (
                <tr key={k}>
                  <td className="small">
                    <b>{meta?.featureLabels?.[k] ?? k}</b>
                  </td>
                  {hosts.map((h) => {
                    const f = features.find((x) => x.host === h && x.feature === k);
                    if (!f) return <td key={h}>—</td>;
                    return (
                      <td key={h} title={`${f.note ?? ""} (checked ${f.checkedAt})`}>
                        <select
                          value={f.value}
                          onChange={async (e) => {
                            setFeatures(await api.put("/api/host-features", { ...f, value: e.target.value }));
                          }}
                          style={{ color: f.value === "yes" ? "var(--ok)" : f.value === "no" ? "var(--bad)" : "var(--orange)", fontWeight: 700 }}
                        >
                          <option value="yes">yes</option>
                          <option value="partial">partial</option>
                          <option value="no">no</option>
                        </select>
                        <div className="tiny muted">{f.note}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="tiny muted mt">Company hosting features come from the Company hosting form.</div>
        </div>

        {self && (
          <div className="card">
            <h2>Self-hosting inputs</h2>
            <div className="small muted mb">Placeholders from the build guide. Admin time is often the largest line, and people often leave it out.</div>
            <div className="grid g2" style={{ gap: 10 }}>
              {SELF_FIELDS.map(([k, label]) => (
                <label key={k} className="field">
                  {label}
                  <input type="number" value={self[k]} onChange={(e) => setSelf({ ...self, [k]: Number(e.target.value) })} />
                </label>
              ))}
            </div>
            <button
              className="btn primary mt"
              onClick={async () => {
                setSelf(await api.put("/api/self-hosted", self));
                toast("Self-hosting inputs saved");
              }}
            >
              Save self-hosting inputs
            </button>
          </div>
        )}
      </div>
    </>
  );
}
