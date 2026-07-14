import { logger } from "../../logger";
import {
  claimContextJob,
  getPendingContextJobs,
  markContextJobCompleted,
  markContextJobFailed,
  type ContextJobRecord,
} from "../../db/contextJobs";
import type { ContextJobPayloadMap, ContextJobType } from "../types";

const MAX_RETRIES = Number(process.env.CONTEXT_JOB_MAX_RETRIES ?? 3);

export type ContextJobHandler<T extends ContextJobType = ContextJobType> = (
  payload: ContextJobPayloadMap[T],
  job: ContextJobRecord,
) => Promise<void>;

type HandlerRegistry = Partial<{ [T in ContextJobType]: ContextJobHandler<T> }>;

const handlers: HandlerRegistry = {};

/**
 * job handler を登録する。
 * Phase 2 以降で normalize_message / resolve_identity などをここに登録していく。
 */
export function registerContextJobHandler<T extends ContextJobType>(
  jobType: T,
  handler: ContextJobHandler<T>,
): void {
  handlers[jobType] = handler as HandlerRegistry[T];
}

/** テスト用: 登録済み handler をクリアする。 */
export function clearContextJobHandlers(): void {
  for (const key of Object.keys(handlers)) {
    delete handlers[key as ContextJobType];
  }
}

/**
 * pending job をポーリングして順次実行する。OCR queue (processOcrQueue) と同型。
 * handler が登録済みの jobType のみ取得する（未登録タイプは pending のまま残り、
 * デプロイ順の差異を許容しつつ他タイプを飢餓させない）。
 */
export async function processContextJobQueue(batchSize = 20): Promise<void> {
  const registeredTypes = Object.keys(handlers) as ContextJobType[];
  if (registeredTypes.length === 0) return;

  const pending = await getPendingContextJobs(batchSize, registeredTypes);
  if (pending.length === 0) return;

  logger.log(`[Context] Processing ${pending.length} pending job(s)`);

  for (const job of pending) {
    const handler = handlers[job.jobType];
    if (!handler) continue;

    const claimed = await claimContextJob(job.id);
    if (!claimed) continue;

    try {
      const payload = JSON.parse(job.payload);
      await (handler as ContextJobHandler)(payload, job);
      await markContextJobCompleted(job.id);
    } catch (err) {
      const message = (err as Error).message ?? "unknown error";
      logger.error(`[Context] Job failed: ${job.jobType} (${job.id}): ${message}`);
      await markContextJobFailed(job.id, message, job.retryCount, MAX_RETRIES);
    }
  }
}
