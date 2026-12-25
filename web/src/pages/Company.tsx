import { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../App";

const RATE_FIELDS: [string, string][] = [
  ["serverInrMonth", "One VM, 2 vCPU 8 GB (₹ a month)"],
  ["postgresqlInrMonth", "PostgreSQL by platform team (₹ a month)"],
  ["redisInrMonth", "Redis (₹ a month)"],
  ["storageInrPerGbMonth", "File storage (₹ per GB a month)"],
  ["egressInrPerGb", "Data out (₹ per GB)"],
  ["availableServers", "Free capacity (number of 2 vCPU 8 GB VMs)"],
];

export default function CompanyPage() {
  const { toast } = useApp();
  const [c, setC] = useState<any>(null);
  useEffect(() => {
    api.get("/api/company").then(setC);
  }, []);
  if (!c) return <div className="empty"><span className="spinner" /></div>;
  const set = (k: string, v: any) => setC({ ...c, [k]: v });
  const save = async () => {
    try {
      setC(await api.put("/api/company", c));
      toast("Company hosting saved. Rankings now include it.");
    } catch (e: any) {
      toast(e.message, true);
    }
  };
  const ratesMissing = c.serverInrMonth == null;

  return (
    <>
      <h1>Company hosting</h1>
      <div className="muted mb">Admin form. No company figures are assumed: until rates are entered, company hosting is shown as “no rates yet” and left out of the ranking.</div>
      {ratesMissing && <div className="notice mb">No VM rate yet, so company hosting is not ranked.</div>}
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="card">
          <h2>Internal charges</h2>
          <div className="grid" style={{ gap: 12 }}>
            {RATE_FIELDS.map(([k, label]) => (
              <label key={k} className="field">
                {label}
                <input type="number" value={c[k] ?? ""} placeholder="not known yet" onChange={(e) => set(k, e.target.value === "" ? null : Number(e.target.value))} />
              </label>
            ))}
          </div>
          <h3 className="mt">Negotiated public cloud discounts (%)</h3>
          <div className="grid g3">
            {(["aws", "azure", "gcp"] as const).map((h) => (
              <label key={h} className="field">
                {h === "gcp" ? "Google Cloud" : h.toUpperCase()}
                <input
                  type="number"
                  min={0}
                  max={90}
                  value={c.cloudDiscounts?.[h] ?? ""}
                  onChange={(e) => set("cloudDiscounts", { ...c.cloudDiscounts, [h]: e.target.value === "" ? undefined : Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
          <div className="tiny muted mt">Discounts are applied as a separate line on that cloud's estimate.</div>
        </div>
        <div className="card">
          <h2>What the company covers</h2>
          {[
            ["enabled", "Show company hosting as an option"],
            ["coversIndiaRegion", "Data centre is in India"],
            ["managedPostgres", "Platform team runs PostgreSQL for us"],
            ["hasFailover", "Failover / high availability"],
            ["hasBackups", "Automatic backups"],
          ].map(([k, label]) => (
            <label key={k} className="row small" style={{ padding: "4px 0" }}>
              <input type="checkbox" checked={!!c[k]} onChange={(e) => set(k, e.target.checked)} /> {label}
            </label>
          ))}
          <label className="field mt">
            Banned services or hosts (comma separated, e.g. aws, azure)
            <input value={(c.bannedServices ?? []).join(", ")} onChange={(e) => set("bannedServices", e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
          </label>
          <label className="field mt">
            Approved services (comma separated, for reference)
            <input value={(c.approvedServices ?? []).join(", ")} onChange={(e) => set("approvedServices", e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
          </label>
          <label className="field mt">
            Rates kept current by
            <input value={c.ratesUpdatedBy ?? ""} onChange={(e) => set("ratesUpdatedBy", e.target.value)} placeholder="Name or team" />
          </label>
          <div className="tiny muted mt">Last updated: {c.ratesUpdatedAt ?? "never"}</div>
        </div>
      </div>
      <div className="row mt">
        <button className="btn primary" onClick={save}>
          Save company hosting
        </button>
      </div>
    </>
  );
}
