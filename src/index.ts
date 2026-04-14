import { serve } from "@hono/node-server";
import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import { createSlackApp } from "./lib/slack/app";
import { lineRouter } from "./routes/line";
import { mailRouter } from "./routes/mail";
import { createSlackRouter } from "./routes/slack";
import { createTeamsRouter } from "./routes/teams";
import { createTeamsAgentApp } from "./lib/teams/app";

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
const teamsSetup = createTeamsAgentApp();

const app = new Hono();

app.route("/api/line", lineRouter);
app.route("/api/mail", mailRouter);
app.route("/api/slack", createSlackRouter(slackSetup));
app.route("/api/teams", createTeamsRouter(teamsSetup));

export default app;

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  serve({ fetch: app.fetch, port });
  console.log(`[INFO] Hono server listening on http://localhost:${port}`);
}
