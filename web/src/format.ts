import type { HostId } from "./api";

export const HOST_COLORS: Record<HostId, string> = {
  aws: "#557089",
  azure: "#8FAFA8",
  gcp: "#11766B",
  self: "#D9480F",
  company: "#E0A21B",
};

export const HOST_NAMES: Record<HostId, string> = {
  aws: "AWS",
  azure: "Azure",
  gcp: "Google Cloud",
  self: "Self-hosted",
  company: "Company hosting",
};

export const inr = (n: number | null | undefined, digits = 0) =>
  n == null || !Number.isFinite(n) ? "—" : "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const inrK = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : `₹${(n / 1000).toFixed(1)}k`);

export const inrL = (n: number | null | undefined) => {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 100000) return `₹${(n / 100000).toFixed(2)} L`;
  return inrK(n);
};

export const num = (n: number, digits = 0) => n.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const signedInr = (n: number) => (n >= 0 ? "+ " : "− ") + inr(Math.abs(n));

export const daysAgo = (iso?: string) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : null);
