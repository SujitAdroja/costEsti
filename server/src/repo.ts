// Data access. Thin functions over SQL; no business logic beyond mapping rows to engine types.
import { getDb } from "./db/index.js";
import {
  DEFAULT_ASSUMPTIONS,
  DEFAULT_COMPANY,
  DEFAULT_SELF_HOSTED,
  DEFAULT_WEIGHTS,
  estimate,
  toPriceBook,
  type CompanySettings,
  type EstimateInput,
  type EstimateResult,
  type Growth,
  type HostFeature,
  type Need,
  type PriceRow,
  type SelfHostedInputs,
  type Weights,
} from "./engine/index.js";
import { DEFAULT_FX_INR_PER_USD, SEED_FEATURES, SEED_PRICES } from "./prices/seed.js";

const q = <T = any>(sql: string, params?: any[]) => getDb().query<T>(sql, params);
export const today = () => new Date().toISOString().slice(0, 10);

// ---------- seed ----------
export async function seedIfEmpty() {
  const { rows } = await q<{ n: number }>("SELECT count(*)::int AS n FROM prices");
  if (rows[0].n === 0) await insertPrices(SEED_PRICES);
  const f = await q<{ n: number }>("SELECT count(*)::int AS n FROM host_features");
  if (f.rows[0].n === 0) for (const x of SEED_FEATURES) await upsertFeature(x);
  if (!(await getSetting("company"))) await setSetting("company", DEFAULT_COMPANY);
  if (!(await getSetting("self_hosted"))) await setSetting("self_hosted", DEFAULT_SELF_HOSTED);
  if (!(await getSetting("fx"))) await setSetting("fx", { inrPerUsd: DEFAULT_FX_INR_PER_USD, date: "2026-12-24" });
}

// ---------- settings ----------
export async function getSetting<T = any>(key: string): Promise<T | null> {
  const { rows } = await q("SELECT value FROM settings WHERE key=$1", [key]);
  return rows[0]?.value ?? null;
}
export async function setSetting(key: string, value: any) {
  await q(
    "INSERT INTO settings(key,value,updated_at) VALUES($1,$2,now()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()",
    [key, JSON.stringify(value)],
  );
}
export const getCompany = async () => ({ ...DEFAULT_COMPANY, ...((await getSetting<CompanySettings>("company")) ?? {}) });
export const getSelfHosted = async () => ({ ...DEFAULT_SELF_HOSTED, ...((await getSetting<SelfHostedInputs>("self_hosted")) ?? {}) });
export const getFx = async () => (await getSetting<{ inrPerUsd: number }>("fx"))?.inrPerUsd ?? DEFAULT_FX_INR_PER_USD;

