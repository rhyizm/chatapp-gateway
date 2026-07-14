import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { applyContextLayerSchema } from "./setupTestDb";

process.env.DATABASE_URL = ":memory:";

import getDb from "../../db/client";
import {
  contextJobs,
  messageClassifications,
  projectRoutingRules,
  projects,
  topics,
  unifiedConversations,
  unifiedMessages,
} from "../../db/schema";
import { createRoutingRule } from "../../db/projectRoutingRules";
import { saveClassification, listClassificationHistory, getActiveClassification } from "../../db/messageClassifications";
import { createTopic } from "../../db/topics";
import { handleClassifyMessage, extractEmailAddresses } from "../classify/classifyMessage";
import { setLlmTransport, validateLlmOutput, type LlmClassificationInput } from "../classify/llmClassifier";
import { classifyByRules, ruleMatches } from "../classify/ruleClassifier";

const PROJECT_ID = "proj-1";

async function clearAll() {
  const db = await getDb();
  await db.delete(messageClassifications);
  await db.delete(contextJobs);
  await db.delete(projectRoutingRules);
  await db.delete(topics);
  await db.delete(unifiedMessages);
  await db.delete(unifiedConversations);
  await db.delete(projects);
}

async function seedProject(id = PROJECT_ID, name = "chatapp-gateway") {
  const db = await getDb();
  await db.insert(projects).values({ id, name, root: "/repo", aliasesJson: "[]", status: "active" });
}

async function seedMessage(params?: Partial<{ id: string; text: string; conversationExternalId: string; subject: string | null }>) {
  const db = await getDb();
  const convId = crypto.randomUUID();
  const messageId = params?.id ?? crypto.randomUUID();
  const externalId = params?.conversationExternalId ?? "T1:C1";
  await db.insert(unifiedConversations).values({
    id: convId,
    channelType: "slack",
    conversationType: "slack_channel",
    level: "space",
    externalId,
    stableKey: `slack:-:-:${externalId}:${convId}`,
    createdAt: "2026-07-01T00:00:00Z",
    updatedAt: "2026-07-01T00:00:00Z",
  });
  await db.insert(unifiedMessages).values({
    id: messageId,
    channelType: "slack",
    conversationId: convId,
    externalMessageId: messageId,
    subject: params?.subject ?? null,
    text: params?.text ?? "Teams連携のデプロイ完了しました",
    sentAt: "2026-07-01T10:00:00Z",
    receivedAt: "2026-07-01T10:00:01Z",
    rawSourceTable: "slack_messages",
    rawSourceId: "raw-1",
    stableKey: `slack:-:-:${messageId}`,
    normalizationStatus: "normalized",
    createdAt: "2026-07-01T10:00:01Z",
    updatedAt: "2026-07-01T10:00:01Z",
  });
  return { messageId, convId, externalId };
}

describe("ruleClassifier (issues/06 §6)", () => {
  const baseCtx = {
    channelType: "slack" as const,
    conversationId: "conv-1",
    conversationExternalId: "T1:C1",
    text: "hello",
  };
  const baseRule = {
    id: "r1",
    projectId: PROJECT_ID,
    topicId: null,
    channelType: null,
    conversationId: null,
    conversationExternalId: null,
    emailTo: null,
    emailFromDomain: null,
    subjectIncludes: null,
    keywordIncludesJson: null,
    authorPersonId: null,
    confidence: 0.9,
    enabled: true,
    createdAt: "",
    updatedAt: "",
  };

  it("conversationExternalId 一致で分類される", () => {
    const rule = { ...baseRule, conversationExternalId: "T1:C1" };
    expect(ruleMatches(rule, baseCtx)).toBe(true);
    expect(ruleMatches(rule, { ...baseCtx, conversationExternalId: "T1:C2" })).toBe(false);
  });

  it("subjectIncludes は大文字小文字を無視する", () => {
    const rule = { ...baseRule, subjectIncludes: "[kicho]" };
    expect(ruleMatches(rule, { ...baseCtx, subject: "[KICHO] 請求について" })).toBe(true);
  });

  it("条件なしルールは誤爆防止のため一致しない", () => {
    expect(ruleMatches(baseRule, baseCtx)).toBe(false);
  });

  it("複数条件は AND で評価される", () => {
    const rule = { ...baseRule, channelType: "slack" as const, keywordIncludesJson: JSON.stringify(["請求"]) };
    expect(ruleMatches(rule, { ...baseCtx, text: "請求書を送ります" })).toBe(true);
    expect(ruleMatches(rule, baseCtx)).toBe(false);
  });

  it("最も confidence の高いルールが選ばれる", () => {
    const low = { ...baseRule, id: "low", conversationExternalId: "T1:C1", confidence: 0.7 };
    const high = { ...baseRule, id: "high", channelType: "slack" as const, confidence: 0.95, topicId: "t1" };
    const result = classifyByRules([low, high], baseCtx);
    expect(result?.rule.id).toBe("high");
    expect(result?.topicId).toBe("t1");
  });
});

