import { eq } from "drizzle-orm";
import getDb from "./client";
import { users } from "./schema";
import { User } from "../../types/user";

export async function getUserById(userId: string): Promise<User | null> {
  const db = await getDb();
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name ?? undefined,
    family: row.family ?? null,
    assets: row.assets ?? null,
    birthYear: row.birthYear ?? null,
    sex: row.sex ?? null,
    role: (row.role ?? undefined) as User["role"] | undefined,
    tenantId: row.tenantId ?? null,
    lineId: row.lineId ?? "",
    currentProjectId: row.currentProjectId ?? null,
    mode: row.mode ?? null,
  };
}

export async function getUserByLineId(lineId: string): Promise<User | null> {
  const db = await getDb();
  const rows = await db.select().from(users).where(eq(users.lineId, lineId)).limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name ?? undefined,
    family: row.family ?? null,
    assets: row.assets ?? null,
    birthYear: row.birthYear ?? null,
    sex: row.sex ?? null,
    role: (row.role ?? undefined) as User["role"] | undefined,
    tenantId: row.tenantId ?? null,
    lineId: row.lineId ?? "",
    currentProjectId: row.currentProjectId ?? null,
    mode: row.mode ?? null,
  };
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

export async function setUserProfile(
  userId: string,
  params: {
    name: string | null;
    birthYear: number | null;
    sex: "male" | "female" | "other" | null;
    family: string | null;
    assets: string | null;
  },
): Promise<boolean> {
  const db = await getDb();
  const updates: Partial<typeof users.$inferInsert> = {};
  if (params.name !== null) updates.name = params.name;
  if (params.birthYear !== null) updates.birthYear = params.birthYear;
  if (params.sex !== null) updates.sex = params.sex;
  if (params.family !== null) updates.family = params.family;
  if (params.assets !== null) updates.assets = params.assets;
  if (Object.keys(updates).length === 0) {
    return true;
  }
  const result = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, userId));
  if (typeof result.rowsAffected === "number") {
    return result.rowsAffected > 0;
  }
  return true;
}
