import { enqueueContextJob } from "../../db/contextJobs";
import { listActiveMessagesForTopic } from "../../db/messageClassifications";
import { getTopicById } from "../../db/topics";
import {
  getLatestTopicSummary,
  insertTopicSummaryRevision,
  parseTopicSummary,
  type TopicSummaryContent,
} from "../../db/topicSummaries";
import { getUnifiedMessageById, type UnifiedMessageRecord } from "../../db/unifiedMessages";
import { callLlm, isLlmEnabled, loadPrompt, parseLlmJson } from "../llm";
import type { UpdateTopicSummaryPayload } from "../types";

export const SUMMARY_VERSION = "summary-v1";

// --- LLM 入出力 (issues/06 §11) ---------------------------------------------

type SummaryLlmInput = {
  topic: { id: string; title: string; description?: string | null; status: string };
  previousSummary: Omit<TopicSummaryContent, "sourceMessageIds"> | null;
  newMessages: Array<{
    id: string;
    channelType: string;
    subject?: string | null;
    text: string;
    sentAt: string;
    authorPersonId?: string | null;
  }>;
};

type SummaryLlmOutput = Omit<TopicSummaryContent, "sourceMessageIds">;

/** LLM 出力を検証する。summary 必須、配列は string[] に矯正。 */
export function validateSummaryOutput(raw: string): SummaryLlmOutput {
  const obj = parseLlmJson(raw) as Record<string, unknown>;
  if (typeof obj.summary !== "string" || obj.summary.length === 0) {
    throw new Error("llm summary output missing summary");
  }
  const arr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    summary: obj.summary,
    currentStatus: typeof obj.currentStatus === "string" ? obj.currentStatus : null,
    latestProgress: arr(obj.latestProgress),
    openQuestions: arr(obj.openQuestions),
    decisions: arr(obj.decisions),
    actionItems: arr(obj.actionItems),
    risks: arr(obj.risks),
  };
}

async function runSummaryLlm(input: SummaryLlmInput): Promise<SummaryLlmOutput> {
  const raw = await callLlm({
    system: loadPrompt("update-topic-summary.v1.md"),
    user: JSON.stringify(input, null, 2),
  });
  return validateSummaryOutput(raw);
}

function toLlmMessage(m: UnifiedMessageRecord) {
  return {
    id: m.id,
    channelType: m.channelType,
    subject: m.subject,
    text: m.text,
    sentAt: m.sentAt,
    authorPersonId: m.authorPersonId,
  };
}

// --- Job handler --------------------------------------------------------------

/**
 * update_topic_summary job handler (issues/06 §11)。
 * 前回 summary + 新規 message のみを LLM に渡して差分更新する。
 * 失敗時は throw して retry。前回版はそのまま残る (issues/01 §8)。
 */
export async function handleUpdateTopicSummary(payload: UpdateTopicSummaryPayload): Promise<void> {
  if (!isLlmEnabled()) return; // LLM なしでは要約しない (issues/01 §10)

  const topic = await getTopicById(payload.topicId);
  if (!topic) throw new Error(`topic not found: ${payload.topicId}`);
  const message = await getUnifiedMessageById(payload.messageId);
  if (!message) throw new Error(`unified message not found: ${payload.messageId}`);

  const latest = await getLatestTopicSummary(topic.id);
  const previous = latest ? parseTopicSummary(latest) : null;

  // 既に取り込み済みの message なら何もしない（冪等性）
  if (previous?.sourceMessageIds.includes(message.id)) return;

  const output = await runSummaryLlm({
    topic: { id: topic.id, title: topic.title, description: topic.description, status: topic.status },
    previousSummary: previous
      ? {
          summary: previous.summary,
          currentStatus: previous.currentStatus,
          latestProgress: previous.latestProgress,
          openQuestions: previous.openQuestions,
          decisions: previous.decisions,
          actionItems: previous.actionItems,
          risks: previous.risks,
        }
      : null,
    newMessages: [toLlmMessage(message)],
  });

  await insertTopicSummaryRevision(
    topic.id,
    { ...output, sourceMessageIds: [...(previous?.sourceMessageIds ?? []), message.id] },
    SUMMARY_VERSION,
  );

  // 要約更新後に Decision / ActionItem 抽出を enqueue (issues/01 §6)
  await enqueueContextJob(
    "extract_decisions",
    { messageId: message.id, topicId: topic.id },
    `${message.id}:decisions-v1`,
  );
  await enqueueContextJob(
    "extract_action_items",
    { messageId: message.id, topicId: topic.id },
    `${message.id}:action-items-v1`,
  );
}

/**
 * full rebuild (issues/06 §17.2)。
 * topic の active 分類 message を全件取得し、要約をゼロから再構築する。
 */
export async function rebuildTopicSummary(topicId: string): Promise<string | null> {
  if (!isLlmEnabled()) return null;

  const topic = await getTopicById(topicId);
  if (!topic) throw new Error(`topic not found: ${topicId}`);

  const messages = await listActiveMessagesForTopic(topicId);
  if (messages.length === 0) return null;

  const output = await runSummaryLlm({
    topic: { id: topic.id, title: topic.title, description: topic.description, status: topic.status },
    previousSummary: null,
    newMessages: messages.map(toLlmMessage),
  });

  return insertTopicSummaryRevision(
    topicId,
    { ...output, sourceMessageIds: messages.map((m) => m.id) },
    SUMMARY_VERSION,
  );
}
