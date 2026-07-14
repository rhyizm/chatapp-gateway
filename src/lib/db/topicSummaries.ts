import { and, desc, eq, isNull } from "drizzle-orm";
import getDb from "./client";
import { topicSummaries } from "./schema";

export type TopicSummaryRecord = typeof topicSummaries.$inferSelect;

export type TopicSummaryContent = {
  summary: string;
  currentStatus?: string | null;
  latestProgress: string[];
  openQuestions: string[];
  decisions: string[];
  actionItems: string[];
  risks: string[];
  sourceMessageIds: string[];
};

/** 最新有効版 (validTo is null) を返す (issues/03 §14)。 */
export async function getLatestTopicSummary(topicId: string): Promise<TopicSummaryRecord | undefined> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(topicSummaries)
    .where(and(eq(topicSummaries.topicId, topicId), isNull(topicSummaries.validTo)))
    .orderBy(desc(topicSummaries.validFrom))
    .limit(1);
  return row;
}

/**
 * 新しい版を作成する。既存最新版の validTo を埋めてから insert する (issues/03 §14)。
 */
export async function insertTopicSummaryRevision(
  topicId: string,
  content: TopicSummaryContent,
  summaryVersion: string,
): Promise<string> {
  const db = await getDb();
  const now = new Date().toISOString();

  await db
    .update(topicSummaries)
    .set({ validTo: now })
    .where(and(eq(topicSummaries.topicId, topicId), isNull(topicSummaries.validTo)));

  const id = crypto.randomUUID();
  await db.insert(topicSummaries).values({
    id,
    topicId,
    summary: content.summary,
    currentStatus: content.currentStatus ?? null,
    latestProgressJson: JSON.stringify(content.latestProgress),
    openQuestionsJson: JSON.stringify(content.openQuestions),
    decisionsJson: JSON.stringify(content.decisions),
    actionItemsJson: JSON.stringify(content.actionItems),
    risksJson: JSON.stringify(content.risks),
    sourceMessageIdsJson: JSON.stringify(content.sourceMessageIds),
    summaryVersion,
    validFrom: now,
    validTo: null,
    createdAt: now,
  });
  return id;
}

export async function listTopicSummaryHistory(topicId: string): Promise<TopicSummaryRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(topicSummaries)
    .where(eq(topicSummaries.topicId, topicId))
    .orderBy(desc(topicSummaries.validFrom));
}

/** JSON カラムをパースした形で返すユーティリティ。 */
export function parseTopicSummary(record: TopicSummaryRecord): TopicSummaryContent {
  const parse = (json: string): string[] => {
    try {
      const v = JSON.parse(json);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  return {
    summary: record.summary,
    currentStatus: record.currentStatus,
    latestProgress: parse(record.latestProgressJson),
    openQuestions: parse(record.openQuestionsJson),
    decisions: parse(record.decisionsJson),
    actionItems: parse(record.actionItemsJson),
    risks: parse(record.risksJson),
    sourceMessageIds: parse(record.sourceMessageIdsJson),
  };
}
