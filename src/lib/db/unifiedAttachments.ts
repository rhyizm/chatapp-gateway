import { and, eq } from "drizzle-orm";
import getDb from "./client";
import { unifiedAttachments } from "./schema";
import type { ChannelType } from "../context/types";

export type UpsertUnifiedAttachmentInput = {
  messageId: string;
  channelType: ChannelType;
  /** raw attachment id。無いチャネルは filename:size で合成する (issues/04 §10.3) */
  externalAttachmentId: string;
  filename?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  storagePath?: string | null;
  ocrResultId?: string | null;
  extractedText?: string | null;
  rawSourceTable?: string | null;
  rawSourceId?: string | null;
};

export type UnifiedAttachmentRecord = typeof unifiedAttachments.$inferSelect;

export async function listAttachmentsByMessageId(messageId: string): Promise<UnifiedAttachmentRecord[]> {
  const db = await getDb();
  return db.select().from(unifiedAttachments).where(eq(unifiedAttachments.messageId, messageId));
}

/** (messageId, externalAttachmentId) で upsert し、内部 ID を返す。 */
export async function upsertUnifiedAttachment(input: UpsertUnifiedAttachmentInput): Promise<string> {
  const db = await getDb();
  const now = new Date().toISOString();

  await db
    .insert(unifiedAttachments)
    .values({
      id: crypto.randomUUID(),
      messageId: input.messageId,
      channelType: input.channelType,
      externalAttachmentId: input.externalAttachmentId,
      filename: input.filename ?? null,
      mimeType: input.mimeType ?? null,
      sizeBytes: input.sizeBytes ?? null,
      storagePath: input.storagePath ?? null,
      ocrResultId: input.ocrResultId ?? null,
      extractedText: input.extractedText ?? null,
      rawSourceTable: input.rawSourceTable ?? null,
      rawSourceId: input.rawSourceId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [unifiedAttachments.messageId, unifiedAttachments.externalAttachmentId],
      set: {
        storagePath: input.storagePath ?? null,
        ocrResultId: input.ocrResultId ?? null,
        extractedText: input.extractedText ?? null,
        updatedAt: now,
      },
    });

  const [row] = await db
    .select({ id: unifiedAttachments.id })
    .from(unifiedAttachments)
    .where(
      and(
        eq(unifiedAttachments.messageId, input.messageId),
        eq(unifiedAttachments.externalAttachmentId, input.externalAttachmentId),
      ),
    )
    .limit(1);
  return row.id;
}
