import { eq } from "drizzle-orm";
import getDb from "./client";
import { unifiedMessages } from "./schema";
import { buildMessageStableKey } from "../context/types";
import type { ChannelType } from "../context/types";

export type UnifiedMessageRecord = typeof unifiedMessages.$inferSelect;

export type UpsertUnifiedMessageInput = {
  channelType: ChannelType;
  conversationId: string;
  externalMessageId: string;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  externalThreadId?: string | null;
  parentMessageId?: string | null;
  subject?: string | null;
  text: string;
  html?: string | null;
  sentAt: string;
  receivedAt: string;
  permalink?: string | null;
  rawSourceTable: string;
  rawSourceId: string;
};

/**
 * stable key (channelType + workspace + tenant + externalMessageId) で upsert し、内部 ID を返す。
 * 再正規化時は本文系フィールドを最新値で更新する (issues/04 §10.2)。
 */
export async function upsertUnifiedMessage(input: UpsertUnifiedMessageInput): Promise<string> {
  const db = await getDb();
  const stableKey = buildMessageStableKey(input);
  const now = new Date().toISOString();

  await db
    .insert(unifiedMessages)
    .values({
      id: crypto.randomUUID(),
      channelType: input.channelType,
      conversationId: input.conversationId,
      externalMessageId: input.externalMessageId,
      externalThreadId: input.externalThreadId ?? null,
      parentMessageId: input.parentMessageId ?? null,
      subject: input.subject ?? null,
      text: input.text,
      html: input.html ?? null,
      sentAt: input.sentAt,
      receivedAt: input.receivedAt,
      permalink: input.permalink ?? null,
      rawSourceTable: input.rawSourceTable,
      rawSourceId: input.rawSourceId,
      stableKey,
      normalizationStatus: "normalized",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: unifiedMessages.stableKey,
      set: {
        conversationId: input.conversationId,
        text: input.text,
        html: input.html ?? null,
        subject: input.subject ?? null,
        parentMessageId: input.parentMessageId ?? null,
        externalThreadId: input.externalThreadId ?? null,
        normalizationStatus: "normalized",
        normalizationError: null,
        updatedAt: now,
      },
    });

  const [row] = await db
    .select({ id: unifiedMessages.id })
    .from(unifiedMessages)
    .where(eq(unifiedMessages.stableKey, stableKey))
    .limit(1);
  return row.id;
}

/** 親メッセージ解決用: stable key から内部 ID を引く。 */
export async function findUnifiedMessageIdByStableKey(stableKey: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select({ id: unifiedMessages.id })
    .from(unifiedMessages)
    .where(eq(unifiedMessages.stableKey, stableKey))
    .limit(1);
  return row?.id ?? null;
}

export async function getUnifiedMessageById(id: string): Promise<UnifiedMessageRecord | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(unifiedMessages).where(eq(unifiedMessages.id, id)).limit(1);
  return row;
}

export async function updateMessageAuthorResolution(params: {
  messageId: string;
  authorIdentityId: string;
  authorPersonId?: string | null;
}): Promise<void> {
  const db = await getDb();
  await db
    .update(unifiedMessages)
    .set({
      authorIdentityId: params.authorIdentityId,
      authorPersonId: params.authorPersonId ?? null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(unifiedMessages.id, params.messageId));
}
