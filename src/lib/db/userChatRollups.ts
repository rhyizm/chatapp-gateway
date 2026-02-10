import { and, eq } from "drizzle-orm";
import getDb from "./client";
import { userChatRollups } from "./schema";

type PeriodType = "day" | "month";

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function startOfUtcMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

export function getUtcPeriodStarts(at: Date = new Date()): { dayStart: string; monthStart: string } {
  return {
    dayStart: startOfUtcDay(at).toISOString(),
    monthStart: startOfUtcMonth(at).toISOString(),
  };
}

export async function getUserChatRollupCount(
  userId: string,
  periodType: PeriodType,
  periodStart: string,
): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ chatCount: userChatRollups.chatCount })
    .from(userChatRollups)
    .where(
      and(
        eq(userChatRollups.userId, userId),
        eq(userChatRollups.periodType, periodType),
        eq(userChatRollups.periodStart, periodStart),
      ),
    )
    .limit(1);
  const row = rows[0];
  return Number(row?.chatCount ?? 0);
}

async function incrementRollupAndGetCount(
  userId: string,
  periodType: PeriodType,
  periodStart: string,
): Promise<number> {
  const db = await getDb();
  const now = new Date().toISOString();

  const result = await db.$client.execute({
    sql:
      "INSERT INTO user_chat_rollups " +
      "(user_id, period_type, period_start, chat_count, updated_at) " +
      "VALUES (?, ?, ?, 1, ?) " +
      "ON CONFLICT(user_id, period_type, period_start) " +
      "DO UPDATE SET chat_count = chat_count + 1, updated_at = excluded.updated_at " +
      "RETURNING chat_count",
    args: [userId, periodType, periodStart, now],
  });

  const row = Array.isArray(result.rows) ? result.rows[0] : null;
  const chatCount = row && typeof row.chat_count === "number" ? row.chat_count : row?.chatCount;
  return Number(chatCount ?? 0);
}

export async function incrementUserChatRollups(
  userId: string,
  at: Date = new Date(),
): Promise<{ dayCount: number; monthCount: number }> {
  const { dayStart, monthStart } = getUtcPeriodStarts(at);

  const dayCount = await incrementRollupAndGetCount(userId, "day", dayStart);
  const monthCount = await incrementRollupAndGetCount(userId, "month", monthStart);

  return { dayCount, monthCount };
}
