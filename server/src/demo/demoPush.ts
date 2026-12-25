// Simulated pushes for the demo (slide 15: "Short on time? Replay a saved push first").
// Each variant edits the project's local git workspace, commits, and sends a signed GitHub-style push
// event through the real webhook route, so the demo exercises exactly the same path as GitHub.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { changedFiles, commitAll, git } from "../github/git.js";

export const DEMO_VARIANTS = {
  "add-bullmq": {
    label: "Add a BullMQ job queue (order emails)",
    apply(dir: string) {
      const pj = path.join(dir, "api/package.json");
      const pkg = JSON.parse(readFileSync(pj, "utf8"));
      pkg.dependencies = { ...pkg.dependencies, bullmq: "^5.34.0" };
      pkg.scripts = { ...pkg.scripts, worker: "node src/worker.js" };
      writeFileSync(pj, JSON.stringify(pkg, null, 2) + "\n");
      mkdirSync(path.join(dir, "api/src"), { recursive: true });
      writeFileSync(
        path.join(dir, "api/src/worker.js"),
        `import { Worker } from "bullmq";\n\n// Sends order confirmation emails in the background.\nnew Worker("emails", async (job) => {\n  console.log("sending email for order", job.data.orderId);\n}, { connection: { url: process.env.REDIS_URL } });\n`,
      );
      return "Add BullMQ job queue for order emails";
    },
  },
  "add-search": {
    label: "Add Meilisearch product search",
    apply(dir: string) {
      const pj = path.join(dir, "api/package.json");
      const pkg = JSON.parse(readFileSync(pj, "utf8"));
      pkg.dependencies = { ...pkg.dependencies, meilisearch: "^0.45.0" };
      writeFileSync(pj, JSON.stringify(pkg, null, 2) + "\n");
      return "Add product search with Meilisearch";
    },
  },
  "remove-redis": {
    label: "Remove the Redis cache",
    apply(dir: string) {
      const pj = path.join(dir, "api/package.json");
      const pkg = JSON.parse(readFileSync(pj, "utf8"));
      delete pkg.dependencies.ioredis;
      writeFileSync(pj, JSON.stringify(pkg, null, 2) + "\n");
      const dc = path.join(dir, "docker-compose.yml");
      const text = readFileSync(dc, "utf8").replace(/  cache:\n(    .*\n)+/, "").replace(/, cache\]/, "]").replace(/\n\s*REDIS_URL: .*/, "");
      writeFileSync(dc, text);
      return "Drop Redis cache, query Postgres directly";
    },
  },
  "docs-only": {
    label: "Edit the README only (should be skipped)",
    apply(dir: string) {
      const f = path.join(dir, "README.md");
      writeFileSync(f, readFileSync(f, "utf8") + `\n<!-- edited ${new Date().toISOString()} -->\n`);
      return "Update README";
    },
  },
} as const;

export type DemoVariant = keyof typeof DEMO_VARIANTS;

/** Makes the commit and returns a GitHub push payload for it. */
export async function makeDemoCommit(dir: string, repoUrl: string, branch: string, variant: DemoVariant) {
  const before = await git(dir, ["rev-parse", "HEAD"]);
  await git(dir, ["checkout", "-q", "-B", branch]).catch(() => undefined);
  const message = DEMO_VARIANTS[variant].apply(dir);
  const after = await commitAll(dir, message);
  const files = await changedFiles(dir, before, after);
  return {
    ref: `refs/heads/${branch}`,
    before,
    after,
    repository: { html_url: repoUrl, clone_url: repoUrl, full_name: repoUrl.replace(/^.*?:\/\//, "") },
    pusher: { name: "demo" },
    head_commit: { id: after, message, ...files },
    commits: [{ id: after, message, ...files }],
  };
}
