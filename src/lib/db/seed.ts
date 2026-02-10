import "dotenv/config";
import getDb from "./client";
import { projects, tenantProjects, tenants, users } from "./schema";

async function seed(): Promise<void> {
  const db = await getDb();
  await db.insert(tenants).values([
    {
      id: "louie-tenant",
      name: "Louie Team",
    },
  ]).onConflictDoNothing();

  await db.insert(projects).values([
    {
      id: "louie",
      name: "Louie",
      root: "/Users/rhyizm/Repos/louie",
      description: "Coding agent wrapper",
    },
  ]).onConflictDoNothing();

  await db.insert(tenantProjects).values([
    {
      tenantId: "louie-tenant",
      projectId: "louie",
    },
  ]).onConflictDoNothing();

  await db.insert(users).values([
    {
      id: "Ud6a9569cab7644e115cae87de1765c53",
      name: "Ryohei Imaizumi",
      tenantId: "louie-tenant",
      currentProjectId: "louie",
    },
  ]).onConflictDoNothing();
}

seed()
  .then(() => {
    console.log("Seed complete.");
  })
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  });
