import { enqueueContextJob } from "../../db/contextJobs";
import {
  buildIdentityStableKey,
  findIdentitiesByDisplayName,
  findIdentityByChannelEmail,
  findIdentityByStableKey,
  findVerifiedLinkedIdentitiesByEmail,
  getIdentityById,
  insertIdentity,
  linkIdentityToPerson,
  updateIdentityProfile,
  type IdentityRecord,
} from "../../db/identities";
import { createMergeCandidate } from "../../db/identityMergeCandidates";
import { addPersonAlias, createPerson } from "../../db/persons";
import { getUnifiedMessageById, updateMessageAuthorResolution } from "../../db/unifiedMessages";
import { normalizers } from "../jobs/normalizeMessage";
import type { ActorCandidate, ResolveIdentityPayload } from "../types";
import {
  DISPLAY_NAME_MATCH_SCORE,
  decidePersonResolution,
  initialIdentityConfidence,
  personDisplayNameFor,
} from "./autoMergeRules";

/**
 * resolve_identity job handler (issues/05)。
 * UnifiedMessage の author を Identity / Person に解決し、classify_message を enqueue する。
 */
export async function handleResolveIdentity(payload: ResolveIdentityPayload): Promise<void> {
  const message = await getUnifiedMessageById(payload.messageId);
  if (!message) throw new Error(`unified message not found: ${payload.messageId}`);

  const normalizer = normalizers[message.channelType];
  if (!normalizer) throw new Error(`unsupported channelType: ${message.channelType}`);

  const result = await normalizer.buildNormalized(message.rawSourceId);
  if (!result?.actor) {
    // author 不明: authorPersonId は null のまま続行 (issues/01 §8)
    return;
  }

  const identity = await resolveActorToIdentity(result.actor);

  await updateMessageAuthorResolution({
    messageId: message.id,
    authorIdentityId: identity.id,
    authorPersonId: identity.personId ?? null,
  });

  await enqueueContextJob("classify_message", { messageId: message.id }, `${message.id}:classify`);
}

/**
 * ActorCandidate から Identity を upsert し、可能なら Person を解決する。
 * テストや backfill から直接呼べるように handler から分離している。
 */
export async function resolveActorToIdentity(actor: ActorCandidate): Promise<IdentityRecord> {
  let identity = await upsertIdentityFromActor(actor);

  // Person 解決（既に紐づいている / verified の場合は何もしない: issues/05 §5.2）
  if (identity.personId == null && !identity.verified) {
    identity = await resolvePersonFor(identity, actor);
  }

  // displayName 完全一致は自動マージせず候補化する (issues/05 §7)
  await createDisplayNameCandidates(identity);

  return identity;
}

async function upsertIdentityFromActor(actor: ActorCandidate): Promise<IdentityRecord> {
  const stableKey = buildIdentityStableKey(actor);

  let identity = await findIdentityByStableKey(stableKey);

  // fallback: channelType + email (issues/05 §5.1)
  if (!identity && actor.email) {
    identity = await findIdentityByChannelEmail(actor.channelType, actor.email);
  }

  if (identity) {
    return updateIdentityProfile(identity, actor);
  }

  return insertIdentity({
    channelType: actor.channelType,
    externalUserId: actor.externalUserId,
    externalWorkspaceId: actor.externalWorkspaceId,
    externalTenantId: actor.externalTenantId,
    email: actor.email,
    displayName: actor.displayName,
    username: actor.username,
    stableKey,
    confidence: initialIdentityConfidence(actor.channelType),
    verified: false,
    source: "system",
  });
}

async function resolvePersonFor(identity: IdentityRecord, actor: ActorCandidate): Promise<IdentityRecord> {
  const emailMatches = identity.email
    ? (await findVerifiedLinkedIdentitiesByEmail(identity.email, identity.id)).map((m) => ({
        identityId: m.id,
        personId: m.personId as string,
        channelType: m.channelType,
      }))
    : [];

  const decision = decidePersonResolution(actor, emailMatches);

  switch (decision.action) {
    case "link": {
      await linkIdentityToPerson({
        identityId: identity.id,
        personId: decision.personId,
        confidence: decision.confidence,
        verified: true,
        source: "rule",
      });
      if (identity.displayName) await addPersonAlias(decision.personId, identity.displayName);
      break;
    }
    case "create_person": {
      const personId = await createPerson({
        displayName: personDisplayNameFor(actor),
        canonicalEmail: actor.email ?? null,
        aliases: [actor.displayName, actor.username].filter((v): v is string => !!v),
      });
      // email が platform 由来なら email 一致マージの基点にできるよう verified とする (issues/05 §11.1)
      await linkIdentityToPerson({
        identityId: identity.id,
        personId,
        confidence: actor.email ? 1.0 : 0.8,
        verified: !!actor.email,
        source: "system",
      });
      break;
    }
    case "candidates_only": {
      // 複数 Person に一致: 自動紐付けせず候補として保存 (issues/05 §11.3)
      for (const match of decision.matches) {
        await createMergeCandidate({
          identityAId: identity.id,
          identityBId: match.identityId,
          suggestedPersonId: match.personId,
          score: 0.9,
          reason: "email matches multiple persons",
          evidenceJson: { matchedFields: ["email"] },
        });
      }
      break;
    }
    case "none":
      break;
  }

  return (await getIdentityById(identity.id)) ?? identity;
}

async function createDisplayNameCandidates(identity: IdentityRecord): Promise<void> {
  if (!identity.displayName) return;
  const sameName = await findIdentitiesByDisplayName(identity.displayName, identity.id);
  for (const other of sameName) {
    // 既に同じ Person なら候補不要
    if (identity.personId != null && identity.personId === other.personId) continue;
    await createMergeCandidate({
      identityAId: identity.id,
      identityBId: other.id,
      suggestedPersonId: other.personId ?? identity.personId ?? null,
      score: DISPLAY_NAME_MATCH_SCORE,
      reason: "displayName exact match",
      evidenceJson: { matchedFields: ["displayName"], displayName: identity.displayName },
    });
  }
}
