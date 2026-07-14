import { enqueueContextJob } from "../db/contextJobs";
import { logger } from "../logger";
import type { ChannelType } from "./types";

/**
 * raw 保存直後に normalize_message job を enqueue する。
 * CONTEXT_LAYER_ENABLED でなければ何もしない。
 * enqueue 失敗は Webhook 処理を止めない（raw が Source of Truth であり backfill 可能なため）。
 */
export async function enqueueNormalizeMessage(
  channelType: ChannelType,
  rawSourceTable: string,
  rawSourceId: string,
): Promise<void> {
  if (process.env.CONTEXT_LAYER_ENABLED !== "true") return;
  try {
    await enqueueContextJob(
      "normalize_message",
      { channelType, rawSourceTable, rawSourceId },
      `${channelType}:${rawSourceId}`,
    );
  } catch (err) {
    logger.error(`[Context] Failed to enqueue normalize_message for ${rawSourceTable}/${rawSourceId}: ${(err as Error).message}`);
  }
}
