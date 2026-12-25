// Shared types for the cost engine. The engine is pure: no I/O, no AI, no clock.
// Everything it needs (needs, growth, prices, host features, settings) is passed in.

export type HostId = "aws" | "azure" | "gcp" | "company" | "self";
export const ALL_HOSTS: HostId[] = ["aws", "azure", "gcp", "company", "self"];

/** Every kind of need the POC understands. Cost-bearing needs change the bill; the rest gate or score. */
export type NeedType =
  // cost-bearing
  | "app_server" // the web/API process itself
  | "postgresql"
  | "redis"
  | "object_storage" // files + downloads
  | "worker" // background job runner (BullMQ, Kafka consumer ...) = one extra server
  // behaviour / notes (no direct price in the POC)
  | "websockets" // always-on server, rules out pure scale-to-zero
  | "cron"
  | "payments" // fees outside hosting
  | "search"
  | "video"
  | "reports"
  | "ai"
  | "mongodb"
  | "mysql"
  // gates / scoring features
  | "region_india"
  | "scale_to_zero"
  | "company_hardware"
  | "high_availability" // uptime 99.9%+, needs failover
  | "backups"
  | "support"
  | "ban_host"; // company has banned a host: detail.host

export interface Need {
  id?: number;
  type: NeedType;
  label?: string;
  mustHave: boolean;
  status: "built" | "planned";
  evidence: string; // file path or document paragraph that shows it
  source?: "scanner" | "rules" | "document" | "manual";
  detail?: Record<string, any>;
  approved?: boolean;
}

export interface Assumptions {
  dailyActiveShare: number; // 0.2 = 20% of monthly users active each day
  requestsPerDailyUser: number; // 50
  kbPerRequest: number; // 50 KB sent out per request
  peakFactor: number; // peak = 5x average
  mbFilesPerUser: number; // 20 MB of files per monthly user
  rpsPerServer: number; // one 2 vCPU 8 GB server handles 25 req/s
  targetUtilisation: number; // run at 60%
}

export interface Stage {
  key: string; // "launch" | "month6" | "month12"
  label: string;
  month: number; // 0, 6, 12
  mau: number;
}

export interface Growth {
  stages: Stage[];
  assumptions: Assumptions;
  preset?: string;
}

export interface Load {
  mau: number;
  dailyUsers: number;
  requestsPerDay: number;
  peakRps: number;
  storageGb: number;
  egressGb: number;
  appServers: number;
}

/** One stored official price. Cloud prices are USD, company/self-hosted INR. */
export interface PriceRow {
  provider: HostId;
  item: PriceItem;
  region: string;
  unit: string;
  unitPrice: number;
  currency: "USD" | "INR";
  sku?: string;
  source?: string;
  effectiveDate: string; // ISO date the price was checked
}

export type PriceItem =
  | "app_server_hour" // 2 vCPU 8 GB
  | "postgresql_month" // 2 vCPU ~8 GB managed instance
  | "redis_month" // small managed cache
  | "storage_gb_month"
  | "egress_gb"
  | "egress_free_gb"; // free GB per month before egress_gb applies

export type PriceBook = Partial<Record<HostId, Partial<Record<PriceItem, PriceRow>>>>;

export type FeatureValue = "yes" | "no" | "partial";
export interface HostFeature {
  host: HostId;
  feature: string;
  value: FeatureValue;
  note?: string;
  checkedAt: string;
}

export interface SelfHostedInputs {
  serverCostInr: number; // 250000
  serverLifeMonths: number; // 36
  serverWatts: number; // 300
  powerInrPerKwh: number; // 10
  internetInrMonth: number; // 5000
  backupInrMonth: number; // 1500
  adminHoursPerServer: number; // 10
  adminInrPerHour: number; // 1000
  serverVcpu: number; // vCPU one physical box offers, e.g. 16
  serverDiskGb: number; // usable disk on one box
}

export interface CompanySettings {
  enabled: boolean;
  /** Internal charges, INR per month. null = not known yet. */
  serverInrMonth: number | null; // one 2 vCPU 8 GB VM
  postgresqlInrMonth: number | null;
  redisInrMonth: number | null;
  storageInrPerGbMonth: number | null;
  egressInrPerGb: number | null;
  availableServers: number | null; // free capacity in 2 vCPU 8 GB VMs
  coversIndiaRegion: boolean;
  managedPostgres: boolean;
  hasFailover: boolean;
  hasBackups: boolean;
  /** Negotiated discount on public clouds, percent (e.g. { aws: 12 }) */
  cloudDiscounts: Partial<Record<"aws" | "azure" | "gcp", number>>;
  approvedServices: string[];
  bannedServices: string[]; // host ids or free text, e.g. "aws"
  ratesUpdatedBy?: string;
  ratesUpdatedAt?: string;
}

export interface Weights {
  cost: number;
  features: number;
  effort: number;
}

export interface CostLine {
  item: string;
  label: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  currency: "USD" | "INR";
  priceDate?: string;
  source?: string;
  monthlyInr: number;
  note?: string;
}

export interface HostStageCost {
  host: HostId;
  monthlyInr: number;
  lines: CostLine[];
  notes: string[];
}

export interface EstimateInput {
  needs: Need[];
  growth: Growth;
  prices: PriceBook;
  features: HostFeature[];
  company: CompanySettings;
  selfHosted: SelfHostedInputs;
  weights: Weights;
  fxInrPerUsd: number;
  hoursPerMonth?: number; // 730
  scenario?: "low" | "expected" | "high";
  today?: string; // ISO date, for staleness warnings (passed in to keep the engine pure)
}
