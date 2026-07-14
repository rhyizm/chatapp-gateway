import { and, eq } from "drizzle-orm";
import getDb from "./client";
import { projects, tenantProjects, users } from "./schema";
import { Project } from "../../types/project";

export async function getProjectById(projectId: string): Promise<Project | null> {
  const db = await getDb();
  const rows = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    root: row.root,
    description: row.description ?? undefined,
  };
}

export async function getProjectsByUserId(userId: string): Promise<Project[]> {
  const db = await getDb();
  const userRows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const userRow = userRows[0];
  if (!userRow?.tenantId) return [];

  const rows = await db
    .select()
    .from(tenantProjects)
    .innerJoin(projects, eq(tenantProjects.projectId, projects.id))
    .where(eq(tenantProjects.tenantId, userRow.tenantId));

  return rows.map((row) => ({
    id: row.projects.id,
    name: row.projects.name,
    root: row.projects.root,
    description: row.projects.description ?? undefined,
  }));
}

/** LLM 候補用: active な Project を取得する (issues/06 §7.1)。 */
export async function listActiveContextProjects(limit = 5): Promise<
  Array<{ id: string; name: string; description: string | null; aliases: string[] }>
> {
  const db = await getDb();
  const rows = await db.select().from(projects).where(eq(projects.status, "active")).limit(limit);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    aliases: safeParseAliases(row.aliasesJson),
  }));
}

function safeParseAliases(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export async function isProjectInTenant(
  tenantId: string,
  projectId: string,
): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(tenantProjects)
    .where(
      and(
        eq(tenantProjects.tenantId, tenantId),
        eq(tenantProjects.projectId, projectId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
