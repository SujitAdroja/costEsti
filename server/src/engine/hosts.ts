import type { CompanySettings, FeatureValue, HostFeature, HostId, NeedType, SelfHostedInputs, Weights } from "./types.js";

export const HOST_META: Record<HostId, { name: string; short: string; region: string; effort: number; effortNote: string }> = {
  aws: { name: "AWS", short: "AWS", region: "Mumbai (ap-south-1)", effort: 0.7, effortNote: "Managed services; IAM and networking take some learning" },
  azure: { name: "Azure", short: "Azure", region: "Central India", effort: 0.7, effortNote: "Managed services; similar effort to AWS" },
  gcp: { name: "Google Cloud", short: "GCP", region: "Mumbai (asia-south1)", effort: 0.75, effortNote: "Managed services; Cloud Run keeps app servers simple" },
  company: { name: "Company hosting", short: "Company", region: "As set by admin", effort: 0.6, effortNote: "Internal team runs the platform; we request capacity" },
  self: { name: "Self-hosted", short: "Self", region: "Our premises", effort: 0.25, effortNote: "We patch, back up, monitor and replace hardware ourselves" },
};

/** Which host feature a need is checked against at the gate. */
export const NEED_TO_FEATURE: Partial<Record<NeedType, string>> = {
  region_india: "region_india",
  postgresql: "managed_postgresql",
  redis: "managed_redis",
  object_storage: "object_storage",
  scale_to_zero: "scale_to_zero",
  company_hardware: "company_hardware",
  high_availability: "failover",
  backups: "backups",
  support: "support",
  websockets: "websockets",
};

export const FEATURE_LABELS: Record<string, string> = {
  region_india: "Data stored in India",
  managed_postgresql: "Managed PostgreSQL",
  managed_redis: "Managed Redis",
  object_storage: "File storage",
  scale_to_zero: "Containers that scale to zero",
  company_hardware: "Runs on company hardware",
  failover: "Failover / high availability",
  backups: "Automatic backups",
  support: "Vendor support",
  websockets: "Long-lived connections (WebSockets)",
};

/** Features every host is compared on even if nobody listed them, so a bare server is not scored like a managed service (risk slide). */
export const BASELINE_FEATURES = ["failover", "backups", "support"];

export const DEFAULT_WEIGHTS: Weights = { cost: 50, features: 30, effort: 20 };

export const DEFAULT_SELF_HOSTED: SelfHostedInputs = {
  serverCostInr: 250_000,
  serverLifeMonths: 36,
  serverWatts: 300,
  powerInrPerKwh: 10,
  internetInrMonth: 5_000,
  backupInrMonth: 1_500,
  adminHoursPerServer: 10,
  adminInrPerHour: 1_000,
  serverVcpu: 16,
  serverDiskGb: 4_000,
};

/** No company figures are assumed (slide 11): rates start empty, so company hosting is shown as "no rates yet". */
export const DEFAULT_COMPANY: CompanySettings = {
  enabled: true,
  serverInrMonth: null,
  postgresqlInrMonth: null,
  redisInrMonth: null,
  storageInrPerGbMonth: null,
  egressInrPerGb: null,
  availableServers: null,
  coversIndiaRegion: true,
  managedPostgres: false,
  hasFailover: false,
  hasBackups: true,
  cloudDiscounts: {},
  approvedServices: [],
  bannedServices: [],
};

/** Company host features come from the admin form, not from the stored table. */
export function companyFeatures(c: CompanySettings, checkedAt: string): HostFeature[] {
  const v = (b: boolean, partial = false): FeatureValue => (b ? "yes" : partial ? "partial" : "no");
  const f = (feature: string, value: FeatureValue, note: string): HostFeature => ({ host: "company", feature, value, note, checkedAt });
  return [
    f("region_india", v(c.coversIndiaRegion), c.coversIndiaRegion ? "Company data centre covers India" : "Not covered per admin form"),
    f("managed_postgresql", v(c.managedPostgres, true), c.managedPostgres ? "Platform team provides PostgreSQL" : "We run PostgreSQL on a VM"),
    f("managed_redis", "partial", "We run Redis on a VM"),
    f("object_storage", "partial", "Shared storage / MinIO"),
    f("scale_to_zero", "no", "Fixed VMs"),
    f("company_hardware", "yes", "Company servers"),
    f("failover", v(c.hasFailover), c.hasFailover ? "Per admin form" : "No failover per admin form"),
    f("backups", v(c.hasBackups, true), c.hasBackups ? "Per admin form" : "Not provided"),
    f("support", "partial", "Internal platform team"),
    f("websockets", "yes", "Always-on VMs"),
  ];
}
