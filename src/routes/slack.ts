import { Hono } from "hono";
import { createSlackApp } from "../lib/slack/app";
import { logger } from "../lib/logger";

export function createSlackRouter(slackSetup: ReturnType<typeof createSlackApp>) {
  const router = new Hono();

  router.post("/", async (c) => {
    if (!slackSetup) {
      logger.error("Slack integration is not configured.");
      return c.text("Slack integration not configured", 503);
    }
    const rawBody = await c.req.text();
    return slackSetup.slackReceiver.handle(c, rawBody);
  });

  return router;
}
