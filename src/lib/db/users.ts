import { eq } from "drizzle-orm";
import getDb from "./client";
import { users } from "./schema";
import { User } from "../../types/user";

function toUser(row: typeof users.$inferSelect): User {
  return {
    id: row.id,
    role: (row.role ?? undefined) as User["role"] | undefined,
    tenantId: row.tenantId ?? null,
    lineId: row.lineId ?? "",
    currentProjectId: row.currentProjectId ?? null,
    mode: row.mode ?? null,
  };
}

export async function getUserById(userId: string): Promise<User | null> {
  const db = await getDb();
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return rows[0] ? toUser(rows[0]) : null;
}

export async function getUserByLineId(lineId: string): Promise<User | null> {
  const db = await getDb();
  const rows = await db.select().from(users).where(eq(users.lineId, lineId)).limit(1);
  return rows[0] ? toUser(rows[0]) : null;
}

export async function setCurrentProjectId(
  userId: string,
  projectId: string | null,
): Promise<boolean> {
  const db = await getDb();
  const result = await db
    .update(users)
    .set({ currentProjectId: projectId })
    .where(eq(users.id, userId));
  if (typeof result.rowsAffected === "number") {
    return result.rowsAffected > 0;
  }
  return true;
}

export async function setTenantId(
  userId: string,
  tenantId: string | null,
): Promise<boolean> {
  const db = await getDb();
  const result = await db
    .update(users)
    .set({ tenantId, currentProjectId: null })
    .where(eq(users.id, userId));
  if (typeof result.rowsAffected === "number") {
    return result.rowsAffected > 0;
  }
  return true;
}

export async function setTenantIdAndCurrentProjectId(
  userId: string,
  tenantId: string,
  currentProjectId: string,
): Promise<boolean> {
  const db = await getDb();
  const result = await db
    .update(users)
    .set({ tenantId, currentProjectId })
    .where(eq(users.id, userId));
  if (typeof result.rowsAffected === "number") {
    return result.rowsAffected > 0;
  }
  return true;
}
