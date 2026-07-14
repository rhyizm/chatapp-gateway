import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { applyContextLayerSchema } from "./setupTestDb";

process.env.DATABASE_URL = ":memory:";

import getDb from "../../db/client";
import {
  actionItems,
  contextJobs,
  decisions,
  messageClassifications,
  persons,
  projects,
  topics,
  topicSummaries,
  unifiedConversations,
  unifiedMessages,
} from "../../db/schema";
import { saveClassification } from "../../db/messageClassifications";
import { createTopic } from "../../db/topics";
import { getLatestTopicSummary, insertTopicSummaryRevision, listTopicSummaryHistory, parseTopicSummary } from "../../db/topicSummaries";
import { setLlmTransport } from "../llm";
import { handleUpdateTopicSummary, rebuildTopicSummary } from "../summarize/updateTopicSummary";
import { handleExtractDecisions, validateDecisionsOutput } from "../summarize/extractDecisions";
import { handleExtractActionItems } from "../summarize/extractActionItems";

const PROJECT_ID = "proj-1";

async function clearAll() {
  const db = await getDb();
  await db.delete(topicSummaries);
  await db.delete(decisions);
  await db.delete(actionItems);
  await db.delete(messageClassifications);
  await db.delete(contextJobs);
  await db.delete(topics);
  await db.delete(unifiedMessages);
  await db.delete(unifiedConversations);
  await db.delete(persons);
  await db.delete(projects);
}

async function seedTopicAndMessage(text = "デプロイは 6 時間ごとの renewal で確定しました") {
  const db = await getDb();
  await db.insert(projects).values({ id: PROJECT_ID, name: "chatapp-gateway", root: "/repo", aliasesJson: "[]", status: "active" });
  const topicId = await createTopic({ projectId: PROJECT_ID, title: "Outlook subscription renewal" });
  const convId = crypto.randomUUID();
  await db.insert(unifiedConversations).values({
    id: convId,
    channelType: "slack",
    conversationType: "slack_thread",
    level: "thread",
    externalId: "T1:C1:1",
    stableKey: `slack:conv:${convId}`,
    createdAt: "2026-07-01T00:00:00Z",
    updatedAt: "2026-07-01T00:00:00Z",
  });
  const messageId = crypto.randomUUID();
  await db.insert(unifiedMessages).values({
    id: messageId,
    channelType: "slack",
    conversationId: convId,
    externalMessageId: messageId,
    text,
    sentAt: "2026-07-01T10:00:00Z",
    receivedAt: "2026-07-01T10:00:01Z",
    rawSourceTable: "slack_messages",
    rawSourceId: "raw-1",
    stableKey: `slack:msg:${messageId}`,
    normalizationStatus: "normalized",
    createdAt: "2026-07-01T10:00:01Z",
    updatedAt: "2026-07-01T10:00:01Z",
  });
  return { topicId, messageId, convId };
}

const summaryOutput = (summary: string) =>
  JSON.stringify({
    summary,
    currentStatus: "in_progress",
    latestProgress: ["renewal 間隔を確定"],
    openQuestions: [],
    decisions: ["6 時間ごとに renewal する"],
    actionItems: [],
    risks: [],
  });

describe("topic_summaries 版管理 (issues/03 §14)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(async () => {
    await clearAll();
    process.env.CONTEXT_LLM_ENABLED = "true";
  });

  afterEach(() => {
    setLlmTransport(null);
    delete process.env.CONTEXT_LLM_ENABLED;
  });

  it("新版作成時に旧版の validTo が埋まり、最新版は validTo null", async () => {
    const { topicId } = await seedTopicAndMessage();
    await insertTopicSummaryRevision(topicId, { summary: "v1", latestProgress: [], openQuestions: [], decisions: [], actionItems: [], risks: [], sourceMessageIds: ["m1"] }, "summary-v1");
    await insertTopicSummaryRevision(topicId, { summary: "v2", latestProgress: [], openQuestions: [], decisions: [], actionItems: [], risks: [], sourceMessageIds: ["m1", "m2"] }, "summary-v1");

    const history = await listTopicSummaryHistory(topicId);
    expect(history).toHaveLength(2);
    const latest = await getLatestTopicSummary(topicId);
    expect(latest?.summary).toBe("v2");
    expect(history.filter((h) => h.validTo === null)).toHaveLength(1);
  });

  it("差分更新: 前回 summary が LLM 入力に渡り、sourceMessageIds がマージされる (issues/06 §11)", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    await insertTopicSummaryRevision(topicId, { summary: "前回の要約", latestProgress: [], openQuestions: [], decisions: [], actionItems: [], risks: [], sourceMessageIds: ["old-message"] }, "summary-v1");

    let receivedUser = "";
    setLlmTransport(async ({ user }) => {
      receivedUser = user;
      return summaryOutput("更新後の要約");
    });

    await handleUpdateTopicSummary({ topicId, messageId });

    expect(receivedUser).toContain("前回の要約"); // previousSummary が渡っている
    const latest = await getLatestTopicSummary(topicId);
    const parsed = parseTopicSummary(latest!);
    expect(parsed.summary).toBe("更新後の要約");
    expect(parsed.sourceMessageIds).toEqual(["old-message", messageId]);
  });

  it("取り込み済み message の再実行では新版を作らない（冪等性）", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    setLlmTransport(async () => summaryOutput("v1"));
    await handleUpdateTopicSummary({ topicId, messageId });
    await handleUpdateTopicSummary({ topicId, messageId });

    expect(await listTopicSummaryHistory(topicId)).toHaveLength(1);
  });

  it("要約失敗時は前回版が維持される (issues/01 §8)", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    await insertTopicSummaryRevision(topicId, { summary: "前回版", latestProgress: [], openQuestions: [], decisions: [], actionItems: [], risks: [], sourceMessageIds: [] }, "summary-v1");

    setLlmTransport(async () => "not valid json");
    await expect(handleUpdateTopicSummary({ topicId, messageId })).rejects.toThrow();

    const latest = await getLatestTopicSummary(topicId);
    expect(latest?.summary).toBe("前回版");
  });

  it("summary 更新後に extract_decisions / extract_action_items が enqueue される", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    setLlmTransport(async () => summaryOutput("v1"));
    await handleUpdateTopicSummary({ topicId, messageId });

    const db = await getDb();
    const jobs = await db.select().from(contextJobs);
    const types = jobs.map((j) => j.jobType).sort();
    expect(types).toEqual(["extract_action_items", "extract_decisions"]);
  });

  it("LLM 無効時は要約せず正常終了する (issues/01 §10)", async () => {
    process.env.CONTEXT_LLM_ENABLED = "false";
    const { topicId, messageId } = await seedTopicAndMessage();
    setLlmTransport(async () => {
      throw new Error("should not be called");
    });
    await handleUpdateTopicSummary({ topicId, messageId });
    expect(await getLatestTopicSummary(topicId)).toBeUndefined();
  });

  it("full rebuild で TopicSummary を再生成できる (issues/06 §17.2)", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    await saveClassification({ messageId, projectId: PROJECT_ID, topicId, confidence: 0.9, source: "rule", classifierVersion: "rule-v1" });
    await insertTopicSummaryRevision(topicId, { summary: "古い版", latestProgress: [], openQuestions: [], decisions: [], actionItems: [], risks: [], sourceMessageIds: ["stale"] }, "summary-v1");

    let receivedUser = "";
    setLlmTransport(async ({ user }) => {
      receivedUser = user;
      return summaryOutput("rebuild 版");
    });

    await rebuildTopicSummary(topicId);

    // rebuild は previousSummary を渡さない
    expect(receivedUser).toContain('"previousSummary": null');
    const latest = await getLatestTopicSummary(topicId);
    const parsed = parseTopicSummary(latest!);
    expect(parsed.summary).toBe("rebuild 版");
    expect(parsed.sourceMessageIds).toEqual([messageId]);
    expect(await listTopicSummaryHistory(topicId)).toHaveLength(2);
  });
});