describe("validateLlmOutput (issues/06 §8)", () => {
  const input: LlmClassificationInput = {
    message: { id: "m1", channelType: "slack", text: "x", sentAt: "" },
    candidates: {
      projects: [{ id: PROJECT_ID, name: "p", aliases: [] }],
      topics: [{ id: "topic-1", projectId: PROJECT_ID, title: "t", status: "open" }],
      similarMessages: [],
    },
  };

  it("コードフェンス付き JSON をパースできる", () => {
    const raw = '```json\n{"projectId":"proj-1","topicId":"topic-1","decision":"existing_topic","confidence":0.9,"reason":"r","evidenceMessageIds":[]}\n```';
    const out = validateLlmOutput(raw, input);
    expect(out.projectId).toBe(PROJECT_ID);
    expect(out.topicId).toBe("topic-1");
  });

  it("候補外の projectId は unknown 扱いになる", () => {
    const raw = '{"projectId":"evil","topicId":null,"decision":"existing_topic","confidence":0.9,"reason":"r","evidenceMessageIds":[]}';
    expect(validateLlmOutput(raw, input).decision).toBe("unknown");
  });

  it("JSON でない出力は throw する（retry 対象）", () => {
    expect(() => validateLlmOutput("すみません、分類できません", input)).toThrow();
  });

  it("不正な decision は throw する", () => {
    expect(() => validateLlmOutput('{"decision":"maybe","confidence":0.5}', input)).toThrow();
  });
});

describe("extractEmailAddresses", () => {
  it("Graph 形式から抽出する", () => {
    const json = JSON.stringify([{ emailAddress: { address: "billing@example.com", name: "B" } }]);
    expect(extractEmailAddresses(json)).toEqual(["billing@example.com"]);
  });

  it("文字列配列にも耐える", () => {
    expect(extractEmailAddresses('["a@x.com"]')).toEqual(["a@x.com"]);
  });

  it("壊れた JSON は空配列", () => {
    expect(extractEmailAddresses("not json")).toEqual([]);
  });
});

