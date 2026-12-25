// Rule-based document reader. Used when no approved AI service is configured, or as a fallback.
// Same output shape as the AI reader, so the rest of the app does not care which one ran.
import type { DocReading } from "./schema.js";

type DocNeed = DocReading["needs"][number];

interface Para {
  section: string;
  text: string;
}

function paragraphs(text: string): Para[] {
  const out: Para[] = [];
  let heading = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const md = line.match(/^#{1,6}\s+(?:(\d+(?:\.\d+)*)\.?\s+)?(.*)$/);
    if (md) {
      heading = md[1] ?? md[2];
      continue;
    }
    const num = line.match(/^(\d+(?:\.\d+)+)\.?\s+(.*)$/);
    if (num) {
      out.push({ section: num[1], text: num[2] });
      continue;
    }
    // Short title-like lines (e.g. from a PDF) become the heading for what follows.
    if (line.length < 60 && !/[.:;]$/.test(line) && /^[A-Z0-9]/.test(line)) {
      const n = line.match(/^(\d+(?:\.\d+)*)\.?\s+/);
      heading = n ? n[1] : line;
      continue;
    }
    out.push({ section: heading, text: line });
  }
  return out;
}

const STRONG = /\b(must|shall|required|requires|mandatory|need to|no [^.]* (may|can) be)\b/i;
const WEAK = /\b(nice to have|optional|preferred|not required|not committed|should not drive|could|would be nice)\b/i;
const PLANNED = /\b(planned|later|future|phase \d|month \d+|roadmap|will add|coming)\b/i;

interface Rule {
  type: DocNeed["type"];
  match: RegExp;
  defaultMust: boolean;
  feature?: boolean; // a product feature: planned unless the code has it
}

const RULES: Rule[] = [
  { type: "region_india", match: /(stor|kept|keep|resid|host|process)\w*[^.]{0,60}\bIndia\b|\bdata (residency|locali[sz]ation)\b|\bIndia only\b/i, defaultMust: true },
  { type: "high_availability", match: /\b99\.9+\s*%|\buptime\b|\bhigh availability\b|\bfailover\b|\bavailable [^.]{0,20}% of the time/i, defaultMust: true },
  { type: "backups", match: /\bbackups?\b/i, defaultMust: true },
  { type: "company_hardware", match: /\b(company|our own|in-house|on-?prem(ise)?s?)\b[^.]{0,20}\b(servers?|hardware|data ?cent(er|re))\b/i, defaultMust: true },
  { type: "scale_to_zero", match: /\bscale[sd]? (down )?to zero\b|\bserverless\b/i, defaultMust: false },
  { type: "support", match: /\b(vendor|business-hours|24\/7|premium) support\b|\bsupport plan\b/i, defaultMust: false },
  { type: "postgresql", match: /\bPostgre(SQL|s)\b/i, defaultMust: true },
  { type: "search", match: /\b(full-text|product|catalogue|catalog)? ?search\b/i, defaultMust: false, feature: true },
  { type: "video", match: /\bvideos?\b/i, defaultMust: false, feature: true },
  { type: "reports", match: /\breports?\b/i, defaultMust: false, feature: true },
  { type: "ai", match: /\b(AI|LLM|machine learning|chatbot|GPT|recommendation engine)\b/, defaultMust: false, feature: true },
  { type: "payments", match: /\bpayments?\b|\bUPI\b|\bpayment gateway\b/i, defaultMust: false, feature: true },
  { type: "websockets", match: /\b(live|real-?time)\b[^.]{0,40}\b(updates?|pushed|notifications?)\b/i, defaultMust: true, feature: true },
  { type: "object_storage", match: /\b(upload|photos?|images?|attachments?|files?)\b[^.]{0,40}\b(upload|store|stored)\b|\bupload\w* [^.]{0,30}\b(photos?|images?|files?)\b/i, defaultMust: true, feature: true },
  { type: "worker", match: /\b(background jobs?|job queue|queued|batch jobs?)\b/i, defaultMust: true, feature: true },
];

