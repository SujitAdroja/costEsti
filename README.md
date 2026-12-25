# Hosting Cost Advisor (hackathon POC)

Reads a Node/React repo and a requirement document, forecasts users at launch, month 6 and month 12, and compares **AWS, Azure, Google Cloud, company hosting and self-hosting** side by side. Every push re-prices the app and shows what that commit changed.

Built from the *Hosting Cost Advisor POC build guide* (the slide numbers below refer to it).

## Run it

Needs Node 20+ and git. No Docker and no database install: by default it uses an embedded PostgreSQL (PGlite) stored in `./data/pgdata`.

```bash
npm install          # once, from the repo root
npm start            # builds the screen and serves everything on http://localhost:3001
```

For development with hot reload: `npm run dev` (API on :3001, screen on http://localhost:5173).

Run the tests: `npm test` (38 tests: cost engine, scanner, document reader, and the full API flow).

Optional settings live in `.env` (copy `.env.example`). The app runs with none of them.

## Five-minute demo (slide 19)

1. **Problem**: open http://localhost:3001. "What will this app cost in a year, and where should it run?"
2. **Upload**: pick **Demo app**, then **Create and scan**. ShopNest is a Node + React app with PostgreSQL, Redis, S3, Socket.IO and Stripe, and **no Terraform**. On the Needs tab, click **Use the demo FRD**, then **Read pasted text**. You can also upload `demo/requirements.md`, a PDF or a .docx.
3. **Approve**: every need shows the file or FRD section it came from. Fix one by hand (for example untick *High availability* to let self-hosting back in, or add a service). Click **Approve list and price it**.
4. **Grow**: on Compare, drag the users slider from 1,000 to 50,000 and watch the cheapest host change. Change the weights and watch the ranking change. The Growth tab shows the slide 8 sizing table.
5. **Push**: on Pushes, click **Add a BullMQ job queue**. The app commits to its local git copy and sends a signed GitHub push event through the real webhook. A few seconds later the slide 13 card shows **"+ ₹5,491 a month on Google Cloud"**, found in `api/package.json (bullmq)`. Approve it and the estimate updates.

Closing line: *"This tells our company which host to use, and warns us when a commit changes the answer."*

If you are short on time, the simulated push replaces a live GitHub push (slide 15). From a terminal: `npm run demo:push -- <projectId> add-bullmq`.

## What is built (slide 15 "Build now")

| Area | Status |
|---|---|
| Cost engine: pure functions, needs + growth in, cost lines out | Done. The slide 8, 11, 12 and 13 figures are unit tests (`server/test/engine.test.ts`) |
| Repo scanner: `@specfy/stack-analyser` plus our rules (BullMQ, Kafka, cron, …) | Done, with the file path beside every finding |
| Document reader: PDF, Word, pasted text | Done. Uses Claude (`claude-opus-5-5`, fixed JSON schema) when credentials exist, otherwise built-in rules. AI never writes a price |
| Approval step: edit needs, add a service, approve | Done. Nothing is priced until the list is approved |
| Growth: 3 stages, presets (SaaS, internal tool, online store), low/expected/high | Done |
| Gate and score: must-haves remove hosts, then 50/30/20 weights | Done, weights adjustable live |
| Company hosting admin form, negotiated cloud discounts, banned hosts | Done. No company figures are assumed, so it shows as "no rates yet" until filled in |
| Self-hosting with honest inputs (admin time, no failover) | Done, editable |
| Stored prices with dates, warning after 30 days | Done. Seeded from slide 21 |
| Live price loader | Azure live (tested). Google Cloud with `GCP_API_KEY`, AWS through Infracost with `INFRACOST_API_KEY` (written, not tested: no keys) |
| GitHub webhook: signature check, quick reply, background worker, skip if no config file changed | Done |
| Before-and-after view, approve or reject a pushed change | Done |
| Every estimate saved with exact inputs and price date | Done (`inputs` link in history) |

## Architecture (slide 5)

```
web/      React + Vite screen (Needs, Growth, Compare, Pushes, Company form, Prices)
server/   Fastify API + background worker in one Node process
  src/engine/    cost engine: sizing, pricing, gate + score (pure, unit tested)
  src/scanner/   stack-analyser + our rules file (rules.ts)
  src/docs/      text extraction, Claude reader, rule-based reader
  src/prices/    seed prices (slide 21) and live loaders
  src/worker/    job queue in PostgreSQL: scan, doc, push, prices
  src/github/    clone, checkout, webhook signature
  src/db/        schema.sql (the six tables from slide 14, plus documents, settings, jobs)
demo/     ShopNest sample app and its requirement document
```

API (prefixed with `/api`): `POST /projects`, `POST /projects/:id/docs`, `GET|PUT /projects/:id/needs`, `PUT /projects/:id/growth`, `GET /projects/:id/estimate`, `POST /projects/:id/estimate/preview`, plus company, prices and host-feature routes. The webhook is `POST /webhooks/github`.

## Connecting a real GitHub repo

1. Create a project with the GitHub repo URL (set `GITHUB_TOKEN` for private repos).
2. In the repo: Settings → Webhooks → Add webhook. Payload URL `https://<your-host>/webhooks/github`, content type `application/json`, secret = `GITHUB_WEBHOOK_SECRET`, push events only.
3. Locally, expose port 3001 with a tunnel (`ngrok http 3001` or `cloudflared tunnel --url http://localhost:3001`).

## Numbers to know

- The slide 12 example comes out exactly: AWS 23.4 / 24.3 / 39.2, Azure 23.4 / 24.3 / 39.4, Google Cloud 16.8 / 18.7 / 32.6, self-hosted 25.6 (₹ thousand a month).
- To get 16.8 and 18.7 exactly, Cloud SQL is stored at **$118.77**. Slide 21 says $118 and notes that sources disagree. At $157 the order of hosts stays the same (also a test).
- Redis prices are **approximate placeholders** (marked as such on the Prices page). The live Azure loader replaced its Redis price with $40.15.
- Azure's live API gives PostgreSQL Flexible D2ds v5 at 2 × $0.1255/h = **$183.23** a month, against the guide's $176.
- The demo FRD makes 99.9% uptime a must-have, so self-hosting (one server, no failover) drops out at the gate. The screen still says when it would have been cheapest.

## Not built (slide 15 "Leave for later")

GitLab and Bitbucket, Python/Java/.NET repos, reserved/Spot/Savings Plan prices, Kubernetes sizing, reading live cloud bills, generating Terraform.
