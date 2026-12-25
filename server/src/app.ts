import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { config, hasAnthropicCredentials } from "./config.js";
import { getDb } from "./db/index.js";
import { DEMO_VARIANTS, makeDemoCommit, type DemoVariant } from "./demo/demoPush.js";
import { extractText } from "./docs/extract.js";
import { DEFAULT_ASSUMPTIONS, FEATURE_LABELS, HOST_META, PRESETS, estimate, type Need } from "./engine/index.js";
import { initDemoWorkspace, sign, verifySignature, workspaceDir } from "./github/git.js";
import * as repo from "./repo.js";
import { NEED_LABELS } from "./scanner/rules.js";
import { approvePush, type PushPayload } from "./worker/jobs.js";

const NEED_TYPES = Object.keys(NEED_LABELS);

function httpError(code: number, message: string) {
  return Object.assign(new Error(message), { statusCode: code });
}

async function projectOr404(id: number) {
  const p = await repo.getProject(id);
  if (!p) throw httpError(404, "Project not found");
  return p;
}

function sanitizeNeed(n: any): Need & { id?: number } {
  if (!NEED_TYPES.includes(n.type)) throw httpError(400, `Unknown need type: ${n.type}`);
  return {
    id: n.id ? Number(n.id) : undefined,
    type: n.type,
    label: n.label ? String(n.label).slice(0, 200) : NEED_LABELS[n.type],
    mustHave: !!n.mustHave,
    status: n.status === "planned" ? "planned" : "built",
    evidence: String(n.evidence ?? "Added by hand").slice(0, 1000),
    source: ["scanner", "rules", "document", "manual"].includes(n.source) ? n.source : "manual",
    detail: typeof n.detail === "object" && n.detail ? n.detail : {},
  };
}

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ? { level: "info" } : false, bodyLimit: 25 * 1024 * 1024 });
  await app.register(cors, { origin: true });
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });

  // Keep the raw body: GitHub signs the exact bytes it sends.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    (req as any).rawBody = body;
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch (e: any) {
      e.statusCode = 400;
      done(e, undefined);
    }
  });
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (req, body, done) => {
    (req as any).rawBody = body;
    const params = new URLSearchParams(body as string);
    try {
      done(null, params.has("payload") ? JSON.parse(params.get("payload")!) : Object.fromEntries(params));
    } catch (e: any) {
      done(e, undefined);
    }
  });

  app.setErrorHandler((err: any, _req, reply) => {
    const code = err.statusCode ?? 500;
    if (code >= 500) app.log.error(err);
    reply.code(code).send({ error: err.message ?? "Server error" });
  });

  // ---------- meta ----------
  app.get("/api/health", async () => ({ ok: true, db: getDb().kind }));
  app.get("/api/meta", async () => ({
    presets: PRESETS,
    defaultAssumptions: DEFAULT_ASSUMPTIONS,
    hosts: HOST_META,
    featureLabels: FEATURE_LABELS,
    needLabels: NEED_LABELS,
    demoVariants: Object.fromEntries(Object.entries(DEMO_VARIANTS).map(([k, v]) => [k, v.label])),
    aiReader: config.aiEnabled && hasAnthropicCredentials() ? config.anthropicModel : null,
    db: getDb().kind,
    webhookPath: "/webhooks/github",
  }));

  app.get("/api/demo/requirements", async (_req, reply) => {
    reply.type("text/markdown; charset=utf-8");
    return readFileSync(path.join(config.demoDir, "requirements.md"), "utf8");
  });

  // ---------- projects ----------
  app.get("/api/projects", async () => repo.listProjects());

  app.post("/api/projects", async (req) => {
    const b: any = req.body ?? {};
    const demo = !!b.demo;
    const repoUrl = b.repoUrl ? String(b.repoUrl).trim() : "";
    const localPath = b.localPath ? path.resolve(String(b.localPath).trim()) : "";
    if (!demo && !repoUrl && !localPath) throw httpError(400, "Give a GitHub repo URL or a local folder");
    if (repoUrl && !/^https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/.test(repoUrl)) throw httpError(400, "Repo URL should look like https://github.com/org/repo");
    if (localPath && !(existsSync(localPath) && statSync(localPath).isDirectory())) throw httpError(400, `Folder not found: ${localPath}`);
    const name = String(b.name || (demo ? "ShopNest (demo)" : path.basename(repoUrl || localPath).replace(/\.git$/, "")));
    const p = await repo.createProject({ name, repoUrl: repoUrl || undefined, localPath: localPath || undefined, branch: b.branch || "main", owner: b.owner });
    if (demo || (localPath && b.copy)) {
      // A git copy we can commit to, so pushes can be simulated on the same path GitHub uses.
      const dir = await initDemoWorkspace(p.id, demo ? path.join(config.demoDir, "sample-app") : localPath);
      await repo.updateProject(p.id, { workdir: dir, repo_url: `local://project-${p.id}`, branch: "main" });
    }
    const jobId = await repo.enqueue("scan", { projectId: p.id });
    return { project: await repo.getProject(p.id), jobId };
  });

  app.get("/api/projects/:id", async (req) => {
    const id = Number((req.params as any).id);
    const p = await projectOr404(id);
    return {
      project: p,
      needs: await repo.listNeeds(id),
      growth: await repo.getGrowth(id),
      documents: await repo.listDocuments(id),
      canSimulatePush: !!p.workdir && existsSync(path.join(p.workdir, ".git")) && !!p.repo_url?.startsWith("local://"),
    };
  });

  app.delete("/api/projects/:id", async (req) => {
    await repo.deleteProject(Number((req.params as any).id));
    return { ok: true };
  });

  app.post("/api/projects/:id/scan", async (req) => {
    const id = Number((req.params as any).id);
    await projectOr404(id);
    return { jobId: await repo.enqueue("scan", { projectId: id }) };
  });

  // Upload a document: multipart file (PDF, Word, text) or JSON { text, filename } for pasted text.
  app.post("/api/projects/:id/docs", async (req) => {
    const id = Number((req.params as any).id);
    await projectOr404(id);
    let filename = "pasted-text.txt";
    let text = "";
    if (req.isMultipart()) {
      const file = await req.file();
      if (!file) throw httpError(400, "No file uploaded");
      filename = file.filename;
      text = await extractText(filename, await file.toBuffer());
    } else {
      const b: any = req.body ?? {};
      text = String(b.text ?? "");
      if (b.filename) filename = String(b.filename);
    }
    text = text.trim();
    if (text.length < 20) throw httpError(400, "The document has no readable text");
    const doc = await repo.insertDocument(id, filename, text, "pending");
    const jobId = await repo.enqueue("doc", { projectId: id, documentId: doc.id });
    return { document: doc, jobId, chars: text.length };
  });

  // ---------- needs ----------
  app.get("/api/projects/:id/needs", async (req) => repo.listNeeds(Number((req.params as any).id)));

  app.post("/api/projects/:id/needs", async (req) => {
    const id = Number((req.params as any).id);
    await projectOr404(id);
    const n = sanitizeNeed({ source: "manual", ...(req.body as any) });
    return repo.insertNeed(id, { ...n, approved: false });
  });

  /** Edit and approve. Body: { needs: [...], approve?: true }. Needs left out of the list are deleted (pending push proposals excepted). */
  app.put("/api/projects/:id/needs", async (req) => {
    const id = Number((req.params as any).id);
    await projectOr404(id);
    const b: any = req.body ?? {};
    if (!Array.isArray(b.needs)) throw httpError(400, "needs must be a list");
    const incoming = b.needs.map(sanitizeNeed);
    const current = await repo.listNeeds(id);
    const keepIds = new Set(incoming.filter((n) => n.id).map((n) => n.id));
    for (const c of current) if (!keepIds.has(c.id) && !c.pending) await repo.deleteNeed(c.id);
    for (const n of incoming) {
      const { id: nid, ...fields } = n;
      const existing = nid ? current.find((c) => c.id === nid) : undefined;
      if (existing) await repo.updateNeed(existing.id, { ...fields, approved: b.approve ? true : existing.approved && sameNeed(existing, n) });
      else await repo.insertNeed(id, { ...fields, approved: !!b.approve });
    }
    if (b.approve) {
      for (const n of await repo.listNeeds(id)) if (!n.pending && !n.approved) await repo.updateNeed(n.id, { approved: true });
      const e = await repo.computeEstimate(id);
      const p = await repo.getProject(id);
      await repo.saveEstimate(id, { ...e, trigger: "approval", commit: p?.last_commit, message: "Needs list approved" });
    }
    return repo.listNeeds(id);
  });

  // ---------- growth ----------
  app.put("/api/projects/:id/growth", async (req) => {
    const id = Number((req.params as any).id);
    await projectOr404(id);
    const b: any = req.body ?? {};
    const cur = await repo.getGrowth(id);
    const g = {
      stages: Array.isArray(b.stages) && b.stages.length ? b.stages.map((s: any) => ({ key: String(s.key), label: String(s.label), month: Number(s.month), mau: Math.max(0, Number(s.mau)) })) : cur.stages,
      assumptions: { ...cur.assumptions, ...(b.assumptions ?? {}) },
      preset: b.preset ?? cur.preset,
      scenario: ["low", "expected", "high"].includes(b.scenario) ? b.scenario : cur.scenario,
      weights: { ...cur.weights, ...(b.weights ?? {}) },
    };
    await repo.saveGrowth(id, g);
    const needs = repo.approvedNeeds(await repo.listNeeds(id));
    if (needs.length) {
      const e = await repo.computeEstimate(id);
      const p = await repo.getProject(id);
      await repo.saveEstimate(id, { ...e, trigger: "growth", commit: p?.last_commit, message: "Growth or weights changed" });
    }
    return g;
  });

  // ---------- estimates ----------
  app.get("/api/projects/:id/estimate", async (req) => {
    const id = Number((req.params as any).id);
    await projectOr404(id);
    const all = await repo.listNeeds(id);
    const approved = repo.approvedNeeds(all);
    const e = await repo.computeEstimate(id);
    return { approved: approved.length > 0, unapprovedCount: all.filter((n) => !n.approved && !n.pending).length, result: e.result };
  });

  /** Live what-if: same engine, nothing saved. Used by sliders. */
  app.post("/api/projects/:id/estimate/preview", async (req) => {
    const id = Number((req.params as any).id);
    await projectOr404(id);
    const b: any = req.body ?? {};
    const needs = repo.approvedNeeds(await repo.listNeeds(id));
    const input = await repo.buildInput(id, needs, { growth: b.growth, weights: b.weights, scenario: b.scenario });
    return estimate(input);
  });

  app.get("/api/projects/:id/history", async (req) => repo.listEstimates(Number((req.params as any).id)));
  app.get("/api/estimates/:id", async (req) => {
    const e = await repo.getEstimate(Number((req.params as any).id));
    if (!e) throw httpError(404, "Estimate not found");
    return e;
  });

  app.post("/api/projects/:id/pushes/:eid/:action", async (req) => {
    const { id, eid, action } = req.params as any;
    if (!["approve", "reject"].includes(action)) throw httpError(404, "Unknown action");
    await approvePush(Number(id), Number(eid), action === "approve");
    return { ok: true };
  });

  /** Commits a demo change in the local workspace and sends a signed push through the real webhook route. */
  app.post("/api/projects/:id/demo-push", async (req) => {
    const id = Number((req.params as any).id);
    const p = await projectOr404(id);
    const variant = String((req.body as any)?.variant ?? "add-bullmq") as DemoVariant;
    if (!DEMO_VARIANTS[variant]) throw httpError(400, "Unknown demo change");
    const dir = p.workdir ?? workspaceDir(id);
    if (!p.repo_url?.startsWith("local://") || !existsSync(path.join(dir, ".git"))) throw httpError(400, "Simulated pushes need a demo or copied local project");
    const payload = await makeDemoCommit(dir, p.repo_url, p.branch || "main", variant);
    const raw = JSON.stringify(payload);
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: raw,
      headers: { "content-type": "application/json", "x-github-event": "push", "x-hub-signature-256": sign(config.githubWebhookSecret, raw), "x-github-delivery": `demo-${Date.now()}` },
    });
    return { commit: payload.after, message: payload.head_commit.message, webhook: res.json() };
  });

  // ---------- company, self-hosting, prices, features ----------
  app.get("/api/company", async () => repo.getCompany());
  app.put("/api/company", async (req) => {
    const cur = await repo.getCompany();
    const b: any = req.body ?? {};
    const num = (v: any) => (v === "" || v == null ? null : Number(v));
    const next = {
      ...cur,
      ...b,
      serverInrMonth: num(b.serverInrMonth ?? cur.serverInrMonth),
      postgresqlInrMonth: num(b.postgresqlInrMonth ?? cur.postgresqlInrMonth),
      redisInrMonth: num(b.redisInrMonth ?? cur.redisInrMonth),
      storageInrPerGbMonth: num(b.storageInrPerGbMonth ?? cur.storageInrPerGbMonth),
      egressInrPerGb: num(b.egressInrPerGb ?? cur.egressInrPerGb),
      availableServers: num(b.availableServers ?? cur.availableServers),
      ratesUpdatedAt: repo.today(),
    };
    await repo.setSetting("company", next);
    return next;
  });
  app.get("/api/self-hosted", async () => repo.getSelfHosted());
  app.put("/api/self-hosted", async (req) => {
    const cur = await repo.getSelfHosted();
    const b: any = req.body ?? {};
    const next: any = { ...cur };
    for (const k of Object.keys(cur)) if (b[k] !== undefined && b[k] !== "") next[k] = Number(b[k]);
    await repo.setSetting("self_hosted", next);
    return next;
  });
  app.get("/api/prices", async () => ({ prices: await repo.listPrices(), fx: await repo.getSetting("fx") }));
  app.post("/api/prices/refresh", async () => ({ jobId: await repo.enqueue("prices", {}) }));
  app.put("/api/fx", async (req) => {
    const v = Number((req.body as any)?.inrPerUsd);
    if (!(v > 0)) throw httpError(400, "inrPerUsd must be positive");
    await repo.setSetting("fx", { inrPerUsd: v, date: repo.today() });
    return { inrPerUsd: v };
  });
  app.get("/api/host-features", async () => repo.listFeatures());
  app.put("/api/host-features", async (req) => {
    const b: any = req.body ?? {};
    if (!["yes", "no", "partial"].includes(b.value)) throw httpError(400, "value must be yes, no or partial");
    await repo.upsertFeature({ host: b.host, feature: b.feature, value: b.value, note: b.note, checkedAt: repo.today() });
    return repo.listFeatures();
  });
  app.get("/api/jobs", async () => repo.listJobs());
  app.get("/api/jobs/:id", async (req) => repo.getJob(Number((req.params as any).id)));

  // ---------- GitHub webhook ----------
  const webhook = async (req: any, reply: any) => {
    const raw = req.rawBody ?? "";
    if (!verifySignature(config.githubWebhookSecret, raw, req.headers["x-hub-signature-256"])) {
      return reply.code(401).send({ error: "Bad signature" });
    }
    const event = req.headers["x-github-event"];
    if (event === "ping") return { ok: true, pong: true };
    if (event !== "push") return reply.code(202).send({ ignored: event });
    const body: any = req.body ?? {};
    const r = body.repository ?? {};
    const projects = await repo.findProjectsByRepo([r.html_url, r.clone_url, r.git_url, r.ssh_url, r.url].filter(Boolean));
    const files = { added: new Set<string>(), modified: new Set<string>(), removed: new Set<string>() };
    for (const c of body.commits?.length ? body.commits : body.head_commit ? [body.head_commit] : []) {
      for (const k of ["added", "modified", "removed"] as const) for (const f of c[k] ?? []) files[k].add(f);
    }
    const push: PushPayload = {
      ref: body.ref,
      after: body.after,
      before: body.before,
      headMessage: body.head_commit?.message,
      pusher: body.pusher?.name,
      files: { added: [...files.added], modified: [...files.modified], removed: [...files.removed] },
      replay: String(req.headers["x-github-delivery"] ?? "").startsWith("demo-"),
    };
    const jobs: number[] = [];
    for (const p of projects) jobs.push(await repo.enqueue("push", { projectId: p.id, push }));
    // Answer quickly (GitHub expects a reply within 10 seconds); the worker does the rest.
    return reply.code(202).send({ queued: jobs, projects: projects.map((p) => p.id) });
  };
  app.post("/webhooks/github", webhook);
  app.post("/api/webhooks/github", webhook);

  // ---------- React screen ----------
  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, prefix: "/" });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api")) return reply.sendFile("index.html");
      reply.code(404).send({ error: "Not found" });
    });
  }
  return app;
}

function sameNeed(a: Need, b: Need) {
  return a.type === b.type && a.mustHave === b.mustHave && a.status === b.status && (a.evidence ?? "") === (b.evidence ?? "");
}
