import { logger } from "../logger";
import { getPendingOcrResults, markOcrCompleted, markOcrFailed, markOcrProcessing } from "../db/ocrResults";
import { runOcr } from "./client";

const MAX_RETRIES = Number(process.env.OCR_MAX_RETRIES ?? 3);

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
      await markOcrCompleted(record.id, response.jobId, JSON.stringify(response));
      logger.log(`[OCR] Completed: ${record.attachmentId} (jobId: ${response.jobId})`);
    } catch (err) {
      const message = (err as Error).message;
      logger.error(`[OCR] Failed: ${record.attachmentId}: ${message}`);
      await markOcrFailed(record.id, message, record.retryCount, MAX_RETRIES);
    }
  }
}
