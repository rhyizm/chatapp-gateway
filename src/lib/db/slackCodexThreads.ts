import { eq, and } from "drizzle-orm";
import getDb from "./client";
import { slackCodexThreads } from "./schema";

export async function getCodexThreadId(
  channelId: string,
  slackThreadTs: string,
): Promise<string | null> {
  const db = await getDb();
  const row = await db
    .select({ codexThreadId: slackCodexThreads.codexThreadId })
    .from(slackCodexThreads)
    .where(
      and(
        eq(slackCodexThreads.channelId, channelId),
        eq(slackCodexThreads.slackThreadTs, slackThreadTs),
      ),
    )
    .get();
  return row?.codexThreadId ?? null;
}

export async function saveCodexThreadId(
  channelId: string,
  slackThreadTs: string,
  codexThreadId: string,
): Promise<void> {
  const db = await getDb();
  await db
    .insert(slackCodexThreads)
    .values({ channelId, slackThreadTs, codexThreadId })
    .onConflictDoNothing();
}
