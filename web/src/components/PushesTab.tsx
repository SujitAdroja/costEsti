import { useState } from "react";
import { api, type HostId } from "../api";
import { useApp } from "../App";
import { HOST_NAMES, inrK, signedInr } from "../format";
import type { ProjectData } from "../pages/Project";

const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "waiting for approval", cls: "orange" },
  approved: { label: "approved", cls: "ok" },
  rejected: { label: "rejected", cls: "bad" },
  skipped: { label: "skipped", cls: "outline" },
  no_change: { label: "no change in needs", cls: "outline" },
  superseded: { label: "superseded", cls: "outline" },
  current: { label: "estimate saved", cls: "outline" },
};

function PendingCard({ h, projectId, refresh }: { h: any; projectId: number; refresh: () => void }) {
  const { toast } = useApp();
  const d = h.diff;
  const host: HostId = d.topHost;
  const delta = d.topHostDelta;
  const stageLabel = d.topHostStage === "launch" ? "at launch" : d.topHostStage;
  const cmp = d.comparison;
  const recChanged = cmp.recommendationChanged;
  const cheapestChanged = Object.keys(cmp.cheapestAfter).filter((k) => cmp.cheapestAfter[k] !== cmp.cheapestBefore[k]);
  const act = async (a: "approve" | "reject") => {
    await api.post(`/api/projects/${projectId}/pushes/${h.id}/${a}`);
    toast(a === "approve" ? "Change approved. The estimate now includes it." : "Change rejected.");
    refresh();
  };
  return (
    <div className="grid g2">
      <div className="pushcard">
        <div className="k">What the team sees · commit {h.commit_sha?.slice(0, 7)}</div>
        <h3>{d.headline}</h3>
        <div className={`delta ${delta < 0 ? "neg" : ""}`}>{signedInr(delta)}</div>
        <div>
          a month on {HOST_NAMES[host]}, the top host {stageLabel}
        </div>
        <div className="facts">
          {d.added.map((n: any, i: number) => (
            <div key={i}>
              Reason: {n.type === "worker" ? "one extra 2 vCPU worker server" : `new need: ${n.label ?? n.type}`}
              <br />
              Found in: <span className="mono">{n.evidence}</span>
            </div>
          ))}
          {d.removed.map((n: any, i: number) => (
            <div key={i}>
              Removed: {n.label ?? n.type} (was <span className="mono">{n.evidence}</span>)
            </div>
          ))}
          <div>Best host: {recChanged ? `changes from ${HOST_NAMES[cmp.recommendationBefore as HostId] ?? "none"} to ${HOST_NAMES[cmp.recommendationAfter as HostId] ?? "none"}` : "unchanged"}</div>
          {cheapestChanged.length > 0 && (
            <div>
              Cheapest host changes at: {cheapestChanged.map((k) => `${k} (${HOST_NAMES[cmp.cheapestBefore[k] as HostId]} → ${HOST_NAMES[cmp.cheapestAfter[k] as HostId]})`).join(", ")}
            </div>
          )}
          <div>Counts once the team approves it</div>
        </div>
        <div className="row mt">
          <button className="btn accent" onClick={() => act("approve")}>
            Approve change
          </button>
          <button className="btn" onClick={() => act("reject")}>
            Reject
          </button>
        </div>
      </div>
      <div className="card">
        <h3>Cost change on every host</h3>
        <table>
          <thead>
            <tr>
              <th>Host</th>
              {Object.keys(cmp.byHost[host] ?? {}).map((s) => (
                <th key={s} className="num">
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(cmp.byHost).map(([hh, stages]: any) => (
              <tr key={hh}>
                <td>{HOST_NAMES[hh as HostId]}</td>
                {Object.entries(stages).map(([s, v]: any) => (
                  <td key={s} className="num small">
                    {Number.isFinite(v.delta) ? (
                      <>
                        <b>{signedInr(v.delta)}</b>
                        <div className="tiny muted">
                          {inrK(v.before)} → {inrK(v.after)}
                        </div>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="tiny muted mt">
          Changed files: <span className="mono">{(d.relevantFiles ?? []).join(", ")}</span>
          <br />
          Push to new estimate: {d.secondsToEstimate?.toFixed(1)} s (worker time){d.replay ? " · simulated push" : ""}
        </div>
      </div>
    </div>
  );
}

export default function PushesTab({ data, history, refresh, est }: { data: ProjectData; history: any[]; refresh: () => void; est: any }) {
  const { meta, toast } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const pending = history.find((h) => h.status === "pending");
  const p = data.project;
  const isGithub = !!p.repo_url && /^https?:\/\//.test(p.repo_url);
  const hookUrl = `${location.origin.replace(":5173", ":3001")}${meta?.webhookPath ?? "/webhooks/github"}`;

  const simulate = async (variant: string) => {
    setBusy(variant);
    try {
      const r = await api.post(`/api/projects/${p.id}/demo-push`, { variant });
      toast(`Committed ${r.commit.slice(0, 7)} "${r.message}" and sent the push event`);
      setTimeout(refresh, 400);
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {!est?.approved && <div className="notice mb">Approve the needs list first, so a push has an approved list to compare against.</div>}
      {pending ? (
        <PendingCard h={pending} projectId={p.id} refresh={refresh} />
      ) : (
        <div className="card">
          <h2>Each push re-prices the app in the background</h2>
          <div className="small muted">
            GitHub sends a push event → the API checks the signature and replies at once → the worker scans the commit (skipped if no dependency or config file changed) → the engine compares the new needs with the last approved list → this screen shows the cost change.
          </div>
        </div>
      )}

      <div className="grid g2 mt">
        {data.canSimulatePush && (
          <div className="card">
            <h3>Simulate a push</h3>
            <div className="small muted mb">Commits a change to this project's local git copy and sends a signed GitHub-style push event through the real webhook.</div>
            <div className="grid" style={{ gap: 8 }}>
              {Object.entries(meta?.demoVariants ?? {}).map(([k, label]: any) => (
                <button key={k} className={`btn ${k === "add-bullmq" ? "accent" : ""}`} disabled={!!busy} onClick={() => simulate(k)} style={{ textAlign: "left" }}>
                  {busy === k ? <span className="spinner" /> : "⤴"} {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="card">
          <h3>Connect a GitHub repository</h3>
          <ol className="small" style={{ paddingLeft: 18, lineHeight: 1.8, margin: 0 }}>
            <li>
              Repo → Settings → Webhooks → Add webhook
            </li>
            <li>
              Payload URL: <code>{hookUrl}</code>
              <div className="tiny muted">Must be reachable from GitHub. Locally, use a tunnel such as <code>ngrok http 3001</code> or <code>cloudflared</code>.</div>
            </li>
            <li>
              Content type: <code>application/json</code>
            </li>
            <li>
              Secret: the value of <code>GITHUB_WEBHOOK_SECRET</code> in <code>.env</code>
            </li>
            <li>Events: just the push event</li>
          </ol>
          {!isGithub && <div className="tiny muted mt">This project is a local copy; its repo id is <code>{p.repo_url}</code>.</div>}
        </div>
      </div>

      <div className="card">
        <h3>History</h3>
        {history.length === 0 ? (
          <div className="muted small">No estimates yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Trigger</th>
                <th>Commit</th>
                <th>What happened</th>
                <th>Best host</th>
                <th>Prices dated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="small">{new Date(h.created_at).toLocaleString()}</td>
                  <td className="small">{h.trigger}</td>
                  <td className="mono small">{h.commit_sha?.slice(0, 7) ?? "—"}</td>
                  <td className="small">
                    {h.message}
                    {h.diff?.topHostDelta != null && h.status !== "skipped" && (
                      <div className="tiny muted">
                        {signedInr(h.diff.topHostDelta)} a month on {HOST_NAMES[h.diff.topHost as HostId]}
                      </div>
                    )}
                  </td>
                  <td className="small">{h.recommendation ? HOST_NAMES[h.recommendation as HostId] : "—"}</td>
                  <td className="small">{h.price_date ?? "—"}</td>
                  <td>
                    <span className={`badge ${STATUS[h.status]?.cls ?? "outline"}`}>{STATUS[h.status]?.label ?? h.status}</span>{" "}
                    <a className="tiny" href={`/api/estimates/${h.id}`} target="_blank" rel="noreferrer" title="Exact inputs, prices and results saved with this estimate">
                      inputs
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="tiny muted mt">Every estimate is saved with the exact needs, growth, prices and settings it used, so any number can be explained later.</div>
      </div>
    </>
  );
}
