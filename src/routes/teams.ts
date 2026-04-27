import { Hono } from "hono";
import type { TeamsAppSetup } from "../lib/teams/app";
import { logger } from "../lib/logger";

function toResponse(status: number, body?: unknown): Response {
  if (body == null) {
    return new Response("", { status });
  }

  if (typeof body === "string" || body instanceof ArrayBuffer) {
    return new Response(body, { status });
  }

  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}

export function createTeamsRouter(teamsSetup: TeamsAppSetup | null) {
  const router = new Hono();

  router.post("/", async (c) => {
    if (!teamsSetup) {
      logger.error("Teams integration is not configured.");
      return c.text("Teams integration not configured", 503);
    }

    logger.log(`[Teams] Incoming auth header present: ${Boolean(c.req.header("authorization"))}`);

    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return c.text("Invalid JSON", 400);
    }

    await teamsSetup.ready;

    const result = await teamsSetup.app.server.handleRequest({
      body,
      headers: Object.fromEntries(c.req.raw.headers.entries()),
    });

    return toResponse(result.status, result.body);
  });

  return router;
}
