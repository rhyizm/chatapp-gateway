import type { ActorCandidate, ChannelType } from "../types";

// LINE の初期 confidence (issues/05 §14.2)
export const LINE_INITIAL_CONFIDENCE = 0.45;
export const DEFAULT_INITIAL_CONFIDENCE = 0.5;

export function initialIdentityConfidence(channelType: ChannelType): number {
  return channelType === "line" ? LINE_INITIAL_CONFIDENCE : DEFAULT_INITIAL_CONFIDENCE;
}

/**
 * email 一致による自動マージの confidence (issues/05 §6)。
 * Microsoft 365 内 (outlook/teams) は 1.00、Slack profile email を含む場合は 0.98。
 */
export function emailMatchConfidence(a: ChannelType, b: ChannelType): number {
  const isMicrosoft = (c: ChannelType) => c === "outlook" || c === "teams";
  return isMicrosoft(a) && isMicrosoft(b) ? 1.0 : 0.98;
}

export type EmailMatch = {
  identityId: string;
  personId: string;
  channelType: ChannelType;
};

export type PersonResolutionDecision =
  | { action: "link"; personId: string; confidence: number }
  | { action: "create_person" }
  | { action: "candidates_only"; matches: EmailMatch[] }
  | { action: "none" };

/**
 * Person 解決の判断 (issues/05 §6, §8, §10, §11, §14)。
 *
 * - email が verified Identity と一致 → 自動マージ可（1 Person に限る）
 * - 複数 Person に一致 → 候補化のみ (§11.3)
 * - LINE → Person 自動作成・自動マージしない (§14)
 * - email または安定した externalUserId があれば新規 Person 作成 (§10.1)
 */
export function decidePersonResolution(actor: ActorCandidate, emailMatches: EmailMatch[]): PersonResolutionDecision {
  const distinctPersons = [...new Set(emailMatches.map((m) => m.personId))];

  if (distinctPersons.length === 1) {
    const confidence = Math.min(
      ...emailMatches.map((m) => emailMatchConfidence(actor.channelType, m.channelType)),
    );
    return { action: "link", personId: distinctPersons[0], confidence };
  }

  if (distinctPersons.length > 1) {
    return { action: "candidates_only", matches: emailMatches };
  }

  // 一致なし
  if (actor.channelType === "line") {
    // LINE は displayName しか根拠がないため Person を自動作成しない (§14)
    return { action: "none" };
  }
  if (actor.email || actor.externalUserId) {
    return { action: "create_person" };
  }
  return { action: "none" };
}

/**
 * 新規 Person の displayName 優先順位 (issues/05 §10.2)。
 */
export function personDisplayNameFor(actor: ActorCandidate): string {
  return actor.displayName || actor.email || actor.username || actor.externalUserId || "unknown";
}

// displayName 完全一致候補のスコア (issues/05 §7)
export const DISPLAY_NAME_MATCH_SCORE = 0.75;
