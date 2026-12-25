import { buildApp } from "./app.js";
import { config } from "./config.js";
import { closeDb, openDb } from "./db/index.js";
import { seedIfEmpty } from "./repo.js";
import { startWorker } from "./worker/jobs.js";

const db = await openDb();
await seedIfEmpty();
const stopWorker = await startWorker();
const app = await buildApp({ logger: true });
await app.listen({ port: config.port, host: config.host });
console.log(`\n  Hosting Cost Advisor API on http://localhost:${config.port}  (database: ${db.kind === "pglite" ? "embedded PostgreSQL in data/pgdata" : "PostgreSQL"})\n`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    stopWorker();
    await app.close();
    await closeDb();
    process.exit(0);
  });
}
