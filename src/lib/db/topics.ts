import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import getDb from "./client";
import { topics } from "./schema";

export type TopicRecord = typeof topics.$inferSelect;

export type CreateTopicInput = {
  projectId: string;
  title: string;
  description?: string | null;
  aliases?: string[];
};

export async function createTopic(input: CreateTopicInput): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(topics).values({
    id,
    projectId: input.projectId,
    title: input.title.trim(),
    description: input.description ?? null,
    aliasesJson: JSON.stringify(input.aliases ?? []),
    status: "open",
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function getTopicById(id: string): Promise<TopicRecord | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(topics).where(eq(topics.id, id)).limit(1);
  return row;
}

/** 同名 Topic の重複チェック用（大文字小文字を無視した完全一致）。 */
export async function findTopicByTitle(projectId: string, title: string): Promise<TopicRecord | undefined> {
  const db = await getDb();
  const normalized = title.trim().toLowerCase();
  const [row] = await db
    .select()
    .from(topics)
    .where(and(eq(topics.projectId, projectId), sql`lower(${topics.title}) = ${normalized}`))
    .limit(1);
  return row;
}

/** LLM 候補用: 指定 Project 群の archived でない Topic を取得する (issues/06 §7.1)。 */
export async function listCandidateTopics(projectIds: string[], limit = 10): Promise<TopicRecord[]> {
  if (projectIds.length === 0) return [];
  const db = await getDb();
  return db
    .select()
    .from(topics)
    .where(and(inArray(topics.projectId, projectIds), ne(topics.status, "archived")))
    .limit(limit);
}

/** Context Retrieval 用: 直近更新順の Topic を返す。 */
export async function listRecentTopicsByProject(projectId: string, limit = 3): Promise<TopicRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(topics)
    .where(and(eq(topics.projectId, projectId), ne(topics.status, "archived")))
    .orderBy(desc(topics.updatedAt))
    .limit(limit);
}

/** query による Topic 検索（Phase 8 の embedding 検索までは LIKE で代替: issues/07 §2）。 */
export async function searchTopicsByTitleLike(query: string, limit = 5): Promise<TopicRecord[]> {
  const db = await getDb();
  const pattern = `%${query.trim().toLowerCase()}%`;
  return db
    .select()
    .from(topics)
    .where(
      and(
        ne(topics.status, "archived"),
        sql`(lower(${topics.title}) LIKE ${pattern} OR lower(coalesce(${topics.description}, '')) LIKE ${pattern})`,
      ),
    )
    .limit(limit);
}

export async function updateTopicStatus(id: string, status: TopicRecord["status"]): Promise<void> {
  const db = await getDb();
  await db.update(topics).set({ status, updatedAt: new Date().toISOString() }).where(eq(topics.id, id));
}
