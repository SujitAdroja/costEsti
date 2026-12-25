import type { CompanySettings, CostLine, HostId, HostStageCost, Load, Need, PriceBook, PriceItem, SelfHostedInputs } from "./types.js";

export interface PricingContext {
  prices: PriceBook;
  company: CompanySettings;
  selfHosted: SelfHostedInputs;
  fxInrPerUsd: number;
  hoursPerMonth: number;
}

/** What the approved needs ask the host to run. Planned needs count: we price what is coming. */
export function workload(needs: Need[]) {
  const has = (t: Need["type"]) => needs.some((n) => n.type === t);
  return {
    postgresql: has("postgresql"),
    redis: has("redis"),
    objectStorage: has("object_storage"),
    workers: needs.filter((n) => n.type === "worker").length,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function noteLines(needs: Need[]): string[] {
  const notes: string[] = [];
  const has = (t: Need["type"]) => needs.some((n) => n.type === t);
  if (has("payments")) notes.push("Payment gateway fees are charged per transaction, outside hosting.");
  if (has("websockets")) notes.push("WebSockets keep a server always on, so pure scale-to-zero savings do not apply.");
  for (const t of ["search", "video", "reports", "ai"] as const) {
    if (has(t)) notes.push(`Planned feature "${t}" is not priced in this POC.`);
  }
  if (has("mongodb")) notes.push("MongoDB detected: not priced in this POC.");
  if (has("mysql")) notes.push("MySQL detected: priced as PostgreSQL is not; not priced in this POC.");
  return notes;
}

/** Price one public cloud for one month of load. Plain multiplication of stored prices. */
export function priceCloud(host: "aws" | "azure" | "gcp", load: Load, needs: Need[], ctx: PricingContext): HostStageCost {
  const book = ctx.prices[host] ?? {};
  const w = workload(needs);
  const lines: CostLine[] = [];
  const notes = noteLines(needs);
  const fx = ctx.fxInrPerUsd;

  const add = (item: PriceItem, label: string, quantity: number, unit: string, multiplier = 1) => {
    const p = book[item];
    if (!p) {
      notes.push(`No stored price for ${item}; line left out.`);
      return;
    }
    const usd = quantity * p.unitPrice * multiplier;
    lines.push({
      item,
      label,
      quantity: round2(quantity),
      unit,
      unitPrice: p.unitPrice,
      currency: p.currency,
      priceDate: p.effectiveDate,
      source: p.source ?? p.sku,
      monthlyInr: p.currency === "USD" ? usd * fx : usd,
    });
  };

  add("app_server_hour", `App servers (2 vCPU, 8 GB) × ${load.appServers}`, load.appServers * ctx.hoursPerMonth, "server-hours");
  if (w.workers > 0) add("app_server_hour", `Worker servers (2 vCPU, 8 GB) × ${w.workers}`, w.workers * ctx.hoursPerMonth, "server-hours");
  if (w.postgresql) add("postgresql_month", "Managed PostgreSQL (2 vCPU)", 1, "instance-month");
  if (w.redis) add("redis_month", "Managed Redis (small)", 1, "instance-month");
  if (w.objectStorage) add("storage_gb_month", "File storage", load.storageGb, "GB-month");
  const free = book.egress_free_gb?.unitPrice ?? 0;
  const billable = Math.max(0, load.egressGb - free);
  add("egress_gb", free > 0 ? `Data out (first ${free} GB free)` : "Data out", billable, "GB");

  const discount = ctx.company.cloudDiscounts?.[host] ?? 0;
  if (discount > 0) {
    const sub = lines.reduce((s, l) => s + l.monthlyInr, 0);
    lines.push({
      item: "company_discount",
      label: `Company negotiated discount (${discount}%)`,
      quantity: 1,
      unit: "discount",
      unitPrice: -discount,
      currency: "INR",
      source: "Company admin form",
      monthlyInr: -(sub * discount) / 100,
    });
  }
  return { host, monthlyInr: lines.reduce((s, l) => s + l.monthlyInr, 0), lines, notes };
}

/** Physical boxes needed when we host it ourselves: enough vCPU and disk for everything. */
export function selfHostedBoxes(load: Load, needs: Need[], s: SelfHostedInputs): number {
  const w = workload(needs);
  const vcpu = (load.appServers + w.workers) * 2 + (w.postgresql ? 2 : 0) + (w.redis ? 1 : 0);
  const disk = (w.objectStorage ? load.storageGb : 0) + (w.postgresql ? 100 : 0);
  return Math.max(1, Math.ceil(vcpu / s.serverVcpu), Math.ceil(disk / s.serverDiskGb));
}

/** Self-hosting with the placeholder inputs from slide 11. Cost stays flat until one box is not enough. */
export function priceSelfHosted(load: Load, needs: Need[], ctx: PricingContext): HostStageCost {
  const s = ctx.selfHosted;
  const boxes = selfHostedBoxes(load, needs, s);
  const line = (item: string, label: string, quantity: number, unit: string, unitPrice: number, note?: string): CostLine => ({
    item,
    label,
    quantity: round2(quantity),
    unit,
    unitPrice: round2(unitPrice),
    currency: "INR",
    source: "Self-hosting inputs (placeholders)",
    monthlyInr: quantity * unitPrice,
    note,
  });
  const lines: CostLine[] = [
    line("server", `Server ₹${s.serverCostInr.toLocaleString("en-IN")} over ${s.serverLifeMonths} months × ${boxes}`, boxes, "server", s.serverCostInr / s.serverLifeMonths),
    line("power", `Power ${s.serverWatts} W, ${ctx.hoursPerMonth} h, ₹${s.powerInrPerKwh}/unit × ${boxes}`, boxes * (s.serverWatts / 1000) * ctx.hoursPerMonth, "kWh", s.powerInrPerKwh),
    line("internet", "Fixed-IP business line", 1, "month", s.internetInrMonth),
    line("backup", "Off-site backup copy", 1, "month", s.backupInrMonth),
    line("admin", `Admin time, ${s.adminHoursPerServer} h per server at ₹${s.adminInrPerHour}`, boxes * s.adminHoursPerServer, "hours", s.adminInrPerHour, "Often left out, and usually the largest line"),
  ];
  const notes = noteLines(needs);
  notes.push(boxes === 1 ? "One server, no failover: a hardware fault takes the app down." : `${boxes} servers, still no managed failover.`);
  return { host: "self", monthlyInr: lines.reduce((t, l) => t + l.monthlyInr, 0), lines, notes };
}

/** Company hosting from the admin form. Returns null monthly cost when rates are missing. */
export function priceCompany(load: Load, needs: Need[], ctx: PricingContext): HostStageCost & { priced: boolean; vmsNeeded: number } {
  const c = ctx.company;
  const w = workload(needs);
  const notes = noteLines(needs);
  const lines: CostLine[] = [];
  const vmsNeeded = load.appServers + w.workers + (w.postgresql && !c.managedPostgres ? 1 : 0);
  const missing: string[] = [];
  const add = (item: string, label: string, quantity: number, unit: string, rate: number | null) => {
    if (rate == null) {
      missing.push(label);
      return;
    }
    lines.push({
      item,
      label,
      quantity: round2(quantity),
      unit,
      unitPrice: rate,
      currency: "INR",
      priceDate: c.ratesUpdatedAt,
      source: c.ratesUpdatedBy ? `Company rates, updated by ${c.ratesUpdatedBy}` : "Company rates",
      monthlyInr: quantity * rate,
    });
  };
  add("vm", `VMs (2 vCPU, 8 GB) × ${load.appServers + w.workers}`, load.appServers + w.workers, "VM-month", c.serverInrMonth);
  if (w.postgresql) {
    if (c.managedPostgres) add("postgresql", "PostgreSQL (platform team)", 1, "instance-month", c.postgresqlInrMonth);
    else add("postgresql_vm", "VM for PostgreSQL (we run it)", 1, "VM-month", c.serverInrMonth);
  }
  if (w.redis) add("redis", "Redis", 1, "instance-month", c.redisInrMonth ?? c.serverInrMonth);
  if (w.objectStorage) add("storage", "File storage", load.storageGb, "GB-month", c.storageInrPerGbMonth);
  add("egress", "Data out", load.egressGb, "GB", c.egressInrPerGb ?? 0);
  const priced = missing.length === 0;
  if (!priced) notes.push(`No company rate yet for: ${missing.join(", ")}.`);
  return { host: "company", monthlyInr: priced ? lines.reduce((t, l) => t + l.monthlyInr, 0) : NaN, lines, notes, priced, vmsNeeded };
}

export function priceHost(host: HostId, load: Load, needs: Need[], ctx: PricingContext): HostStageCost {
  if (host === "self") return priceSelfHosted(load, needs, ctx);
  if (host === "company") return priceCompany(load, needs, ctx);
  return priceCloud(host, load, needs, ctx);
}
