import { BASELINE_FEATURES, FEATURE_LABELS, HOST_META, NEED_TO_FEATURE, companyFeatures } from "./hosts.js";
import { priceCompany, priceHost, selfHostedBoxes, type PricingContext } from "./pricing.js";
import { SCENARIO_FACTORS, mauAtMonth, sizeLoad } from "./sizing.js";
import { ALL_HOSTS, type EstimateInput, type FeatureValue, type HostFeature, type HostId, type HostStageCost, type Load, type Need } from "./types.js";

export interface GateCheck {
  feature: string;
  label: string;
  need: string;
  value: FeatureValue | "unknown";
  note?: string;
  checkedAt?: string;
  stale?: boolean;
}

export interface HostResult {
  host: HostId;
  name: string;
  eligible: boolean;
  priced: boolean;
  excludedReasons: string[];
  flags: string[]; // qualifies but with a weakness (partial must-have, missing failover ...)
  gate: GateCheck[];
  stages: Record<string, HostStageCost & { load: Load }>;
  monthly: { month: number; mau: number; inr: number }[]; // month 0..12
  total12mInr: number; // months 0..11
  scenarioMonth12: { low: number; expected: number; high: number };
  scores?: { cost: number; features: number; effort: number; total: number };
  rank?: number;
}

export interface EstimateResult {
  hosts: HostResult[];
  ranking: HostId[]; // eligible + priced hosts, best first
  cheapestByStage: Record<string, HostId | null>; // among hosts that pass the gate
  cheapestAnyByStage: Record<string, HostId | null>; // among all priced hosts, gate ignored
  recommendation: HostId | null;
  stages: { key: string; label: string; month: number; mau: number; load: Load }[];
  warnings: string[];
  priceDates: { oldest?: string; newest?: string };
  weights: EstimateInput["weights"];
  scenario: string;
}

const HOURS = 730;

