import { and, desc, eq, sql } from "drizzle-orm";
import getDb from "./client";
import { actionItems } from "./schema";

export type ActionItemRecord = typeof actionItems.$inferSelect;

export type CreateActionItemInput = {
  projectId: string;
  topicId?: string | null;
  title: string;
  detail?: string | null;
  assigneePersonId?: string | null;
  requesterPersonId?: string | null;
  dueDate?: string | null;
  sourceMessageIds: string[];
  confidence: number;
};

/**
 * ActionItem を保存する (issues/06 §13)。
 * 同一 project + 同一 title（大文字小文字無視）で未完了のものは重複作成しない。
 */
export async function createActionItem(input: CreateActionItemInput): Promise<string | null> {
  const db = await getDb();
  const normalized = input.title.trim().toLowerCase();
  const [existing] = await db
    .select({ id: actionItems.id })
    .from(actionItems)
    .where(
      and(
        eq(actionItems.projectId, input.projectId),
        sql`lower(${actionItems.title}) = ${normalized}`,
        sql`${actionItems.status} in ('open', 'in_progress', 'blocked')`,
      ),
    )
    .limit(1);
  if (existing) return null;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(actionItems).values({
    id,
    projectId: input.projectId,
    topicId: input.topicId ?? null,
    title: input.title.trim(),
    detail: input.detail ?? null,
    assigneePersonId: input.assigneePersonId ?? null,
    requesterPersonId: input.requesterPersonId ?? null,
    dueDate: input.dueDate ?? null,
    status: "open",
    sourceMessageIdsJson: JSON.stringify(input.sourceMessageIds),
    confidence: input.confidence,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function updateActionItemStatus(id: string, status: ActionItemRecord["status"]): Promise<void> {
  const db = await getDb();
  await db.update(actionItems).set({ status, updatedAt: new Date().toISOString() }).where(eq(actionItems.id, id));
}

export async function listActionItemsByProject(projectId: string, limit = 50): Promise<ActionItemRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(actionItems)
    .where(eq(actionItems.projectId, projectId))
    .orderBy(desc(actionItems.createdAt))
    .limit(limit);
}

export async function listActionItemsByTopic(topicId: string, limit = 50): Promise<ActionItemRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(actionItems)
    .where(eq(actionItems.topicId, topicId))
    .orderBy(desc(actionItems.createdAt))
    .limit(limit);
}
