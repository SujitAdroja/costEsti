// Turns an uploaded PDF, Word file or text into plain text.
export async function extractText(filename: string, data: Buffer): Promise<string> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: new Uint8Array(data) });
    try {
      const res = await parser.getText();
      return res.text;
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }
  if (lower.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const res = await (mammoth.default ?? mammoth).extractRawText({ buffer: data });
    return res.value;
  }
  if (lower.endsWith(".doc")) throw new Error("Old .doc files are not supported. Save as .docx or PDF, or paste the text.");
  return data.toString("utf8");
}
