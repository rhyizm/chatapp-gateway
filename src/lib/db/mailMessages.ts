import getDb from "./client";
import { mailMessages, mailAttachments } from "./schema";
import type { MailMessage, Attachment as GraphAttachment } from "../graphClient";
import type { Attachment } from "../../types/attachment";

export async function upsertMailMessage(message: MailMessage): Promise<void> {
  const db = await getDb();
  await db
    .insert(mailMessages)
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
}

export async function insertMailAttachment(
  attachment: GraphAttachment,
  messageId: string,
  filePath: string | null,
): Promise<Attachment> {
  const db = await getDb();
  await db
    .insert(mailAttachments)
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

  return {
    id: attachment.id,
    sourceType: "mail",
    sourceId: messageId,
    name: attachment.name,
    contentType: attachment.contentType,
    size: attachment.size,
    filePath,
    createdAt: new Date().toISOString(),
  };
}
