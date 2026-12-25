// Price loader (slide 9). Loads a handful of Mumbai-area on-demand prices and stores them with today's date.
// - Azure: Retail Prices API, no sign-in. Tested.
// - Google Cloud: Cloud Billing Catalog API, needs GCP_API_KEY. CPU and memory are separate SKUs.
// - AWS: Price List Query API needs IAM credentials, so the POC uses Infracost's Cloud Pricing API (INFRACOST_API_KEY),
//   the fallback the guide suggests. GCP and AWS loaders are untested until keys are provided.
import type { PriceRow } from "../engine/types.js";

const today = () => new Date().toISOString().slice(0, 10);
const HOURS = 730;

export interface LoaderReport {
  provider: string;
  loaded: PriceRow[];
  skipped: string[];
  error?: string;
}

// ---------------- Azure ----------------
async function azureQuery(filter: string): Promise<any[]> {
  const items: any[] = [];
  let url: string | null = `https://prices.azure.com/api/retail/prices?$filter=${encodeURIComponent(filter)}`;
  for (let page = 0; url && page < 10; page++) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Azure prices API ${res.status}`);
    const body: any = await res.json();
    items.push(...(body.Items ?? []));
    url = body.NextPageLink ?? null; // results come in pages
  }
  return items;
}

export async function loadAzure(region = "centralindia"): Promise<LoaderReport> {
  const loaded: PriceRow[] = [];
  const skipped: string[] = [];
  const row = (item: PriceRow["item"], unitPrice: number, unit: string, sku: string): PriceRow => ({
    provider: "azure",
    item,
    region,
    unit,
    unitPrice,
    currency: "USD",
    sku,
    source: "Azure Retail Prices API",
    effectiveDate: today(),
  });
  // Filter values are case sensitive.
  const vm = await azureQuery(`serviceName eq 'Virtual Machines' and armRegionName eq '${region}' and armSkuName eq 'Standard_D2s_v5' and priceType eq 'Consumption'`);
  const linux = vm.find((i) => !/Windows/.test(i.productName) && !/Spot|Low Priority/.test(i.skuName));
  if (linux) loaded.push(row("app_server_hour", linux.unitPrice, "hour", "D2s v5 (Linux)"));
  else skipped.push("app_server_hour");

  const pg = await azureQuery(
    `serviceName eq 'Azure Database for PostgreSQL' and armRegionName eq '${region}' and priceType eq 'Consumption' and contains(productName,'Flexible Server General Purpose Ddsv5')`,
  );
  const pg2 = pg.find((i) => i.skuName === "2 vCore" && i.meterName === "vCore") ?? pg.find((i) => i.skuName === "1 vCore");
  if (pg2) {
    const perHour = pg2.skuName === "2 vCore" ? pg2.unitPrice : pg2.unitPrice * 2;
    loaded.push(row("postgresql_month", Math.round(perHour * HOURS * 100) / 100, "month", "Flexible Server D2ds v5 compute (2 vCore × 730 h)"));
  } else skipped.push("postgresql_month");

  const blob = await azureQuery(`serviceName eq 'Storage' and armRegionName eq '${region}' and skuName eq 'Hot LRS' and meterName eq 'Hot LRS Data Stored'`);
  const b = blob.find((i) => i.productName === "Blob Storage" && Number(i.tierMinimumUnits) === 0);
  if (b) loaded.push(row("storage_gb_month", b.unitPrice, "GB-month", "Blob Storage Hot LRS"));
  else skipped.push("storage_gb_month");

  const redis = await azureQuery(`serviceName eq 'Redis Cache' and armRegionName eq '${region}' and priceType eq 'Consumption' and skuName eq 'C1'`);
  const r = redis.find((i) => /Basic/.test(i.productName) && i.meterName === "C1 Cache");
  if (r) loaded.push(row("redis_month", Math.round(r.unitPrice * HOURS * 100) / 100, "month", "Azure Cache for Redis Basic C1 (730 h)"));
  else skipped.push("redis_month");

  skipped.push("egress_gb (tiered internet egress kept from stored price)");
  return { provider: "azure", loaded, skipped };
}

// ---------------- Google Cloud ----------------
const GCP_COMPUTE_SERVICE = "6F81-5844-456A";
const GCP_CLOUDSQL_SERVICE = "9662-B51E-5089";

async function gcpSkus(service: string, key: string): Promise<any[]> {
  const skus: any[] = [];
  let token = "";
  for (let page = 0; page < 40; page++) {
    const url = `https://cloudbilling.googleapis.com/v1/services/${service}/skus?key=${key}&currencyCode=USD&pageSize=5000${token ? `&pageToken=${token}` : ""}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Cloud Billing Catalog API ${res.status}`);
    const body: any = await res.json();
    skus.push(...(body.skus ?? []));
    token = body.nextPageToken ?? "";
    if (!token) break;
  }
  return skus;
}
const unitPrice = (sku: any) => {
  const tiers = sku?.pricingInfo?.[0]?.pricingExpression?.tieredRates ?? [];
  const t = tiers[tiers.length > 1 ? 1 : 0] ?? tiers[0];
  return t ? Number(t.unitPrice.units ?? 0) + Number(t.unitPrice.nanos ?? 0) / 1e9 : NaN;
};

