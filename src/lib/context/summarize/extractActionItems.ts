import { createActionItem } from "../../db/actionItems";
import { findPersonByDisplayName } from "../../db/persons";
import { getTopicById } from "../../db/topics";
import { getUnifiedMessageById } from "../../db/unifiedMessages";
import { callLlm, isLlmEnabled, loadPrompt, parseLlmJson } from "../llm";
import type { ExtractActionItemsPayload } from "../types";

export const ACTION_ITEMS_EXTRACTOR_VERSION = "action-items-v1";

const MIN_ACTION_ITEM_CONFIDENCE = 0.6;
// assignee を採用する閾値 (issues/06 §13.1: confidence が低い場合は null)
const MIN_ASSIGNEE_CONFIDENCE = 0.75;

export type ExtractedActionItem = {
  title: string;
  detail?: string | null;
  assigneeName?: string | null;
  dueDate?: string | null;
  confidence: number;
};

/** LLM 出力を検証する。actionItems が配列でなければ throw。 */
export function validateActionItemsOutput(raw: string): ExtractedActionItem[] {
  const obj = parseLlmJson(raw) as Record<string, unknown>;
  if (!Array.isArray(obj.actionItems)) throw new Error("llm actionItems output missing actionItems array");
  return obj.actionItems
    .filter((a): a is Record<string, unknown> => a != null && typeof a === "object")
    .filter((a) => typeof a.title === "string" && (a.title as string).trim().length > 0)
    .map((a) => ({
      title: a.title as string,
      detail: typeof a.detail === "string" ? a.detail : null,
      assigneeName: typeof a.assigneeName === "string" ? a.assigneeName : null,
      dueDate: typeof a.dueDate === "string" ? a.dueDate : null,
      confidence: typeof a.confidence === "number" ? a.confidence : 0,
    }));
}

/**
 * extract_action_items job handler (issues/06 §13)。
 * 実行すべき作業を ActionItem として保存する。
 * 担当者は persons の displayName 一致で解決し、特定できなければ null (issues/06 §13.1)。
 */
export async function handleExtractActionItems(payload: ExtractActionItemsPayload): Promise<void> {
  if (!isLlmEnabled()) return;

  const message = await getUnifiedMessageById(payload.messageId);
  if (!message) throw new Error(`unified message not found: ${payload.messageId}`);

  const topic = payload.topicId ? await getTopicById(payload.topicId) : undefined;
  if (!topic) return; // projectId が特定できないものは保存しない

  const raw = await callLlm({
    system: loadPrompt("extract-action-items.v1.md"),
    user: JSON.stringify(
      {
        topic: { title: topic.title, description: topic.description },
        message: { id: message.id, subject: message.subject, text: message.text, sentAt: message.sentAt },
      },
      null,
      2,
    ),
  });

  const extracted = validateActionItemsOutput(raw);

  for (const item of extracted) {
    if (item.confidence < MIN_ACTION_ITEM_CONFIDENCE) continue;

    let assigneePersonId: string | null = null;
    if (item.assigneeName && item.confidence >= MIN_ASSIGNEE_CONFIDENCE) {
      const person = await findPersonByDisplayName(item.assigneeName);
      assigneePersonId = person?.id ?? null;
    }

    await createActionItem({
      projectId: topic.projectId,
      topicId: topic.id,
      title: item.title,
      detail: item.detail,
      assigneePersonId,
      requesterPersonId: message.authorPersonId,
      dueDate: item.dueDate,
      sourceMessageIds: [message.id],
      confidence: item.confidence,
    });
  }
}
