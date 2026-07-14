import { getIdentityById, relinkIdentityToPerson, type IdentityRecord } from "../../db/identities";
import {
  getMergeCandidateById,
  updateMergeCandidateStatus,
} from "../../db/identityMergeCandidates";
import { createPerson } from "../../db/persons";
import { logger } from "../../logger";

export type MergeCandidateActionResult = {
  ok: boolean;
  personId?: string;
  error?: string;
};

/**
 * 同一人物候補を承認し、両 Identity を同じ Person に統合する (issues/05 §19)。
 *
 * 統合先の決定順: suggestedPersonId > A の personId > B の personId > 新規作成。
 * relink 時に対象 Identity の message.authorPersonId も再計算される (issues/05 §18)。
 */
export async function approveMergeCandidate(
  candidateId: string,
  reviewedBy?: string,
): Promise<MergeCandidateActionResult> {
  const candidate = await getMergeCandidateById(candidateId);
  if (!candidate) return { ok: false, error: "candidate not found" };
  if (candidate.status !== "pending") return { ok: false, error: `candidate is already ${candidate.status}` };

  const identityA = await getIdentityById(candidate.identityAId);
  const identityB = await getIdentityById(candidate.identityBId);
  if (!identityA || !identityB) return { ok: false, error: "identity not found" };

  let targetPersonId = candidate.suggestedPersonId ?? identityA.personId ?? identityB.personId;
  if (!targetPersonId) {
    targetPersonId = await createPerson({
      displayName: pickDisplayName(identityA, identityB),
      canonicalEmail: identityA.email ?? identityB.email ?? null,
      aliases: [identityA.displayName, identityB.displayName, identityA.username, identityB.username].filter(
        (v): v is string => !!v,
      ),
    });
  }

  for (const identity of [identityA, identityB]) {
    if (identity.personId !== targetPersonId) {
      await relinkIdentityToPerson(identity.id, targetPersonId);
    }
  }

  await updateMergeCandidateStatus(candidateId, "approved", reviewedBy);
  // audit log (issues/05 §18)。個人情報は ID のみ出す
  logger.log(
    `[Context] merge candidate approved: ${candidateId} (${candidate.identityAId} + ${candidate.identityBId} -> person ${targetPersonId})${reviewedBy ? ` by ${reviewedBy}` : ""}`,
  );
  return { ok: true, personId: targetPersonId };
}

export async function rejectMergeCandidate(
  candidateId: string,
  reviewedBy?: string,
): Promise<MergeCandidateActionResult> {
  const candidate = await getMergeCandidateById(candidateId);
  if (!candidate) return { ok: false, error: "candidate not found" };
  if (candidate.status !== "pending") return { ok: false, error: `candidate is already ${candidate.status}` };

  await updateMergeCandidateStatus(candidateId, "rejected", reviewedBy);
  logger.log(`[Context] merge candidate rejected: ${candidateId}${reviewedBy ? ` by ${reviewedBy}` : ""}`);
  return { ok: true };
}

function pickDisplayName(a: IdentityRecord, b: IdentityRecord): string {
  return a.displayName || b.displayName || a.email || b.email || a.username || b.username || "unknown";
}
