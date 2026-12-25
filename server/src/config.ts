import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, "..");
export const REPO_ROOT = path.resolve(SERVER_ROOT, "..");

// Minimal .env loader (repo root, then server/), so no extra dependency is needed.
for (const file of [path.join(REPO_ROOT, ".env"), path.join(SERVER_ROOT, ".env")]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const env = process.env;
export const config = {
  port: Number(env.PORT ?? 3001),
  host: env.HOST ?? "0.0.0.0",
  /** Real PostgreSQL if set; otherwise embedded PostgreSQL (PGlite) stored in DATA_DIR. */
  databaseUrl: env.DATABASE_URL || "",
  dataDir: path.resolve(REPO_ROOT, env.DATA_DIR ?? "data"),
  githubWebhookSecret: env.GITHUB_WEBHOOK_SECRET ?? "dev-secret-change-me",
  githubToken: env.GITHUB_TOKEN ?? "",
  anthropicModel: env.ANTHROPIC_MODEL ?? "claude-opus-5-5",
  /** Use Claude for documents only when explicitly allowed (confidential files risk, slide 18). */
  aiEnabled: (env.AI_DOC_READER ?? "auto") !== "off",
  gcpApiKey: env.GCP_API_KEY ?? "",
  priceLoaderDaily: env.PRICE_LOADER_DAILY === "1",
  webDist: path.resolve(REPO_ROOT, "web", "dist"),
  demoDir: path.resolve(REPO_ROOT, "demo"),
};

/** Claude can be used if an API key, auth token, or an `ant auth login` profile is present. */
export function hasAnthropicCredentials() {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE) return true;
  return existsSync(path.join(os.homedir(), ".config", "anthropic"));
}
