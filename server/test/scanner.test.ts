import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanRepo, COST_RELEVANT_FILE } from "../src/scanner/index.js";

const SAMPLE = path.resolve(__dirname, "../../demo/sample-app");

describe("repo scanner on the demo app", () => {
  it("finds the services from slide 6 with file paths", async () => {
    const r = await scanRepo(SAMPLE);
    const types = r.needs.map((n) => n.type);
    for (const t of ["app_server", "postgresql", "redis", "object_storage", "websockets", "payments"]) expect(types).toContain(t);
    expect(types).not.toContain("worker");
    const pg = r.needs.find((n) => n.type === "postgresql")!;
    expect(pg.evidence).toMatch(/api\/package\.json/);
    expect(pg.evidence).toMatch(/docker-compose\.yml/);
    expect(r.needs.find((n) => n.type === "payments")!.mustHave).toBe(false);
  });

  it("our rules catch BullMQ, which stack-analyser misses", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "hca-"));
    cpSync(SAMPLE, dir, { recursive: true });
    const pj = path.join(dir, "api/package.json");
    const pkg = JSON.parse(readFileSync(pj, "utf8"));
    pkg.dependencies.bullmq = "^5.0.0";
    writeFileSync(pj, JSON.stringify(pkg, null, 2));
    const r = await scanRepo(dir);
    const w = r.needs.find((n) => n.type === "worker")!;
    expect(w.evidence).toBe("api/package.json (bullmq)");
    expect(w.source).toBe("rules");
  });

  it("knows which files can change the bill", () => {
    expect(COST_RELEVANT_FILE.test("api/package.json")).toBe(true);
    expect(COST_RELEVANT_FILE.test("docker-compose.yml")).toBe(true);
    expect(COST_RELEVANT_FILE.test("web/src/App.jsx")).toBe(false);
    expect(COST_RELEVANT_FILE.test("README.md")).toBe(false);
  });
});
