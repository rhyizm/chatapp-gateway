import { eq } from "drizzle-orm";
import getDb from "./client";
import { persons } from "./schema";

export type PersonRecord = typeof persons.$inferSelect;

export type CreatePersonInput = {
  displayName: string;
  canonicalEmail?: string | null;
  aliases?: string[];
  organization?: string | null;
  role?: string | null;
};

export async function createPerson(input: CreatePersonInput): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(persons).values({
    id,
    displayName: input.displayName,
    canonicalEmail: input.canonicalEmail ?? null,
    aliasesJson: JSON.stringify(input.aliases ?? []),
    organization: input.organization ?? null,
    role: input.role ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function getPersonById(id: string): Promise<PersonRecord | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(persons).where(eq(persons.id, id)).limit(1);
  return row;
}

/** displayName 完全一致で Person を検索する（担当者推定用: issues/06 §13.1）。 */
export async function findPersonByDisplayName(displayName: string): Promise<PersonRecord | undefined> {
  const db = await getDb();
  const rows = await db.select().from(persons).where(eq(persons.displayName, displayName)).limit(2);
  // 同姓同名が複数いる場合は特定できないため undefined（confidence 低 → null 扱い）
  return rows.length === 1 ? rows[0] : undefined;
}

/** alias を追加する（重複は無視）。 */
export async function addPersonAlias(personId: string, alias: string): Promise<void> {
  const person = await getPersonById(personId);
  if (!person) return;
  const aliases: string[] = JSON.parse(person.aliasesJson);
  if (aliases.includes(alias) || person.displayName === alias) return;
  aliases.push(alias);
  const db = await getDb();
  await db
    .update(persons)
    .set({ aliasesJson: JSON.stringify(aliases), updatedAt: new Date().toISOString() })
    .where(eq(persons.id, personId));
}
