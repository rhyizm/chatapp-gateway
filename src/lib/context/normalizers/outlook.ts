import { eq } from "drizzle-orm";
import getDb from "../../db/client";
import { outlookAttachments, outlookMessages } from "../../db/schema";
import { cleanOutlookBody, normalizeSubject } from "./outlookBodyCleaner";
import type { ChannelNormalizer, NormalizedAttachment, NormalizedResult } from "./types";

type OutlookMessageRow = typeof outlookMessages.$inferSelect;
type OutlookAttachmentRow = typeof outlookAttachments.$inferSelect;

/**
 * Outlook raw row を中間表現へ変換する（純関数）。
 * メールスレッドは 1 階層 (level=thread) で扱う (issues/04 §6.1)。
 */
export function mapOutlookMessage(row: OutlookMessageRow, attachments: OutlookAttachmentRow[] = []): NormalizedResult {
  const isHtml = /html/i.test(row.bodyContentType);

  const normalizedAttachments: NormalizedAttachment[] = attachments.map((att) => ({
    externalAttachmentId: att.id,
    filename: att.name,
    mimeType: att.contentType,
    sizeBytes: att.size,
    storagePath: att.filePath,
    rawSourceTable: "outlook_attachments",
    rawSourceId: att.id,
  }));

  return {
    channelType: "outlook",
    parentConversation: null,
    conversation: {
      channelType: "outlook",
      conversationType: "outlook_thread",
      level: "thread",
      externalId: row.conversationId,
      title: normalizeSubject(row.subject),
    },
    message: {
      externalMessageId: row.id,
      externalThreadId: row.conversationId,
      parentExternalMessageId: null, // inReplyTo は raw に保存していないため MVP では null
      subject: row.subject,
      text: cleanOutlookBody(row.bodyContent, row.bodyContentType),
      html: isHtml ? row.bodyContent : null,
      sentAt: row.receivedDateTime,
      receivedAt: row.createdAt,
    },
    attachments: normalizedAttachments,
    actor: {
      channelType: "outlook",
      email: row.fromAddress,
      displayName: row.fromName,
    },
    rawSourceTable: "outlook_messages",
    rawSourceId: row.id,
  };
}

export const outlookNormalizer: ChannelNormalizer = {
  channelType: "outlook",
  async buildNormalized(rawSourceId: string): Promise<NormalizedResult | null> {
    const db = await getDb();
    const [row] = await db.select().from(outlookMessages).where(eq(outlookMessages.id, rawSourceId)).limit(1);
    if (!row) return null;
    const attachments = row.hasAttachments
      ? await db.select().from(outlookAttachments).where(eq(outlookAttachments.messageId, row.id))
      : [];
    return mapOutlookMessage(row, attachments);
  },
};
