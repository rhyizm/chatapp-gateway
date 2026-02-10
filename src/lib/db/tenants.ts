import { eq } from "drizzle-orm";
import getDb from "./client";
import { tenants } from "./schema";
import { Tenant } from "../../types/tenant";

export async function getTenantById(tenantId: string): Promise<Tenant | null> {
  const db = await getDb();
  const rows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
  };
}
