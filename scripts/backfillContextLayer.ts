/**
 * Context Layer backfill (issues/04 §12)。
 * 既存 raw table の message を列挙し、normalize_message job を enqueue する。
 * enqueue は (jobType, idempotencyKey) で冪等なため何度実行しても安全。
 *
 * 使い方:
 *   pnpm context:backfill                          # 全チャネル
 *   pnpm context:backfill -- --channel=slack,line  # チャネル指定
 *   pnpm context:backfill -- --limit=500           # チャネルごとの上限
 */
import fs from "node:fs";
import path from "node:path";
import { desc } from "drizzle-orm";

// local.settings.json から env をロード（src/index.ts と同じ挙動）
const settingsPath = path.resolve(process.cwd(), "local.settings.json");
if (fs.existsSync(settingsPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as { Values?: Record<string, string> };
    for (const [key, value] of Object.entries(parsed.Values ?? {})) {
      if (process.env[key] == null && value != null) process.env[key] = String(value);
    }
  } catch (error) {
    console.warn(`[WARN] Failed to load local.settings.json: ${(error as Error).message}`);
  }
}

import getDb from "../src/lib/db/client";
import { lineMessages, outlookMessages, slackMessages, teamsMessages } from "../src/lib/db/schema";
import { enqueueContextJob } from "../src/lib/db/contextJobs";
import { channelTypes, type ChannelType } from "../src/lib/context/types";

const RAW_TABLES: Record<ChannelType, { table: typeof slackMessages | typeof teamsMessages | typeof outlookMessages | typeof lineMessages; name: string }> = {
  slack: { table: slackMessages, name: "slack_messages" },
  teams: { table: teamsMessages, name: "teams_messages" },
  outlook: { table: outlookMessages, name: "outlook_messages" },
  line: { table: lineMessages, name: "line_messages" },
};

function parseArgs(): { channels: ChannelType[]; limit: number } {
  let channels: ChannelType[] = [...channelTypes];
  let limit = 1000;
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--channel=")) {
      const requested = arg.slice("--channel=".length).split(",");
      channels = requested.filter((c): c is ChannelType => (channelTypes as readonly string[]).includes(c));
      if (channels.length !== requested.length) {
        throw new Error(`invalid channel in: ${requested.join(",")} (valid: ${channelTypes.join(",")})`);
      }
    } else if (arg.startsWith("--limit=")) {
      limit = Number.parseInt(arg.slice("--limit=".length), 10);
      if (!Number.isInteger(limit) || limit <= 0) throw new Error(`invalid limit: ${arg}`);
    }
  }
  return { channels, limit };
}

async function backfillChannel(channel: ChannelType, limit: number): Promise<number> {
  const db = await getDb();
  const { table, name } = RAW_TABLES[channel];
  const rows = await db.select({ id: table.id }).from(table).orderBy(desc(table.createdAt)).limit(limit);

  let enqueued = 0;
  for (const row of rows) {
    await enqueueContextJob(
      "normalize_message",
      { channelType: channel, rawSourceTable: name, rawSourceId: row.id },
      `${channel}:${row.id}`,
    );
    enqueued++;
  }
  return enqueued;
}

async function main(): Promise<void> {
  const { channels, limit } = parseArgs();
  console.log(`[Backfill] channels=${channels.join(",")} limit=${limit}`);

  for (const channel of channels) {
    const count = await backfillChannel(channel, limit);
    console.log(`[Backfill] ${channel}: enqueued ${count} raw message(s)`);
  }

  console.log("[Backfill] done. CONTEXT_LAYER_ENABLED=true のサーバー（poller）が順次処理します。");
}

main().catch((err) => {
  console.error(`[Backfill] failed: ${(err as Error).message}`);
  process.exit(1);
});
