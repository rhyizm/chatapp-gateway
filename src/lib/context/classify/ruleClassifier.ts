import type { ProjectRoutingRuleRecord } from "../../db/projectRoutingRules";
import type { ChannelType } from "../types";

export const RULE_CLASSIFIER_VERSION = "rule-v1";

/** ルール評価に使う message 側の特徴量 (issues/06 §3)。 */
export type RuleEvaluationContext = {
  channelType: ChannelType;
  conversationId: string;
  conversationExternalId?: string | null;
  subject?: string | null;
  text: string;
  authorPersonId?: string | null;
  authorEmail?: string | null;
  /** Outlook の宛先アドレス（他チャネルは空配列） */
  toRecipients?: string[];
};

export type RuleMatchResult = {
  rule: ProjectRoutingRuleRecord;
  projectId: string;
  topicId: string | null;
  confidence: number;
};

function parseKeywords(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * 1 ルールを評価する。設定されている条件すべてに一致した場合のみ true（AND 条件）。
 * 条件が 1 つも設定されていないルールは誤爆防止のため false とする。
 */
export function ruleMatches(rule: ProjectRoutingRuleRecord, ctx: RuleEvaluationContext): boolean {
  let hasCondition = false;

  if (rule.channelType != null) {
    hasCondition = true;
    if (rule.channelType !== ctx.channelType) return false;
  }
  if (rule.conversationId != null) {
    hasCondition = true;
    if (rule.conversationId !== ctx.conversationId) return false;
  }
  if (rule.conversationExternalId != null) {
    hasCondition = true;
    if (rule.conversationExternalId !== ctx.conversationExternalId) return false;
  }
  if (rule.emailTo != null) {
    hasCondition = true;
    const target = rule.emailTo.toLowerCase();
    if (!(ctx.toRecipients ?? []).some((addr) => addr.toLowerCase() === target)) return false;
  }
  if (rule.emailFromDomain != null) {
    hasCondition = true;
    const domain = ctx.authorEmail?.split("@")[1]?.toLowerCase();
    if (domain !== rule.emailFromDomain.toLowerCase()) return false;
  }
  if (rule.subjectIncludes != null) {
    hasCondition = true;
    if (!ctx.subject || !ctx.subject.toLowerCase().includes(rule.subjectIncludes.toLowerCase())) return false;
  }
  const keywords = parseKeywords(rule.keywordIncludesJson);
  if (keywords.length > 0) {
    hasCondition = true;
    const haystack = `${ctx.subject ?? ""}\n${ctx.text}`.toLowerCase();
    if (!keywords.some((kw) => haystack.includes(kw.toLowerCase()))) return false;
  }
  if (rule.authorPersonId != null) {
    hasCondition = true;
    if (rule.authorPersonId !== ctx.authorPersonId) return false;
  }

  return hasCondition;
}

/** 全ルールを評価し、最も confidence の高い一致を返す (issues/06 §6)。 */
export function classifyByRules(
  rules: ProjectRoutingRuleRecord[],
  ctx: RuleEvaluationContext,
): RuleMatchResult | null {
  let best: RuleMatchResult | null = null;
  for (const rule of rules) {
    if (!ruleMatches(rule, ctx)) continue;
    if (!best || rule.confidence > best.confidence) {
      best = { rule, projectId: rule.projectId, topicId: rule.topicId, confidence: rule.confidence };
    }
  }
  return best;
}
