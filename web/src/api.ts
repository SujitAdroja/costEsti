export type HostId = "aws" | "azure" | "gcp" | "company" | "self";

export interface Need {
  id?: number;
  type: string;
  label?: string;
  mustHave: boolean;
  status: "built" | "planned";
  evidence: string;
  source?: string;
  detail?: Record<string, any>;
  approved?: boolean;
  pending?: "add" | "remove" | null;
}

export interface Stage {
  key: string;
  label: string;
  month: number;
  mau: number;
}

export interface Growth {
  stages: Stage[];
  assumptions: Record<string, number>;
  preset?: string;
  scenario: "low" | "expected" | "high";
  weights: { cost: number; features: number; effort: number };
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

export interface HostResult {
  host: HostId;
  name: string;
  eligible: boolean;
  priced: boolean;
  excludedReasons: string[];
  flags: string[];
  gate: { feature: string; label: string; need: string; value: string; note?: string; checkedAt?: string; stale?: boolean }[];
  stages: Record<string, { monthlyInr: number; lines: CostLine[]; notes: string[]; load: any }>;
  monthly: { month: number; mau: number; inr: number }[];
  total12mInr: number;
  scenarioMonth12: { low: number; expected: number; high: number };
  scores?: { cost: number; features: number; effort: number; total: number };
  rank?: number;
}

export interface EstimateResult {
  hosts: HostResult[];
  ranking: HostId[];
  cheapestByStage: Record<string, HostId | null>;
  cheapestAnyByStage: Record<string, HostId | null>;
  recommendation: HostId | null;
  stages: { key: string; label: string; month: number; mau: number; load: any }[];
  warnings: string[];
  priceDates: { oldest?: string; newest?: string };
  weights: Growth["weights"];
  scenario: string;
}

export interface Project {
  id: number;
  name: string;
  repo_url: string | null;
  local_path: string | null;
  branch: string;
  workdir: string | null;
  last_commit: string | null;
  scan_status: string;
  scan_error: string | null;
  growth_suggestion: any;
  created_at: string;
}

async function call<T = any>(method: string, url: string, body?: any): Promise<T> {
  const init: RequestInit = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as any)["content-type"] = "application/json";
  }
  const res = await fetch(url, init);
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.error ?? `${res.status} ${res.statusText}`);
  return data as T;
}

export const api = {
  get: <T = any>(url: string) => call<T>("GET", url),
  post: <T = any>(url: string, body?: any) => call<T>("POST", url, body ?? {}),
  put: <T = any>(url: string, body?: any) => call<T>("PUT", url, body ?? {}),
  del: <T = any>(url: string) => call<T>("DELETE", url),
};
