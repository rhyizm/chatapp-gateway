import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { applyContextLayerSchema } from "./setupTestDb";

process.env.DATABASE_URL = ":memory:";
process.env.CHATAPP_GATEWAY_APIKEY = "test-key";

import getDb from "../../db/client";
import {
  contextJobs,
  identities,
  identityMergeCandidates,
  messageClassifications,
  persons,
  projectRoutingRules,
  projects,
  topics,
  topicSummaries,
  unifiedConversations,
  unifiedMessages,
} from "../../db/schema";
import { insertIdentity, linkIdentityToPerson } from "../../db/identities";
import { createMergeCandidate, getMergeCandidateById, listMergeCandidates } from "../../db/identityMergeCandidates";
import { createPerson } from "../../db/persons";
import { createRoutingRule } from "../../db/projectRoutingRules";
import { createTopic } from "../../db/topics";
import { approveMergeCandidate, rejectMergeCandidate } from "../identity/mergeCandidateActions";
import { setLlmTransport } from "../llm";
import { adminContextRouter } from "../../../routes/admin/context";

const AUTH = { headers: { "X-API-Key": "test-key" } };
const PROJECT_ID = "proj-1";

async function clearAll() {
  const db = await getDb();
  await db.delete(identityMergeCandidates);
  await db.delete(topicSummaries);
  await db.delete(messageClassifications);
  await db.delete(projectRoutingRules);
  await db.delete(contextJobs);
  await db.delete(topics);
  await db.delete(unifiedMessages);
  await db.delete(unifiedConversations);
  await db.delete(identities);
  await db.delete(persons);
  await db.delete(projects);
}

async function seedIdentityPair() {
  const identityA = await insertIdentity({
    channelType: "slack",
    externalUserId: "U1",
    externalWorkspaceId: "T1",
    displayName: "田中",
    stableKey: "slack:T1:-:U1",
    confidence: 0.5,
    verified: false,
    source: "system",
  });
  const identityB = await insertIdentity({
    channelType: "line",
    externalUserId: "Ux",
    displayName: "田中",
    stableKey: "line:-:-:Ux",
    confidence: 0.45,
    verified: false,
    source: "system",
  });
  await createMergeCandidate({
    identityAId: identityA.id,
    identityBId: identityB.id,
    score: 0.75,
    reason: "displayName exact match",
  });
  const [candidate] = await listMergeCandidates("pending");
  return { identityA, identityB, candidate };
}

async function seedMessage(authorIdentityId?: string) {
  const db = await getDb();
  const now = new Date().toISOString();
  const convId = crypto.randomUUID();
  await db.insert(unifiedConversations).values({
    id: convId,
    channelType: "line",
    conversationType: "line_user_chat",
    level: "space",
    externalId: `conv-${convId}`,
    stableKey: `line:conv:${convId}`,
    createdAt: now,
    updatedAt: now,
  });
  const messageId = crypto.randomUUID();
  await db.insert(unifiedMessages).values({
    id: messageId,
    channelType: "line",
    conversationId: convId,
    externalMessageId: messageId,
    authorIdentityId: authorIdentityId ?? null,
    text: "テストメッセージ",
    sentAt: now,
    receivedAt: now,
    rawSourceTable: "line_messages",
    rawSourceId: `raw-${messageId}`,
    stableKey: `line:msg:${messageId}`,
    normalizationStatus: "normalized",
    createdAt: now,
    updatedAt: now,
  });
  return { messageId, convId };
}

describe("mergeCandidateActions (issues/05 §19)", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  it("承認で両 Identity が同じ Person に統合され、message も再計算される", async () => {
    const { identityA, identityB, candidate } = await seedIdentityPair();
    const { messageId } = await seedMessage(identityB.id);

    const result = await approveMergeCandidate(candidate.id, "admin");
    expect(result.ok).toBe(true);

    const db = await getDb();
    const rows = await db.select().from(identities);
    const personIds = new Set(rows.map((r) => r.personId));
    expect(personIds.size).toBe(1);
    expect([...personIds][0]).not.toBeNull();

    // identityB を author とする message の authorPersonId が埋まる
    const [message] = await db.select().from(unifiedMessages).where(eq(unifiedMessages.id, messageId));
    expect(message.authorPersonId).toBe([...personIds][0]);

    expect((await getMergeCandidateById(candidate.id))?.status).toBe("approved");
    expect((await getMergeCandidateById(candidate.id))?.reviewedBy).toBe("admin");
  });

  it("suggestedPersonId があればそこへ統合される", async () => {
    const personId = await createPerson({ displayName: "田中 太郎" });
    const { identityA, identityB, candidate } = await seedIdentityPair();
    const db = await getDb();
    await db
      .update(identityMergeCandidates)
      .set({ suggestedPersonId: personId })
      .where(eq(identityMergeCandidates.id, candidate.id));

    const result = await approveMergeCandidate(candidate.id);
    expect(result.ok && result.personId).toBe(personId);

    const rows = await db.select().from(identities);
    expect(rows.every((r) => r.personId === personId)).toBe(true);
    expect(identityA.id).toBeTruthy();
    expect(identityB.id).toBeTruthy();
  });

  it("却下で status が rejected になり Identity は変わらない", async () => {
    const { candidate } = await seedIdentityPair();
    const result = await rejectMergeCandidate(candidate.id, "admin");
    expect(result.ok).toBe(true);
    expect((await getMergeCandidateById(candidate.id))?.status).toBe("rejected");

    const db = await getDb();
    const rows = await db.select().from(identities);
    expect(rows.every((r) => r.personId === null)).toBe(true);
  });

  it("pending 以外の候補は操作できない", async () => {
    const { candidate } = await seedIdentityPair();
    await rejectMergeCandidate(candidate.id);
    const again = await approveMergeCandidate(candidate.id);
    expect(again.ok).toBe(false);
  });
});

