import { describe, expect, it } from "vitest";
import {
  DEFAULT_ASSUMPTIONS,
  DEFAULT_COMPANY,
  DEFAULT_SELF_HOSTED,
  DEFAULT_WEIGHTS,
  diffNeeds,
  compareEstimates,
  estimate,
  mauAtMonth,
  sizeLoad,
  toPriceBook,
  type EstimateInput,
  type Need,
} from "../src/engine/index.js";
import { DEFAULT_FX_INR_PER_USD, SEED_FEATURES, SEED_PRICES } from "../src/prices/seed.js";

const stages = [
  { key: "launch", label: "Launch", month: 0, mau: 1_000 },
  { key: "month6", label: "Month 6", month: 6, mau: 10_000 },
  { key: "month12", label: "Month 12", month: 12, mau: 50_000 },
];

// The slide 12 setup: app servers, PostgreSQL, files and data out. No cache.
const slide12Needs: Need[] = [
  { type: "app_server", mustHave: true, status: "built", evidence: "api/package.json" },
  { type: "postgresql", mustHave: true, status: "built", evidence: "api/package.json" },
  { type: "object_storage", mustHave: true, status: "built", evidence: "api/package.json" },
];

function input(over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    needs: slide12Needs,
    growth: { stages, assumptions: DEFAULT_ASSUMPTIONS },
    prices: toPriceBook(SEED_PRICES),
    features: SEED_FEATURES,
    company: DEFAULT_COMPANY,
    selfHosted: DEFAULT_SELF_HOSTED,
    weights: DEFAULT_WEIGHTS,
    fxInrPerUsd: DEFAULT_FX_INR_PER_USD,
    today: "2026-12-24",
    ...over,
  };
}

const k = (inr: number) => Math.round(inr / 100) / 10; // ₹ thousand, one decimal, like the slide

describe("slide 8: users become load, and load becomes servers", () => {
  const rows = [
    { mau: 1_000, daily: 200, req: 10_000, peak: 0.6, files: 20, out: 15, servers: 1 },
    { mau: 10_000, daily: 2_000, req: 100_000, peak: 5.8, files: 200, out: 150, servers: 1 },
    { mau: 50_000, daily: 10_000, req: 500_000, peak: 28.9, files: 1_000, out: 750, servers: 2 },
  ];
  for (const r of rows) {
    it(`${r.mau.toLocaleString()} monthly users`, () => {
      const l = sizeLoad(r.mau, DEFAULT_ASSUMPTIONS);
      expect(l.dailyUsers).toBeCloseTo(r.daily, 6);
      expect(l.requestsPerDay).toBeCloseTo(r.req, 6);
      expect(Math.round(l.peakRps * 10) / 10).toBe(r.peak);
      expect(l.storageGb).toBeCloseTo(r.files, 6);
      expect(l.egressGb).toBeCloseTo(r.out, 6);
      expect(l.appServers).toBe(r.servers);
    });
  }
});

describe("slide 12: the cheapest host changes by month 12", () => {
  const res = estimate(input());
  const at = (host: string, stage: string) => k(res.hosts.find((h) => h.host === host)!.stages[stage].monthlyInr);

  it("reproduces every bar on the chart (₹ thousand per month)", () => {
    const expected: Record<string, [number, number, number]> = {
      aws: [23.4, 24.3, 39.2],
      azure: [23.4, 24.3, 39.4],
      gcp: [16.8, 18.7, 32.6],
      self: [25.6, 25.6, 25.6],
    };
    for (const [host, vals] of Object.entries(expected)) {
      expect([at(host, "launch"), at(host, "month6"), at(host, "month12")]).toEqual(vals);
    }
  });

  it("self-hosting totals ₹25,634 a month (slide 11)", () => {
    expect(Math.round(res.hosts.find((h) => h.host === "self")!.stages.launch.monthlyInr)).toBe(25_634);
  });

  it("Google Cloud is cheapest at launch and month 6, self-hosting at month 12", () => {
    expect(res.cheapestByStage).toEqual({ launch: "gcp", month6: "gcp", month12: "self" });
  });

  it("company hosting is left out because there are no rates yet", () => {
    const c = res.hosts.find((h) => h.host === "company")!;
    expect(c.eligible).toBe(false);
    expect(c.excludedReasons.join(" ")).toMatch(/No company rates/);
  });

  it("self-hosting is flagged for missing failover", () => {
    expect(res.hosts.find((h) => h.host === "self")!.flags.join(" ")).toMatch(/failover/i);
  });

  it("at a Cloud SQL price of $157 the order of hosts stays the same (slide 21 footnote)", () => {
    const prices = toPriceBook(SEED_PRICES.map((p) => (p.provider === "gcp" && p.item === "postgresql_month" ? { ...p, unitPrice: 157 } : p)));
    const r2 = estimate(input({ prices }));
    expect(r2.cheapestByStage).toEqual(res.cheapestByStage);
    for (const s of ["launch", "month6", "month12"]) {
      const order = (r: typeof res) =>
        r.hosts.filter((h) => h.priced).sort((a, b) => a.stages[s].monthlyInr - b.stages[s].monthlyInr).map((h) => h.host);
      expect(order(r2)).toEqual(order(res));
    }
  });
});

