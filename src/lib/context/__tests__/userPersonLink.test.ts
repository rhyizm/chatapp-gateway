import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyContextLayerSchema } from "./setupTestDb";

process.env.DATABASE_URL = ":memory:";

import getDb from "../../db/client";
import { identities, persons, users } from "../../db/schema";
import { insertIdentity, linkIdentityToPerson } from "../../db/identities";
import { createPerson } from "../../db/persons";
import { getPersonForLineUser, getPersonForUser } from "../identity/userPersonLink";

const LINE_USER_ID = "Uabc123";

async function clearAll() {
  const db = await getDb();
  await db.delete(identities);
  await db.delete(persons);
  await db.delete(users);
}

describe("users ↔ persons リンク解決", () => {
  beforeAll(async () => {
    const db = await getDb();
    await applyContextLayerSchema(db);
  });

  beforeEach(clearAll);

  it("LINE identity が Person に紐づいていれば user から Person を解決できる", async () => {
    const db = await getDb();
    await db.insert(users).values({ id: "user-1", lineId: LINE_USER_ID, role: "user" });

    const personId = await createPerson({ displayName: "田中 太郎" });
    const identity = await insertIdentity({
      channelType: "line",
      externalUserId: LINE_USER_ID,
      stableKey: `line:-:-:${LINE_USER_ID}`,
      confidence: 0.45,
      verified: false,
      source: "system",
    });
    await linkIdentityToPerson({ identityId: identity.id, personId, confidence: 1, verified: true, source: "human" });

    const person = await getPersonForUser("user-1");
    expect(person?.id).toBe(personId);
    expect(person?.displayName).toBe("田中 太郎");
  });

  it("Identity が未マージなら null（LINE は自動マージしないため通常はこちら）", async () => {
    const db = await getDb();
    await db.insert(users).values({ id: "user-2", lineId: LINE_USER_ID });
    await insertIdentity({
      channelType: "line",
      externalUserId: LINE_USER_ID,
      stableKey: `line:-:-:${LINE_USER_ID}`,
      confidence: 0.45,
      verified: false,
      source: "system",
    });

    expect(await getPersonForUser("user-2")).toBeNull();
  });

  it("Identity 自体が無い場合も null", async () => {
    expect(await getPersonForLineUser("unknown-line-id")).toBeNull();
    expect(await getPersonForUser("missing-user")).toBeNull();
  });
});
