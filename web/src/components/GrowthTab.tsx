import { useEffect, useRef, useState } from "react";
import { api, type EstimateResult, type Growth } from "../api";
import { useApp } from "../App";
import { num } from "../format";
import type { ProjectData } from "../pages/Project";

const ASSUMPTION_FIELDS: { key: string; label: string; scale?: number; suffix: string; step: number }[] = [
  { key: "dailyActiveShare", label: "Monthly users active each day", scale: 100, suffix: "%", step: 1 },
  { key: "requestsPerDailyUser", label: "Requests per daily user", suffix: "", step: 1 },
  { key: "kbPerRequest", label: "Data sent per request", suffix: "KB", step: 1 },
  { key: "peakFactor", label: "Peak vs average", suffix: "×", step: 0.5 },
  { key: "mbFilesPerUser", label: "Files per monthly user", suffix: "MB", step: 1 },
  { key: "rpsPerServer", label: "Requests/s one server handles", suffix: "req/s", step: 1 },
  { key: "targetUtilisation", label: "Run servers at", scale: 100, suffix: "%", step: 5 },
];

// Log-scale slider: 100 .. 1,000,000 users.
const toSlider = (mau: number) => Math.log10(Math.max(100, mau));
const fromSlider = (v: number) => {
  const raw = Math.pow(10, v);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)) - 1);
  return Math.round(raw / mag) * mag;
};

export default function GrowthTab({ data, refresh }: { data: ProjectData; refresh: () => void }) {
  const { meta, toast } = useApp();
  const [g, setG] = useState<Growth>(data.growth);
  const [preview, setPreview] = useState<EstimateResult | null>(null);
  const [saved, setSaved] = useState(true);
  const timer = useRef<any>(null);

  useEffect(() => {
    if (saved) setG(data.growth);
  }, [data.growth]);

  useEffect(() => {
    const t = setTimeout(() => {
      api.post(`/api/projects/${data.project.id}/estimate/preview`, { growth: g, scenario: g.scenario }).then(setPreview).catch(() => undefined);
    }, 150);
    return () => clearTimeout(t);
  }, [g]);

  const update = (next: Growth) => {
    setG(next);
    setSaved(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        await api.put(`/api/projects/${data.project.id}/growth`, next);
        setSaved(true);
        refresh();
      } catch (e: any) {
        toast(e.message, true);
      }
    }, 900);
  };

  const presets = meta?.presets ?? {};
  return (
    <div className="grid" style={{ gridTemplateColumns: "1.25fr 1fr", alignItems: "start" }}>
      <div>
        <div className="card">
          <div className="row between">
            <h2 style={{ margin: 0 }}>Expected monthly users</h2>
            <span className={`badge ${saved ? "ok" : "warn"}`}>{saved ? "Saved" : "Saving…"}</span>
          </div>
          <div className="small muted mb">Enter the team's forecast for launch, 6 months and 12 months.</div>
          {g.stages.map((s, i) => (
            <div key={s.key} className="row" style={{ marginBottom: 12 }}>
              <div style={{ width: 90, fontWeight: 700 }}>{s.label}</div>
              <input
                type="range"
                min={2}
                max={6}
                step={0.01}
                value={toSlider(s.mau)}
                style={{ flex: 1 }}
                onChange={(e) => update({ ...g, stages: g.stages.map((x, j) => (j === i ? { ...x, mau: fromSlider(Number(e.target.value)) } : x)) })}
              />
              <input
                type="number"
                value={s.mau}
                style={{ width: 120, textAlign: "right" }}
                onChange={(e) => update({ ...g, stages: g.stages.map((x, j) => (j === i ? { ...x, mau: Number(e.target.value) } : x)) })}
              />
            </div>
          ))}
          <div className="row mt">
            <span className="small muted">Traffic scenario</span>
            <div className="seg">
              {(["low", "expected", "high"] as const).map((sc) => (
                <button key={sc} className={g.scenario === sc ? "active" : ""} onClick={() => update({ ...g, scenario: sc })}>
                  {sc === "low" ? "Low (½×)" : sc === "high" ? "High (2×)" : "Expected"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {preview && (
          <div className="card">
            <h3>Users become load, and load becomes servers</h3>
            <table>
              <thead>
                <tr>
                  <th>Each stage</th>
                  {preview.stages.map((s) => (
                    <th key={s.key} className="num">
                      {s.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  ["Monthly active users", (l: any) => num(l.mau)],
                  ["Daily users", (l: any) => num(l.dailyUsers)],
                  ["Requests per day", (l: any) => num(l.requestsPerDay)],
                  ["Peak requests per second", (l: any) => num(l.peakRps, 1)],
                  ["Files stored", (l: any) => `${num(l.storageGb)} GB`],
                  ["Data sent out per month", (l: any) => `${num(l.egressGb)} GB`],
                  ["App servers (2 vCPU, 8 GB)", (l: any) => <b>{l.appServers}</b>],
                ].map(([label, f]: any) => (
                  <tr key={label}>
                    <td>{label}</td>
                    {preview.stages.map((s) => (
                      <td key={s.key} className="num">
                        {f(s.load)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {g.scenario !== "expected" && <div className="tiny muted mt">Showing the {g.scenario} scenario: users × {g.scenario === "low" ? "0.5" : "2"}.</div>}
          </div>
        )}
      </div>

      <div className="card">
        <h2>Assumptions, all editable</h2>
        <div className="small muted mb">Few people know these values. Start from a preset.</div>
        <div className="row mb">
          {Object.entries(presets).map(([k, p]: any) => (
            <button key={k} className={`btn sm ${g.preset === k ? "primary" : ""}`} title={p.description} onClick={() => update({ ...g, preset: k, assumptions: { ...p.assumptions } })}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="grid" style={{ gap: 10 }}>
          {ASSUMPTION_FIELDS.map((f) => {
            const v = g.assumptions[f.key] ?? 0;
            const shown = f.scale ? Math.round(v * f.scale * 100) / 100 : v;
            return (
              <label key={f.key} className="row between small" style={{ gap: 8 }}>
                <span>{f.label}</span>
                <span className="row" style={{ gap: 6 }}>
                  <input
                    type="number"
                    step={f.step}
                    value={shown}
                    style={{ width: 90, textAlign: "right" }}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      update({ ...g, preset: "custom", assumptions: { ...g.assumptions, [f.key]: f.scale ? n / f.scale : n } });
                    }}
                  />
                  <span className="muted" style={{ width: 44 }}>
                    {f.suffix}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
