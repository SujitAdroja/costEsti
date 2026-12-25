import { useEffect, useState } from "react";
import { api, type Project } from "../api";
import { useApp } from "../App";

export default function ProjectsPage() {
  const { go, toast } = useApp();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [mode, setMode] = useState<"demo" | "github" | "folder">("demo");
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [folder, setFolder] = useState("");
  const [copy, setCopy] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = () => api.get<Project[]>("/api/projects").then(setProjects);
  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    setBusy(true);
    try {
      const body = mode === "demo" ? { demo: true } : mode === "github" ? { repoUrl, branch } : { localPath: folder, copy };
      const r = await api.post("/api/projects", body);
      go({ page: "project", id: r.project.id });
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="row between mb">
        <div>
          <h1>Which host should we use, today and a year from now?</h1>
          <div className="muted">Read the code and the requirement document, forecast users, compare AWS, Azure, Google Cloud, company hosting and self-hosting, and re-check on every push.</div>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h2>New project</h2>
          <div className="seg mb">
            <button className={mode === "demo" ? "active" : ""} onClick={() => setMode("demo")}>Demo app</button>
            <button className={mode === "github" ? "active" : ""} onClick={() => setMode("github")}>GitHub repo</button>
            <button className={mode === "folder" ? "active" : ""} onClick={() => setMode("folder")}>Local folder</button>
          </div>
          {mode === "demo" && (
            <p className="muted small">
              ShopNest: a Node + React marketplace with PostgreSQL, Redis, S3 uploads, Socket.IO and Stripe, and <b>no Terraform</b>. Comes with a two-page requirement
              document (<code>demo/requirements.md</code>) and simulated pushes.
            </p>
          )}
          {mode === "github" && (
            <div className="grid" style={{ gridTemplateColumns: "1fr 140px" }}>
              <label className="field">
                Repository URL
                <input placeholder="https://github.com/org/repo" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} />
              </label>
              <label className="field">
                Branch
                <input value={branch} onChange={(e) => setBranch(e.target.value)} />
              </label>
              <div className="tiny muted" style={{ gridColumn: "1 / -1" }}>
                Public repos work as is. For private repos set <code>GITHUB_TOKEN</code> in <code>.env</code>. Pushes arrive through the webhook on the Pushes tab.
              </div>
            </div>
          )}
          {mode === "folder" && (
            <div className="grid">
              <label className="field">
                Folder on the server machine
                <input placeholder="/home/me/code/my-app" value={folder} onChange={(e) => setFolder(e.target.value)} />
              </label>
              <label className="row small">
                <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> Work on a copy, so pushes can be simulated
              </label>
            </div>
          )}
          <div className="row mt">
            <button className="btn primary" disabled={busy || (mode === "github" && !repoUrl) || (mode === "folder" && !folder)} onClick={create}>
              {busy ? <span className="spinner" /> : null} Create and scan
            </button>
          </div>
        </div>

        <div className="card">
          <h2>How it works</h2>
          <ol className="small" style={{ paddingLeft: 18, margin: 0, lineHeight: 1.8 }}>
            <li><b>Read</b>: the scanner reads the repo; the document reader reads the requirement document.</li>
            <li><b>Profile</b>: one list of needs, each with the file or paragraph that shows it. You edit and approve it.</li>
            <li><b>Size</b>: users become requests, servers, storage and data transfer.</li>
            <li><b>Price</b>: plain code multiplies by stored official prices. AI never writes a price.</li>
            <li><b>Rank</b>: hosts that miss a must-have drop out; the rest are scored on cost, features and effort.</li>
          </ol>
        </div>
      </div>

      <h2 className="mt" style={{ marginTop: 28 }}>Projects</h2>
      {projects === null ? (
        <div className="empty"><span className="spinner" /></div>
      ) : projects.length === 0 ? (
        <div className="card empty">No projects yet. Start with the demo app.</div>
      ) : (
        <div className="grid g3">
          {projects.map((p) => (
            <div key={p.id} className="card projcard" onClick={() => go({ page: "project", id: p.id })}>
              <div className="row between">
                <h3 style={{ margin: 0 }}>{p.name}</h3>
                <span className={`badge ${p.scan_status === "ready" ? "ok" : p.scan_status === "error" ? "bad" : "warn"}`}>{p.scan_status}</span>
              </div>
              <div className="tiny muted mt mono">{p.repo_url?.startsWith("local://") ? p.workdir : p.repo_url ?? p.local_path}</div>
              <div className="tiny muted">Branch {p.branch}{p.last_commit ? ` · ${p.last_commit.slice(0, 7)}` : ""}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
