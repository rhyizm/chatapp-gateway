import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import getDb from "./client";
import { messageClassifications, persons, projectMembers, unifiedConversations, unifiedMessages } from "./schema";
import type { ChannelType, ClassificationSource } from "../context/types";

export type MessageClassificationRecord = typeof messageClassifications.$inferSelect;

export type SaveClassificationInput = {
  messageId: string;
  projectId?: string | null;
  topicId?: string | null;
  confidence: number;
  source: ClassificationSource;
  classifierVersion: string;
  reason?: string | null;
  evidenceMessageIds?: string[];
};

/**
 * 分類結果を保存する (issues/06 §10)。
 * - 既存の isActive=true を false にしてから新レコードを作成する（履歴保持）
 * - 既存 active が human の場合、human 以外の分類では上書きしない
 * 保存した場合は id、スキップした場合は null を返す。
 */
export async function saveClassification(input: SaveClassificationInput): Promise<string | null> {
  const db = await getDb();

  const [active] = await db
    .select()
    .from(messageClassifications)
    .where(and(eq(messageClassifications.messageId, input.messageId), eq(messageClassifications.isActive, true)))
    .orderBy(desc(messageClassifications.createdAt))
    .limit(1);

  if (active && active.source === "human" && input.source !== "human") {
    return null; // source = human は最も優先する
  }

  await db
    .update(messageClassifications)
    .set({ isActive: false })
    .where(and(eq(messageClassifications.messageId, input.messageId), eq(messageClassifications.isActive, true)));

  const id = crypto.randomUUID();
  await db.insert(messageClassifications).values({
    id,
    messageId: input.messageId,
    projectId: input.projectId ?? null,
    topicId: input.topicId ?? null,
    confidence: input.confidence,
    source: input.source,
    classifierVersion: input.classifierVersion,
    reason: input.reason ?? null,
    evidenceMessageIdsJson: JSON.stringify(input.evidenceMessageIds ?? []),
    isActive: true,
    createdAt: new Date().toISOString(),
  });
  return id;
}

export async function getActiveClassification(messageId: string): Promise<MessageClassificationRecord | undefined> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(messageClassifications)
    .where(and(eq(messageClassifications.messageId, messageId), eq(messageClassifications.isActive, true)))
    .orderBy(desc(messageClassifications.createdAt))
    .limit(1);
  return row;
}

/** full rebuild 用: topic に有効分類された message を送信順に返す (issues/06 §17.2)。 */
export async function listActiveMessagesForTopic(
  topicId: string,
  limit = 200,
): Promise<Array<typeof unifiedMessages.$inferSelect>> {
  const db = await getDb();
  const rows = await db
    .select({ message: unifiedMessages })
    .from(messageClassifications)
    .innerJoin(unifiedMessages, eq(messageClassifications.messageId, unifiedMessages.id))
    .where(and(eq(messageClassifications.topicId, topicId), eq(messageClassifications.isActive, true)))
    .orderBy(asc(unifiedMessages.sentAt))
    .limit(limit);
  return rows.map((r) => r.message);
}

export async function listClassificationHistory(messageId: string): Promise<MessageClassificationRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(messageClassifications)
    .where(eq(messageClassifications.messageId, messageId))
    .orderBy(desc(messageClassifications.createdAt));
}

// --- Context Retrieval 用クエリ (issues/06 §14, §15) --------------------------

export type TopicRecentMessage = {
  id: string;
  channelType: ChannelType;
  conversationTitle: string | null;
  authorName: string | null;
  sentAt: string;
  text: string;
  permalink: string | null;
};

/** topic に有効分類された直近 message を返す（送信日時の新しい順に取得し、古い順で返す）。 */
export async function listRecentMessagesForTopic(topicId: string, limit = 5): Promise<TopicRecentMessage[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: unifiedMessages.id,
      channelType: unifiedMessages.channelType,
      conversationTitle: unifiedConversations.title,
      authorName: persons.displayName,
      sentAt: unifiedMessages.sentAt,
      text: unifiedMessages.text,
      permalink: unifiedMessages.permalink,
    })
    .from(messageClassifications)
    .innerJoin(unifiedMessages, eq(messageClassifications.messageId, unifiedMessages.id))
    .leftJoin(unifiedConversations, eq(unifiedMessages.conversationId, unifiedConversations.id))
    .leftJoin(persons, eq(unifiedMessages.authorPersonId, persons.id))
    .where(and(eq(messageClassifications.topicId, topicId), eq(messageClassifications.isActive, true)))
    .orderBy(desc(unifiedMessages.sentAt))
    .limit(limit);
  return rows.reverse();
}

export type TopicParticipant = {
  personId: string;
  displayName: string;
  roleInProject: string | null;
};

/** topic の発言者（Person 解決済み）と Project での役割を返す (issues/06 §14)。 */
export async function listParticipantsForTopic(topicId: string, projectId: string): Promise<TopicParticipant[]> {
  const db = await getDb();
  const rows = await db
    .selectDistinct({
      personId: persons.id,
      displayName: persons.displayName,
      roleInProject: projectMembers.role,
    })
    .from(messageClassifications)
    .innerJoin(unifiedMessages, eq(messageClassifications.messageId, unifiedMessages.id))
    .innerJoin(persons, eq(unifiedMessages.authorPersonId, persons.id))
    .leftJoin(
      projectMembers,
      and(eq(projectMembers.personId, persons.id), eq(projectMembers.projectId, projectId)),
    )
    .where(and(eq(messageClassifications.topicId, topicId), eq(messageClassifications.isActive, true)));
  return rows;
}

/** conversation 内の有効分類から最頻出の projectId を返す (issues/06 §15.2)。 */
export async function findProjectForConversation(conversationId: string): Promise<string | null> {
  const db = await getDb();
  const rows = await db
    .select({
      projectId: messageClassifications.projectId,
      count: sql<number>`count(*)`,
    })
    .from(messageClassifications)
    .innerJoin(unifiedMessages, eq(messageClassifications.messageId, unifiedMessages.id))
    .where(
      and(
        eq(unifiedMessages.conversationId, conversationId),
        eq(messageClassifications.isActive, true),
        isNotNull(messageClassifications.projectId),
      ),
    )
    .groupBy(messageClassifications.projectId)
    .orderBy(desc(sql`count(*)`))
    .limit(1);
  return rows[0]?.projectId ?? null;
}