const BAN = /\b(must not|cannot|can't|not allowed|banned|prohibited|do not use|not approved)\b[^.]{0,60}\b(AWS|Amazon Web Services|Azure|Microsoft|Google Cloud|GCP)\b/i;

function parseNumber(s: string): number {
  const m = s.toLowerCase().replace(/,/g, "").match(/([\d.]+)\s*(k|thousand|lakh|lakhs|m|million)?/);
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  const mult = { k: 1e3, thousand: 1e3, lakh: 1e5, lakhs: 1e5, m: 1e6, million: 1e6 }[m[2] ?? ""] ?? 1;
  return n * mult;
}

export function readDocumentWithRules(text: string, docName: string): DocReading {
  const paras = paragraphs(text);
  const needs: DocNeed[] = [];
  const cite = (p: Para) => (p.section ? `${docName} section ${p.section}` : docName);

  for (const para of paras) {
   // Judge each sentence on its own, so "must" in one sentence does not make a need in the next one a must-have.
   const sentences = para.text.split(/(?<=[.!?])\s+/);
   for (const sentence of sentences) {
    const p = { section: para.section, text: sentence.trim() };
    if (!p.text) continue;
    for (const r of RULES) {
      if (!r.match.test(p.text)) continue;
      const must = STRONG.test(p.text) && !WEAK.test(p.text) ? true : WEAK.test(p.text) ? false : r.defaultMust;
      // A document describes what is wanted; whether it is built is decided later against the code scan.
      needs.push({ type: r.type, mustHave: must, status: "planned", evidence: cite(p), quote: p.text, host: "none" });
    }
    const ban = p.text.match(BAN);
    if (ban) {
      const h = /azure|microsoft/i.test(ban[2]) ? "azure" : /google|gcp/i.test(ban[2]) ? "gcp" : "aws";
      needs.push({ type: "ban_host", mustHave: true, status: "planned", evidence: cite(p), quote: p.text, host: h });
    }
   }
  }

  // Keep one need per type (per banned host); a must-have mention wins over a nice-to-have one.
  const merged = new Map<string, DocNeed>();
  for (const n of needs) {
    const key = n.type === "ban_host" ? `ban_host:${n.host}` : n.type;
    const prev = merged.get(key);
    if (!prev) merged.set(key, { ...n });
    else {
      // Prefer the paragraph that is specifically about this need: a must-have, or the one naming it as planned.
      const better = (n.mustHave && !prev.mustHave) || (PLANNED.test(n.quote) && !PLANNED.test(prev.quote));
      const parts = better ? [n.evidence, prev.evidence] : [prev.evidence, n.evidence];
      const evidence = [...new Set(parts.join("; ").split("; "))].join("; ");
      merged.set(key, { ...(better ? n : prev), mustHave: prev.mustHave || n.mustHave, evidence });
    }
  }

  // Growth: "1,000 monthly active users at launch", "10,000 ... by month 6", "50,000 ... by month 12".
  const growth: DocReading["growth"] = { launch: null, month6: null, month12: null, evidence: null };
  const ev: string[] = [];
  for (const p of paras) {
    const re = /(\d[\d,.]*\s*(?:k|thousand|lakhs?|million|m)?)\s+(?:monthly active users|monthly users|active users|users|MAU)\b/gi;
    for (const m of p.text.matchAll(re)) {
      const n = parseNumber(m[1]);
      if (!Number.isFinite(n) || n < 10) continue;
      const after = p.text.slice(m.index! + m[0].length, m.index! + m[0].length + 50);
      const before = p.text.slice(Math.max(0, m.index! - 50), m.index!);
      const win = `${after} ${before}`;
      let stage: "launch" | "month6" | "month12" | null = null;
      if (/\bmonth\s*12\b|\b12 months\b|\bone year\b|\bfirst year\b|\byear one\b|\bend of (the )?year\b/i.test(after)) stage = "month12";
      else if (/\bmonth\s*6\b|\b6 months\b|\bsix months\b/i.test(after)) stage = "month6";
      else if (/\blaunch\b|\bday one\b|\bgo-?live\b/i.test(after)) stage = "launch";
      else if (/\bmonth\s*12\b|\b12 months\b|\bone year\b/i.test(win)) stage = "month12";
      else if (/\bmonth\s*6\b|\b6 months\b/i.test(win)) stage = "month6";
      else if (/\blaunch\b/i.test(win)) stage = "launch";
      if (stage && growth[stage] == null) {
        growth[stage] = n;
        if (!ev.includes(cite(p))) ev.push(cite(p));
      }
    }
  }
  if (ev.length) growth.evidence = ev.join("; ");

  return { needs: [...merged.values()], growth, notes: ["Read with the built-in rules (no AI service configured)."] };
}
