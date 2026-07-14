import { Hono } from "hono";
import { buildProjectContext, type ContextRetrievalInput } from "../lib/context/retrieval/buildProjectContext";
import { renderContextText } from "../lib/context/retrieval/renderContextText";
import { logger } from "../lib/logger";

/**
 * Context Retrieval API (issues/06 §15)。
 *
 * GET /api/context?projectId=...&topicId=...&conversationId=...&messageId=...&query=...
 *   - format=text で AI に渡すプレーンテキスト (issues/06 §16) を返す。既定は JSON。
 */
export const contextRouter = new Hono();

contextRouter.get("/", async (c) => {
  const input: ContextRetrievalInput = {
    query: c.req.query("query") || undefined,
    projectId: c.req.query("projectId") || undefined,
    topicId: c.req.query("topicId") || undefined,
    conversationId: c.req.query("conversationId") || undefined,
    messageId: c.req.query("messageId") || undefined,
    maxTopics: parsePositiveInt(c.req.query("maxTopics")),
    maxRecentMessagesPerTopic: parsePositiveInt(c.req.query("maxRecentMessagesPerTopic")),
  };

  if (!input.query && !input.projectId && !input.topicId && !input.conversationId && !input.messageId) {
    return c.json({ error: "one of projectId, topicId, conversationId, messageId, query is required" }, 400);
  }

  try {
    const context = await buildProjectContext(input);
    if (!context) return c.json({ error: "context not found" }, 404);

    if (c.req.query("format") === "text") {
      return c.text(renderContextText(context));
    }
    return c.json(context);
  } catch (err) {
    logger.error(`[Context] retrieval failed: ${(err as Error).message}`);
    return c.json({ error: "internal error" }, 500);
  }
});

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
