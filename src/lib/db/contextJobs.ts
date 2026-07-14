import { and, asc, eq, inArray, sql } from "drizzle-orm";
import getDb from "./client";
import { contextJobs } from "./schema";
import type { ContextJobPayloadMap, ContextJobType } from "../context/types";

export type ContextJobRecord = typeof contextJobs.$inferSelect;

/**
 * job を登録する。同じ (jobType, idempotencyKey) が既にあれば何もしない。
 * Webhook 再送や backfill の重複 enqueue をここで吸収する (issues/01 §7)。
 */
export async function enqueueContextJob<T extends ContextJobType>(
  jobType: T,
  payload: ContextJobPayloadMap[T],
  idempotencyKey: string,
): Promise<void> {
  const db = await getDb();
  await db
    .insert(contextJobs)
    .values({
      id: crypto.randomUUID(),
      jobType,
      payload: JSON.stringify(payload),
      idempotencyKey,
    })
    .onConflictDoNothing();
}

/**
 * pending job を FIFO で取得する。
 * jobTypes を指定すると該当タイプのみ取得する（handler 未登録の job が
 * バッチを占有して他タイプを飢餓させないため）。
 */
export async function getPendingContextJobs(limit = 20, jobTypes?: ContextJobType[]): Promise<ContextJobRecord[]> {
  const db = await getDb();
  const condition = jobTypes
    ? and(eq(contextJobs.status, "pending"), inArray(contextJobs.jobType, jobTypes))
    : eq(contextJobs.status, "pending");
  return db
    .select()
    .from(contextJobs)
    .where(condition)
    .orderBy(asc(contextJobs.createdAt))
    .limit(limit);
}

/**
 * pending の job を processing に遷移させる。
 * 既に他プロセスが取得済みなら false を返す（楽観的クレーム）。
 */
export async function claimContextJob(id: string): Promise<boolean> {
  const db = await getDb();
  const result = await db
    .update(contextJobs)
    .set({ status: "processing" })
    .where(and(eq(contextJobs.id, id), eq(contextJobs.status, "pending")));
  return result.rowsAffected > 0;
}

export async function markContextJobCompleted(id: string): Promise<void> {
  const db = await getDb();
  await db
    .update(contextJobs)
    .set({ status: "completed", errorMessage: null, completedAt: new Date().toISOString() })
    .where(eq(contextJobs.id, id));
}

/**
 * 失敗を記録する。retryCount が maxRetries 未満なら pending に戻して再実行対象にする。
 * エラーメッセージには本文・個人情報を含めないこと (issues/01 §10)。
 */
export async function markContextJobFailed(
  id: string,
  errorMessage: string,
  currentRetryCount: number,
  maxRetries: number,
): Promise<void> {
  const db = await getDb();
  const nextStatus = currentRetryCount + 1 < maxRetries ? "pending" : "failed";
  await db
    .update(contextJobs)
    .set({
      status: nextStatus,
      errorMessage: errorMessage.slice(0, 500),
      retryCount: sql`${contextJobs.retryCount} + 1`,
    })
    .where(eq(contextJobs.id, id));
}

/** failed になった job を再実行対象に戻す（管理用）。 */
export async function requeueFailedContextJobs(jobType?: ContextJobType): Promise<number> {
  const db = await getDb();
  const condition = jobType
    ? and(eq(contextJobs.status, "failed"), eq(contextJobs.jobType, jobType))
    : eq(contextJobs.status, "failed");
  const result = await db
    .update(contextJobs)
    .set({ status: "pending", retryCount: 0, errorMessage: null })
    .where(condition);
  return result.rowsAffected;
}