export async function loadGcp(region = "asia-south1"): Promise<LoaderReport> {
  const key = process.env.GCP_API_KEY;
  if (!key) return { provider: "gcp", loaded: [], skipped: ["all"], error: "GCP_API_KEY not set" };
  const loaded: PriceRow[] = [];
  const skipped: string[] = [];
  const row = (item: PriceRow["item"], price: number, unit: string, sku: string): PriceRow => ({
    provider: "gcp",
    item,
    region,
    unit,
    unitPrice: Math.round(price * 10000) / 10000,
    currency: "USD",
    sku,
    source: "Cloud Billing Catalog API",
    effectiveDate: today(),
  });
  const inRegion = (s: any) => (s.serviceRegions ?? []).includes(region) && s.category?.usageType === "OnDemand";
  const compute = (await gcpSkus(GCP_COMPUTE_SERVICE, key)).filter(inRegion);
  // CPU and memory are priced as separate items: e2-standard-2 = 2 vCPU + 8 GiB.
  const core = compute.find((s) => /^E2 Instance Core running in/.test(s.description));
  const ram = compute.find((s) => /^E2 Instance Ram running in/.test(s.description));
  if (core && ram) loaded.push(row("app_server_hour", 2 * unitPrice(core) + 8 * unitPrice(ram), "hour", "e2-standard-2 (2 × E2 core + 8 × E2 RAM)"));
  else skipped.push("app_server_hour");
  skipped.push("egress_gb (tiered by destination; kept from stored price)");

  const sql = (await gcpSkus(GCP_CLOUDSQL_SERVICE, key)).filter(inRegion);
  const sCore = sql.find((s) => /Cloud SQL for PostgreSQL: Zonal - vCPU in/.test(s.description));
  const sRam = sql.find((s) => /Cloud SQL for PostgreSQL: Zonal - RAM in/.test(s.description));
  if (sCore && sRam) loaded.push(row("postgresql_month", (2 * unitPrice(sCore) + 7.5 * unitPrice(sRam)) * HOURS, "month", "Cloud SQL PostgreSQL 2 vCPU 7.5 GB zonal (730 h)"));
  else skipped.push("postgresql_month");
  skipped.push("storage_gb_month (kept from stored price)", "redis_month (kept from stored price)");
  return { provider: "gcp", loaded, skipped };
}

// ---------------- AWS via Infracost Cloud Pricing API ----------------
async function infracost(query: string, key: string): Promise<any> {
  const res = await fetch("https://pricing.api.infracost.io/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Api-Key": key },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`Infracost pricing API ${res.status}`);
  const body: any = await res.json();
  if (body.errors) throw new Error(body.errors.map((e: any) => e.message).join("; "));
  return body.data;
}
const firstUsd = (data: any) => Number(data?.products?.[0]?.prices?.[0]?.USD ?? NaN);

export async function loadAws(region = "ap-south-1"): Promise<LoaderReport> {
  const key = process.env.INFRACOST_API_KEY;
  if (!key) return { provider: "aws", loaded: [], skipped: ["all"], error: "INFRACOST_API_KEY not set (AWS Price List needs IAM; Infracost is the fallback)" };
  const loaded: PriceRow[] = [];
  const skipped: string[] = [];
  const row = (item: PriceRow["item"], price: number, unit: string, sku: string): PriceRow => ({
    provider: "aws",
    item,
    region,
    unit,
    unitPrice: Math.round(price * 10000) / 10000,
    currency: "USD",
    sku,
    source: "Infracost Cloud Pricing API (AWS list prices)",
    effectiveDate: today(),
  });
  const ec2 = await infracost(
    `{ products(filter: { vendorName: "aws", service: "AmazonEC2", productFamily: "Compute Instance", region: "${region}", attributeFilters: [
      { key: "instanceType", value: "m6i.large" }, { key: "operatingSystem", value: "Linux" }, { key: "tenancy", value: "Shared" },
      { key: "capacitystatus", value: "Used" }, { key: "preInstalledSw", value: "NA" } ] }) { prices(filter: { purchaseOption: "on_demand" }) { USD } } }`,
    key,
  );
  const e = firstUsd(ec2);
  if (Number.isFinite(e)) loaded.push(row("app_server_hour", e, "hour", "m6i.large"));
  else skipped.push("app_server_hour");
  const rds = await infracost(
    `{ products(filter: { vendorName: "aws", service: "AmazonRDS", productFamily: "Database Instance", region: "${region}", attributeFilters: [
      { key: "instanceType", value: "db.m6i.large" }, { key: "databaseEngine", value: "PostgreSQL" }, { key: "deploymentOption", value: "Single-AZ" } ] }) { prices(filter: { purchaseOption: "on_demand" }) { USD } } }`,
    key,
  );
  const r = firstUsd(rds);
  if (Number.isFinite(r)) loaded.push(row("postgresql_month", r * HOURS, "month", "db.m6i.large Single-AZ (730 h)"));
  else skipped.push("postgresql_month");
  skipped.push("storage_gb_month, egress_gb, redis_month (kept from stored price)");
  return { provider: "aws", loaded, skipped };
}

export async function loadAllPrices(): Promise<LoaderReport[]> {
  const reports: LoaderReport[] = [];
  for (const [name, fn] of [
    ["azure", loadAzure],
    ["gcp", loadGcp],
    ["aws", loadAws],
  ] as const) {
    try {
      reports.push(await fn());
    } catch (e: any) {
      reports.push({ provider: name, loaded: [], skipped: [], error: String(e?.message ?? e) });
    }
  }
  return reports;
}
