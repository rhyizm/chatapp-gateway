import { Hono } from "hono";
import { getIdentityById, unlinkIdentityFromPerson } from "../../lib/db/identities";
import { listMergeCandidates } from "../../lib/db/identityMergeCandidates";
import { getActiveClassification, listClassificationHistory } from "../../lib/db/messageClassifications";
import { getUnifiedMessageById } from "../../lib/db/unifiedMessages";
import { handleClassifyMessage } from "../../lib/context/classify/classifyMessage";
import { approveMergeCandidate, rejectMergeCandidate } from "../../lib/context/identity/mergeCandidateActions";
import { isLlmEnabled } from "../../lib/context/llm";
import { rebuildTopicSummary } from "../../lib/context/summarize/updateTopicSummary";
import { requeueFailedContextJobs } from "../../lib/db/contextJobs";
import { logger } from "../../lib/logger";

/**
 * Context Layer 管理 API (issues/05 §19, issues/06 §17)。
 * 認証は既存 admin ルートと同じ共有シークレット方式。
 */
export const adminContextRouter = new Hono();

adminContextRouter.use("*", async (c, next) => {
  const expected = process.env.CHATAPP_GATEWAY_APIKEY;
  if (!expected) {
    return c.json({ error: "CHATAPP_GATEWAY_APIKEY is not configured on the server." }, 503);
  }
  if (c.req.header("X-API-Key") !== expected) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

// --- Identity (issues/05 §19) --------------------------------------------------

adminContextRouter.get("/identity/candidates", async (c) => {
  const status = (c.req.query("status") ?? "pending") as "pending" | "approved" | "rejected" | "auto_merged";
  const candidates = await listMergeCandidates(status);
  return c.json({ candidates });
});

adminContextRouter.post("/identity/candidates/:id/approve", async (c) => {
  const body = await safeJson<{ reviewedBy?: string }>(c.req.raw);
  const result = await approveMergeCandidate(c.req.param("id"), body?.reviewedBy);
  if (!result.ok) return c.json({ error: result.error }, 404);
  return c.json({ status: "approved", personId: result.personId });
});

adminContextRouter.post("/identity/candidates/:id/reject", async (c) => {
  const body = await safeJson<{ reviewedBy?: string }>(c.req.raw);
  const result = await rejectMergeCandidate(c.req.param("id"), body?.reviewedBy);
  if (!result.ok) return c.json({ error: result.error }, 404);
  return c.json({ status: "rejected" });
});

adminContextRouter.post("/identity/unlink", async (c) => {
  const body = await safeJson<{ identityId?: string }>(c.req.raw);
  if (!body?.identityId) return c.json({ error: "identityId is required" }, 400);

  const identity = await getIdentityById(body.identityId);
  if (!identity) return c.json({ error: "identity not found" }, 404);

  await unlinkIdentityFromPerson(body.identityId);
  logger.log(`[Context] identity unlinked: ${body.identityId} (was person ${identity.personId ?? "-"})`);
  return c.json({ status: "unlinked" });
});

// --- 再分類・再要約 (issues/06 §17) ---------------------------------------------

adminContextRouter.post("/messages/:id/reclassify", async (c) => {
  const messageId = c.req.param("id");
  const message = await getUnifiedMessageById(messageId);
  if (!message) return c.json({ error: "message not found" }, 404);

  await handleClassifyMessage({ messageId });

  return c.json({
    active: (await getActiveClassification(messageId)) ?? null,
    historyCount: (await listClassificationHistory(messageId)).length,
  });
});

adminContextRouter.post("/topics/:id/resummarize", async (c) => {
  if (!isLlmEnabled()) return c.json({ error: "CONTEXT_LLM_ENABLED is not true" }, 409);
  try {
    const summaryId = await rebuildTopicSummary(c.req.param("id"));
    if (!summaryId) return c.json({ error: "no active messages for topic" }, 404);
    return c.json({ status: "rebuilt", summaryId });
  } catch (err) {
    const message = (err as Error).message;
    if (/not found/.test(message)) return c.json({ error: message }, 404);
    logger.error(`[Context] resummarize failed: ${message}`);
    return c.json({ error: "internal error" }, 500);
  }
});

// --- Job 管理 -------------------------------------------------------------------

adminContextRouter.post("/jobs/requeue-failed", async (c) => {
  const body = await safeJson<{ jobType?: Parameters<typeof requeueFailedContextJobs>[0] }>(c.req.raw);
  const count = await requeueFailedContextJobs(body?.jobType);
  return c.json({ requeued: count });
});

async function safeJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}
