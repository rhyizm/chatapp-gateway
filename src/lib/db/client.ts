import { drizzle } from "drizzle-orm/libsql";

type Db = ReturnType<typeof drizzle>;

let dbPromise: Promise<Db> | null = null;

async function createDb(): Promise<Db> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }

  const { createClient } = await import("@libsql/client");
  const client = createClient({
    url: databaseUrl,
    authToken: process.env.DATABASE_AUTH_TOKEN,
  });

  return drizzle(client);
}

export default function getDb(): Promise<Db> {
  if (!dbPromise) {
    dbPromise = createDb();
  }
  return dbPromise;
}