// ---------- prices & features ----------
export async function insertPrices(rows: PriceRow[]) {
  for (const p of rows) {
    await q(
      `INSERT INTO prices(provider,item,region,unit,unit_price,currency,sku,source,effective_date) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [p.provider, p.item, p.region, p.unit, p.unitPrice, p.currency, p.sku ?? null, p.source ?? null, p.effectiveDate],
    );
  }
}
export async function listPrices(): Promise<(PriceRow & { id: number; loadedAt: string })[]> {
  const { rows } = await q(
    `SELECT id, provider, item, region, unit, unit_price, currency, sku, source, to_char(effective_date,'YYYY-MM-DD') AS effective_date, loaded_at
     FROM prices ORDER BY provider, item, effective_date DESC, id DESC`,
  );
  return rows.map((r) => ({
    id: r.id,
    provider: r.provider,
    item: r.item,
    region: r.region,
    unit: r.unit,
    unitPrice: Number(r.unit_price),
    currency: r.currency,
    sku: r.sku ?? undefined,
    source: r.source ?? undefined,
    effectiveDate: r.effective_date,
    loadedAt: r.loaded_at,
  }));
}
export async function upsertFeature(f: HostFeature) {
  await q(
    `INSERT INTO host_features(host,feature,value,note,checked_at) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT(host,feature) DO UPDATE SET value=EXCLUDED.value, note=EXCLUDED.note, checked_at=EXCLUDED.checked_at`,
    [f.host, f.feature, f.value, f.note ?? null, f.checkedAt],
  );
}
export async function listFeatures(): Promise<HostFeature[]> {
  const { rows } = await q(`SELECT host, feature, value, note, to_char(checked_at,'YYYY-MM-DD') AS checked_at FROM host_features ORDER BY host, feature`);
  return rows.map((r) => ({ host: r.host, feature: r.feature, value: r.value, note: r.note ?? undefined, checkedAt: r.checked_at }));
}

// ---------- projects ----------
export interface ProjectRow {
  id: number;
  name: string;
  repo_url: string | null;
  local_path: string | null;
  branch: string;
  owner: string | null;
  workdir: string | null;
  last_commit: string | null;
  scan_status: string;
  scan_error: string | null;
  growth_suggestion: any;
  created_at: string;
}
export async function createProject(p: { name: string; repoUrl?: string; localPath?: string; branch?: string; owner?: string }) {
  const { rows } = await q<ProjectRow>(
    "INSERT INTO projects(name,repo_url,local_path,branch,owner) VALUES($1,$2,$3,$4,$5) RETURNING *",
    [p.name, p.repoUrl ?? null, p.localPath ?? null, p.branch ?? "main", p.owner ?? null],
  );
  return rows[0];
}
export const getProject = async (id: number) => (await q<ProjectRow>("SELECT * FROM projects WHERE id=$1", [id])).rows[0] ?? null;
export const listProjects = async () => (await q<ProjectRow>("SELECT * FROM projects ORDER BY id DESC")).rows;
export async function updateProject(id: number, fields: Partial<Omit<ProjectRow, "id">>) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(", ");
  const vals = keys.map((k) => {
    const v = (fields as any)[k];
    return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
  });
  await q(`UPDATE projects SET ${sets} WHERE id=$1`, [id, ...vals]);
}
export async function deleteProject(id: number) {
  await q("DELETE FROM projects WHERE id=$1", [id]);
}
export async function findProjectsByRepo(urls: string[]) {
  const norm = (u: string) => u.toLowerCase().replace(/\.git$/, "").replace(/\/$/, "");
  const all = await listProjects();
  const set = new Set(urls.filter(Boolean).map(norm));
  return all.filter((p) => p.repo_url && set.has(norm(p.repo_url)));
}

// ---------- needs ----------
export interface NeedRow extends Need {
  id: number;
  projectId: number;
  pending: "add" | "remove" | null;
  originCommit?: string | null;
}
const mapNeed = (r: any): NeedRow => ({
  id: r.id,
  projectId: r.project_id,
  type: r.type,
  label: r.label ?? undefined,
  mustHave: r.must_have,
  status: r.status,
  evidence: r.evidence,
  source: r.source,
  detail: r.detail ?? {},
  approved: r.approved,
  pending: r.pending ?? null,
  originCommit: r.origin_commit,
});
export const listNeeds = async (projectId: number) =>
  (await q("SELECT * FROM needs WHERE project_id=$1 ORDER BY id", [projectId])).rows.map(mapNeed);

export async function insertNeed(projectId: number, n: Need & { pending?: string | null; originCommit?: string | null }) {
  const { rows } = await q(
    `INSERT INTO needs(project_id,type,label,must_have,status,evidence,source,detail,approved,pending,origin_commit)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [projectId, n.type, n.label ?? null, n.mustHave, n.status, n.evidence, n.source ?? "manual", JSON.stringify(n.detail ?? {}), n.approved ?? false, n.pending ?? null, n.originCommit ?? null],
  );
  return mapNeed(rows[0]);
}
export async function updateNeed(id: number, n: Partial<NeedRow>) {
  const map: Record<string, string> = {
    type: "type",
    label: "label",
    mustHave: "must_have",
    status: "status",
    evidence: "evidence",
    source: "source",
    detail: "detail",
    approved: "approved",
    pending: "pending",
  };
  const keys = Object.keys(n).filter((k) => map[k]);
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${map[k]}=$${i + 2}`).join(", ");
  const vals = keys.map((k) => (k === "detail" ? JSON.stringify((n as any)[k] ?? {}) : (n as any)[k]));
  await q(`UPDATE needs SET ${sets} WHERE id=$1`, [id, ...vals]);
}
export const deleteNeed = (id: number) => q("DELETE FROM needs WHERE id=$1", [id]);
export const deleteNeedsWhere = (projectId: number, where: string) => q(`DELETE FROM needs WHERE project_id=$1 AND ${where}`, [projectId]);

// ---------- growth ----------
export function defaultGrowth(): Growth & { scenario: string; weights: Weights } {
  return {
    stages: [
      { key: "launch", label: "Launch", month: 0, mau: 1_000 },
      { key: "month6", label: "Month 6", month: 6, mau: 10_000 },
      { key: "month12", label: "Month 12", month: 12, mau: 50_000 },
    ],
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    preset: "saas",
    scenario: "expected",
    weights: { ...DEFAULT_WEIGHTS },
  };
}
export async function getGrowth(projectId: number) {
  const { rows } = await q("SELECT * FROM growth WHERE project_id=$1", [projectId]);
  const d = defaultGrowth();
  if (!rows[0]) return d;
  const r = rows[0];
  return {
    stages: r.stages,
    assumptions: { ...d.assumptions, ...r.assumptions },
    preset: r.preset ?? undefined,
    scenario: r.scenario ?? "expected",
    weights: { ...d.weights, ...(r.weights ?? {}) },
  };
}
export async function saveGrowth(projectId: number, g: ReturnType<typeof defaultGrowth>) {
  await q(
    `INSERT INTO growth(project_id,stages,assumptions,preset,scenario,weights,updated_at) VALUES($1,$2,$3,$4,$5,$6,now())
     ON CONFLICT(project_id) DO UPDATE SET stages=EXCLUDED.stages, assumptions=EXCLUDED.assumptions, preset=EXCLUDED.preset,
       scenario=EXCLUDED.scenario, weights=EXCLUDED.weights, updated_at=now()`,
    [projectId, JSON.stringify(g.stages), JSON.stringify(g.assumptions), g.preset ?? null, g.scenario, JSON.stringify(g.weights)],
  );
}

// ---------- documents ----------
export async function insertDocument(projectId: number, filename: string, text: string, reader: string) {
  const { rows } = await q("INSERT INTO documents(project_id,filename,text,reader) VALUES($1,$2,$3,$4) RETURNING id, filename, reader, created_at", [
    projectId,
    filename,
    text,
    reader,
  ]);
  return rows[0];
}
export const listDocuments = async (projectId: number) =>
  (await q("SELECT id, filename, reader, length(text) AS chars, created_at FROM documents WHERE project_id=$1 ORDER BY id", [projectId])).rows;

// ---------- estimates ----------
/** Builds the exact engine input from the database, so it can be saved alongside the result. */
export async function buildInput(projectId: number, needs: Need[], overrides: Partial<{ growth: any; weights: Weights; scenario: string }> = {}) {
  const g = { ...(await getGrowth(projectId)), ...(overrides.growth ?? {}) };
  const priceRows = await listPrices();
  const input: EstimateInput = {
    needs: needs.map(({ type, label, mustHave, status, evidence, source, detail }) => ({ type, label, mustHave, status, evidence, source, detail })),
    growth: { stages: g.stages, assumptions: g.assumptions, preset: g.preset },
    prices: toPriceBook(priceRows),
    features: await listFeatures(),
    company: await getCompany(),
    selfHosted: await getSelfHosted(),
    weights: overrides.weights ?? g.weights,
    fxInrPerUsd: await getFx(),
    scenario: (overrides.scenario ?? g.scenario ?? "expected") as any,
    today: today(),
  };
  return input;
}

export const approvedNeeds = (all: NeedRow[]) => all.filter((n) => n.approved && n.pending !== "add");

export async function computeEstimate(projectId: number, overrides: Parameters<typeof buildInput>[2] = {}) {
  const needs = approvedNeeds(await listNeeds(projectId));
  const input = await buildInput(projectId, needs, overrides);
  return { input, result: estimate(input) };
}

export async function saveEstimate(
  projectId: number,
  e: { input: EstimateInput; result: EstimateResult; trigger: string; status?: string; commit?: string | null; diff?: any; message?: string },
) {
  const { rows } = await q(
    `INSERT INTO estimates(project_id,commit_sha,trigger,status,inputs,result,diff,price_date,message) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, created_at`,
    [
      projectId,
      e.commit ?? null,
      e.trigger,
      e.status ?? "current",
      JSON.stringify(e.input),
      JSON.stringify(e.result),
      e.diff ? JSON.stringify(e.diff) : null,
      e.result.priceDates.newest ?? null,
      e.message ?? null,
    ],
  );
  return rows[0];
}
export async function listEstimates(projectId: number, where = "true") {
  const { rows } = await q(
    `SELECT id, commit_sha, trigger, status, diff, message, to_char(price_date,'YYYY-MM-DD') AS price_date, created_at,
            result->'recommendation' AS recommendation, result->'cheapestByStage' AS cheapest
     FROM estimates WHERE project_id=$1 AND ${where} ORDER BY id DESC LIMIT 50`,
    [projectId],
  );
  return rows;
}
export const getEstimate = async (id: number) => (await q("SELECT * FROM estimates WHERE id=$1", [id])).rows[0] ?? null;
export const setEstimateStatus = (id: number, status: string) => q("UPDATE estimates SET status=$2 WHERE id=$1", [id, status]);

// ---------- jobs ----------
export async function enqueue(type: string, payload: any) {
  const { rows } = await q("INSERT INTO jobs(type,payload) VALUES($1,$2) RETURNING id", [type, JSON.stringify(payload)]);
  return rows[0].id as number;
}
export const getJob = async (id: number) => (await q("SELECT * FROM jobs WHERE id=$1", [id])).rows[0] ?? null;
export const listJobs = async (limit = 30) => (await q("SELECT id, type, status, error, created_at, finished_at, payload FROM jobs ORDER BY id DESC LIMIT $1", [limit])).rows;
