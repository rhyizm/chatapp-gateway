import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { applyContextLayerSchema } from "./setupTestDb";

process.env.DATABASE_URL = ":memory:";
process.env.CONTEXT_LAYER_ENABLED = "true";

import getDb from "../../db/client";
import {
  contextJobs,
  lineMessages,
  outlookMessages,
  slackAttachments,
  slackMessages,
  teamsMessages,
  unifiedAttachments,
  unifiedConversations,
  unifiedMessages,
} from "../../db/schema";
import { upsertSlackMessage } from "../../db/slackMessages";
import { handleNormalizeMessage } from "../jobs/normalizeMessage";

async function clearAll() {
  const db = await getDb();
  await db.delete(unifiedAttachments);
  await db.delete(unifiedMessages);
  await db.delete(unifiedConversations);
  await db.delete(contextJobs);
  await db.delete(slackAttachments);
  await db.delete(slackMessages);
  await db.delete(teamsMessages);
  await db.delete(outlookMessages);
  await db.delete(lineMessages);
}

const slackParams = {
  eventId: "Ev1",
  teamId: "T1",
  channelId: "C1",
  channelType: "channel",
  userId: "U1",
  text: "hello",
  ts: "1720000000.000100",
  eventTs: "1720000000.000100",
  hasFiles: false,
};

