import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "hca-e2e-"));
process.env.DATABASE_URL = "";
process.env.AI_DOC_READER = "off";

const { openDb, closeDb } = await import("../src/db/index.js");
const { seedIfEmpty } = await import("../src/repo.js");
const { buildApp } = await import("../src/app.js");
const { drainJobs } = await import("../src/worker/jobs.js");
const { sign } = await import("../src/github/git.js");

let app: Awaited<ReturnType<typeof buildApp>>;
let id: number;

beforeAll(async () => {
  await openDb({ memory: true });
  await seedIfEmpty();
  app = await buildApp();
});
afterAll(async () => {
  await app.close();
  await closeDb();
});

const api = async (method: string, url: string, payload?: any) => {
  const res = await app.inject({ method: method as any, url, payload });
  if (res.statusCode >= 400) throw new Error(`${method} ${url} -> ${res.statusCode} ${res.body}`);
  return res.json();
};

describe("end to end: the demo flow from slide 19", () => {
  it("creates the demo project and scans it in the background", async () => {
    const r = await api("POST", "/api/projects", { demo: true });
    id = r.project.id;
    await drainJobs();
    const p = await api("GET", `/api/projects/${id}`);
    expect(p.project.scan_status).toBe("ready");
    expect(p.needs.map((n: any) => n.type)).toEqual(expect.arrayContaining(["app_server", "postgresql", "redis", "object_storage", "websockets", "payments"]));
    expect(p.needs.every((n: any) => n.approved === false)).toBe(true);
    expect(p.canSimulatePush).toBe(true);
  });

  it("nothing is priced until the list is approved", async () => {
    const e = await api("GET", `/api/projects/${id}/estimate`);
    expect(e.approved).toBe(false);
  });

  it("reads the requirement document and suggests growth", async () => {
    const text = readFileSync(path.resolve(__dirname, "../../demo/requirements.md"), "utf8");
    await api("POST", `/api/projects/${id}/docs`, { text, filename: "requirements.md" });
    await drainJobs();
    const p = await api("GET", `/api/projects/${id}`);
    const india = p.needs.find((n: any) => n.type === "region_india");
    expect(india.evidence).toContain("section 4.2");
    expect(p.project.growth_suggestion.month12).toBe(50000);
  });

  it("approves the needs and ranks the hosts", async () => {
    const p = await api("GET", `/api/projects/${id}`);
    await api("PUT", `/api/projects/${id}/needs`, { needs: p.needs, approve: true });
    const e = await api("GET", `/api/projects/${id}/estimate`);
    expect(e.approved).toBe(true);
    expect(e.result.ranking.length).toBeGreaterThan(1);
    expect(e.result.cheapestByStage.launch).toBe("gcp");
    expect(e.result.cheapestByStage.month12).toBe("gcp");
    expect(e.result.cheapestAnyByStage.month12).toBe("self");
    // self-hosting is excluded? no: high availability is a must-have in the FRD, and self-hosting has no failover
    const self = e.result.hosts.find((h: any) => h.host === "self");
    expect(self.eligible).toBe(false);
    expect(self.excludedReasons.join(" ")).toMatch(/failover/i);
  });

  it("preview reacts to users and weights without saving", async () => {
    const r = await api("POST", `/api/projects/${id}/estimate/preview`, {
      growth: { stages: [{ key: "now", label: "Now", month: 0, mau: 100000 }] },
    });
    expect(r.stages[0].load.appServers).toBe(4);
  });

  it("rejects a webhook with a bad signature", async () => {
    const res = await app.inject({ method: "POST", url: "/webhooks/github", payload: "{}", headers: { "content-type": "application/json", "x-github-event": "push", "x-hub-signature-256": "sha256=bad" } });
    expect(res.statusCode).toBe(401);
  });

  it("a README-only push is skipped", async () => {
    await api("POST", `/api/projects/${id}/demo-push`, { variant: "docs-only" });
    await drainJobs();
    const h = await api("GET", `/api/projects/${id}/history`);
    expect(h[0].status).toBe("skipped");
  });

  it("a BullMQ push re-prices the app and waits for approval", async () => {
    const r = await api("POST", `/api/projects/${id}/demo-push`, { variant: "add-bullmq" });
    expect(r.webhook.queued.length).toBe(1);
    await drainJobs();
    const h = await api("GET", `/api/projects/${id}/history`);
    const pending = h.find((x: any) => x.status === "pending");
    expect(pending.diff.headline).toBe("A commit added a BullMQ job queue");
    expect(Math.round(pending.diff.comparison.byHost.gcp.launch.delta)).toBe(5491);
    expect(pending.diff.added[0].evidence).toMatch(/^api\/package\.json \(bullmq\)/);
    const p = await api("GET", `/api/projects/${id}`);
    expect(p.needs.find((n: any) => n.type === "worker").pending).toBe("add");
    const before = await api("GET", `/api/projects/${id}/estimate`);
    await api("POST", `/api/projects/${id}/pushes/${pending.id}/approve`);
    const after = await api("GET", `/api/projects/${id}/estimate`);
    const gcp = (e: any) => e.result.hosts.find((h: any) => h.host === "gcp").stages.launch.monthlyInr;
    expect(Math.round(gcp(after) - gcp(before))).toBe(5491);
  });

  it("a real GitHub-signed push for an unknown repo is accepted but queues nothing", async () => {
    const raw = JSON.stringify({ ref: "refs/heads/main", after: "abc", repository: { html_url: "https://github.com/x/y" }, commits: [] });
    const res = await app.inject({ method: "POST", url: "/webhooks/github", payload: raw, headers: { "content-type": "application/json", "x-github-event": "push", "x-hub-signature-256": sign(process.env.GITHUB_WEBHOOK_SECRET ?? "dev-secret-change-me", raw) } });
    expect(res.statusCode).toBe(202);
    expect(res.json().queued).toEqual([]);
  });

  it("company hosting enters the ranking once rates are saved", async () => {
    await api("PUT", "/api/company", { serverInrMonth: 4000, storageInrPerGbMonth: 2, egressInrPerGb: 0, redisInrMonth: 2000, hasFailover: true });
    const e = await api("GET", `/api/projects/${id}/estimate`);
    expect(e.result.hosts.find((h: any) => h.host === "company").eligible).toBe(true);
  });
});
