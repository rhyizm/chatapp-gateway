import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { applyContextLayerSchema } from "./setupTestDb";

process.env.DATABASE_URL = ":memory:";
process.env.CONTEXT_LAYER_ENABLED = "true";

import getDb from "../../db/client";
import {
  contextJobs,
  identities,
  identityMergeCandidates,
  outlookMessages,
  persons,
  unifiedConversations,
  unifiedMessages,
} from "../../db/schema";
import { unlinkIdentityFromPerson } from "../../db/identities";
import { handleNormalizeMessage } from "../jobs/normalizeMessage";
import { handleResolveIdentity, resolveActorToIdentity } from "../identity/resolveIdentity";
import { decidePersonResolution, emailMatchConfidence } from "../identity/autoMergeRules";

async function clearAll() {
  const db = await getDb();
  await db.delete(identityMergeCandidates);
  await db.delete(unifiedMessages);
  await db.delete(unifiedConversations);
  await db.delete(identities);
  await db.delete(persons);
  await db.delete(contextJobs);
  await db.delete(outlookMessages);
}

const outlookActor = {
  channelType: "outlook" as const,
  email: "tanaka@example.com",
  displayName: "田中 太郎",
};

const teamsActor = {
  channelType: "teams" as const,
  externalUserId: "aad-1",
  externalTenantId: "tenant-1",
  email: "tanaka@example.com",
  displayName: "Taro Tanaka",
};

const slackActor = {
  channelType: "slack" as const,
  externalUserId: "U1",
  externalWorkspaceId: "T1",
  email: "tanaka@example.com",
  displayName: "tanaka",
};

describe("autoMergeRules (issues/05 §6)", () => {
  it("Microsoft 365 内の email 一致は confidence 1.0", () => {
    expect(emailMatchConfidence("outlook", "teams")).toBe(1.0);
  });

  it("Slack を含む email 一致は confidence 0.98", () => {
    expect(emailMatchConfidence("outlook", "slack")).toBe(0.98);
    expect(emailMatchConfidence("slack", "teams")).toBe(0.98);
  });

  it("複数 Person に一致した場合は候補化のみ (§11.3)", () => {
    const decision = decidePersonResolution(outlookActor, [
      { identityId: "i1", personId: "p1", channelType: "teams" },
      { identityId: "i2", personId: "p2", channelType: "slack" },
    ]);
    expect(decision.action).toBe("candidates_only");
  });

  it("LINE は一致なしでも Person を自動作成しない (§14)", () => {
    const decision = decidePersonResolution({ channelType: "line", externalUserId: "Ux" }, []);
    expect(decision.action).toBe("none");
  });
});

