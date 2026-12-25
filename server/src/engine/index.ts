export * from "./types.js";
export * from "./sizing.js";
export * from "./pricing.js";
export * from "./hosts.js";
export * from "./estimate.js";

import type { PriceBook, PriceRow } from "./types.js";

/** Latest price per provider+item: newest date wins, and on the same date the most recently loaded row (highest id). */
export function toPriceBook(rows: (PriceRow & { id?: number })[]): PriceBook {
  const book: PriceBook = {};
  const sorted = [...rows].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || (a.id ?? 0) - (b.id ?? 0));
  for (const r of sorted) {
    book[r.provider] ??= {};
    book[r.provider]![r.item] = r;
  }
  return book;
}
