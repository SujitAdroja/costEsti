import { z } from "zod";

/** Need types a requirement document can produce. Mirrors engine NeedType. */
export const DOC_NEED_TYPES = [
  "postgresql",
  "redis",
  "object_storage",
  "worker",
  "websockets",
  "cron",
  "payments",
  "search",
  "video",
  "reports",
  "ai",
  "region_india",
  "scale_to_zero",
  "company_hardware",
  "high_availability",
  "backups",
  "support",
  "ban_host",
] as const;

/** The fixed JSON the document reader must return (slide 7). It never contains prices. */
export const DocReading = z.object({
  needs: z.array(
    z.object({
      type: z.enum(DOC_NEED_TYPES),
      mustHave: z.boolean(),
      status: z.enum(["built", "planned"]),
      evidence: z.string().describe('Where in the document, e.g. "FRD section 4.2"'),
      quote: z.string().describe("The exact sentence from the document that shows this need"),
      host: z.enum(["aws", "azure", "gcp", "none"]).describe('For ban_host only: which host is banned. Otherwise "none".'),
    }),
  ),
  growth: z.object({
    launch: z.number().nullable(),
    month6: z.number().nullable(),
    month12: z.number().nullable(),
    evidence: z.string().nullable(),
  }),
  notes: z.array(z.string()),
});
export type DocReading = z.infer<typeof DocReading>;