function daysBetween(a: string, b: string) {
  return Math.floor((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

/** Everything the screen needs, from approved needs + growth + stored prices. Pure. */
export function estimate(input: EstimateInput): EstimateResult {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const factor = SCENARIO_FACTORS[input.scenario ?? "expected"];
  const a = input.growth.assumptions;
  const ctx: PricingContext = {
    prices: input.prices,
    company: input.company,
    selfHosted: input.selfHosted,
    fxInrPerUsd: input.fxInrPerUsd,
    hoursPerMonth: input.hoursPerMonth ?? HOURS,
  };
  const needs = input.needs;
  const warnings: string[] = [];

  const features: HostFeature[] = [
    ...input.features.filter((f) => f.host !== "company"),
    ...companyFeatures(input.company, input.company.ratesUpdatedAt ?? today),
  ];
  const featureOf = (host: HostId, key: string) => features.find((f) => f.host === host && f.feature === key);

  const stages = input.growth.stages.map((s) => ({ ...s, mau: s.mau * factor, load: sizeLoad(s.mau * factor, a) }));
  const scaledStages = stages.map((s) => ({ month: s.month, mau: s.mau }));
  const rawStages = input.growth.stages.map((s) => ({ month: s.month, mau: s.mau }));

  const bannedHosts = new Set<string>([
    ...input.company.bannedServices.map((s) => s.toLowerCase().trim()),
    ...needs.filter((n) => n.type === "ban_host" && n.detail?.host).map((n) => String(n.detail!.host).toLowerCase()),
  ]);

  const results: HostResult[] = [];
  for (const host of ALL_HOSTS) {
    if (host === "company" && !input.company.enabled) continue;
    const excludedReasons: string[] = [];
    const flags: string[] = [];
    const gate: GateCheck[] = [];

    if (bannedHosts.has(host) || bannedHosts.has(HOST_META[host].name.toLowerCase())) excludedReasons.push("Banned by company policy");

    // 1. Gate: must-haves decide who qualifies.
    for (const n of needs.filter((x) => x.mustHave)) {
      const key = NEED_TO_FEATURE[n.type];
      if (!key) continue;
      const f = featureOf(host, key);
      const stale = f ? daysBetween(f.checkedAt, today) > 30 : false;
      gate.push({ feature: key, label: FEATURE_LABELS[key] ?? key, need: n.type, value: f?.value ?? "unknown", note: f?.note, checkedAt: f?.checkedAt, stale });
      if (!f || f.value === "no") excludedReasons.push(`Misses must-have: ${FEATURE_LABELS[key] ?? key}${f?.note ? ` (${f.note})` : ""}`);
      else if (f.value === "partial") flags.push(`${FEATURE_LABELS[key] ?? key}: ${f.note ?? "partial"}`);
    }
    for (const key of BASELINE_FEATURES) {
      const f = featureOf(host, key);
      if (f && f.value !== "yes" && !flags.some((x) => x.startsWith(FEATURE_LABELS[key]))) flags.push(`${FEATURE_LABELS[key]}: ${f.note ?? f.value}`);
    }

    // 2. Price each stage the team entered.
    const stageCosts: HostResult["stages"] = {};
    let priced = true;
    for (const s of stages) {
      const c = priceHost(host, s.load, needs, ctx);
      if (!Number.isFinite(c.monthlyInr)) priced = false;
      stageCosts[s.key] = { ...c, load: s.load };
    }
    if (host === "company") {
      if (!priced) excludedReasons.push("No company rates yet: fill in the company hosting form");
      const cap = input.company.availableServers;
      if (cap != null) {
        const peak = Math.max(...stages.map((s) => priceCompany(s.load, needs, ctx).vmsNeeded));
        if (peak > cap) excludedReasons.push(`Needs ${peak} VMs at peak, company has ${cap} free`);
      }
    }

    // 3. Month-by-month curve, used for the 12-month cost and the chart.
    const monthly: HostResult["monthly"] = [];
    for (let m = 0; m <= 12; m++) {
      const mau = mauAtMonth(scaledStages, m);
      const c = priceHost(host, sizeLoad(mau, a), needs, ctx);
      monthly.push({ month: m, mau, inr: c.monthlyInr });
    }
    const total12mInr = monthly.slice(0, 12).reduce((t, x) => t + x.inr, 0);

    const lastMonth = Math.max(...rawStages.map((s) => s.month));
    const scen = (k: keyof typeof SCENARIO_FACTORS) =>
      priceHost(host, sizeLoad(mauAtMonth(rawStages, lastMonth) * SCENARIO_FACTORS[k], a), needs, ctx).monthlyInr;

    if (host === "self") {
      const boxes = selfHostedBoxes(stages[stages.length - 1].load, needs, input.selfHosted);
      if (boxes > 1) flags.push(`Needs ${boxes} physical servers by the last stage`);
    }

    results.push({
      host,
      name: HOST_META[host].name,
      eligible: excludedReasons.length === 0,
      priced,
      excludedReasons,
      flags,
      gate,
      stages: stageCosts,
      monthly,
      total12mInr,
      scenarioMonth12: { low: scen("low"), expected: scen("expected"), high: scen("high") },
    });
  }

  // 4. Score the hosts that are left.
  const ranked = results.filter((r) => r.eligible && r.priced);
  const minTotal = Math.min(...ranked.map((r) => r.total12mInr));
  const niceKeys = [
    ...new Set([
      ...needs.filter((n) => !n.mustHave).map((n) => NEED_TO_FEATURE[n.type]).filter((k): k is string => !!k),
      ...BASELINE_FEATURES,
    ]),
  ];
  const wsum = input.weights.cost + input.weights.features + input.weights.effort || 1;
  for (const r of ranked) {
    const cost = minTotal / r.total12mInr;
    const fv: number[] = niceKeys.map((k) => {
      const v = featureOf(r.host, k)?.value;
      return v === "yes" ? 1 : v === "partial" ? 0.5 : 0;
    });
    const feat = fv.length ? fv.reduce((x, y) => x + y, 0) / fv.length : 1;
    const effort = HOST_META[r.host].effort;
    const total = (100 * (input.weights.cost * cost + input.weights.features * feat + input.weights.effort * effort)) / wsum;
    r.scores = { cost: cost * 100, features: feat * 100, effort: effort * 100, total };
  }
  ranked.sort((x, y) => y.scores!.total - x.scores!.total);
  ranked.forEach((r, i) => (r.rank = i + 1));

  const cheapestByStage: Record<string, HostId | null> = {};
  const cheapestAnyByStage: Record<string, HostId | null> = {};
  for (const s of stages) {
    const byCost = (list: HostResult[]) => [...list].sort((x, y) => x.stages[s.key].monthlyInr - y.stages[s.key].monthlyInr)[0]?.host ?? null;
    cheapestByStage[s.key] = byCost(results.filter((r) => r.eligible && r.priced));
    cheapestAnyByStage[s.key] = byCost(results.filter((r) => r.priced));
  }

  // Staleness of prices (risk slide: warn after 30 days).
  const dates = Object.values(input.prices)
    .flatMap((b) => Object.values(b ?? {}))
    .map((p) => p!.effectiveDate)
    .filter(Boolean)
    .sort();
  if (dates.length && daysBetween(dates[0], today) > 30) warnings.push(`Some prices were checked on ${dates[0]}, more than 30 days ago. Reload prices.`);
  const staleFeatures = features.filter((f) => f.host !== "company" && daysBetween(f.checkedAt, today) > 30);
  if (staleFeatures.length) warnings.push(`${staleFeatures.length} host feature checks are older than 30 days.`);
  if (!needs.some((n) => n.type === "app_server")) warnings.push("No app server need in the approved list; pricing assumes one anyway.");

  return {
    hosts: results,
    ranking: ranked.map((r) => r.host),
    cheapestByStage,
    cheapestAnyByStage,
    recommendation: ranked[0]?.host ?? null,
    stages: stages.map(({ key, label, month, mau, load }) => ({ key, label, month, mau, load })),
    warnings,
    priceDates: { oldest: dates[0], newest: dates[dates.length - 1] },
    weights: input.weights,
    scenario: input.scenario ?? "expected",
  };
}

export interface NeedsDiff {
  added: Need[];
  removed: Need[];
}

export function diffNeeds(before: Need[], after: Need[]): NeedsDiff {
  const key = (n: Need) => `${n.type}|${n.detail?.host ?? ""}`;
  const b = new Map(before.map((n) => [key(n), n]));
  const a = new Map(after.map((n) => [key(n), n]));
  return {
    added: [...a.entries()].filter(([k]) => !b.has(k)).map(([, n]) => n),
    removed: [...b.entries()].filter(([k]) => !a.has(k)).map(([, n]) => n),
  };
}

/** What a commit changes: cost delta per host at each stage, and whether the recommendation moves. */
export function compareEstimates(before: EstimateResult, after: EstimateResult) {
  const byHost: Record<string, Record<string, { before: number; after: number; delta: number }>> = {};
  for (const h of after.hosts) {
    const bh = before.hosts.find((x) => x.host === h.host);
    byHost[h.host] = {};
    for (const s of after.stages) {
      const b = bh?.stages[s.key]?.monthlyInr ?? NaN;
      const x = h.stages[s.key]?.monthlyInr ?? NaN;
      byHost[h.host][s.key] = { before: b, after: x, delta: x - b };
    }
  }
  return {
    byHost,
    recommendationBefore: before.recommendation,
    recommendationAfter: after.recommendation,
    recommendationChanged: before.recommendation !== after.recommendation,
    cheapestBefore: before.cheapestByStage,
    cheapestAfter: after.cheapestByStage,
    rankBefore: before.ranking,
    rankAfter: after.ranking,
  };
}
