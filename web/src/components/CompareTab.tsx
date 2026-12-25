import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type EstimateResult, type HostId, type HostResult } from "../api";
import { useApp } from "../App";
import { HOST_COLORS, HOST_NAMES, daysAgo, inr, inrK, inrL, num } from "../format";
import type { ProjectData } from "../pages/Project";

const toSlider = (mau: number) => Math.log10(Math.max(100, mau));
const fromSlider = (v: number) => {
  const raw = Math.pow(10, v);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)) - 1);
  return Math.round(raw / mag) * mag;
};

function WhatIf({ projectId, weights, scenario }: { projectId: number; weights: any; scenario: string }) {
  const [mau, setMau] = useState(1000);
  const [res, setRes] = useState<EstimateResult | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      api
        .post(`/api/projects/${projectId}/estimate/preview`, { growth: { stages: [{ key: "now", label: "Now", month: 0, mau }] }, weights, scenario: "expected" })
        .then(setRes)
        .catch(() => undefined);
    }, 60);
    return () => clearTimeout(t);
  }, [mau, projectId, JSON.stringify(weights), scenario]);
  const hosts = (res?.hosts ?? []).filter((h) => h.priced).sort((a, b) => a.stages.now.monthlyInr - b.stages.now.monthlyInr);
  const max = Math.max(1, ...hosts.map((h) => h.stages.now.monthlyInr));
  const cheapest = res?.cheapestByStage.now;
  const cheapestAny = res?.cheapestAnyByStage.now;
  return (
    <div className="card">
      <div className="row between">
        <div>
          <h2 style={{ margin: 0 }}>Drag users and watch the cheapest host change</h2>
          <div className="small muted">Monthly cost at a given number of monthly users, same needs and prices.</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div className="tiny muted">Cheapest host that qualifies</div>
          <div style={{ fontWeight: 800, fontSize: 20, color: cheapest ? HOST_COLORS[cheapest] : undefined }}>{cheapest ? HOST_NAMES[cheapest] : "—"}</div>
        </div>
      </div>
      <div className="row mt">
        <b style={{ width: 150 }}>{num(mau)} users</b>
        <input type="range" min={3} max={5.3} step={0.005} value={toSlider(mau)} style={{ flex: 1 }} onChange={(e) => setMau(fromSlider(Number(e.target.value)))} />
      </div>
      <div className="mt">
        {hosts.map((h) => (
          <div key={h.host} className={`hostbar ${h.eligible ? "" : "excluded"}`} title={h.eligible ? "" : h.excludedReasons.join("; ")}>
            <div className="small">
              <b>{HOST_NAMES[h.host]}</b>
              {!h.eligible && <div className="tiny" style={{ color: "var(--bad)" }}>misses a must-have</div>}
            </div>
            <div className="track">
              <div className="fill" style={{ width: `${(100 * h.stages.now.monthlyInr) / max}%`, background: HOST_COLORS[h.host] }} />
            </div>
            <div className="right small">
              <b>{inrK(h.stages.now.monthlyInr)}</b>/mo
            </div>
          </div>
        ))}
      </div>
      {cheapestAny && cheapestAny !== cheapest && (
        <div className="tiny muted mt">
          {HOST_NAMES[cheapestAny]} would be cheapest but misses a must-have ({res?.hosts.find((h) => h.host === cheapestAny)?.excludedReasons[0]}).
        </div>
      )}
      <div className="tiny muted">App servers at this size: {res?.stages[0]?.load.appServers ?? "—"} · peak {num(res?.stages[0]?.load.peakRps ?? 0, 1)} req/s</div>
    </div>
  );
}