describe("slide 13: a commit adds a BullMQ job queue", () => {
  it("adds ₹5,491 a month on Google Cloud: one extra 2 vCPU worker server", () => {
    const before = estimate(input());
    const after = estimate(input({ needs: [...slide12Needs, { type: "worker", mustHave: true, status: "built", evidence: "api/package.json (bullmq)" }] }));
    const cmp = compareEstimates(before, after);
    expect(Math.round(cmp.byHost.gcp.launch.delta)).toBe(5_491);
    expect(cmp.cheapestAfter.launch).toBe("gcp");
  });

  it("diffNeeds finds the added worker", () => {
    const d = diffNeeds(slide12Needs, [...slide12Needs, { type: "worker", mustHave: true, status: "built", evidence: "x" }]);
    expect(d.added.map((n) => n.type)).toEqual(["worker"]);
    expect(d.removed).toEqual([]);
  });
});

describe("gate and score", () => {
  it("drops public clouds when company hardware is a must-have", () => {
    const res = estimate(input({ needs: [...slide12Needs, { type: "company_hardware", mustHave: true, status: "planned", evidence: "FRD 2.1" }] }));
    expect(res.ranking).toEqual(["self"]);
    expect(res.hosts.find((h) => h.host === "aws")!.excludedReasons[0]).toMatch(/company hardware/i);
  });

  it("removes a host the company has banned", () => {
    const res = estimate(input({ company: { ...DEFAULT_COMPANY, bannedServices: ["azure"] } }));
    expect(res.ranking).not.toContain("azure");
  });

  it("ranks company hosting once rates exist, and applies negotiated cloud discounts", () => {
    const company = {
      ...DEFAULT_COMPANY,
      serverInrMonth: 3_000,
      storageInrPerGbMonth: 1,
      egressInrPerGb: 0,
      cloudDiscounts: { aws: 10 },
    };
    const res = estimate(input({ company }));
    expect(res.ranking).toContain("company");
    const plain = estimate(input());
    const aws = (r: typeof res) => r.hosts.find((h) => h.host === "aws")!.stages.launch.monthlyInr;
    expect(aws(res)).toBeCloseTo(aws(plain) * 0.9, 6);
  });

  it("changing the weights changes the ranking", () => {
    const costOnly = estimate(input({ weights: { cost: 100, features: 0, effort: 0 } }));
    const effortOnly = estimate(input({ weights: { cost: 0, features: 0, effort: 100 } }));
    expect(costOnly.recommendation).toBe("gcp"); // cheapest over 12 months
    expect(effortOnly.ranking[effortOnly.ranking.length - 1]).toBe("self");
  });

  it("high traffic scenario costs more than low", () => {
    const res = estimate(input());
    const aws = res.hosts.find((h) => h.host === "aws")!;
    expect(aws.scenarioMonth12.high).toBeGreaterThan(aws.scenarioMonth12.expected);
    expect(aws.scenarioMonth12.expected).toBeGreaterThan(aws.scenarioMonth12.low);
  });

  it("interpolates monthly users between stages", () => {
    expect(mauAtMonth(stages, 3)).toBe(5_500);
    expect(mauAtMonth(stages, 9)).toBe(30_000);
  });

  it("warns when prices are older than 30 days", () => {
    const res = estimate(input({ today: "2027-03-01" }));
    expect(res.warnings.join(" ")).toMatch(/more than 30 days/);
  });
});

describe("price book", () => {
  it("on the same date, the most recently loaded price wins", () => {
    const seed = { ...SEED_PRICES.find((p) => p.provider === "azure" && p.item === "postgresql_month")!, id: 1 };
    const live = { ...seed, unitPrice: 183.23, id: 2 };
    expect(toPriceBook([live, seed]).azure!.postgresql_month!.unitPrice).toBe(183.23);
  });
});