describe("admin context API", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  afterEach(() => {
    setLlmTransport(null);
    delete process.env.CONTEXT_LLM_ENABLED;
  });

  it("X-API-Key が無いと 401", async () => {
    const res = await adminContextRouter.request("/identity/candidates");
    expect(res.status).toBe(401);
  });

  it("GET /identity/candidates で pending 候補を返す", async () => {
    await seedIdentityPair();
    const res = await adminContextRouter.request("/identity/candidates", AUTH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { candidates: unknown[] };
    expect(body.candidates).toHaveLength(1);
  });

  it("POST /identity/candidates/:id/approve が動作する", async () => {
    const { candidate } = await seedIdentityPair();
    const res = await adminContextRouter.request(`/identity/candidates/${candidate.id}/approve`, {
      ...AUTH,
      method: "POST",
      body: JSON.stringify({ reviewedBy: "admin" }),
    });
    expect(res.status).toBe(200);
    expect((await getMergeCandidateById(candidate.id))?.status).toBe("approved");
  });

  it("POST /identity/unlink で personId が外れ message が再計算される", async () => {
    const personId = await createPerson({ displayName: "田中" });
    const identity = await insertIdentity({
      channelType: "slack",
      externalUserId: "U9",
      externalWorkspaceId: "T1",
      stableKey: "slack:T1:-:U9",
      confidence: 0.5,
      verified: false,
      source: "system",
    });
    await linkIdentityToPerson({ identityId: identity.id, personId, confidence: 1, verified: true, source: "rule" });
    const { messageId } = await seedMessage(identity.id);
    const db = await getDb();
    await db.update(unifiedMessages).set({ authorPersonId: personId }).where(eq(unifiedMessages.id, messageId));

    const res = await adminContextRouter.request("/identity/unlink", {
      ...AUTH,
      method: "POST",
      body: JSON.stringify({ identityId: identity.id }),
    });
    expect(res.status).toBe(200);

    const [message] = await db.select().from(unifiedMessages).where(eq(unifiedMessages.id, messageId));
    expect(message.authorPersonId).toBeNull();
  });

  it("POST /messages/:id/reclassify で新しい分類が作られ履歴が残る (issues/06 §17.1)", async () => {
    const db = await getDb();
    await db.insert(projects).values({ id: PROJECT_ID, name: "p", root: "/", aliasesJson: "[]", status: "active" });
    const topicId = await createTopic({ projectId: PROJECT_ID, title: "t" });
    const { messageId, convId } = await seedMessage();
    const [conv] = await db.select().from(unifiedConversations).where(eq(unifiedConversations.id, convId));
    await createRoutingRule({ projectId: PROJECT_ID, topicId, conversationExternalId: conv.externalId, confidence: 0.9 });

    const first = await adminContextRouter.request(`/messages/${messageId}/reclassify`, { ...AUTH, method: "POST" });
    expect(first.status).toBe(200);
    const second = await adminContextRouter.request(`/messages/${messageId}/reclassify`, { ...AUTH, method: "POST" });
    const body = (await second.json()) as { active: { topicId: string; isActive: boolean }; historyCount: number };
    expect(body.active.topicId).toBe(topicId);
    expect(body.historyCount).toBe(2);
  });

  it("POST /topics/:id/resummarize は LLM 無効時に 409", async () => {
    const res = await adminContextRouter.request("/topics/t1/resummarize", { ...AUTH, method: "POST" });
    expect(res.status).toBe(409);
  });

  it("POST /topics/:id/resummarize で full rebuild される", async () => {
    process.env.CONTEXT_LLM_ENABLED = "true";
    const db = await getDb();
    await db.insert(projects).values({ id: PROJECT_ID, name: "p", root: "/", aliasesJson: "[]", status: "active" });
    const topicId = await createTopic({ projectId: PROJECT_ID, title: "t" });
    const { messageId } = await seedMessage();
    await db.insert(messageClassifications).values({
      id: crypto.randomUUID(),
      messageId,
      projectId: PROJECT_ID,
      topicId,
      confidence: 0.9,
      source: "rule",
      classifierVersion: "rule-v1",
      evidenceMessageIdsJson: "[]",
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    setLlmTransport(async () =>
      JSON.stringify({ summary: "rebuild", currentStatus: null, latestProgress: [], openQuestions: [], decisions: [], actionItems: [], risks: [] }),
    );

    const res = await adminContextRouter.request(`/topics/${topicId}/resummarize`, { ...AUTH, method: "POST" });
    expect(res.status).toBe(200);

    const summaries = await db.select().from(topicSummaries);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].summary).toBe("rebuild");
  });
});
