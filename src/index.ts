import { serve } from "@hono/node-server";
import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import { createSlackApp } from "./lib/slack/app";
import { lineRouter } from "./routes/line";
import { outlookRouter } from "./routes/outlook";
import { adminOutlookRouter } from "./routes/admin/outlook";
import { adminContextRouter } from "./routes/admin/context";
import { createSlackRouter } from "./routes/slack";
import { createTeamsRouter } from "./routes/teams";
import { contextRouter } from "./routes/context";
import { createTeamsApp } from "./lib/teams/app";
import { processOcrQueue } from "./lib/ocr/processQueue";
import { processContextJobQueue } from "./lib/context/jobs/processQueue";
import { registerContextJobHandlers } from "./lib/context/jobs/registerHandlers";
import { logger } from "./lib/logger";

const loadLocalSettingsEnv = () => {
  const settingsPath = path.resolve(process.cwd(), "local.settings.json");
  if (!fs.existsSync(settingsPath)) return;

  try {
    const raw = fs.readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw) as { Values?: Record<string, string> };
    if (!parsed.Values) return;

    for (const [key, value] of Object.entries(parsed.Values)) {
      if (process.env[key] == null && value != null) {
        process.env[key] = String(value);
      }
    }
  } catch (error) {
    console.warn(`[WARN] Failed to load local.settings.json: ${(error as Error).message}`);
  }
};

loadLocalSettingsEnv();

// Slack Bolt App（env var ロード後に初期化。未設定なら null）
const slackSetup = createSlackApp();
const teamsSetup = createTeamsApp();

const app = new Hono();

app.route("/api/line", lineRouter);
app.route("/api/outlook", outlookRouter);
app.route("/api/admin/outlook/subscriptions", adminOutlookRouter);
app.route("/api/admin/context", adminContextRouter);
app.route("/api/slack", createSlackRouter(slackSetup));
app.route("/api/teams", createTeamsRouter(teamsSetup));
app.route("/api/context", contextRouter);

export default app;

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  serve({ fetch: app.fetch, port });
  console.log(`[INFO] Hono server listening on http://localhost:${port}`);

  if (process.env.OCR_ENABLED === "true") {
    const interval = Number(process.env.OCR_POLL_INTERVAL_MS ?? 60_000);
    setInterval(() => {
      processOcrQueue().catch((e: Error) => logger.error(`[OCR] Queue error: ${e.message}`));
    }, interval);
    logger.log(`[INFO] OCR queue processor started (interval: ${interval}ms)`);
  }

  if (process.env.CONTEXT_LAYER_ENABLED === "true") {
    registerContextJobHandlers();
    const interval = Number(process.env.CONTEXT_POLL_INTERVAL_MS ?? 15_000);
    setInterval(() => {
      processContextJobQueue().catch((e: Error) => logger.error(`[Context] Queue error: ${e.message}`));
    }, interval);
    logger.log(`[INFO] Context job processor started (interval: ${interval}ms)`);
  }
}
