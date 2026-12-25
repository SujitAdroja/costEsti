// npm run demo:push -- <projectId> [add-bullmq|add-search|remove-redis|docs-only]
// Asks the running server to commit a demo change and send the signed push event through the webhook.
import { config } from "../config.js";

const [projectId, variant = "add-bullmq"] = process.argv.slice(2);
if (!projectId) {
  console.log("Usage: npm run demo:push -- <projectId> [add-bullmq|add-search|remove-redis|docs-only]");
  process.exit(1);
}
const res = await fetch(`http://localhost:${config.port}/api/projects/${projectId}/demo-push`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ variant }),
});
console.log(res.status, await res.text());
