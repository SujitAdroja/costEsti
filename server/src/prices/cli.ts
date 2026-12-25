// npm run prices:load  -> loads live prices and stores them with today's date.
import { closeDb, openDb } from "../db/index.js";
import { insertPrices, seedIfEmpty } from "../repo.js";
import { loadAllPrices } from "./loaders.js";

await openDb();
await seedIfEmpty();
const reports = await loadAllPrices();
for (const r of reports) {
  await insertPrices(r.loaded);
  console.log(`${r.provider}: loaded ${r.loaded.length}${r.error ? `, error: ${r.error}` : ""}`);
  for (const p of r.loaded) console.log(`   ${p.item} = ${p.unitPrice} ${p.currency}/${p.unit}  (${p.sku})`);
  if (r.skipped.length) console.log(`   kept stored price for: ${r.skipped.join(", ")}`);
}
await closeDb();
