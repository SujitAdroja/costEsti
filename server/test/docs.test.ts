import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readDocumentWithRules } from "../src/docs/heuristic.js";

const FRD = readFileSync(path.resolve(__dirname, "../../demo/requirements.md"), "utf8");

describe("rule-based document reader on the demo FRD", () => {
  const r = readDocumentWithRules(FRD, "FRD");
  const get = (t: string) => r.needs.find((n) => n.type === t);

  it("finds growth for each stage", () => {
    expect(r.growth.launch).toBe(1000);
    expect(r.growth.month6).toBe(10000);
    expect(r.growth.month12).toBe(50000);
  });
  it("finds India data residency as a must-have, citing section 4.2", () => {
    expect(get("region_india")!.mustHave).toBe(true);
    expect(get("region_india")!.evidence).toContain("FRD section 4.2");
  });
  it("marks search and reports as planned, video and scale-to-zero as nice-to-have", () => {
    expect(get("search")!.status).toBe("planned");
    expect(get("search")!.evidence.startsWith("FRD section 3.4")).toBe(true);
    expect(get("reports")!.status).toBe("planned");
    expect(get("video")!.mustHave).toBe(false);
    expect(get("scale_to_zero")!.mustHave).toBe(false);
  });
  it("judges each sentence on its own: payments are not a must-have", () => {
    expect(get("payments")!.mustHave).toBe(false);
  });
  it("finds uptime and backups", () => {
    expect(get("high_availability")!.mustHave).toBe(true);
    expect(get("backups")).toBeTruthy();
  });
  it("finds a banned host", () => {
    const r2 = readDocumentWithRules("## 6. Policy\n6.1 We must not use AWS for this product.", "FRD");
    expect(r2.needs.find((n) => n.type === "ban_host")!.host).toBe("aws");
  });
});