describe("Decision / ActionItem 抽出 (issues/06 §12, §13)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(async () => {
    await clearAll();
    process.env.CONTEXT_LLM_ENABLED = "true";
  });

  afterEach(() => {
    setLlmTransport(null);
    delete process.env.CONTEXT_LLM_ENABLED;
  });

  it("高 confidence の decision のみ保存され、低 confidence は捨てられる", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    setLlmTransport(async () =>
      JSON.stringify({
        decisions: [
          { title: "renewal は 6 時間ごとに実行する", detail: "失効回避のため", confidence: 0.92 },
          { title: "たぶんこうする", detail: "provisional", confidence: 0.4 },
        ],
      }),
    );

    await handleExtractDecisions({ messageId, topicId });

    const db = await getDb();
    const saved = await db.select().from(decisions);
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe("renewal は 6 時間ごとに実行する");
    expect(saved[0].projectId).toBe(PROJECT_ID);
    expect(JSON.parse(saved[0].sourceMessageIdsJson)).toEqual([messageId]);
  });

  it("同一 title の decision は重複保存されない", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    setLlmTransport(async () => JSON.stringify({ decisions: [{ title: "確定事項", confidence: 0.9 }] }));

    await handleExtractDecisions({ messageId, topicId });
    await handleExtractDecisions({ messageId, topicId });

    const db = await getDb();
    expect(await db.select().from(decisions)).toHaveLength(1);
  });

  it("actionItem の担当者が displayName 一致で解決される (issues/06 §13.1)", async () => {
    const { topicId, messageId } = await seedTopicAndMessage();
    const db = await getDb();
    const personId = crypto.randomUUID();
    await db.insert(persons).values({
      id: personId,
      displayName: "田中 太郎",
      aliasesJson: "[]",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    setLlmTransport(async () =>
      JSON.stringify({
        actionItems: [
          { title: "renewal スケジューラを設定する", assigneeName: "田中 太郎", dueDate: "2026-07-15", confidence: 0.9 },
          { title: "誰かがやる作業", assigneeName: "存在しない人", confidence: 0.8 },
        ],
      }),
    );

    await handleExtractActionItems({ messageId, topicId });

    const saved = await db.select().from(actionItems);
    expect(saved).toHaveLength(2);
    const assigned = saved.find((a) => a.title === "renewal スケジューラを設定する");
    expect(assigned?.assigneePersonId).toBe(personId);
    expect(assigned?.dueDate).toBe("2026-07-15");
    const unassigned = saved.find((a) => a.title === "誰かがやる作業");
    expect(unassigned?.assigneePersonId).toBeNull();
  });

  it("topicId が無い場合は保存しない（projectId 必須のため）", async () => {
    const { messageId } = await seedTopicAndMessage();
    setLlmTransport(async () => JSON.stringify({ decisions: [{ title: "x", confidence: 0.9 }] }));
    await handleExtractDecisions({ messageId, topicId: null });

    const db = await getDb();
    expect(await db.select().from(decisions)).toHaveLength(0);
  });

  it("validateDecisionsOutput: 配列でない出力は throw する", () => {
    expect(() => validateDecisionsOutput('{"decisions": "none"}')).toThrow();
    expect(validateDecisionsOutput('{"decisions": []}')).toEqual([]);
  });
});
