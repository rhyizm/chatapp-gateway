import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyContextLayerSchema } from "./setupTestDb";

process.env.DATABASE_URL = ":memory:";

import getDb from "../../db/client";
import {
  actionItems,
  decisions,
  messageClassifications,
  persons,
  projectMembers,
  projects,
  topics,
  topicSummaries,
  unifiedConversations,
  unifiedMessages,
} from "../../db/schema";
import { createActionItem } from "../../db/actionItems";
import { createDecision } from "../../db/decisions";
import { saveClassification } from "../../db/messageClassifications";
import { createTopic } from "../../db/topics";
import { insertTopicSummaryRevision } from "../../db/topicSummaries";
import { buildProjectContext } from "../retrieval/buildProjectContext";
import { renderContextText } from "../retrieval/renderContextText";
import { contextRouter } from "../../../routes/context";

const PROJECT_ID = "proj-1";

async function clearAll() {
  const db = await getDb();
  await db.delete(topicSummaries);
  await db.delete(decisions);
  await db.delete(actionItems);
  await db.delete(messageClassifications);
  await db.delete(projectMembers);
  await db.delete(topics);
  await db.delete(unifiedMessages);
  await db.delete(unifiedConversations);
  await db.delete(persons);
  await db.delete(projects);
}

/** project + topic + person + 分類済み message + summary を一式 seed する。 */
async function seedFixture() {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.insert(projects).values({
    id: PROJECT_ID,
    name: "chatapp-gateway",
    root: "/repo",
    description: "チャネル横断ゲートウェイ",
    aliasesJson: "[]",
    status: "active",
  });
  const topicId = await createTopic({ projectId: PROJECT_ID, title: "Teams連携" });

  const personId = crypto.randomUUID();
  await db.insert(persons).values({ id: personId, displayName: "田中 太郎", aliasesJson: "[]", createdAt: now, updatedAt: now });
  await db.insert(projectMembers).values({
    id: crypto.randomUUID(),
    projectId: PROJECT_ID,
    personId,
    role: "developer",
    confidence: 1,
    source: "manual",
    createdAt: now,
    updatedAt: now,
  });

  const convId = crypto.randomUUID();
  await db.insert(unifiedConversations).values({
    id: convId,
    channelType: "slack",
    conversationType: "slack_channel",
    level: "space",
    externalId: "T1:C1",
    title: "#dev",
    stableKey: `slack:conv:${convId}`,
    createdAt: now,
    updatedAt: now,
  });

  const messageIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const messageId = crypto.randomUUID();
    messageIds.push(messageId);
    await db.insert(unifiedMessages).values({
      id: messageId,
      channelType: "slack",
      conversationId: convId,
      externalMessageId: `ts-${i}`,
      authorPersonId: personId,
      text: `進捗報告 ${i}`,
      sentAt: `2026-07-0${i + 1}T10:00:00Z`,
      receivedAt: `2026-07-0${i + 1}T10:00:01Z`,
      rawSourceTable: "slack_messages",
      rawSourceId: `raw-${i}`,
      stableKey: `slack:msg:${messageId}`,
      normalizationStatus: "normalized",
      createdAt: now,
      updatedAt: now,
    });
    await saveClassification({
      messageId,
      projectId: PROJECT_ID,
      topicId,
      confidence: 0.9,
      source: "rule",
      classifierVersion: "rule-v1",
    });
  }

  await insertTopicSummaryRevision(
    topicId,
    {
      summary: "Teams の endpoint は実装済み。app package のアップロードが必要。",
      currentStatus: "in_progress",
      latestProgress: ["teams_messages 保存を追加"],
      openQuestions: ["RSC 権限同意は完了しているか"],
      decisions: [],
      actionItems: [],
      risks: [],
      sourceMessageIds: messageIds,
    },
    "summary-v1",
  );

  await createDecision({
    projectId: PROJECT_ID,
    topicId,
    title: "renewal は 6 時間ごとに実行する",
    sourceMessageIds: [messageIds[0]],
    confidence: 0.92,
  });
  await createActionItem({
    projectId: PROJECT_ID,
    topicId,
    title: "app package をアップロードする",
    assigneePersonId: personId,
    dueDate: "2026-07-15",
    sourceMessageIds: [messageIds[1]],
    confidence: 0.85,
  });

  return { topicId, personId, convId, messageIds };
}