function CostLines({ h, stageKey, fx }: { h: HostResult; stageKey: string; fx?: number }) {
  const s = h.stages[stageKey];
  if (!s) return null;
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>Line</th>
            <th className="num">Quantity</th>
            <th className="num">Unit price</th>
            <th>Price date</th>
            <th>Source</th>
            <th className="num">₹ a month</th>
          </tr>
        </thead>
        <tbody>
          {s.lines.map((l, i) => {
            const age = daysAgo(l.priceDate);
            return (
              <tr key={i}>
                <td>
                  {l.label}
                  {l.note && <div className="tiny muted">{l.note}</div>}
                </td>
                <td className="num">
                  {num(l.quantity, 2)} <span className="tiny muted">{l.unit}</span>
                </td>
                <td className="num">{l.currency === "USD" ? `$${l.unitPrice}` : inr(l.unitPrice, l.unitPrice < 10 ? 2 : 0)}</td>
                <td>
                  {l.priceDate ?? "—"} {age != null && age > 30 && <span className="badge warn">old</span>}
                </td>
                <td className="tiny muted">{l.source}</td>
                <td className="num">{inr(l.monthlyInr)}</td>
              </tr>
            );
          })}
          <tr>
            <td colSpan={5}>
              <b>Total</b> {fx && s.lines.some((l) => l.currency === "USD") && <span className="tiny muted">(USD × ₹{fx} per dollar, before GST)</span>}
            </td>
            <td className="num">
              <b>{inr(s.monthlyInr)}</b>
            </td>
          </tr>
        </tbody>
      </table>
      {s.notes.length > 0 && (
        <ul className="small muted" style={{ marginBottom: 0 }}>
          {s.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function CompareTab({ data, est, goNeeds }: { data: ProjectData; est: any; goNeeds: () => void }) {
  const { toast } = useApp();
  const [weights, setWeights] = useState(data.growth.weights);
  const [preview, setPreview] = useState<EstimateResult | null>(null);
  const [lineHost, setLineHost] = useState<HostId>("gcp");
  const [lineStage, setLineStage] = useState("launch");
  const [fx, setFx] = useState<number | undefined>();

  useEffect(() => {
    api.get("/api/prices").then((p) => setFx(p.fx?.inrPerUsd));
  }, []);
  useEffect(() => setWeights(data.growth.weights), [JSON.stringify(data.growth.weights)]);
  const weightsChanged = JSON.stringify(weights) !== JSON.stringify(data.growth.weights);
  useEffect(() => {
    if (!weightsChanged) return setPreview(null);
    const t = setTimeout(() => api.post(`/api/projects/${data.project.id}/estimate/preview`, { weights }).then(setPreview), 120);
    return () => clearTimeout(t);
  }, [JSON.stringify(weights)]);

  const r: EstimateResult | undefined = preview ?? est?.result;
  const chartData = useMemo(() => {
    if (!r) return [];
    return r.stages.map((s) => {
      const row: any = { stage: s.label };
      for (const h of r.hosts) if (h.priced) row[h.host] = Math.round(h.stages[s.key].monthlyInr / 100) / 10;
      return row;
    });
  }, [r]);
  const curve = useMemo(() => {
    if (!r) return [];
    return Array.from({ length: 13 }, (_, m) => {
      const row: any = { month: m === 0 ? "Launch" : `M${m}` };
      for (const h of r.hosts) if (h.priced) row[h.host] = Math.round(h.monthly[m].inr / 100) / 10;
      return row;
    });
  }, [r]);

  if (!est) return <div className="empty"><span className="spinner" /></div>;
  if (!est.approved)
    return (
      <div className="card empty">
        <h2>Nothing is priced until the needs list is approved</h2>
        <p>Review what the scanner and document reader found, fix anything wrong, then approve.</p>
        <button className="btn primary" onClick={goNeeds}>
          Go to needs
        </button>
      </div>
    );
  if (!r) return null;

  const priced = r.hosts.filter((h) => h.priced);
  const rec = r.hosts.find((h) => h.host === r.recommendation);
  const ranked = [...r.hosts].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const mustNeeds = [...new Map(r.hosts.flatMap((h) => h.gate).map((g) => [g.feature, g])).values()];
  const wsum = weights.cost + weights.features + weights.effort || 1;
  const lastStage = r.stages[r.stages.length - 1];

  return (
    <>
      {r.warnings.length > 0 && (
        <div className="notice mb">
          {r.warnings.map((w, i) => (
            <div key={i}>⚠ {w}</div>
          ))}
        </div>
      )}
      {est.unapprovedCount > 0 && <div className="notice info mb">{est.unapprovedCount} need(s) are not approved yet and are left out of these numbers.</div>}

      <div className="hero">
        <div>
          <div className="label">Recommended host</div>
          <h2>{rec ? rec.name : "No host qualifies"}</h2>
          {rec?.scores && (
            <div className="row mt" style={{ gap: 22 }}>
              <div>
                <div className="label">Score</div>
                <div className="big">{rec.scores.total.toFixed(0)}</div>
              </div>
              <div>
                <div className="label">First 12 months</div>
                <div className="big">{inrL(rec.total12mInr)}</div>
              </div>
              <div>
                <div className="label">{lastStage.label} per month</div>
                <div className="big">{inrK(rec.stages[lastStage.key].monthlyInr)}</div>
              </div>
            </div>
          )}
          {!rec && <div className="mt">Every host misses a must-have or has no rates. Check the gate below.</div>}
          <div className="small mt" style={{ color: "#a9c9c2" }}>
            Per month before GST, on-demand Mumbai-area prices dated {r.priceDates.oldest === r.priceDates.newest ? r.priceDates.newest : `${r.priceDates.oldest} to ${r.priceDates.newest}`}. Scenario: {r.scenario}.
          </div>
        </div>
        <div>
          <div className="label mb">Cheapest host at each stage</div>
          <div className="stagechips">
            {r.stages.map((s) => {
              const c = r.cheapestByStage[s.key];
              const any = r.cheapestAnyByStage[s.key];
              const h = r.hosts.find((x) => x.host === c);
              return (
                <div key={s.key} className="stagechip">
                  <div className="k">
                    {s.label} · {num(s.mau)} users
                  </div>
                  <div className="v">{c ? HOST_NAMES[c] : "—"}</div>
                  <div className="k">{h ? inrK(h.stages[s.key].monthlyInr) + " a month" : ""}</div>
                  {any && any !== c && <div className="k" style={{ color: "#ffb38a" }}>{HOST_NAMES[any]} is cheaper but misses a must-have</div>}
                </div>
              );
            })}
          </div>
          {new Set(Object.values(r.cheapestAnyByStage)).size > 1 && (
            <div className="small mt" style={{ color: "#ffd98a" }}>
              The cheapest host changes as the app grows. A single estimate at launch would hide this switch.
            </div>
          )}
        </div>
      </div>

      <div className="grid g2 mt">
        <div className="card">
          <h3>Estimated cost per month, ₹ thousand</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={chartData} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3ebe8" />
              <XAxis dataKey="stage" />
              <YAxis width={44} />
              <Tooltip formatter={(v: any, k: any) => [`₹${v}k`, HOST_NAMES[k as HostId]]} />
              <Legend formatter={(k: any) => HOST_NAMES[k as HostId]} />
              {priced.map((h) => (
                <Bar key={h.host} dataKey={h.host} fill={HOST_COLORS[h.host]} radius={[3, 3, 0, 0]} label={{ position: "top", fontSize: 11, fill: "#38504c" }} opacity={h.eligible ? 1 : 0.45} />
              ))}
            </BarChart>
          </ResponsiveContainer>
          <div className="tiny muted">Faded bars miss a must-have. Company hosting appears once the company form has rates.</div>
        </div>
        <div className="card">
          <h3>Month by month, first year (₹ thousand)</h3>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={curve} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3ebe8" />
              <XAxis dataKey="month" interval={1} />
              <YAxis width={44} />
              <Tooltip formatter={(v: any, k: any) => [`₹${v}k`, HOST_NAMES[k as HostId]]} />
              <Legend formatter={(k: any) => HOST_NAMES[k as HostId]} />
              {priced.map((h) => (
                <Line key={h.host} type="monotone" dataKey={h.host} stroke={HOST_COLORS[h.host]} strokeWidth={2.5} dot={false} strokeDasharray={h.eligible ? undefined : "5 4"} />
              ))}
            </LineChart>
          </ResponsiveContainer>
          <div className="tiny muted">Users are interpolated between the stages you entered. Steps are where a server is added.</div>
        </div>
      </div>

      <WhatIf projectId={data.project.id} weights={weights} scenario={r.scenario} />

      <div className="card">
        <div className="row between">
          <h2 style={{ margin: 0 }}>Ranking</h2>
          {weightsChanged && (
            <div className="row">
              <span className="badge warn">Weights changed (not saved)</span>
              <button className="btn sm" onClick={() => setWeights(data.growth.weights)}>
                Reset
              </button>
              <button
                className="btn sm primary"
                onClick={async () => {
                  await api.put(`/api/projects/${data.project.id}/growth`, { weights });
                  toast("Weights saved");
                }}
              >
                Save weights
              </button>
            </div>
          )}
        </div>
        <div className="weights mt">
          {(["cost", "features", "effort"] as const).map((k) => (
            <label key={k} className="field">
              {k === "cost" ? "Cost over 12 months" : k === "features" ? "Nice-to-have features" : "Effort to run"}: {Math.round((100 * weights[k]) / wsum)}%
              <input type="range" min={0} max={100} value={weights[k]} onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} />
            </label>
          ))}
        </div>
        <div className="wbar">
          <div style={{ width: `${(100 * weights.cost) / wsum}%`, background: "var(--deep)" }}>Cost</div>
          <div style={{ width: `${(100 * weights.features) / wsum}%`, background: "var(--teal)" }}>Features</div>
          <div style={{ width: `${(100 * weights.effort) / wsum}%`, background: "var(--muted)" }}>Effort</div>
        </div>
        <table className="mt">
          <thead>
            <tr>
              <th>#</th>
              <th>Host</th>
              <th className="num">Score</th>
              <th className="num">Cost · Features · Effort</th>
              <th className="num">First 12 months</th>
              <th className="num">{lastStage.label}: low – high traffic</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((h) => (
              <tr key={h.host} className={h.rank ? "" : "dim"}>
                <td>{h.rank ?? "—"}</td>
                <td>
                  <span className="swatch" style={{ background: HOST_COLORS[h.host] }} /> <b>{h.name}</b>
                </td>
                <td className="num">
                  <b>{h.scores ? h.scores.total.toFixed(0) : "—"}</b>
                </td>
                <td className="num small">{h.scores ? `${h.scores.cost.toFixed(0)} · ${h.scores.features.toFixed(0)} · ${h.scores.effort.toFixed(0)}` : "—"}</td>
                <td className="num">{h.priced ? inrL(h.total12mInr) : "—"}</td>
                <td className="num small">{h.priced ? `${inrK(h.scenarioMonth12.low)} – ${inrK(h.scenarioMonth12.high)}` : "—"}</td>
                <td className="small">
                  {h.excludedReasons.map((x, i) => (
                    <div key={i} style={{ color: "var(--bad)" }}>
                      ✕ {x}
                    </div>
                  ))}
                  {h.flags.map((x, i) => (
                    <div key={i} style={{ color: "var(--warn)" }}>
                      ! {x}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Gate: must-haves decide who qualifies</h2>
        {mustNeeds.length === 0 ? (
          <div className="muted small">No must-have needs that depend on the host. Mark a need as must-have to gate hosts on it.</div>
        ) : (
          <table className="gate">
            <thead>
              <tr>
                <th>Must-have</th>
                {r.hosts.map((h) => (
                  <th key={h.host}>{h.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {mustNeeds.map((g) => (
                <tr key={g.feature}>
                  <td>
                    <b>{g.label}</b>
                  </td>
                  {r.hosts.map((h) => {
                    const c = h.gate.find((x) => x.feature === g.feature);
                    return (
                      <td key={h.host} className={c?.value}>
                        {c?.value === "yes" ? "✓ " : c?.value === "no" ? "✕ " : c?.value === "partial" ? "~ " : ""}
                        {c?.note ?? c?.value}
                        {c?.stale && <span className="badge warn">checked {c.checkedAt}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="tiny muted mt">✓ provides it · ~ qualifies with extra work (flagged) · ✕ removed. Edit host features on the Prices & features page.</div>
      </div>

      <div className="card">
        <div className="row between mb">
          <h2 style={{ margin: 0 }}>Every number explained</h2>
          <div className="row">
            <select value={lineHost} onChange={(e) => setLineHost(e.target.value as HostId)}>
              {r.hosts.map((h) => (
                <option key={h.host} value={h.host}>
                  {h.name}
                </option>
              ))}
            </select>
            <div className="seg">
              {r.stages.map((s) => (
                <button key={s.key} className={lineStage === s.key ? "active" : ""} onClick={() => setLineStage(s.key)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {r.hosts.find((h) => h.host === lineHost) && <CostLines h={r.hosts.find((h) => h.host === lineHost)!} stageKey={lineStage} fx={fx} />}
      </div>
    </>
  );
}
