import { logger } from "../logger";
import { getPendingOcrResults, markOcrCompleted, markOcrFailed, markOcrProcessing } from "../db/ocrResults";
import { runOcr, type OcrResponse } from "./client";

const MAX_RETRIES = Number(process.env.OCR_MAX_RETRIES ?? 3);
const DOCUMENT_TYPES = ["invoice", "receipt", "other"] as const;
type DocumentType = (typeof DOCUMENT_TYPES)[number];

function extractDocumentMeta(response: OcrResponse): {
  documentType: DocumentType | null;
  summary: string | null;
} {
  let documentType: DocumentType | null = null;
  let summary: string | null = null;

  for (const formatted of response.formattedResults ?? []) {
    for (const row of formatted.result?.rows ?? []) {
      if (documentType === null && typeof row.documentType === "string") {
        const normalized = row.documentType.toLowerCase();
        if ((DOCUMENT_TYPES as readonly string[]).includes(normalized)) {
          documentType = normalized as DocumentType;
        }
      }
      if (summary === null && typeof row.summary === "string" && row.summary.length > 0) {
        summary = row.summary;
      }
      if (documentType !== null && summary !== null) return { documentType, summary };
    }
  }

  return { documentType, summary };
}

export async function processOcrQueue(): Promise<void> {
  const pending = await getPendingOcrResults();
  if (pending.length === 0) return;

  logger.log(`[OCR] Processing ${pending.length} pending item(s)`);

  for (const record of pending) {
    if (!record.filePath) {
      logger.warn(`[OCR] Skipping ${record.id}: no filePath`);
      continue;
    }

    await markOcrProcessing(record.id);
    try {
      const response = await runOcr(record.filePath, record.presetId);
      const { documentType, summary } = extractDocumentMeta(response);
      await markOcrCompleted(record.id, response.jobId, JSON.stringify(response), documentType, summary);
      logger.log(`[OCR] Completed: ${record.attachmentId} (jobId: ${response.jobId})`);
    } catch (err) {
      const message = (err as Error).message;
      logger.error(`[OCR] Failed: ${record.attachmentId}: ${message}`);
      await markOcrFailed(record.id, message, record.retryCount, MAX_RETRIES);
    }
  }
}
