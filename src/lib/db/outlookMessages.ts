import getDb from "./client";
import { outlookMessages, outlookAttachments } from "./schema";
import type { MailMessage, Attachment as GraphAttachment } from "../graphClient";
import type { Attachment } from "../../types/attachment";
import { enqueuePendingOcrResult } from "./ocrResults";
import { enqueueNormalizeMessage } from "../context/enqueueNormalize";

export async function upsertOutlookMessage(message: MailMessage): Promise<void> {
  const db = await getDb();
  await db
    .insert(outlookMessages)
    .values({
      id: message.id,
      subject: message.subject,
      receivedDateTime: message.receivedDateTime,
      conversationId: message.conversationId,
      fromAddress: message.from.emailAddress.address,
      fromName: message.from.emailAddress.name,
      toRecipients: JSON.stringify(message.toRecipients),
      ccRecipients: JSON.stringify(message.ccRecipients),
      bccRecipients: JSON.stringify(message.bccRecipients),
      replyTo: JSON.stringify(message.replyTo),
      bodyContentType: message.body.contentType,
      bodyContent: message.body.content,
      hasAttachments: message.hasAttachments,
      importance: message.importance,
      isRead: message.isRead,
      internetMessageId: message.internetMessageId,
    })
    .onConflictDoNothing();

  await enqueueNormalizeMessage("outlook", "outlook_messages", message.id);
}

export async function insertOutlookAttachment(
  attachment: GraphAttachment,
  messageId: string,
  filePath: string | null,
): Promise<Attachment> {
  const db = await getDb();
  await db
    .insert(outlookAttachments)
    .values({
      id: attachment.id,
      messageId,
      name: attachment.name,
      contentType: attachment.contentType,
      size: attachment.size,
      isInline: attachment.isInline,
      filePath,
    })
    .onConflictDoNothing();

  const result: Attachment = {
    id: attachment.id,
    sourceType: "outlook",
    sourceId: messageId,
    name: attachment.name,
    contentType: attachment.contentType,
    size: attachment.size,
    filePath,
    createdAt: new Date().toISOString(),
  };

  if (process.env.OCR_ENABLED === "true") {
    await enqueuePendingOcrResult(result);
  }

  return result;
}
