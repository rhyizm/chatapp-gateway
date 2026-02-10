import { eq } from "drizzle-orm";
import getDb from "./client";
import { users } from "./schema";

export async function switchMode(userId: string, mode: string | null): Promise<boolean> {
  const db = await getDb();
  const result = await db.update(users).set({ mode }).where(eq(users.id, userId));
  if (typeof result.rowsAffected === "number") {
    return result.rowsAffected > 0;
  }
  return true;
}
