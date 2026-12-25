// Background worker. Slow work (clone, scan, read documents, re-price on push) runs here, outside the HTTP request.
import { existsSync } from "node:fs";
import { config } from "../config.js";
import { getDb } from "../db/index.js";
import { NEED_LABELS } from "../scanner/rules.js";
import { readDocument, readingToNeeds } from "../docs/reader.js";
import { compareEstimates, diffNeeds, estimate, type Need } from "../engine/index.js";
import { checkoutCommit, cloneRepo, headCommit, workspaceDir } from "../github/git.js";
import { loadAllPrices } from "../prices/loaders.js";
import * as repo from "../repo.js";
import { COST_RELEVANT_FILE, scanRepo } from "../scanner/index.js";

const CODE_SOURCES = new Set(["scanner", "rules"]);

// ---------------- scan ----------------
export async function runScan(projectId: number) {
  const p = await repo.getProject(projectId);
  if (!p) throw new Error("Project not found");
  await repo.updateProject(projectId, { scan_status: "scanning", scan_error: null });
  let dir = p.workdir;
  if (!dir || !existsSync(dir)) {
    if (p.repo_url && /^https?:\/\//.test(p.repo_url)) dir = await cloneRepo(projectId, p.repo_url, p.branch);
    else if (p.local_path) dir = p.local_path;
    else throw new Error("Project has no repo URL or folder");
    await repo.updateProject(projectId, { workdir: dir });
  }
  const result = await scanRepo(dir);
  const commit = await headCommit(dir);
  await mergeCodeNeeds(projectId, result.needs, commit);
  await repo.updateProject(projectId, { scan_status: "ready", last_commit: commit });
  return { found: result.needs.map((n) => n.type), filesScanned: result.filesScanned, analyserError: result.analyserError, commit };
}

/** A fresh scan replaces unapproved code findings but never touches what the team approved or edited. */
async function mergeCodeNeeds(projectId: number, found: Need[], commit: string | null) {
  const current = await repo.listNeeds(projectId);
  for (const n of current) {
    if (CODE_SOURCES.has(n.source ?? "") && !n.approved && !n.pending) await repo.deleteNeed(n.id);
  }
  const kept = (await repo.listNeeds(projectId)).filter((n) => n.pending !== "remove");
  for (const n of found) {
    const same = kept.find((k) => k.type === n.type);
    if (same) {
      if (!same.evidence.includes(n.evidence.split(";")[0])) await repo.updateNeed(same.id, { evidence: `${n.evidence}; ${same.evidence}` });
      continue;
    }
    await repo.insertNeed(projectId, { ...n, approved: false, originCommit: commit });
  }
}

// ---------------- documents ----------------
export async function runDocument(projectId: number, documentId: number) {
  const { rows } = await getDb().query("SELECT * FROM documents WHERE id=$1 AND project_id=$2", [documentId, projectId]);
  const doc = rows[0];
  if (!doc) throw new Error("Document not found");
  const existing = await repo.listNeeds(projectId);
  const codeNeeds = existing.filter((n) => CODE_SOURCES.has(n.source ?? ""));
  const docName = /frd|functional req/i.test(doc.text.slice(0, 300)) ? "FRD" : doc.filename.replace(/\.[^.]+$/, "");
  const { reading, reader, error } = await readDocument(doc.text, docName, codeNeeds);
  await getDb().query("UPDATE documents SET reader=$2 WHERE id=$1", [documentId, reader]);
  const docNeeds = readingToNeeds(reading, codeNeeds);
  let added = 0;
  for (const n of docNeeds) {
    const same = existing.find((e) => e.type === n.type && (n.type !== "ban_host" || e.detail?.host === n.detail?.host));
    if (same) {
      // Same need already listed (e.g. PostgreSQL in code and in the document): add the paragraph as more evidence.
      const evidence = same.evidence.includes(n.evidence) ? same.evidence : `${same.evidence}; ${n.evidence}`;
      await repo.updateNeed(same.id, { evidence, mustHave: same.mustHave || n.mustHave, detail: { ...(same.detail ?? {}), quote: same.detail?.quote ?? n.detail?.quote } });
    } else {
      await repo.insertNeed(projectId, { ...n, approved: false });
      added++;
    }
  }
  const g = reading.growth;
  if (g.launch || g.month6 || g.month12) await repo.updateProject(projectId, { growth_suggestion: { ...g, document: doc.filename } });
  return { reader, added, total: docNeeds.length, growth: g, notes: reading.notes, error };
}

// ---------------- push ----------------
export interface PushPayload {
  ref: string;
  after: string;
  before?: string;
  headMessage?: string;
  files: { added: string[]; modified: string[]; removed: string[] };
  pusher?: string;
  replay?: boolean;
}

export async function runPush(projectId: number, push: PushPayload) {
  const p = await repo.getProject(projectId);
  if (!p) throw new Error("Project not found");
  const started = Date.now();
  const branchRef = `refs/heads/${p.branch || "main"}`;
  const short = push.after.slice(0, 7);
  const base = await repo.computeEstimate(projectId);
  const save = (status: string, message: string, diff?: any) =>
    repo.saveEstimate(projectId, { input: base.input, result: base.result, trigger: "push", status, commit: push.after, message, diff });

  if (push.ref !== branchRef) {
    await save("skipped", `Push to ${push.ref.replace("refs/heads/", "")}, not the tracked branch ${p.branch}`);
    return { skipped: "other branch" };
  }
  const all = [...push.files.added, ...push.files.modified, ...push.files.removed];
  const relevant = all.filter((f) => COST_RELEVANT_FILE.test(f));
  if (relevant.length === 0) {
    await save("skipped", `${short}: no dependency or config file changed (${all.length} files)`, { changedFiles: all, headMessage: push.headMessage });
    await repo.updateProject(projectId, { last_commit: push.after });
    return { skipped: "no relevant files" };
  }

  const dir = p.workdir ?? workspaceDir(projectId);
  const remote = !!p.repo_url && /^https?:\/\//.test(p.repo_url);
  if (existsSync(dir)) await checkoutCommit(dir, p.branch, push.after, remote);
  const scan = await scanRepo(dir);

  const all_needs = await repo.listNeeds(projectId);
  const approved = repo.approvedNeeds(all_needs);
  const approvedCode = approved.filter((n) => CODE_SOURCES.has(n.source ?? ""));
  // Compare code needs only: documents and manual edits are not something a commit can remove.
  const d = diffNeeds(approvedCode, scan.needs);
  // A type the team already approved from another source (document, manual) is not new.
  const added = d.added.filter((n) => !approved.some((a) => a.type === n.type));
  const removed = d.removed;
  if (!added.length && !removed.length) {
    await save("no_change", `${short}: scanned ${relevant.join(", ")}; needs unchanged`, { changedFiles: all, relevantFiles: relevant, headMessage: push.headMessage });
    await repo.updateProject(projectId, { last_commit: push.after });
    return { changed: false };
  }

  // Clear older unapproved proposals so only the latest push is pending.
  for (const n of all_needs) {
    if (n.pending === "add") await repo.deleteNeed(n.id);
    if (n.pending === "remove") await repo.updateNeed(n.id, { pending: null });
  }
  await getDb().query("UPDATE estimates SET status='superseded' WHERE project_id=$1 AND status='pending'", [projectId]);
  for (const n of added) await repo.insertNeed(projectId, { ...n, approved: false, pending: "add", originCommit: push.after });
  for (const n of removed) {
    const row = approvedCode.find((a) => a.type === n.type);
    if (row) await repo.updateNeed(row.id, { pending: "remove" });
  }

  const removedTypes = new Set(removed.map((n) => n.type));
  const afterNeeds = [...approved.filter((n) => !(CODE_SOURCES.has(n.source ?? "") && removedTypes.has(n.type))), ...added];
  const afterInput = await repo.buildInput(projectId, afterNeeds);
  const afterResult = estimate(afterInput);
  const cmp = compareEstimates(base.result, afterResult);
  const topHost = base.result.recommendation ?? base.result.cheapestByStage.launch ?? "gcp";
  const firstStage = base.result.stages[0]?.key ?? "launch";
  const headline = describeChange(added, removed);
  const diff = {
    headline,
    added,
    removed,
    changedFiles: all,
    relevantFiles: relevant,
    headMessage: push.headMessage,
    topHost,
    topHostStage: firstStage,
    topHostDelta: cmp.byHost[topHost]?.[firstStage]?.delta ?? 0,
    comparison: cmp,
    secondsToEstimate: (Date.now() - started) / 1000,
    replay: !!push.replay,
  };
  await repo.saveEstimate(projectId, { input: afterInput, result: afterResult, trigger: "push", status: "pending", commit: push.after, message: headline, diff });
  await repo.updateProject(projectId, { last_commit: push.after });
  return { changed: true, headline, delta: diff.topHostDelta };
}

function describeChange(added: Need[], removed: Need[]) {
  const name = (n: Need) => {
    const m = (n.detail?.matches as string[] | undefined)?.[0];
    if (n.type === "worker" && m) return `a ${m === "bullmq" ? "BullMQ" : m} job queue`;
    return (NEED_LABELS[n.type] ?? n.type).toLowerCase();
  };
  const parts: string[] = [];
  if (added.length) parts.push(`added ${added.map(name).join(", ")}`);
  if (removed.length) parts.push(`removed ${removed.map(name).join(", ")}`);
  return `A commit ${parts.join(" and ")}`;
}

/** Team approves a pushed change: pending needs become part of the approved list and a new current estimate is saved. */
export async function approvePush(projectId: number, estimateId: number, approve: boolean) {
  const est = await repo.getEstimate(estimateId);
  if (!est || est.project_id !== projectId || est.status !== "pending") throw new Error("No pending change with that id");
  for (const n of await repo.listNeeds(projectId)) {
    if (n.pending === "add") approve ? await repo.updateNeed(n.id, { pending: null, approved: true }) : await repo.deleteNeed(n.id);
    if (n.pending === "remove") approve ? await repo.deleteNeed(n.id) : await repo.updateNeed(n.id, { pending: null });
  }
  await repo.setEstimateStatus(estimateId, approve ? "approved" : "rejected");
  if (approve) {
    const e = await repo.computeEstimate(projectId);
    await repo.saveEstimate(projectId, { ...e, trigger: "approval", commit: est.commit_sha, message: `Approved: ${est.message}` });
  }
}

// ---------------- loop ----------------
const handlers: Record<string, (payload: any) => Promise<any>> = {
  scan: (p) => runScan(p.projectId),
  doc: (p) => runDocument(p.projectId, p.documentId),
  push: (p) => runPush(p.projectId, p.push),
  prices: async () => {
    const reports = await loadAllPrices();
    for (const r of reports) await repo.insertPrices(r.loaded);
    return reports.map((r) => ({ provider: r.provider, loaded: r.loaded.length, error: r.error }));
  },
};

let running = false;
let stopped = false;

async function tick() {
  if (running || stopped) return;
  running = true;
  try {
    for (;;) {
      const { rows } = await getDb().query(
        `UPDATE jobs SET status='running', started_at=now()
         WHERE id = (SELECT id FROM jobs WHERE status='queued' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      );
      const job = rows[0];
      if (!job) break;
      try {
        const handler = handlers[job.type];
        if (!handler) throw new Error(`Unknown job type ${job.type}`);
        const result = await handler(job.payload);
        await getDb().query("UPDATE jobs SET status='done', result=$2, finished_at=now() WHERE id=$1", [job.id, JSON.stringify(result ?? null)]);
      } catch (e: any) {
        console.error(`[worker] job ${job.id} (${job.type}) failed:`, e?.message ?? e);
        await getDb().query("UPDATE jobs SET status='failed', error=$2, finished_at=now() WHERE id=$1", [job.id, String(e?.message ?? e)]);
        if (job.type === "scan" && job.payload?.projectId) await repo.updateProject(job.payload.projectId, { scan_status: "error", scan_error: String(e?.message ?? e) });
      }
    }
  } finally {
    running = false;
  }
}

export async function startWorker() {
  stopped = false;
  // Jobs interrupted by a restart go back in the queue.
  await getDb().query("UPDATE jobs SET status='queued' WHERE status='running'");
  const timer = setInterval(() => void tick(), 500);
  let daily: NodeJS.Timeout | undefined;
  if (config.priceLoaderDaily) daily = setInterval(() => void repo.enqueue("prices", {}), 24 * 3600 * 1000);
  return () => {
    stopped = true;
    clearInterval(timer);
    if (daily) clearInterval(daily);
  };
}

/** Runs queued jobs now (used by tests and the demo script). */
export async function drainJobs() {
  await tick();
  while (running) await new Promise((r) => setTimeout(r, 50));
  await tick();
}
