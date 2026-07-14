import { eq } from "drizzle-orm";
import getDb from "./client";
import { unifiedConversations } from "./schema";
import { buildConversationStableKey } from "../context/types";
import type { ChannelType, ConversationLevel } from "../context/types";

export type UnifiedConversationRecord = typeof unifiedConversations.$inferSelect;

export type UpsertUnifiedConversationInput = {
  channelType: ChannelType;
  conversationType: string;
  level: ConversationLevel;
  externalId: string;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  parentConversationId?: string | null;
  title?: string | null;
  description?: string | null;
  permalink?: string | null;
};

/**
 * stable key (channelType + workspace + tenant + externalId) で upsert し、内部 ID を返す。
 * 再実行しても重複しない (issues/04 §10.1)。
 */
export async function upsertUnifiedConversation(input: UpsertUnifiedConversationInput): Promise<string> {
  const db = await getDb();
  const stableKey = buildConversationStableKey(input);
  const now = new Date().toISOString();

  const updateSet: Record<string, unknown> = { updatedAt: now };
  if (input.title != null) updateSet.title = input.title;
  if (input.permalink != null) updateSet.permalink = input.permalink;
  if (input.parentConversationId != null) updateSet.parentConversationId = input.parentConversationId;

  await db
    .insert(unifiedConversations)
    .values({
      id: crypto.randomUUID(),
      channelType: input.channelType,
      conversationType: input.conversationType,
      level: input.level,
      externalId: input.externalId,
      externalWorkspaceId: input.externalWorkspaceId ?? null,
      externalTenantId: input.externalTenantId ?? null,
      parentConversationId: input.parentConversationId ?? null,
      title: input.title ?? null,
      description: input.description ?? null,
      permalink: input.permalink ?? null,
      stableKey,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({ target: unifiedConversations.stableKey, set: updateSet });

  const [row] = await db
    .select({ id: unifiedConversations.id })
    .from(unifiedConversations)
    .where(eq(unifiedConversations.stableKey, stableKey))
    .limit(1);
  return row.id;
}

export async function getUnifiedConversationById(id: string): Promise<UnifiedConversationRecord | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(unifiedConversations).where(eq(unifiedConversations.id, id)).limit(1);
  return row;
}