describe("classify_message 統合 (issues/06 §19)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(async () => {
    await clearAll();
    await seedProject();
    process.env.CONTEXT_LLM_ENABLED = "true";
  });

  afterEach(() => {
    setLlmTransport(null);
    delete process.env.CONTEXT_LLM_ENABLED;
  });

  it("明確な Slack channel routing rule で project が決まる", async () => {
    const topicId = await createTopic({ projectId: PROJECT_ID, title: "Teams連携" });
    const { messageId, externalId } = await seedMessage();
    await createRoutingRule({ projectId: PROJECT_ID, topicId, conversationExternalId: externalId, confidence: 0.95 });

    await handleClassifyMessage({ messageId });

    const active = await getActiveClassification(messageId);
    expect(active?.projectId).toBe(PROJECT_ID);
    expect(active?.topicId).toBe(topicId);
    expect(active?.source).toBe("rule");
    expect(active?.classifierVersion).toBe("rule-v1");

    // topic が決まったので update_topic_summary が enqueue される
    const db = await getDb();
    const jobs = await db.select().from(contextJobs).where(eq(contextJobs.jobType, "update_topic_summary"));
    expect(jobs).toHaveLength(1);
    expect(JSON.parse(jobs[0].payload)).toEqual({ topicId, messageId });
  });

  it("ルールで決まらない message が LLM 分類に進む", async () => {
    const topicId = await createTopic({ projectId: PROJECT_ID, title: "Teams連携" });
    const { messageId } = await seedMessage();

    let llmCalled = false;
    setLlmTransport(async ({ user }) => {
      llmCalled = true;
      expect(user).toContain(PROJECT_ID); // 候補が渡っている
      return JSON.stringify({
        projectId: PROJECT_ID,
        topicId,
        decision: "existing_topic",
        confidence: 0.9,
        reason: "Teams連携の進捗報告",
        evidenceMessageIds: [],
      });
    });

    await handleClassifyMessage({ messageId });

    expect(llmCalled).toBe(true);
    const active = await getActiveClassification(messageId);
    expect(active?.source).toBe("llm");
    expect(active?.topicId).toBe(topicId);
  });

  it("confidence が低い場合は unknown になる", async () => {
    const { messageId } = await seedMessage();
    setLlmTransport(async () =>
      JSON.stringify({ projectId: PROJECT_ID, topicId: null, decision: "existing_topic", confidence: 0.4, reason: "弱い", evidenceMessageIds: [] }),
    );

    await handleClassifyMessage({ messageId });

    const active = await getActiveClassification(messageId);
    expect(active?.projectId).toBeNull();
    expect(active?.topicId).toBeNull();
  });

  it("new_topic が高 confidence の場合のみ Topic 作成される", async () => {
    const { messageId } = await seedMessage();
    setLlmTransport(async () =>
      JSON.stringify({ projectId: PROJECT_ID, topicId: null, decision: "new_topic", proposedTopicTitle: "Outlook subscription renewal", confidence: 0.9, reason: "新規", evidenceMessageIds: [] }),
    );
    await handleClassifyMessage({ messageId });

    const db = await getDb();
    const createdTopics = await db.select().from(topics);
    expect(createdTopics).toHaveLength(1);
    expect(createdTopics[0].title).toBe("Outlook subscription renewal");

    const active = await getActiveClassification(messageId);
    expect(active?.topicId).toBe(createdTopics[0].id);
  });

  it("new_topic でも confidence < 0.85 なら Topic は作成されない（候補止まり）", async () => {
    const { messageId } = await seedMessage();
    setLlmTransport(async () =>
      JSON.stringify({ projectId: PROJECT_ID, topicId: null, decision: "new_topic", proposedTopicTitle: "何かの作業", confidence: 0.7, reason: "中程度", evidenceMessageIds: [] }),
    );
    await handleClassifyMessage({ messageId });

    const db = await getDb();
    expect(await db.select().from(topics)).toHaveLength(0);
    const active = await getActiveClassification(messageId);
    expect(active?.projectId).toBe(PROJECT_ID); // project までは保存される
    expect(active?.topicId).toBeNull();
  });

  it("同名 Topic が既にあれば新規作成せず既存を使う (§9)", async () => {
    const existingId = await createTopic({ projectId: PROJECT_ID, title: "Teams連携" });
    const { messageId } = await seedMessage();
    setLlmTransport(async () =>
      JSON.stringify({ projectId: PROJECT_ID, topicId: null, decision: "new_topic", proposedTopicTitle: "teams連携", confidence: 0.95, reason: "既存と同名", evidenceMessageIds: [] }),
    );
    await handleClassifyMessage({ messageId });

    const db = await getDb();
    expect(await db.select().from(topics)).toHaveLength(1);
    const active = await getActiveClassification(messageId);
    expect(active?.topicId).toBe(existingId);
  });

  it("同じ message を再分類しても履歴が残る (§17.1)", async () => {
    const { messageId, externalId } = await seedMessage();
    await createRoutingRule({ projectId: PROJECT_ID, conversationExternalId: externalId, confidence: 0.9 });

    await handleClassifyMessage({ messageId });
    await handleClassifyMessage({ messageId });

    const history = await listClassificationHistory(messageId);
    expect(history).toHaveLength(2);
    expect(history.filter((h) => h.isActive)).toHaveLength(1);
  });

  it("human 分類は自動再分類で上書きされない (§10)", async () => {
    const topicId = await createTopic({ projectId: PROJECT_ID, title: "手動分類" });
    const { messageId, externalId } = await seedMessage();
    await saveClassification({
      messageId,
      projectId: PROJECT_ID,
      topicId,
      confidence: 1,
      source: "human",
      classifierVersion: "human-v1",
    });
    await createRoutingRule({ projectId: PROJECT_ID, conversationExternalId: externalId, confidence: 0.9 });

    await handleClassifyMessage({ messageId });

    const active = await getActiveClassification(messageId);
    expect(active?.source).toBe("human");
    expect(active?.topicId).toBe(topicId);
  });

  it("LLM 無効時はルール不一致なら unknown で確定する", async () => {
    process.env.CONTEXT_LLM_ENABLED = "false";
    const { messageId } = await seedMessage();
    setLlmTransport(async () => {
      throw new Error("LLM should not be called");
    });

    await handleClassifyMessage({ messageId });

    const active = await getActiveClassification(messageId);
    expect(active?.projectId).toBeNull();
    expect(active?.reason).toContain("llm disabled");
  });

  it("text も OCR text も無い message は分類対象外 (§4)", async () => {
    const { messageId } = await seedMessage({ text: "" });
    await handleClassifyMessage({ messageId });
    expect(await getActiveClassification(messageId)).toBeUndefined();
  });
});
