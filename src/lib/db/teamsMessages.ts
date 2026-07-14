import { and, desc, eq } from "drizzle-orm";
import getDb from "./client";
import { teamsAttachments, teamsConversationRefs, teamsMessages } from "./schema";
import type { Attachment } from "../../types/attachment";
import { enqueuePendingOcrResult } from "./ocrResults";
import { enqueueNormalizeMessage } from "../context/enqueueNormalize";

export interface TeamsMessageParams {
  id: string;
  tenantId?: string | null;
  teamId?: string | null;
  channelId?: string | null;
  conversationId: string;
  messageId: string;
  rootMessageId: string;
  replyToId?: string | null;
  fromUserId?: string | null;
  fromName?: string | null;
  recipientId?: string | null;
  recipientName?: string | null;
  text: string;
  textFormat?: string | null;
  locale?: string | null;
  serviceUrl?: string | null;
  channelData?: unknown;
  entities?: unknown;
  hasAttachments: boolean;
  createdDateTime?: string | null;
}

export interface TeamsAttachmentParams {
  id: string;
  messageId: string;
  name: string;
  contentType: string;
  contentUrl?: string | null;
  thumbnailUrl?: string | null;
  filePath?: string | null;
}

export interface TeamsConversationRefParams {
  conversationId: string;
  tenantId?: string | null;
  teamId?: string | null;
  channelId?: string | null;
  serviceUrl: string;
  botId?: string | null;
  botName?: string | null;
  reference: unknown;
}

export async function upsertTeamsMessage(params: TeamsMessageParams): Promise<void> {
  const db = await getDb();
  await db
    .insert(teamsMessages)
    .values({
      id: params.id,
      tenantId: params.tenantId ?? null,
      teamId: params.teamId ?? null,
      channelId: params.channelId ?? null,
      conversationId: params.conversationId,
      messageId: params.messageId,
      rootMessageId: params.rootMessageId,
      replyToId: params.replyToId ?? null,
      fromUserId: params.fromUserId ?? null,
      fromName: params.fromName ?? null,
      recipientId: params.recipientId ?? null,
      recipientName: params.recipientName ?? null,
      text: params.text,
      textFormat: params.textFormat ?? null,
      locale: params.locale ?? null,
      serviceUrl: params.serviceUrl ?? null,
      channelData: params.channelData ? JSON.stringify(params.channelData) : null,
      entities: params.entities ? JSON.stringify(params.entities) : null,
      hasAttachments: params.hasAttachments,
      createdDateTime: params.createdDateTime ?? null,
    })
    .onConflictDoNothing();

  await enqueueNormalizeMessage("teams", "teams_messages", params.id);
}

export async function insertTeamsAttachment(params: TeamsAttachmentParams): Promise<Attachment> {
  const db = await getDb();
  await db
    .insert(teamsAttachments)
    .values({
      id: params.id,
      messageId: params.messageId,
      name: params.name,
      contentType: params.contentType,
      contentUrl: params.contentUrl ?? null,
      thumbnailUrl: params.thumbnailUrl ?? null,
      filePath: params.filePath ?? null,
    })
    .onConflictDoNothing();

  const result: Attachment = {
    id: params.id,
    sourceType: "teams",
    sourceId: params.messageId,
    name: params.name,
    contentType: params.contentType,
    size: 0,
    filePath: params.filePath ?? null,
    createdAt: new Date().toISOString(),
  };

  if (process.env.OCR_ENABLED === "true") {
    await enqueuePendingOcrResult(result);
  }

  return result;
}

export async function upsertTeamsConversationRef(params: TeamsConversationRefParams): Promise<void> {
  const db = await getDb();
  await db
    .insert(teamsConversationRefs)
    .values({
      conversationId: params.conversationId,
      tenantId: params.tenantId ?? null,
      teamId: params.teamId ?? null,
      channelId: params.channelId ?? null,
      serviceUrl: params.serviceUrl,
      botId: params.botId ?? null,
      botName: params.botName ?? null,
      reference: JSON.stringify(params.reference),
      updatedAt: new Date().toISOString(),
    })
    .onConflictDoUpdate({
      target: teamsConversationRefs.conversationId,
      set: {
        tenantId: params.tenantId ?? null,
        teamId: params.teamId ?? null,
        channelId: params.channelId ?? null,
        serviceUrl: params.serviceUrl,
        botId: params.botId ?? null,
        botName: params.botName ?? null,
        reference: JSON.stringify(params.reference),
        updatedAt: new Date().toISOString(),
      },
    });
}

export async function getTeamsThreadMessages(params: {
  channelId?: string | null;
  conversationId: string;
  rootMessageId: string;
  limit?: number;
}): Promise<Array<{ userId: string | null; userName: string | null; text: string; createdAt: string | null }>> {
  const db = await getDb();
  const rows = await db
    .select({
      userId: teamsMessages.fromUserId,
      userName: teamsMessages.fromName,
      text: teamsMessages.text,
      createdAt: teamsMessages.createdDateTime,
    })
    .from(teamsMessages)
    .where(
      and(
        params.channelId ? eq(teamsMessages.channelId, params.channelId) : eq(teamsMessages.conversationId, params.conversationId),
        eq(teamsMessages.rootMessageId, params.rootMessageId),
      ),
    )
    .orderBy(teamsMessages.createdDateTime)
    .limit(params.limit ?? 30);

  return rows;
}

export async function getRecentTeamsChannelMessages(params: {
  channelId?: string | null;
  conversationId: string;
  limit?: number;
}): Promise<Array<{ userId: string | null; userName: string | null; text: string; createdAt: string | null }>> {
  const db = await getDb();
  const rows = await db
    .select({
      userId: teamsMessages.fromUserId,
      userName: teamsMessages.fromName,
      text: teamsMessages.text,
      createdAt: teamsMessages.createdDateTime,
    })
    .from(teamsMessages)
    .where(
      params.channelId ? eq(teamsMessages.channelId, params.channelId) : eq(teamsMessages.conversationId, params.conversationId),
    )
    .orderBy(desc(teamsMessages.createdDateTime))
    .limit(params.limit ?? 20);

  return rows.reverse();
}
