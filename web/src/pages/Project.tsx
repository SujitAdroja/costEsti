import { useCallback, useEffect, useRef, useState } from "react";
import { api, type EstimateResult, type Growth, type Need, type Project } from "../api";
import { useApp } from "../App";
import CompareTab from "../components/CompareTab";
import GrowthTab from "../components/GrowthTab";
import NeedsTab from "../components/NeedsTab";
import PushesTab from "../components/PushesTab";

export interface ProjectData {
  project: Project;
  needs: Need[];
  growth: Growth;
  documents: any[];
  canSimulatePush: boolean;
}

export default function ProjectPage({ id, tab }: { id: number; tab?: string }) {
  const { go, toast } = useApp();
  const [data, setData] = useState<ProjectData | null>(null);
  const [est, setEst] = useState<{ approved: boolean; unapprovedCount: number; result: EstimateResult } | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const lastSig = useRef("");
  const active = tab ?? "needs";

  const refresh = useCallback(async () => {
    try {
      const [d, h, j] = await Promise.all([api.get<ProjectData>(`/api/projects/${id}`), api.get(`/api/projects/${id}/history`), api.get(`/api/jobs`)]);
      setData(d);
      setHistory(h);
      setJobs(j.filter((x: any) => x.payload?.projectId === id || x.type === "prices"));
      // Re-fetch the estimate only when something it depends on changed.
      const sig = JSON.stringify([d.needs.map((n) => [n.id, n.approved, n.pending, n.mustHave, n.status, n.type]), h[0]?.id, d.growth]);
      if (sig !== lastSig.current) {
        lastSig.current = sig;
        setEst(await api.get(`/api/projects/${id}/estimate`));
      }
    } catch (e: any) {
      toast(e.message, true);
    }
  }, [id]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [refresh]);

  if (!data) return <div className="empty"><span className="spinner" /></div>;
  const p = data.project;
  const running = jobs.filter((j) => (j.status === "queued" || j.status === "running") && j.payload?.projectId === id);
  const pendingPush = history.find((h) => h.status === "pending");
  const unapproved = data.needs.filter((n) => !n.approved && !n.pending).length;
  const setTab = (t: string) => go({ page: "project", id, tab: t });

  const tabs = [
    { key: "needs", n: 1, label: "Needs", badge: unapproved ? `${unapproved} to approve` : null },
    { key: "growth", n: 2, label: "Growth" },
    { key: "compare", n: 3, label: "Compare hosts" },
    { key: "pushes", n: 4, label: "Pushes", badge: pendingPush ? "1 change waiting" : null },
  ];

  return (
    <>
      <div className="row between">
        <div>
          <div className="tiny muted">
            <a href="#/projects">Projects</a> /
          </div>
          <h1 style={{ marginBottom: 4 }}>{p.name}</h1>
          <div className="small muted">
            <span className="mono">{p.repo_url?.startsWith("local://") ? `${p.workdir} (local git copy)` : p.repo_url ?? p.local_path}</span> · branch {p.branch}
            {p.last_commit && <> · commit <span className="mono">{p.last_commit.slice(0, 7)}</span></>}
          </div>
        </div>
        <div className="row">
          {running.length > 0 && (
            <span className="badge warn">
              <span className="spinner" /> {running.map((j) => j.type).join(", ")} running
            </span>
          )}
          <span className={`badge ${p.scan_status === "ready" ? "ok" : p.scan_status === "error" ? "bad" : "warn"}`}>scan: {p.scan_status}</span>
          <button
            className="btn sm"
            onClick={async () => {
              await api.post(`/api/projects/${id}/scan`);
              toast("Re-scan queued");
              refresh();
            }}
          >
            Re-scan
          </button>
          <button
            className="btn sm danger"
            onClick={async () => {
              if (!confirm(`Delete project "${p.name}"?`)) return;
              await api.del(`/api/projects/${id}`);
              go({ page: "projects" });
            }}
          >
            Delete
          </button>
        </div>
      </div>
      {p.scan_error && <div className="notice bad mt">Scan failed: {p.scan_error}</div>}

      <div className="tabs">
        {tabs.map((t) => (
          <button key={t.key} className={active === t.key ? "active" : ""} onClick={() => setTab(t.key)}>
            <span className="step">{t.n}</span> {t.label} {t.badge && <span className="badge orange">{t.badge}</span>}
          </button>
        ))}
      </div>

      {active === "needs" && <NeedsTab data={data} refresh={refresh} onApproved={() => setTab("compare")} />}
      {active === "growth" && <GrowthTab data={data} refresh={refresh} />}
      {active === "compare" && <CompareTab data={data} est={est} goNeeds={() => setTab("needs")} />}
      {active === "pushes" && <PushesTab data={data} history={history} refresh={refresh} est={est} />}
    </>
  );
}
