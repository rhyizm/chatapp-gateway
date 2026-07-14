import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { applyContextLayerSchema } from "./setupTestDb";

// getDb は DATABASE_URL を lazy に読むため、beforeAll で env を設定してから初回接続する
process.env.DATABASE_URL = ":memory:";

import getDb from "../../db/client";
import { contextJobs } from "../../db/schema";
import {
  enqueueContextJob,
  getPendingContextJobs,
  markContextJobFailed,
  requeueFailedContextJobs,
} from "../../db/contextJobs";
import {
  clearContextJobHandlers,
  processContextJobQueue,
  registerContextJobHandler,
} from "../jobs/processQueue";

describe("context job queue", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(async () => {
    const db = await getDb();
    await db.delete(contextJobs);
    clearContextJobHandlers();
  });

  it("enqueue は冪等（同じ jobType + idempotencyKey は重複しない）", async () => {
    const payload = { channelType: "slack" as const, rawSourceTable: "slack_messages", rawSourceId: "ev1" };
    await enqueueContextJob("normalize_message", payload, "slack:ev1");
    await enqueueContextJob("normalize_message", payload, "slack:ev1");

    const pending = await getPendingContextJobs();
    expect(pending).toHaveLength(1);
    expect(pending[0].jobType).toBe("normalize_message");
  });

  it("同じ idempotencyKey でも jobType が違えば別 job になる", async () => {
    await enqueueContextJob(
      "normalize_message",
      { channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "x" },
      "key1",
    );
    await enqueueContextJob("resolve_identity", { messageId: "m1" }, "key1");

    const pending = await getPendingContextJobs();
    expect(pending).toHaveLength(2);
  });

  it("登録済み handler が payload を受け取り、job が completed になる", async () => {
    const received: unknown[] = [];
    registerContextJobHandler("normalize_message", async (payload) => {
      received.push(payload);
    });

    await enqueueContextJob(
      "normalize_message",
      { channelType: "teams", rawSourceTable: "teams_messages", rawSourceId: "t1" },
      "teams:t1",
    );
    await processContextJobQueue();

    expect(received).toEqual([{ channelType: "teams", rawSourceTable: "teams_messages", rawSourceId: "t1" }]);

    const db = await getDb();
    const rows = await db.select().from(contextJobs).where(eq(contextJobs.status, "completed"));
    expect(rows).toHaveLength(1);
    expect(rows[0].completedAt).not.toBeNull();
  });

  it("handler 未登録の jobType は pending のまま残る", async () => {
    await enqueueContextJob("classify_message", { messageId: "m1" }, "m1:v1");
    await processContextJobQueue();

    const pending = await getPendingContextJobs();
    expect(pending).toHaveLength(1);
  });

  it("handler が失敗すると retry 対象として pending に戻り、上限で failed になる", async () => {
    process.env.CONTEXT_JOB_MAX_RETRIES = "3";
    registerContextJobHandler("resolve_identity", async () => {
      throw new Error("boom");
    });

    await enqueueContextJob("resolve_identity", { messageId: "m2" }, "m2");

    // 1〜2 回目: pending に戻る
    await processContextJobQueue();
    let rows = await getPendingContextJobs();
    expect(rows).toHaveLength(1);
    expect(rows[0].retryCount).toBe(1);
    expect(rows[0].errorMessage).toBe("boom");

    await processContextJobQueue();
    rows = await getPendingContextJobs();
    expect(rows[0].retryCount).toBe(2);

    // 3 回目: failed で確定
    await processContextJobQueue();
    const db = await getDb();
    const failed = await db.select().from(contextJobs).where(eq(contextJobs.status, "failed"));
    expect(failed).toHaveLength(1);
    expect(await getPendingContextJobs()).toHaveLength(0);
  });

  it("requeueFailedContextJobs で failed job を再実行できる", async () => {
    await enqueueContextJob("update_topic_summary", { topicId: "t1", messageId: "m1" }, "t1:m1");
    const [job] = await getPendingContextJobs();
    await markContextJobFailed(job.id, "err", 99, 3);

    const count = await requeueFailedContextJobs();
    expect(count).toBe(1);

    const pending = await getPendingContextJobs();
    expect(pending).toHaveLength(1);
    expect(pending[0].retryCount).toBe(0);
  });

  it("処理順は createdAt 昇順（FIFO）", async () => {
    const order: string[] = [];
    registerContextJobHandler("extract_decisions", async (payload) => {
      order.push(payload.messageId);
    });

    const db = await getDb();
    await db.insert(contextJobs).values([
      {
        id: "j2",
        jobType: "extract_decisions",
        payload: JSON.stringify({ messageId: "second" }),
        idempotencyKey: "k2",
        createdAt: "2026-01-02T00:00:00Z",
      },
      {
        id: "j1",
        jobType: "extract_decisions",
        payload: JSON.stringify({ messageId: "first" }),
        idempotencyKey: "k1",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ]);

    await processContextJobQueue();
    expect(order).toEqual(["first", "second"]);
  });
});
