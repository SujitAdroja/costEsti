import type { HostFeature, PriceRow } from "../engine/types.js";

export const SEED_PRICE_DATE = "2026-12-24";
export const DEFAULT_FX_INR_PER_USD = 93.44;

const p = (
  provider: PriceRow["provider"],
  item: PriceRow["item"],
  unitPrice: number,
  unit: string,
  sku: string,
  source: string,
  region: string,
): PriceRow => ({ provider, item, unitPrice, unit, sku, source, region, currency: "USD", effectiveDate: SEED_PRICE_DATE });

/**
 * On-demand Mumbai-area prices behind the build guide's example (slide 21).
 * Redis rows are NOT from the guide: they are rough small-instance figures, marked as such,
 * and should be replaced by the price loader before anyone relies on them.
 */
export const SEED_PRICES: PriceRow[] = [
  // AWS ap-south-1
  p("aws", "app_server_hour", 0.101, "hour", "m6i.large", "ZenoCloud / CodingClave (slide 21)", "ap-south-1"),
  p("aws", "postgresql_month", 176, "month", "db.m6i.large", "Bytebase: RDS db.m6i.large (slide 21)", "ap-south-1"),
  p("aws", "storage_gb_month", 0.025, "GB-month", "S3 Standard", "Slide 21", "ap-south-1"),
  p("aws", "egress_gb", 0.1093, "GB", "Data transfer out", "Slide 21", "ap-south-1"),
  p("aws", "egress_free_gb", 100, "GB", "Free tier data out", "Slide 21", "ap-south-1"),
  p("aws", "redis_month", 36, "month", "cache.t4g.small (approx.)", "APPROXIMATE, not from guide: verify", "ap-south-1"),
  // Azure Central India
  p("azure", "app_server_hour", 0.101, "hour", "D2s v5", "PlayXoft: Azure calculator (slide 21)", "centralindia"),
  p("azure", "postgresql_month", 176, "month", "Flexible Server D2ds v5", "Bytebase: Azure D2ds v5 (slide 21)", "centralindia"),
  p("azure", "storage_gb_month", 0.02, "GB-month", "Blob Hot LRS", "Slide 21", "centralindia"),
  p("azure", "egress_gb", 0.12, "GB", "Internet egress", "Slide 21", "centralindia"),
  p("azure", "egress_free_gb", 100, "GB", "Free egress", "Slide 21", "centralindia"),
  p("azure", "redis_month", 41, "month", "Azure Cache Basic C1 (approx.)", "APPROXIMATE, not from guide: verify", "centralindia"),
  // Google Cloud asia-south1
  p("gcp", "app_server_hour", 0.0805, "hour", "e2-standard-2", "CodingClave (slide 21)", "asia-south1"),
  // Slide 21 shows $118 (sources disagree). $118.77 is the value that reproduces slide 12's 16.8 / 18.7 / 32.6 exactly.
  p("gcp", "postgresql_month", 118.77, "month", "Cloud SQL 2 vCPU 7.5 GB", "Spare Cores: Cloud SQL (slide 21, ~$118)", "asia-south1"),
  p("gcp", "storage_gb_month", 0.023, "GB-month", "GCS Standard", "Slide 21", "asia-south1"),
  p("gcp", "egress_gb", 0.12, "GB", "Internet egress", "Slide 21", "asia-south1"),
  p("gcp", "egress_free_gb", 0, "GB", "No free egress assumed", "Slide 21", "asia-south1"),
  p("gcp", "redis_month", 38, "month", "Memorystore Basic 1 GB (approx.)", "APPROXIMATE, not from guide: verify", "asia-south1"),
];

const f = (host: HostFeature["host"], feature: string, value: HostFeature["value"], note: string): HostFeature => ({
  host,
  feature,
  value,
  note,
  checkedAt: SEED_PRICE_DATE,
});

/** Host feature table from slide 10, plus the fairness features from the risk slide. */
export const SEED_FEATURES: HostFeature[] = [
  f("aws", "region_india", "yes", "Mumbai, Hyderabad"),
  f("azure", "region_india", "yes", "Central India"),
  f("gcp", "region_india", "yes", "Mumbai, Delhi"),
  f("self", "region_india", "yes", "Our premises in India"),

  f("aws", "managed_postgresql", "yes", "RDS"),
  f("azure", "managed_postgresql", "yes", "Flexible Server"),
  f("gcp", "managed_postgresql", "yes", "Cloud SQL"),
  f("self", "managed_postgresql", "partial", "We run it"),

  f("aws", "managed_redis", "yes", "ElastiCache"),
  f("azure", "managed_redis", "yes", "Azure Cache for Redis"),
  f("gcp", "managed_redis", "yes", "Memorystore"),
  f("self", "managed_redis", "partial", "We run it"),

  f("aws", "object_storage", "yes", "S3"),
  f("azure", "object_storage", "yes", "Blob Storage"),
  f("gcp", "object_storage", "yes", "Cloud Storage"),
  f("self", "object_storage", "partial", "MinIO on our disk"),

  f("aws", "scale_to_zero", "partial", "Not Fargate. Check Lambda Web Functions."),
  f("azure", "scale_to_zero", "yes", "Container Apps"),
  f("gcp", "scale_to_zero", "yes", "Cloud Run"),
  f("self", "scale_to_zero", "partial", "Extra setup"),

  f("aws", "company_hardware", "no", "Public cloud"),
  f("azure", "company_hardware", "no", "Public cloud"),
  f("gcp", "company_hardware", "no", "Public cloud"),
  f("self", "company_hardware", "yes", "Our own server"),

  f("aws", "failover", "yes", "Multi-AZ"),
  f("azure", "failover", "yes", "Zone-redundant"),
  f("gcp", "failover", "yes", "Regional HA"),
  f("self", "failover", "no", "One server, no failover"),

  f("aws", "backups", "yes", "Automated snapshots"),
  f("azure", "backups", "yes", "Automated backups"),
  f("gcp", "backups", "yes", "Automated backups"),
  f("self", "backups", "partial", "Off-site copy we manage"),

  f("aws", "support", "yes", "Paid support plans"),
  f("azure", "support", "yes", "Paid support plans"),
  f("gcp", "support", "yes", "Paid support plans"),
  f("self", "support", "no", "No vendor support"),

  f("aws", "websockets", "yes", "ALB / EC2"),
  f("azure", "websockets", "yes", "App Service / Container Apps"),
  f("gcp", "websockets", "yes", "Cloud Run (with session affinity)"),
  f("self", "websockets", "yes", "Always-on server"),
];
