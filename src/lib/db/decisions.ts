import { and, desc, eq, sql } from "drizzle-orm";
import getDb from "./client";
import { decisions } from "./schema";

export type DecisionRecord = typeof decisions.$inferSelect;

export type CreateDecisionInput = {
  projectId: string;
  topicId?: string | null;
  title: string;
  detail?: string | null;
  decidedAt?: string | null;
  decidedByPersonId?: string | null;
  sourceMessageIds: string[];
  confidence: number;
};

/**
 * Decision を保存する (issues/06 §12)。
 * 同一 project + 同一 title（大文字小文字無視）は重複作成しない。
 */
export async function createDecision(input: CreateDecisionInput): Promise<string | null> {
  const db = await getDb();
  const normalized = input.title.trim().toLowerCase();
  const [existing] = await db
    .select({ id: decisions.id })
    .from(decisions)
    .where(and(eq(decisions.projectId, input.projectId), sql`lower(${decisions.title}) = ${normalized}`))
    .limit(1);
  if (existing) return null;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(decisions).values({
    id,
    projectId: input.projectId,
    topicId: input.topicId ?? null,
    title: input.title.trim(),
    detail: input.detail ?? null,
    decidedAt: input.decidedAt ?? null,
    decidedByPersonId: input.decidedByPersonId ?? null,
    sourceMessageIdsJson: JSON.stringify(input.sourceMessageIds),
    confidence: input.confidence,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function listDecisionsByProject(projectId: string, limit = 50): Promise<DecisionRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(decisions)
    .where(eq(decisions.projectId, projectId))
    .orderBy(desc(decisions.createdAt))
    .limit(limit);
}

export async function listDecisionsByTopic(topicId: string, limit = 50): Promise<DecisionRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(decisions)
    .where(eq(decisions.topicId, topicId))
    .orderBy(desc(decisions.createdAt))
    .limit(limit);
}
