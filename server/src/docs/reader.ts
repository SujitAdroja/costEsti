// Document reader. Uses Claude when an approved AI service is configured, otherwise the built-in rules.
// Rule for the team (slide 4): AI never writes a price. It lists needs and points to the paragraph that shows them.
// Confidential files (slide 18): only the requirement document text and the scan *summary* (need types) are sent, never source code.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { config, hasAnthropicCredentials } from "../config.js";
import type { Need } from "../engine/types.js";
import { NEED_LABELS } from "../scanner/rules.js";
import { readDocumentWithRules } from "./heuristic.js";
import { DocReading } from "./schema.js";

let warnedNoCreds = false;


const SYSTEM = `You read software requirement documents and list what the application will need from its hosting.
You never estimate or mention prices. Every need must point to the section of the document that shows it, and quote the sentence.
Only list needs the document actually supports. Do not invent needs.

Need types:
${Object.entries(NEED_LABELS)
  .filter(([k]) => !["app_server", "mongodb", "mysql"].includes(k))
  .map(([k, v]) => `- ${k}: ${v}`)
  .join("\n")}

Rules:
- mustHave is true only when the document says it is required (must, shall, required). Nice-to-have, optional or preferred items are mustHave false.
- status is "planned" for anything the document describes as future, or that is not in the list of what the code already has. Otherwise "built".
- For ban_host set host to the banned provider; for every other type set host to "none".
- growth: expected monthly active users at launch, month 6 and month 12 if the document gives them, else null.
- evidence looks like "<document name> section 4.2".`;

export interface ReaderOutput {
  reading: DocReading;
  reader: "claude" | "rules";
  error?: string;
}

export async function readDocument(text: string, docName: string, alreadyBuilt: Need[]): Promise<ReaderOutput> {
  const useAi = config.aiEnabled && hasAnthropicCredentials();
  if (!useAi) {
    if (!warnedNoCreds && config.aiEnabled) {
      warnedNoCreds = true;
      console.log("[docs] No Anthropic credentials found; using the rule-based document reader.");
    }
    return { reading: readDocumentWithRules(text, docName), reader: "rules" };
  }
  try {
    const client = new Anthropic();
    const built = [...new Set(alreadyBuilt.map((n) => n.type))].join(", ") || "nothing detected yet";
    const response = await client.messages.parse({
      model: config.anthropicModel,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: zodOutputFormat(DocReading) },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `Document name: ${docName}\nThe code scan already found: ${built}\n\n<document>\n${text}\n</document>`,
        },
      ],
    } as any);
    if (response.stop_reason === "refusal" || !response.parsed_output) {
      throw new Error(response.stop_reason === "refusal" ? "The model declined this document" : "No structured output returned");
    }
    const reading = response.parsed_output as DocReading;
    reading.notes = [...(reading.notes ?? []), `Read with ${config.anthropicModel}.`];
    return { reading, reader: "claude" };
  } catch (e: any) {
    const msg = e instanceof Anthropic.APIError ? `${e.status ?? ""} ${e.message}` : String(e?.message ?? e);
    console.warn("[docs] AI reader failed, falling back to rules:", msg);
    const reading = readDocumentWithRules(text, docName);
    reading.notes.push(`AI reader failed (${msg}); used the built-in rules instead.`);
    return { reading, reader: "rules", error: msg };
  }
}

/** Converts a reading into need rows. Needs the code already shows keep "built" status. */
export function readingToNeeds(reading: DocReading, built: Need[]): Need[] {
  const builtTypes = new Set(built.map((n) => n.type));
  return reading.needs.map((n) => ({
    type: n.type as Need["type"],
    label: n.type === "ban_host" ? `Host banned: ${n.host}` : NEED_LABELS[n.type] ?? n.type,
    mustHave: n.mustHave,
    status: builtTypes.has(n.type as Need["type"]) ? "built" : n.status,
    evidence: n.evidence,
    source: "document",
    detail: { quote: n.quote, ...(n.type === "ban_host" ? { host: n.host } : {}) },
  }));
}
