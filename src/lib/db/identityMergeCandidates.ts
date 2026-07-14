import { eq } from "drizzle-orm";
import getDb from "./client";
import { identityMergeCandidates } from "./schema";

export type IdentityMergeCandidateRecord = typeof identityMergeCandidates.$inferSelect;

export type CreateMergeCandidateInput = {
  identityAId: string;
  identityBId: string;
  suggestedPersonId?: string | null;
  score: number;
  reason: string;
  evidenceJson?: unknown;
};

/**
 * 同一人物候補を保存する (issues/05 §12)。
 * pair は identityAId < identityBId に正規化し、既存の同一 pair は重複作成しない。
 */
export async function createMergeCandidate(input: CreateMergeCandidateInput): Promise<void> {
  const [a, b] =
    input.identityAId < input.identityBId
      ? [input.identityAId, input.identityBId]
      : [input.identityBId, input.identityAId];

  const db = await getDb();
  await db
    .insert(identityMergeCandidates)
    .values({
      id: crypto.randomUUID(),
      identityAId: a,
      identityBId: b,
      suggestedPersonId: input.suggestedPersonId ?? null,
      score: input.score,
      reason: input.reason,
      evidenceJson: input.evidenceJson != null ? JSON.stringify(input.evidenceJson) : null,
      status: "pending",
      createdAt: new Date().toISOString(),
    })
    .onConflictDoNothing();
}

export async function getMergeCandidateById(id: string): Promise<IdentityMergeCandidateRecord | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(identityMergeCandidates).where(eq(identityMergeCandidates.id, id)).limit(1);
  return row;
}

export async function listMergeCandidates(
  status: "pending" | "approved" | "rejected" | "auto_merged" = "pending",
): Promise<IdentityMergeCandidateRecord[]> {
  const db = await getDb();
  return db.select().from(identityMergeCandidates).where(eq(identityMergeCandidates.status, status));
}

export async function updateMergeCandidateStatus(
  id: string,
  status: "approved" | "rejected" | "auto_merged",
  reviewedBy?: string,
): Promise<void> {
  const db = await getDb();
  await db
    .update(identityMergeCandidates)
    .set({ status, reviewedAt: new Date().toISOString(), reviewedBy: reviewedBy ?? null })
    .where(eq(identityMergeCandidates.id, id));
}