describe("normalize_message 統合 (issues/04 §14)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  it("raw 保存時に normalize_message job が enqueue される", async () => {
    await upsertSlackMessage(slackParams);
    const db = await getDb();
    const jobs = await db.select().from(contextJobs).where(eq(contextJobs.jobType, "normalize_message"));
    expect(jobs).toHaveLength(1);
    expect(JSON.parse(jobs[0].payload)).toEqual({
      channelType: "slack",
      rawSourceTable: "slack_messages",
      rawSourceId: "Ev1",
    });
  });

  it("同じ raw message を 2 回 normalize しても message が重複しない", async () => {
    await upsertSlackMessage(slackParams);
    const payload = { channelType: "slack" as const, rawSourceTable: "slack_messages", rawSourceId: "Ev1" };
    await handleNormalizeMessage(payload);
    await handleNormalizeMessage(payload);

    const db = await getDb();
    const messages = await db.select().from(unifiedMessages);
    expect(messages).toHaveLength(1);
    expect(messages[0].normalizationStatus).toBe("normalized");
    expect(messages[0].rawSourceTable).toBe("slack_messages");
  });

  it("Slack thread と channel が親子関係になる", async () => {
    await upsertSlackMessage(slackParams);
    await handleNormalizeMessage({ channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "Ev1" });

    const db = await getDb();
    const convs = await db.select().from(unifiedConversations);
    const space = convs.find((c) => c.level === "space");
    const thread = convs.find((c) => c.level === "thread");
    expect(space?.conversationType).toBe("slack_channel");
    expect(thread?.conversationType).toBe("slack_thread");
    expect(thread?.parentConversationId).toBe(space?.id);
  });

  it("スレッド返信の parentMessageId が親の内部 ID に解決される", async () => {
    await upsertSlackMessage(slackParams);
    await upsertSlackMessage({
      ...slackParams,
      eventId: "Ev2",
      ts: "1720000100.000200",
      threadTs: "1720000000.000100",
      text: "reply",
    });
    await handleNormalizeMessage({ channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "Ev1" });
    await handleNormalizeMessage({ channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "Ev2" });

    const db = await getDb();
    const messages = await db.select().from(unifiedMessages);
    const parent = messages.find((m) => m.externalMessageId === "1720000000.000100");
    const reply = messages.find((m) => m.externalMessageId === "1720000100.000200");
    expect(reply?.parentMessageId).toBe(parent?.id);
    // 親子は同じ thread conversation に属する
    expect(reply?.conversationId).toBe(parent?.conversationId);
  });

  it("Teams channel と post thread が親子関係になる", async () => {
    const db = await getDb();
    await db.insert(teamsMessages).values({
      id: "tm-1",
      tenantId: "tenant-1",
      teamId: "team-1",
      channelId: "ch-1",
      conversationId: "conv-1",
      messageId: "act-1",
      rootMessageId: "act-1",
      text: "投稿",
      hasAttachments: false,
      createdDateTime: "2026-07-01T10:00:00Z",
    });
    await handleNormalizeMessage({ channelType: "teams", rawSourceTable: "teams_messages", rawSourceId: "tm-1" });

    const convs = await db.select().from(unifiedConversations);
    const space = convs.find((c) => c.conversationType === "teams_channel");
    const thread = convs.find((c) => c.conversationType === "teams_post_thread");
    expect(space?.externalId).toBe("team-1:ch-1");
    expect(thread?.parentConversationId).toBe(space?.id);
  });

  it("Outlook の同じ conversationId が同じ conversation に入る", async () => {
    const db = await getDb();
    const base = {
      subject: "Re: 件名",
      receivedDateTime: "2026-07-01T09:00:00Z",
      conversationId: "AAQk-1",
      fromAddress: "a@example.com",
      fromName: "A",
      toRecipients: "[]",
      ccRecipients: "[]",
      bccRecipients: "[]",
      replyTo: "[]",
      bodyContentType: "text",
      bodyContent: "本文",
      hasAttachments: false,
      importance: "normal" as const,
      isRead: false,
      internetMessageId: "<1@x>",
    };
    await db.insert(outlookMessages).values({ ...base, id: "m1" });
    await db.insert(outlookMessages).values({ ...base, id: "m2", internetMessageId: "<2@x>" });
    await handleNormalizeMessage({ channelType: "outlook", rawSourceTable: "outlook_messages", rawSourceId: "m1" });
    await handleNormalizeMessage({ channelType: "outlook", rawSourceTable: "outlook_messages", rawSourceId: "m2" });

    const convs = await db.select().from(unifiedConversations);
    expect(convs).toHaveLength(1);
    const messages = await db.select().from(unifiedMessages);
    expect(messages).toHaveLength(2);
    expect(messages[0].conversationId).toBe(messages[1].conversationId);
  });

  it("LINE group の message が同じ conversation に入る", async () => {
    const db = await getDb();
    await db.insert(lineMessages).values({ id: "l1", lineUserId: "U1", messageType: "text", text: "a", sourceType: "group", sourceId: "G1" });
    await db.insert(lineMessages).values({ id: "l2", lineUserId: "U2", messageType: "text", text: "b", sourceType: "group", sourceId: "G1" });
    await handleNormalizeMessage({ channelType: "line", rawSourceTable: "line_messages", rawSourceId: "l1" });
    await handleNormalizeMessage({ channelType: "line", rawSourceTable: "line_messages", rawSourceId: "l2" });

    const convs = await db.select().from(unifiedConversations);
    expect(convs).toHaveLength(1);
    expect(convs[0].conversationType).toBe("line_group");
  });

  it("text が空でも attachment message として保存できる", async () => {
    const db = await getDb();
    await db.insert(slackMessages).values({
      id: "Ev9",
      teamId: "T1",
      channelId: "C1",
      channelType: "channel",
      userId: "U1",
      text: "",
      ts: "1720000900.000900",
      eventTs: "1720000900.000900",
      hasFiles: true,
    });
    await db.insert(slackAttachments).values({
      id: "F1",
      messageId: "Ev9",
      name: "invoice.pdf",
      contentType: "application/pdf",
      size: 100,
      urlPrivate: "https://files.slack.com/x",
      filePath: "/tmp/invoice.pdf",
    });
    await handleNormalizeMessage({ channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "Ev9" });
    // 冪等性: attachment も重複しない
    await handleNormalizeMessage({ channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "Ev9" });

    const messages = await db.select().from(unifiedMessages);
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toBe("");
    const attachments = await db.select().from(unifiedAttachments);
    expect(attachments).toHaveLength(1);
    expect(attachments[0].filename).toBe("invoice.pdf");
  });

  it("author 不明でも message が保存され、resolve_identity は enqueue されない", async () => {
    const db = await getDb();
    await db.insert(lineMessages).values({ id: "l9", lineUserId: null, messageType: "sticker", text: "", sourceType: "user", sourceId: "Uz" });
    await handleNormalizeMessage({ channelType: "line", rawSourceTable: "line_messages", rawSourceId: "l9" });

    const messages = await db.select().from(unifiedMessages);
    expect(messages).toHaveLength(1);
    const resolveJobs = await db.select().from(contextJobs).where(eq(contextJobs.jobType, "resolve_identity"));
    expect(resolveJobs).toHaveLength(0);
  });

  it("正規化成功後に resolve_identity job が enqueue される", async () => {
    await upsertSlackMessage(slackParams);
    await handleNormalizeMessage({ channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "Ev1" });

    const db = await getDb();
    const resolveJobs = await db.select().from(contextJobs).where(eq(contextJobs.jobType, "resolve_identity"));
    expect(resolveJobs).toHaveLength(1);
    const [message] = await db.select().from(unifiedMessages);
    expect(JSON.parse(resolveJobs[0].payload)).toEqual({ messageId: message.id });
  });

  it("raw が存在しない場合はエラーになる（retry 対象）", async () => {
    await expect(
      handleNormalizeMessage({ channelType: "slack", rawSourceTable: "slack_messages", rawSourceId: "missing" }),
    ).rejects.toThrow(/not found/);
  });
});
