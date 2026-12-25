// Repo scanner: @specfy/stack-analyser plus our own rules file for its gaps (slide 6).
// Output is a list of needs, each with the file path that shows it. No source code leaves this module.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Need, NeedType } from "../engine/types.js";
import { COMPOSE_IMAGE_RULES, DEPENDENCY_RULES, SERVER_FRAMEWORKS, TECH_TO_NEED, NEED_LABELS } from "./rules.js";

export interface Finding {
  type: NeedType;
  evidence: string; // "api/package.json (pg)"
  file: string;
  match: string;
  by: "stack-analyser" | "rules";
}

export interface ScanResult {
  needs: Need[];
  findings: Finding[];
  techs: string[];
  filesScanned: number;
  analyserError?: string;
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", "vendor", ".turbo"]);

function walk(dir: string, root: string, out: string[] = [], depth = 0): string[] {
  if (depth > 6) return out;
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (SKIP_DIRS.has(e)) continue;
    const full = path.join(dir, e);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, root, out, depth + 1);
    else out.push(path.relative(root, full).split(path.sep).join("/"));
  }
  return out;
}

async function runStackAnalyser(dir: string): Promise<{ findings: Finding[]; techs: string[] }> {
  const mod: any = await import("@specfy/stack-analyser");
  await import("@specfy/stack-analyser/dist/autoload.js");
  const res = await mod.analyser({ provider: new mod.FSProvider({ path: dir }) });
  const json = mod.flatten(res, { merge: false }).toJson(dir);
  const findings: Finding[] = [];
  const techs = new Set<string>();
  for (const child of [json, ...(json.childs ?? [])]) {
    const all = [child.tech, ...(child.techs ?? [])].filter(Boolean) as string[];
    const file = String(child.path?.[0] ?? "").replace(/^\//, "") || "(repo)";
    for (const t of all) {
      techs.add(t);
      const type = TECH_TO_NEED[t];
      if (type) findings.push({ type, file, match: t, evidence: `${file} (${t})`, by: "stack-analyser" });
    }
  }
  return { findings, techs: [...techs].sort() };
}

function runRules(dir: string, files: string[]): Finding[] {
  const findings: Finding[] = [];
  for (const file of files) {
    const base = path.posix.basename(file);
    const full = path.join(dir, file);
    if (base === "package.json") {
      let pkg: any;
      try {
        pkg = JSON.parse(readFileSync(full, "utf8"));
      } catch {
        continue;
      }
      // Runtime dependencies only: dev tooling does not run in production.
      const deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.optionalDependencies ?? {}) });
      for (const d of deps) {
        for (const rule of DEPENDENCY_RULES) {
          if (rule.match.test(d)) findings.push({ type: rule.need, file, match: d, evidence: `${file} (${d})`, by: "rules" });
        }
        if (SERVER_FRAMEWORKS.includes(d)) findings.push({ type: "app_server", file, match: d, evidence: `${file} (${d})`, by: "rules" });
      }
      const scripts = JSON.stringify(pkg.scripts ?? {});
      if (/\bworker\b/i.test(scripts)) findings.push({ type: "worker", file, match: "scripts.worker", evidence: `${file} (worker script)`, by: "rules" });
    } else if (/^(docker-)?compose[^/]*\.ya?ml$/.test(base)) {
      const text = readFileSync(full, "utf8");
      for (const m of text.matchAll(/^\s*image:\s*["']?([^\s"']+)["']?/gm)) {
        const image = m[1];
        for (const rule of COMPOSE_IMAGE_RULES) {
          if (rule.match.test(image)) findings.push({ type: rule.need, file, match: image, evidence: `${file} (${image})`, by: "rules" });
        }
      }
    } else if (base === "Procfile") {
      const text = readFileSync(full, "utf8");
      if (/^worker:/m.test(text)) findings.push({ type: "worker", file, match: "Procfile worker", evidence: `${file} (worker process)`, by: "rules" });
    } else if (base === "crontab" || /\.cron$/.test(base)) {
      findings.push({ type: "cron", file, match: base, evidence: file, by: "rules" });
    }
  }
  return findings;
}

/** Scans a checked-out repo or local folder. */
export async function scanRepo(dir: string): Promise<ScanResult> {
  if (!existsSync(dir)) throw new Error(`Folder not found: ${dir}`);
  const files = walk(dir, dir);
  let analyser: { findings: Finding[]; techs: string[] } = { findings: [], techs: [] };
  let analyserError: string | undefined;
  try {
    analyser = await runStackAnalyser(dir);
  } catch (e: any) {
    analyserError = String(e?.message ?? e);
  }
  const findings = [...analyser.findings, ...runRules(dir, files)];

  // Any Node package at all means at least one app server, even with no framework recognised.
  if (!findings.some((f) => f.type === "app_server")) {
    const pkg = files.find((f) => f.endsWith("package.json"));
    if (pkg) findings.push({ type: "app_server", file: pkg, match: "package.json", evidence: `${pkg} (Node app)`, by: "rules" });
  }

  // One need per type, with every piece of evidence beside it.
  const byType = new Map<NeedType, Finding[]>();
  for (const f of findings) {
    const list = byType.get(f.type) ?? [];
    if (!list.some((x) => x.evidence === f.evidence)) list.push(f);
    byType.set(f.type, list);
  }
  const needs: Need[] = [...byType.entries()].map(([type, fs]) => ({
    type,
    label: NEED_LABELS[type] ?? type,
    mustHave: !["payments", "cron"].includes(type),
    status: "built",
    evidence: [...new Set(fs.map((f) => f.evidence))].join("; "),
    source: fs.some((f) => f.by === "stack-analyser") ? "scanner" : "rules",
    detail: { matches: [...new Set(fs.map((f) => f.match))], files: [...new Set(fs.map((f) => f.file))] },
  }));
  const order = Object.keys(NEED_LABELS);
  needs.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  return { needs, findings, techs: analyser.techs, filesScanned: files.length, analyserError };
}

/** Files whose change can change the bill. Pushes that touch none of these are skipped (slide 13). */
export const COST_RELEVANT_FILE = /(^|\/)(package\.json|(docker-)?compose[^/]*\.ya?ml|Dockerfile|Procfile|\.env(\.[^/]*)?|[^/]*\.tf|serverless\.ya?ml|app\.ya?ml|vercel\.json|netlify\.toml|crontab)$/;
