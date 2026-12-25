import { useEffect, useRef, useState } from "react";
import { api, type Need } from "../api";
import { useApp } from "../App";
import { num } from "../format";
import type { ProjectData } from "../pages/Project";

const SOURCE_LABEL: Record<string, string> = { scanner: "stack-analyser", rules: "our rules", document: "document", manual: "added by hand" };

function Evidence({ text }: { text: string }) {
  return (
    <div className="evidence">
      {text.split(";").map((part, i) => (
        <div key={i}>
          <code>{part.trim()}</code>
        </div>
      ))}
    </div>
  );
}

export default function NeedsTab({ data, refresh, onApproved }: { data: ProjectData; refresh: () => void; onApproved: () => void }) {
  const { meta, toast } = useApp();
  const [rows, setRows] = useState<Need[]>([]);
  const [dirty, setDirty] = useState(false);
  const [pasted, setPasted] = useState("");
  const [uploading, setUploading] = useState(false);
  const [addType, setAddType] = useState("redis");
  const fileRef = useRef<HTMLInputElement>(null);

  // Keep local edits until saved; otherwise follow the server (scans and documents arrive in the background).
  useEffect(() => {
    if (!dirty) setRows(data.needs.filter((n) => !n.pending));
  }, [data.needs, dirty]);

  const pending = data.needs.filter((n) => n.pending);
  const unapproved = rows.filter((n) => !n.approved).length;
  const edit = (i: number, patch: Partial<Need>) => {
    setRows((r) => r.map((n, j) => (j === i ? { ...n, ...patch, approved: false } : n)));
    setDirty(true);
  };

  const save = async (approve: boolean) => {
    try {
      await api.put(`/api/projects/${data.project.id}/needs`, { needs: rows, approve });
      setDirty(false);
      toast(approve ? "Needs approved. Estimates now use this list." : "Saved");
      refresh();
      if (approve) onApproved();
    } catch (e: any) {
      toast(e.message, true);
    }
  };

  const upload = async (file?: File) => {
    setUploading(true);
    try {
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        await api.post(`/api/projects/${data.project.id}/docs`, fd);
      } else {
        await api.post(`/api/projects/${data.project.id}/docs`, { text: pasted, filename: "pasted-text.txt" });
        setPasted("");
      }
      toast("Document queued. Needs it finds appear below in a few seconds.");
      refresh();
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const loadSample = async () => {
    const res = await fetch("/api/demo/requirements");
    setPasted(await res.text());
  };

  const g = data.project.growth_suggestion;
  const needLabels: Record<string, string> = meta?.needLabels ?? {};

  return (
    <div className="grid" style={{ gridTemplateColumns: "1fr 340px", alignItems: "start" }}>
      <div>
        {pending.length > 0 && <div className="notice info mb">A push proposed {pending.length} change(s). Review them on the Pushes tab.</div>}
        <div className="card">
          <div className="row between mb">
            <div>
              <h2 style={{ margin: 0 }}>What the app needs</h2>
              <div className="small muted">Every need shows where it was found and stays editable. Nothing is priced until someone approves the list.</div>
            </div>
            <div className="row">
              {unapproved > 0 ? <span className="badge warn">{unapproved} not approved</span> : rows.length > 0 && <span className="badge ok">All approved</span>}
            </div>
          </div>
          {rows.length === 0 ? (
            <div className="empty">
              {data.project.scan_status === "scanning" || data.project.scan_status === "new" ? (
                <>
                  <span className="spinner" /> Scanning the repo…
                </>
              ) : (
                "No needs found yet. Upload a requirement document or add a service by hand."
              )}
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Need</th>
                  <th>Must-have</th>
                  <th>Status</th>
                  <th>Evidence</th>
                  <th>Found by</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((n, i) => (
                  <tr key={n.id ?? `new-${i}`}>
                    <td>
                      <b>{n.label ?? needLabels[n.type] ?? n.type}</b>
                      <div className="tiny muted mono">{n.type}</div>
                      {!n.approved && <span className="badge warn tiny">not approved</span>}
                    </td>
                    <td>
                      <input type="checkbox" checked={n.mustHave} onChange={(e) => edit(i, { mustHave: e.target.checked })} title="A must-have removes hosts that cannot provide it" />
                    </td>
                    <td>
                      <select value={n.status} onChange={(e) => edit(i, { status: e.target.value as any })}>
                        <option value="built">built</option>
                        <option value="planned">planned</option>
                      </select>
                    </td>
                    <td style={{ maxWidth: 360 }}>
                      <Evidence text={n.evidence} />
                      {n.detail?.quote && <div className="quote">“{String(n.detail.quote).slice(0, 180)}”</div>}
                    </td>
                    <td>
                      <span className="badge outline">{SOURCE_LABEL[n.source ?? "manual"] ?? n.source}</span>
                    </td>
                    <td>
                      <button
                        className="btn sm ghost danger"
                        title="Remove this need"
                        onClick={() => {
                          setRows((r) => r.filter((_, j) => j !== i));
                          setDirty(true);
                        }}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="row mt between">
            <div className="row">
              <select value={addType} onChange={(e) => setAddType(e.target.value)}>
                {Object.entries(needLabels)
                  .filter(([k]) => k !== "ban_host")
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
              <button
                className="btn sm"
                onClick={() => {
                  setRows((r) => [...r, { type: addType, label: needLabels[addType], mustHave: true, status: "planned", evidence: "Added by hand", source: "manual", approved: false }]);
                  setDirty(true);
                }}
              >
                + Add a service
              </button>
            </div>
            <div className="row">
              {dirty && (
                <button className="btn" onClick={() => save(false)}>
                  Save edits
                </button>
              )}
              <button className="btn primary" disabled={rows.length === 0} onClick={() => save(true)}>
                Approve list and price it
              </button>
            </div>
          </div>
        </div>
      </div>

      <div>
        <div className="card">
          <h3>Requirement document</h3>
          <div className="small muted mb">PDF, Word (.docx) or text. The reader looks for users, data location, uptime, backups, planned features and banned services.</div>
          <input ref={fileRef} type="file" accept=".pdf,.docx,.txt,.md" disabled={uploading} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <div className="small muted mt">…or paste text</div>
          <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste requirement text here" />
          <div className="row mt">
            <button className="btn sm primary" disabled={uploading || pasted.trim().length < 20} onClick={() => upload()}>
              Read pasted text
            </button>
            {!pasted && (
              <button className="btn sm ghost" onClick={loadSample} title="The two-page FRD in demo/requirements.md">
                Use the demo FRD
              </button>
            )}
          </div>
          {data.documents.length > 0 && (
            <div className="mt small">
              {data.documents.map((d) => (
                <div key={d.id} className="row between" style={{ padding: "4px 0", borderTop: "1px solid var(--line)" }}>
                  <span>📄 {d.filename}</span>
                  <span className="badge outline">{d.reader === "pending" ? "reading…" : d.reader === "claude" ? "read by Claude" : "read by rules"}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        {g && (
          <div className="card">
            <h3>Growth found in the document</h3>
            <div className="small">
              Launch <b>{g.launch ? num(g.launch) : "—"}</b> · Month 6 <b>{g.month6 ? num(g.month6) : "—"}</b> · Month 12 <b>{g.month12 ? num(g.month12) : "—"}</b> monthly users
            </div>
            <div className="tiny muted">{g.evidence}</div>
            <button
              className="btn sm mt"
              onClick={async () => {
                const stages = data.growth.stages.map((s) => ({ ...s, mau: (s.key === "launch" ? g.launch : s.key === "month6" ? g.month6 : s.key === "month12" ? g.month12 : null) ?? s.mau }));
                await api.put(`/api/projects/${data.project.id}/growth`, { stages });
                toast("Growth updated from the document");
                refresh();
              }}
            >
              Use these numbers
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
