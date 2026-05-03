import fs from "node:fs/promises";
import path from "node:path";

export interface OcrFormattedResult {
  formatterId: string;
  order: number;
  outputFileType: string;
  formatDefinition: string;
  result: { rows: Record<string, unknown>[] } | null;
  aiModel: string | null;
  aiUsage: unknown;
  status: string;
  errorMessage: string | null;
}

export interface OcrResponse {
  jobId: string;
  status: string;
  resultType: string;
  ocrResult: unknown;
  formattedResults: OcrFormattedResult[];
  errorMessage: string | null;
}

export async function runOcr(filePath: string, presetId: string): Promise<OcrResponse> {
  const apiKey = process.env.MINOCR_API_KEY;
  if (!apiKey) throw new Error("MINOCR_API_KEY is not set");

  const absolutePath = path.resolve(process.cwd(), filePath);
  const fileContent = await fs.readFile(absolutePath);
  const blob = new Blob([fileContent]);
  const form = new FormData();
  form.append("file", blob, path.basename(filePath));
  form.append("presetId", presetId);

  const response = await fetch("https://app.minocr.com/api/v1/ocr/run", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`OCR API error: ${response.status} ${text}`);
  }

  return response.json() as Promise<OcrResponse>;
}
