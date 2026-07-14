import { and, eq, isNotNull, isNull, ne } from "drizzle-orm";
import getDb from "./client";
import { identities, unifiedMessages } from "./schema";
import type { ActorCandidate, ChannelType, IdentitySource } from "../context/types";

export type IdentityRecord = typeof identities.$inferSelect;

const NIL = "-";

/**
 * Identity の stable key (issues/05 §5.1)。
 * 原則 channelType + workspace + tenant + externalUserId。
 * externalUserId が無い場合は channelType + email を fallback とする。
 */
export function buildIdentityStableKey(actor: ActorCandidate): string {
  if (actor.externalUserId) {
    return [
      actor.channelType,
      actor.externalWorkspaceId ?? NIL,
      actor.externalTenantId ?? NIL,
      actor.externalUserId,
    ].join(":");
  }
  if (actor.email) {
    return [actor.channelType, "email", actor.email.toLowerCase()].join(":");
  }
  throw new Error("ActorCandidate requires externalUserId or email");
}

export async function findIdentityByStableKey(stableKey: string): Promise<IdentityRecord | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(identities).where(eq(identities.stableKey, stableKey)).limit(1);
  return row;
}

/** fallback 検索: channelType + email (issues/05 §5.1)。 */
export async function findIdentityByChannelEmail(
  channelType: ChannelType,
  email: string,
): Promise<IdentityRecord | undefined> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(identities)
    .where(and(eq(identities.channelType, channelType), eq(identities.email, email)))
    .limit(1);
  return row;
}

/** 同じ email を持ち Person に紐づいた verified Identity を横断検索する (issues/05 §11.1)。 */
export async function findVerifiedLinkedIdentitiesByEmail(
  email: string,
  excludeIdentityId?: string,
): Promise<IdentityRecord[]> {
  const db = await getDb();
  const conditions = [eq(identities.email, email), isNotNull(identities.personId), eq(identities.verified, true)];
  if (excludeIdentityId) conditions.push(ne(identities.id, excludeIdentityId));
  return db
    .select()
    .from(identities)
    .where(and(...conditions));
}

/** displayName 完全一致の他 Identity を検索する（候補化用: issues/05 §7）。 */
export async function findIdentitiesByDisplayName(
  displayName: string,
  excludeIdentityId: string,
): Promise<IdentityRecord[]> {
  const db = await getDb();
  return db
    .select()
    .from(identities)
    .where(and(eq(identities.displayName, displayName), ne(identities.id, excludeIdentityId)));
}

export type InsertIdentityInput = {
  channelType: ChannelType;
  externalUserId?: string | null;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  email?: string | null;
  displayName?: string | null;
  username?: string | null;
  stableKey: string;
  confidence: number;
  verified: boolean;
  source: IdentitySource;
};

export async function insertIdentity(input: InsertIdentityInput): Promise<IdentityRecord> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .insert(identities)
    .values({
      id,
      personId: null,
      channelType: input.channelType,
      externalUserId: input.externalUserId ?? null,
      externalWorkspaceId: input.externalWorkspaceId ?? null,
      externalTenantId: input.externalTenantId ?? null,
      email: input.email ?? null,
      displayName: input.displayName ?? null,
      username: input.username ?? null,
      stableKey: input.stableKey,
      confidence: input.confidence,
      verified: input.verified,
      source: input.source,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  const [row] = await db.select().from(identities).where(eq(identities.stableKey, input.stableKey)).limit(1);
  return row;
}

/**
 * 既存 Identity のプロフィールを更新する (issues/05 §5.2)。
 * email は null の場合のみ埋める。displayName / username は最新値で更新。
 * personId はここでは変更しない。
 */
export async function updateIdentityProfile(
  identity: IdentityRecord,
  actor: Pick<ActorCandidate, "email" | "displayName" | "username" | "externalUserId">,
): Promise<IdentityRecord> {
  const set: Record<string, unknown> = {};
  if (identity.email == null && actor.email) set.email = actor.email;
  if (actor.displayName && actor.displayName !== identity.displayName) set.displayName = actor.displayName;
  if (actor.username && actor.username !== identity.username) set.username = actor.username;
  // email fallback で見つかった Identity に externalUserId が判明した場合は昇格させる
  if (identity.externalUserId == null && actor.externalUserId) set.externalUserId = actor.externalUserId;

  if (Object.keys(set).length === 0) return identity;
  set.updatedAt = new Date().toISOString();

  const db = await getDb();
  await db.update(identities).set(set).where(eq(identities.id, identity.id));
  const [row] = await db.select().from(identities).where(eq(identities.id, identity.id)).limit(1);
  return row;
}

/**
 * Identity を Person に紐づける。
 * 既に personId がある、または verified の場合は上書きしない (issues/05 §5.2)。
 */
export async function linkIdentityToPerson(params: {
  identityId: string;
  personId: string;
  confidence: number;
  verified: boolean;
  source: IdentitySource;
}): Promise<boolean> {
  const db = await getDb();
  // personId が未設定かつ verified でない場合のみ更新する（自動上書き禁止）
  const result = await db
    .update(identities)
    .set({
      personId: params.personId,
      confidence: params.confidence,
      verified: params.verified,
      source: params.source,
      updatedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(identities.id, params.identityId),
        isNull(identities.personId),
        eq(identities.verified, false),
      ),
    );
  return result.rowsAffected > 0;
}

export async function getIdentityById(id: string): Promise<IdentityRecord | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(identities).where(eq(identities.id, id)).limit(1);
  return row;
}

/**
 * 誤マージ解除 (issues/05 §18)。
 * personId を null に戻し、この Identity を author とする message の authorPersonId を再計算する。
 */
export async function unlinkIdentityFromPerson(identityId: string): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db
    .update(identities)
    .set({ personId: null, verified: false, confidence: 0, source: "human", updatedAt: now })
    .where(eq(identities.id, identityId));
  await db
    .update(unifiedMessages)
    .set({ authorPersonId: null, updatedAt: now })
    .where(eq(unifiedMessages.authorIdentityId, identityId));
}

/** 再紐付け (issues/05 §18)。関連 message の authorPersonId も更新する。 */
export async function relinkIdentityToPerson(identityId: string, personId: string): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db
    .update(identities)
    .set({ personId, verified: true, confidence: 1, source: "human", updatedAt: now })
    .where(eq(identities.id, identityId));
  await db
    .update(unifiedMessages)
    .set({ authorPersonId: personId, updatedAt: now })
    .where(eq(unifiedMessages.authorIdentityId, identityId));
}
