import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import getDb from "./client";
import { threads } from "./schema";

function normalizeHistory(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    if (!value.trim()) return [];
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export async function getLatestThreadByUserId(userId: string): Promise<{
  id: string;
  snapshot: {
    previousResponseId?: string;
    history: any[];
  };
} | null> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(threads)
    .where(eq(threads.userId, userId))
    .orderBy(desc(threads.createdAt))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    snapshot: {
      previousResponseId: row.previousResponseId || undefined,
      history: normalizeHistory(row.history),
    },
  };
}

export async function saveThreadSnapshot(params: {
  userId: string;
  snapshot: {
    previousResponseId?: string;
    history: any[];
  };
  threadId?: string;
}): Promise<string> {
  const db = await getDb();
  const now = new Date().toISOString();
  const previousResponseId = params.snapshot.previousResponseId ?? null;
  const history = params.snapshot.history ?? [];

  const threadUpdate = {
    previousResponseId,
    history: JSON.stringify(history),
    updatedAt: now,
  };

  if (params.threadId) {
    await db
      .update(threads)
      .set(threadUpdate)
      .where(eq(threads.id, params.threadId));
    return params.threadId;
  }

  const id = crypto.randomUUID();
  const threadInsert = {
    id,
    userId: params.userId,
    previousResponseId,
    history: JSON.stringify(history),
    updatedAt: now,
  }

  await db.insert(threads).values(
    threadInsert
  );

  return id;
}

export async function clearLatestThreadPreviousResponseId(userId: string): Promise<boolean> {
  const latest = await getLatestThreadByUserId(userId);
  if (!latest) return false;

  const db = await getDb();
  const now = new Date().toISOString();

  await db
    .update(threads)
    .set({ previousResponseId: null, history: JSON.stringify([]), updatedAt: now })
    .where(eq(threads.id, latest.id));

  return true;
}