describe("Identity Resolution 統合 (issues/05 §20)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  it("Outlook email と Teams email が一致したら同じ Person になる", async () => {
    const outlookIdentity = await resolveActorToIdentity(outlookActor);
    expect(outlookIdentity.personId).not.toBeNull();
    expect(outlookIdentity.verified).toBe(true);

    const teamsIdentity = await resolveActorToIdentity(teamsActor);
    expect(teamsIdentity.personId).toBe(outlookIdentity.personId);
    expect(teamsIdentity.confidence).toBe(1.0);
    expect(teamsIdentity.source).toBe("rule");
  });

  it("Slack email と Outlook email が一致したら同じ Person になる (confidence 0.98)", async () => {
    const outlookIdentity = await resolveActorToIdentity(outlookActor);
    const slackIdentity = await resolveActorToIdentity(slackActor);
    expect(slackIdentity.personId).toBe(outlookIdentity.personId);
    expect(slackIdentity.confidence).toBe(0.98);
  });

  it("displayName 一致のみでは自動マージされず候補になる", async () => {
    const a = await resolveActorToIdentity({
      channelType: "slack",
      externalUserId: "U1",
      externalWorkspaceId: "T1",
      displayName: "田中",
    });
    const b = await resolveActorToIdentity({
      channelType: "teams",
      externalUserId: "aad-9",
      displayName: "田中",
    });

    // 別 Person のまま
    expect(a.personId).not.toBeNull();
    expect(b.personId).not.toBeNull();
    expect(b.personId).not.toBe(a.personId);

    const db = await getDb();
    const candidates = await db.select().from(identityMergeCandidates);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].reason).toBe("displayName exact match");
    expect(candidates[0].score).toBe(0.75);
    expect(candidates[0].status).toBe("pending");
  });

  it("LINE identity は Person に自動紐付けされない (§14)", async () => {
    const identity = await resolveActorToIdentity({ channelType: "line", externalUserId: "Uxxxx" });
    expect(identity.personId).toBeNull();
    expect(identity.confidence).toBe(0.45);
    expect(identity.verified).toBe(false);

    const db = await getDb();
    expect(await db.select().from(persons)).toHaveLength(0);
  });

  it("同じ actor を 2 回 resolve しても Identity / Person は重複しない", async () => {
    const first = await resolveActorToIdentity(outlookActor);
    const second = await resolveActorToIdentity(outlookActor);
    expect(second.id).toBe(first.id);

    const db = await getDb();
    expect(await db.select().from(identities)).toHaveLength(1);
    expect(await db.select().from(persons)).toHaveLength(1);
  });

  it("verified Identity の personId が自動で上書きされない", async () => {
    const identity = await resolveActorToIdentity(outlookActor);
    const originalPersonId = identity.personId;
    expect(identity.verified).toBe(true);

    // 同じ stable key で再解決しても personId は変わらない
    const again = await resolveActorToIdentity({ ...outlookActor, displayName: "別名" });
    expect(again.id).toBe(identity.id);
    expect(again.personId).toBe(originalPersonId);
  });

  it("email 更新ルール: null の場合のみ埋め、displayName は最新値 (§5.2)", async () => {
    const first = await resolveActorToIdentity({
      channelType: "slack",
      externalUserId: "U2",
      externalWorkspaceId: "T1",
      displayName: "旧名",
    });
    expect(first.email).toBeNull();

    const second = await resolveActorToIdentity({
      channelType: "slack",
      externalUserId: "U2",
      externalWorkspaceId: "T1",
      email: "u2@example.com",
      displayName: "新名",
    });
    expect(second.id).toBe(first.id);
    expect(second.email).toBe("u2@example.com");
    expect(second.displayName).toBe("新名");
  });

  it("誤マージ解除後に message authorPersonId が再計算される (§18)", async () => {
    const db = await getDb();
    await db.insert(outlookMessages).values({
      id: "m1",
      subject: "テスト",
      receivedDateTime: "2026-07-01T09:00:00Z",
      conversationId: "AAQk-1",
      fromAddress: "tanaka@example.com",
      fromName: "田中 太郎",
      toRecipients: "[]",
      ccRecipients: "[]",
      bccRecipients: "[]",
      replyTo: "[]",
      bodyContentType: "text",
      bodyContent: "本文",
      hasAttachments: false,
      importance: "normal",
      isRead: false,
      internetMessageId: "<1@x>",
    });
    await handleNormalizeMessage({ channelType: "outlook", rawSourceTable: "outlook_messages", rawSourceId: "m1" });
    const [message] = await db.select().from(unifiedMessages);
    await handleResolveIdentity({ messageId: message.id });

    let [resolved] = await db.select().from(unifiedMessages);
    expect(resolved.authorIdentityId).not.toBeNull();
    expect(resolved.authorPersonId).not.toBeNull();

    await unlinkIdentityFromPerson(resolved.authorIdentityId as string);
    [resolved] = await db.select().from(unifiedMessages);
    expect(resolved.authorPersonId).toBeNull();

    // Identity 自体は残る
    const [identity] = await db.select().from(identities);
    expect(identity.personId).toBeNull();
  });

  it("resolve 成功後に classify_message が enqueue される", async () => {
    const db = await getDb();
    await db.insert(outlookMessages).values({
      id: "m2",
      subject: "x",
      receivedDateTime: "2026-07-01T09:00:00Z",
      conversationId: "AAQk-2",
      fromAddress: "a@example.com",
      fromName: "A",
      toRecipients: "[]",
      ccRecipients: "[]",
      bccRecipients: "[]",
      replyTo: "[]",
      bodyContentType: "text",
      bodyContent: "b",
      hasAttachments: false,
      importance: "normal",
      isRead: false,
      internetMessageId: "<2@x>",
    });
    await handleNormalizeMessage({ channelType: "outlook", rawSourceTable: "outlook_messages", rawSourceId: "m2" });
    const [message] = await db.select().from(unifiedMessages);
    await handleResolveIdentity({ messageId: message.id });

    const jobs = await db.select().from(contextJobs).where(eq(contextJobs.jobType, "classify_message"));
    expect(jobs).toHaveLength(1);
    expect(JSON.parse(jobs[0].payload)).toEqual({ messageId: message.id });
  });

  it("email が複数 Person に一致した場合は紐付けず候補化する (§11.3)", async () => {
    // 2 つの別 Person を先に作る
    const p1 = await resolveActorToIdentity({ channelType: "outlook", email: "dup@example.com", displayName: "P1" });

    // 2 人目: 同 email だが手動で別 Person 扱いになっているケースを再現
    const db = await getDb();
    const p2PersonId = crypto.randomUUID();
    await db.insert(persons).values({
      id: p2PersonId,
      displayName: "P2",
      aliasesJson: "[]",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await db.insert(identities).values({
      id: crypto.randomUUID(),
      personId: p2PersonId,
      channelType: "teams",
      externalUserId: "aad-dup",
      email: "dup@example.com",
      stableKey: "teams:-:-:aad-dup",
      confidence: 1,
      verified: true,
      source: "human",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 3 つ目の identity が同 email で登場 → 2 Person に一致
    const third = await resolveActorToIdentity({
      channelType: "slack",
      externalUserId: "U-dup",
      externalWorkspaceId: "T1",
      email: "dup@example.com",
    });

    expect(third.personId).toBeNull();
    const candidates = await db.select().from(identityMergeCandidates);
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    expect(candidates.every((c) => c.status === "pending")).toBe(true);
    expect(p1.personId).not.toBe(p2PersonId);
  });
});
