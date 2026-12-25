# What we still need to finish the POC

The POC runs end to end today. It reads a repo and a requirement document, forecasts users, compares AWS, Azure, Google Cloud, company hosting and self-hosting, and re-prices the app on every push. The items below are what it still needs from the team. They are listed with the most important first.

## 1. Company hosting: what it means and what it costs (blocks the comparison)

Right now the "Company hosting" option shows **"no rates yet"** and drops out of every comparison. We need:

- [ ] **What it is.** Is it an internal VMware or OpenStack cloud, a data centre run by our team, or a reseller deal?
- [ ] **Monthly rate for one VM**, about 2 vCPU and 8 GB RAM (₹ a month).
- [ ] **Managed PostgreSQL:** available or not, and the rate if it is.
- [ ] **Managed Redis or cache:** available or not, and the rate if it is.
- [ ] **Storage rate** (₹ per GB a month) and **data transfer rate** (₹ per GB, if charged).
- [ ] **Answers to these questions:** Does it cover India data residency? Does it have failover / high availability? Does it take backups? Who supports it?
- [ ] **Any discount** we get on AWS, Azure or Google Cloud through a company agreement (%).

You can enter all of this on the **Company hosting** page in the app. Send the numbers and we can enter them.

## 2. Approved AI service (slide 20, decision 2)

AI is used for one thing only: reading the requirement document. It lists the needs it finds, quoting the section each came from. It never produces a price and never sees source code.

- [ ] **Is Anthropic Claude approved** for sending requirement-document text? (yes / no / use something else)
- [ ] **If yes:** an API key, or a Claude Console login on the machine that runs the demo (`ant auth login`).

Until then the app uses its built-in rule-based reader, which works for the demo.

## 3. A real repo to test on

- [ ] **GitHub URL** of one real project, ideally Node, Python or Java with Docker Compose.
- [ ] **If it is private:** a GitHub token with read access (`GITHUB_TOKEN` in `.env`).
- [ ] **Its requirement document (FRD/PRD)**, if there is one.
- [ ] **For live push re-pricing:** permission to add a webhook to that repo. The setup steps are on the app's Pushes tab. If the app runs locally, the webhook also needs a tunnel such as `ngrok http 3001`.

## 4. Price data keys (optional but better)

Azure prices already load live from Azure's public price API, and no key is needed. Two other loaders are built but untested:

- [ ] **`GCP_API_KEY`:** a Google Cloud API key with the Cloud Billing Catalog API enabled, for live Google Cloud prices.
- [ ] **`INFRACOST_API_KEY`:** a free key from infracost.io, for live AWS prices.
- [ ] **Confirm or replace the Redis prices.** They are rough placeholders, marked "approximate" in the app.

## 5. Numbers to confirm

- [ ] **Self-hosting assumptions:** ₹2,50,000 server over 36 months, 300 W, ₹10 per unit of electricity, ₹5,000 internet, ₹1,500 backup, and 10 admin hours per server a month at ₹1,000 an hour.
- [ ] **Sizing assumptions:** 20% of monthly users active each day, 50 requests per user a day, 25 requests a second per server. These can be changed on the Growth tab.
- [ ] **Dollar to rupee rate:** currently 93.44, editable on the Prices page.
- [ ] **Ranking weights:** cost 50%, features 30%, effort 20%. These can be changed on the Compare tab.

## 6. Team and demo

- [ ] **Who owns each milestone** (slide 20).
- [ ] **Demo date** and the machine it will run on.

---

### Running it on the office laptop

You need Node.js 20 or newer (24 is tested) and git. You don't need Docker or a database install.

```bash
git clone https://github.com/SujitAdroja/costEsti.git
cd costEsti
npm install
npm start            # open http://localhost:3001
```

Optional: copy `.env.example` to `.env` and fill in keys from the list above. To run the tests: `npm test`. [README.md](README.md) has the five-minute demo script.
