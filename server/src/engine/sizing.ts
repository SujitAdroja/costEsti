import type { Assumptions, Load } from "./types.js";

/** Starting assumptions from the build guide, slide 8. All editable. */
export const DEFAULT_ASSUMPTIONS: Assumptions = {
  dailyActiveShare: 0.2,
  requestsPerDailyUser: 50,
  kbPerRequest: 50,
  peakFactor: 5,
  mbFilesPerUser: 20,
  rpsPerServer: 25,
  targetUtilisation: 0.6,
};

/** Presets, because few people know these values (slide 8). */
export const PRESETS: Record<string, { label: string; description: string; assumptions: Assumptions }> = {
  saas: {
    label: "SaaS app",
    description: "Logged-in users working most days, moderate files",
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  },
  internal_tool: {
    label: "Internal tool",
    description: "Most staff use it daily during office hours, small payloads",
    assumptions: {
      dailyActiveShare: 0.6,
      requestsPerDailyUser: 80,
      kbPerRequest: 20,
      peakFactor: 4,
      mbFilesPerUser: 50,
      rpsPerServer: 25,
      targetUtilisation: 0.6,
    },
  },
  online_store: {
    label: "Online store",
    description: "Few visitors each day, image-heavy pages, sale-day spikes",
    assumptions: {
      dailyActiveShare: 0.1,
      requestsPerDailyUser: 40,
      kbPerRequest: 150,
      peakFactor: 10,
      mbFilesPerUser: 2,
      rpsPerServer: 25,
      targetUtilisation: 0.6,
    },
  },
};

const DAYS_PER_MONTH = 30;
const SECONDS_PER_DAY = 86_400;

/** Users -> load -> servers. Decimal units (1 GB = 1000 MB = 1,000,000 KB), as cloud bills use. */
export function sizeLoad(mau: number, a: Assumptions): Load {
  const dailyUsers = mau * a.dailyActiveShare;
  const requestsPerDay = dailyUsers * a.requestsPerDailyUser;
  const peakRps = (requestsPerDay / SECONDS_PER_DAY) * a.peakFactor;
  const storageGb = (mau * a.mbFilesPerUser) / 1000;
  const egressGb = (requestsPerDay * a.kbPerRequest * DAYS_PER_MONTH) / 1_000_000;
  const usableRps = a.rpsPerServer * a.targetUtilisation;
  const appServers = Math.max(1, Math.ceil(peakRps / usableRps - 1e-9));
  return { mau, dailyUsers, requestsPerDay, peakRps, storageGb, egressGb, appServers };
}

/** Monthly users for any month, interpolated linearly between the stages the team entered. */
export function mauAtMonth(stages: { month: number; mau: number }[], month: number): number {
  const s = [...stages].sort((x, y) => x.month - y.month);
  if (s.length === 0) return 0;
  if (month <= s[0].month) return s[0].mau;
  for (let i = 1; i < s.length; i++) {
    if (month <= s[i].month) {
      const a = s[i - 1];
      const b = s[i];
      const t = (month - a.month) / (b.month - a.month);
      return a.mau + t * (b.mau - a.mau);
    }
  }
  return s[s.length - 1].mau;
}

export const SCENARIO_FACTORS = { low: 0.5, expected: 1, high: 2 } as const;
