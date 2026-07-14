import { and, eq } from "drizzle-orm";
import getDb from "./client";
import { ocrResults } from "./schema";
import type { Attachment } from "../../types/attachment";

export async function enqueuePendingOcrResult(attachment: Attachment): Promise<void> {
  if (!attachment.filePath) return;
  const presetId = process.env.MINOCR_PRESET_ID;
  if (!presetId) return;
  const db = await getDb();
  await db
    .insert(ocrResults)
    .values({
      id: crypto.randomUUID(),
      sourceType: attachment.sourceType,
      attachmentId: attachment.id,
      filePath: attachment.filePath,
      presetId,
    })
    .onConflictDoNothing();
}

export async function getPendingOcrResults(limit = 10) {
  const db = await getDb();
  return db.select().from(ocrResults).where(eq(ocrResults.status, "pending")).limit(limit);
}

export async function markOcrProcessing(id: string): Promise<void> {
  const db = await getDb();
  await db
    .update(ocrResults)
    .set({ status: "processing", requestedAt: new Date().toISOString() })
    .where(eq(ocrResults.id, id));
}

export async function markOcrCompleted(
  id: string,
  jobId: string,
  result: string,
  documentType: "invoice" | "receipt" | "other" | null,
  summary: string | null,
): Promise<void> {
  const db = await getDb();
  await db
    .update(ocrResults)
    .set({
      status: "completed",
      jobId,
      result,
      documentType,
      summary,
      completedAt: new Date().toISOString(),
    })
    .where(eq(ocrResults.id, id));
}

/** 正規化レイヤー用: attachment に対応する完了済み OCR 結果を返す (issues/04 §9.2)。 */
export async function getCompletedOcrResultByAttachment(
  sourceType: "outlook" | "slack" | "teams",
  attachmentId: string,
): Promise<{ id: string; summary: string | null } | undefined> {
  const db = await getDb();
  const [row] = await db
    .select({ id: ocrResults.id, summary: ocrResults.summary, status: ocrResults.status })
    .from(ocrResults)
    .where(and(eq(ocrResults.sourceType, sourceType), eq(ocrResults.attachmentId, attachmentId)))
    .limit(1);
  if (!row || row.status !== "completed") return undefined;
  return { id: row.id, summary: row.summary };
}

export async function markOcrFailed(id: string, errorMessage: string, currentRetryCount: number, maxRetries: number): Promise<void> {
  const db = await getDb();
  const newRetryCount = currentRetryCount + 1;
  const newStatus = newRetryCount >= maxRetries ? "failed" : "pending";
  await db
    .update(ocrResults)
    .set({ status: newStatus, errorMessage, retryCount: newRetryCount })
    .where(eq(ocrResults.id, id));
}
