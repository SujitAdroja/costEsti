import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";

export interface Db {
  query<T = any>(sql: string, params?: any[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  kind: "postgres" | "pglite";
}

let db: Db | null = null;

/** Opens PostgreSQL when DATABASE_URL is set, else an embedded PostgreSQL (PGlite) on disk. Same SQL either way. */
export async function openDb(opts: { memory?: boolean } = {}): Promise<Db> {
  if (db) return db;
  if (config.databaseUrl && !opts.memory) {
    const pg = await import("pg");
    const pool = new pg.default.Pool({ connectionString: config.databaseUrl });
    db = {
      kind: "postgres",
      query: (sql, params) => pool.query(sql, params) as any,
      exec: async (sql) => void (await pool.query(sql)),
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    let dir: string | undefined;
    if (!opts.memory) {
      dir = path.join(config.dataDir, "pgdata");
      mkdirSync(dir, { recursive: true });
    }
    const lite = dir ? new PGlite(dir) : new PGlite();
    await lite.waitReady;
    // PGlite is single-connection: serialise queries so the worker and API never interleave a transaction.
    let chain: Promise<any> = Promise.resolve();
    const serial = <T>(fn: () => Promise<T>): Promise<T> => {
      const run = chain.then(fn, fn);
      chain = run.catch(() => undefined);
      return run;
    };
    db = {
      kind: "pglite",
      query: (sql, params) => serial(() => lite.query(sql, params) as any),
      exec: (sql) => serial(async () => void (await lite.exec(sql))),
      close: () => lite.close(),
    };
  }
  const schema = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "schema.sql"), "utf8");
  await db.exec(schema);
  return db;
}

export function getDb(): Db {
  if (!db) throw new Error("Database not opened");
  return db;
}

export async function closeDb() {
  if (db) await db.close();
  db = null;
}