describe("buildProjectContext (issues/06 §14, §15)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  it("topicId 指定で summary / participants / recentMessages / decisions / actionItems を含む", async () => {
    const { topicId, personId } = await seedFixture();
    const context = await buildProjectContext({ topicId });

    expect(context?.project.name).toBe("chatapp-gateway");
    expect(context?.relevantTopics).toHaveLength(1);

    const topicContext = context!.relevantTopics[0];
    expect(topicContext.summary?.summary).toContain("Teams の endpoint");
    expect(topicContext.participants).toEqual([
      { personId, displayName: "田中 太郎", roleInProject: "developer" },
    ]);
    expect(topicContext.recentMessages).toHaveLength(3);
    // 古い順で返る
    expect(topicContext.recentMessages[0].text).toBe("進捗報告 0");
    expect(topicContext.recentMessages[2].text).toBe("進捗報告 2");
    expect(topicContext.recentMessages[0].authorName).toBe("田中 太郎");

    expect(context?.decisions).toHaveLength(1);
    expect(context?.actionItems).toHaveLength(1);
  });

  it("projectId 指定で直近 Topic が取得される", async () => {
    await seedFixture();
    const context = await buildProjectContext({ projectId: PROJECT_ID });
    expect(context?.relevantTopics.map((t) => t.topic.title)).toContain("Teams連携");
  });

  it("messageId から classification 経由で解決される (§15.2)", async () => {
    const { messageIds, topicId } = await seedFixture();
    const context = await buildProjectContext({ messageId: messageIds[0] });
    expect(context?.project.id).toBe(PROJECT_ID);
    expect(context?.relevantTopics[0].topic.id).toBe(topicId);
  });

  it("conversationId から最頻出 project が解決される (§15.2)", async () => {
    const { convId } = await seedFixture();
    const context = await buildProjectContext({ conversationId: convId });
    expect(context?.project.id).toBe(PROJECT_ID);
  });

  it("query の LIKE 検索で Topic が見つかる (§15.2)", async () => {
    await seedFixture();
    const context = await buildProjectContext({ query: "teams" });
    expect(context?.project.id).toBe(PROJECT_ID);
    expect(context?.relevantTopics[0].topic.title).toBe("Teams連携");
  });

  it("maxRecentMessagesPerTopic で直近 N 件に絞られる（新しいものが残る）", async () => {
    const { topicId } = await seedFixture();
    const context = await buildProjectContext({ topicId, maxRecentMessagesPerTopic: 2 });
    const texts = context!.relevantTopics[0].recentMessages.map((m) => m.text);
    expect(texts).toEqual(["進捗報告 1", "進捗報告 2"]);
  });

  it("解決できない場合は null", async () => {
    await seedFixture();
    expect(await buildProjectContext({ query: "存在しないトピック" })).toBeNull();
    expect(await buildProjectContext({ topicId: "missing" })).toBeNull();
  });

  it("summary が無い Topic は summary null で返る", async () => {
    const db = await getDb();
    const now = new Date().toISOString();
    await db.insert(projects).values({ id: PROJECT_ID, name: "p", root: "/", aliasesJson: "[]", status: "active" });
    const topicId = await createTopic({ projectId: PROJECT_ID, title: "新トピック" });
    const context = await buildProjectContext({ topicId });
    expect(context?.relevantTopics[0].summary).toBeNull();
    expect(now).toBeTruthy();
  });
});

describe("renderContextText (issues/06 §16)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  it("仕様のテキスト形式で整形される", async () => {
    const { topicId } = await seedFixture();
    const context = await buildProjectContext({ topicId });
    const text = renderContextText(context!);

    expect(text).toContain("Project: chatapp-gateway");
    expect(text).toContain("Topic: Teams連携");
    expect(text).toContain("Status: open");
    expect(text).toContain("Summary:");
    expect(text).toContain("Open Questions:");
    expect(text).toContain("- RSC 権限同意は完了しているか");
    expect(text).toContain("Participants:");
    expect(text).toContain("- 田中 太郎: developer");
    expect(text).toContain("[2026-07-01 slack #dev] 田中 太郎: 進捗報告 0");
    expect(text).toContain("Decisions:");
    expect(text).toContain("Action Items:");
    expect(text).toContain("- [open] app package をアップロードする (due: 2026-07-15)");
  });
});

describe("GET /api/context", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  it("topicId 指定で JSON を返す", async () => {
    const { topicId } = await seedFixture();
    const res = await contextRouter.request(`/?topicId=${topicId}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { project: { name: string } };
    expect(body.project.name).toBe("chatapp-gateway");
  });

  it("format=text でプレーンテキストを返す", async () => {
    const { topicId } = await seedFixture();
    const res = await contextRouter.request(`/?topicId=${topicId}&format=text`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Project: chatapp-gateway");
  });

  it("パラメータ無しは 400", async () => {
    const res = await contextRouter.request("/");
    expect(res.status).toBe(400);
  });

  it("解決できない場合は 404", async () => {
    const res = await contextRouter.request("/?topicId=missing");
    expect(res.status).toBe(404);
  });
});
