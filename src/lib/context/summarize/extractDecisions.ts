import { createDecision } from "../../db/decisions";
import { getTopicById } from "../../db/topics";
import { getUnifiedMessageById } from "../../db/unifiedMessages";
import { callLlm, isLlmEnabled, loadPrompt, parseLlmJson } from "../llm";
import type { ExtractDecisionsPayload } from "../types";

export const DECISIONS_EXTRACTOR_VERSION = "decisions-v1";

// 明確な合意のみ保存する閾値 (issues/06 §12)
const MIN_DECISION_CONFIDENCE = 0.7;

export type ExtractedDecision = {
  title: string;
  detail?: string | null;
  confidence: number;
};

/** LLM 出力を検証する。decisions が配列でなければ throw。 */
export function validateDecisionsOutput(raw: string): ExtractedDecision[] {
  const obj = parseLlmJson(raw) as Record<string, unknown>;
  if (!Array.isArray(obj.decisions)) throw new Error("llm decisions output missing decisions array");
  return obj.decisions
    .filter((d): d is Record<string, unknown> => d != null && typeof d === "object")
    .filter((d) => typeof d.title === "string" && (d.title as string).trim().length > 0)
    .map((d) => ({
      title: d.title as string,
      detail: typeof d.detail === "string" ? d.detail : null,
      confidence: typeof d.confidence === "number" ? d.confidence : 0,
    }));
}

/**
 * extract_decisions job handler (issues/06 §12)。
 * 明確に合意・採用・確定した内容のみを Decision として保存する。
 */
export async function handleExtractDecisions(payload: ExtractDecisionsPayload): Promise<void> {
  if (!isLlmEnabled()) return;

  const message = await getUnifiedMessageById(payload.messageId);
  if (!message) throw new Error(`unified message not found: ${payload.messageId}`);

  const topic = payload.topicId ? await getTopicById(payload.topicId) : undefined;
  if (!topic) return; // project が特定できない decision は保存しない (issues/03 §15: projectId 必須)

  const raw = await callLlm({
    system: loadPrompt("extract-decisions.v1.md"),
    user: JSON.stringify(
      {
        topic: { title: topic.title, description: topic.description },
        message: { id: message.id, subject: message.subject, text: message.text, sentAt: message.sentAt },
      },
      null,
      2,
    ),
  });

  const extracted = validateDecisionsOutput(raw);

  for (const decision of extracted) {
    if (decision.confidence < MIN_DECISION_CONFIDENCE) continue;
    await createDecision({
      projectId: topic.projectId,
      topicId: topic.id,
      title: decision.title,
      detail: decision.detail,
      decidedAt: message.sentAt,
      decidedByPersonId: message.authorPersonId,
      sourceMessageIds: [message.id],
      confidence: decision.confidence,
    });
  }
}
