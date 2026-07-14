import getDb from "./client";
import { slackMessages, slackAttachments } from "./schema";
import type { Attachment } from "../../types/attachment";
import { enqueuePendingOcrResult } from "./ocrResults";
import { enqueueNormalizeMessage } from "../context/enqueueNormalize";

export interface SlackMessageParams {
  eventId: string;
  teamId: string;
  channelId: string;
  channelType: string;
  userId: string;
  text: string;
  ts: string;
  eventTs: string;
  clientMsgId?: string;
  subtype?: string;
  threadTs?: string;
  parentUserId?: string;
  blocks?: unknown[];
  hasFiles: boolean;
}

export interface SlackAttachmentParams {
  id: string;
  messageId: string;
  name: string;
  contentType: string;
  size: number;
  urlPrivate: string;
  permalink?: string;
  filePath?: string;
}

export async function upsertSlackMessage(params: SlackMessageParams): Promise<void> {
  const db = await getDb();
  await db
    .insert(slackMessages)
    .values({
      id: params.eventId,
      teamId: params.teamId,
      channelId: params.channelId,
      channelType: params.channelType,
      userId: params.userId,
      text: params.text,
      ts: params.ts,
      eventTs: params.eventTs,
      clientMsgId: params.clientMsgId ?? null,
      subtype: params.subtype ?? null,
      threadTs: params.threadTs ?? null,
      parentUserId: params.parentUserId ?? null,
      blocks: params.blocks ? JSON.stringify(params.blocks) : null,
      hasFiles: params.hasFiles,
    })
    .onConflictDoNothing();

  await enqueueNormalizeMessage("slack", "slack_messages", params.eventId);
}

export async function insertSlackAttachment(params: SlackAttachmentParams): Promise<Attachment> {
  const db = await getDb();
  await db
    .insert(slackAttachments)
    .values({
      id: params.id,
      messageId: params.messageId,
      name: params.name,
      contentType: params.contentType,
      size: params.size,
      urlPrivate: params.urlPrivate,
      permalink: params.permalink ?? null,
      filePath: params.filePath ?? null,
    })
    .onConflictDoNothing();

  const result: Attachment = {
    id: params.id,
    sourceType: "slack",
    sourceId: params.messageId,
    name: params.name,
    contentType: params.contentType,
    size: params.size,
    filePath: params.filePath ?? null,
    createdAt: new Date().toISOString(),
  };

  if (process.env.OCR_ENABLED === "true") {
    await enqueuePendingOcrResult(result);
  }

  return result;
}
