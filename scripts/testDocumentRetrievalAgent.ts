import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { callDocumentRetrievalAgent } from "../src/lib/ai/callDocumentRetrievalAgent";

dotenv.config();

function loadLocalSettings(): void {
  const settingsPath = path.resolve(process.cwd(), "local.settings.json");
  if (!fs.existsSync(settingsPath)) return;

  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
    Values?: Record<string, string>;
  };

  for (const [key, value] of Object.entries(settings.Values ?? {})) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

async function main(): Promise<void> {
  loadLocalSettings();

  const userMessage = process.argv.slice(2).join(" ").trim();
  if (!userMessage) {
    console.error('Usage: pnpm agent:document:test "質問文"');
    process.exitCode = 1;
    return;
  }

  if (!process.env.OPENAI_API_KEY) {
    console.error("OPENAI_API_KEY is not set in .env or local.settings.json");
    process.exitCode = 1;
    return;
  }

  const reply = await callDocumentRetrievalAgent({
    threadMessages: [],
    userMessage,
  });

  console.log(reply);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
