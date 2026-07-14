import { eq } from "drizzle-orm";
import getDb from "../../db/client";
import { outlookMessages } from "../../db/schema";
import { enqueueContextJob } from "../../db/contextJobs";
import { getIdentityById } from "../../db/identities";
import { getActiveClassification, saveClassification } from "../../db/messageClassifications";
import { listActiveContextProjects } from "../../db/projects";
import { listEnabledRoutingRules } from "../../db/projectRoutingRules";
import { createTopic, findTopicByTitle, listCandidateTopics } from "../../db/topics";
import { listAttachmentsByMessageId } from "../../db/unifiedAttachments";
import { getUnifiedConversationById } from "../../db/unifiedConversations";
import { getUnifiedMessageById, type UnifiedMessageRecord } from "../../db/unifiedMessages";
import type { ClassifyMessagePayload } from "../types";
import {
  callLlmClassifier,
  LLM_CLASSIFIER_VERSION,
  type LlmClassificationInput,
  type LlmClassificationOutput,
} from "./llmClassifier";
import { classifyByRules, RULE_CLASSIFIER_VERSION, type RuleEvaluationContext } from "./ruleClassifier";

// Topic 自動作成の閾値 (issues/06 §9.1)
const TOPIC_AUTO_CREATE_MIN_CONFIDENCE = 0.85;
const TOPIC_TITLE_MIN_LENGTH = 3;
// unknown の閾値 (issues/06 §8.3)
const UNKNOWN_CONFIDENCE_THRESHOLD = 0.6;

/**
 * classify_message job handler (issues/06 §3)。
 * Rule Classifier → (unknown の場合) LLM Classifier → MessageClassification 保存 →
 * topic が決まれば update_topic_summary を enqueue する。
 */
export async function handleClassifyMessage(payload: ClassifyMessagePayload): Promise<void> {
  const message = await getUnifiedMessageById(payload.messageId);
  if (!message) throw new Error(`unified message not found: ${payload.messageId}`);

  // 分類対象条件 (issues/06 §4)
  if (message.normalizationStatus !== "normalized") return;

  // human 分類は最優先。上書きせず終了 (issues/06 §10)
  const active = await getActiveClassification(message.id);
  if (active?.source === "human") return;

  const attachmentTexts = (await listAttachmentsByMessageId(message.id))
    .map((a) => a.extractedText)
    .filter((t): t is string => !!t);
  const effectiveText = message.text || attachmentTexts.join("\n");
  if (!effectiveText) return; // text も OCR text も無いものは対象外

  const ctx = await buildRuleContext(message);

  // 1. Rule Classifier (issues/06 §6)
  const rules = await listEnabledRoutingRules();
  const ruleMatch = classifyByRules(rules, ctx);
  if (ruleMatch) {
    await persistClassification(message.id, {
      projectId: ruleMatch.projectId,
      topicId: ruleMatch.topicId,
      confidence: ruleMatch.confidence,
      source: "rule",
      classifierVersion: RULE_CLASSIFIER_VERSION,
      reason: `matched routing rule ${ruleMatch.rule.id}`,
    });
    return;
  }

  // 2. LLM Classifier (issues/06 §8)。無効時は unknown で確定
  if (process.env.CONTEXT_LLM_ENABLED !== "true") {
    await persistClassification(message.id, {
      projectId: null,
      topicId: null,
      confidence: 0,
      source: "rule",
      classifierVersion: RULE_CLASSIFIER_VERSION,
      reason: "no rule matched (llm disabled)",
    });
    return;
  }

  const projects = await listActiveContextProjects(5);
  if (projects.length === 0) {
    await persistClassification(message.id, {
      projectId: null,
      topicId: null,
      confidence: 0,
      source: "llm",
      classifierVersion: LLM_CLASSIFIER_VERSION,
      reason: "no candidate projects",
    });
    return;
  }
  const topics = await listCandidateTopics(projects.map((p) => p.id), 10);

  const input: LlmClassificationInput = {
    message: {
      id: message.id,
      channelType: message.channelType,
      conversationTitle: ctx.conversationTitle,
      subject: message.subject,
      text: effectiveText,
      sentAt: message.sentAt,
      author: message.authorPersonId ? { personId: message.authorPersonId } : undefined,
    },
    candidates: {
      projects,
      topics: topics.map((t) => ({
        id: t.id,
        projectId: t.projectId,
        title: t.title,
        summary: t.description,
        status: t.status,
      })),
      similarMessages: [], // embedding 検索は Phase 8 (issues/07 §2)
    },
  };

  const output = await callLlmClassifier(input);
  await applyLlmOutput(message.id, output);
}

async function buildRuleContext(
  message: UnifiedMessageRecord,
): Promise<RuleEvaluationContext & { conversationTitle: string | null }> {
  const conversation = await getUnifiedConversationById(message.conversationId);
  const identity = message.authorIdentityId ? await getIdentityById(message.authorIdentityId) : undefined;

  let toRecipients: string[] = [];
  if (message.channelType === "outlook") {
    const db = await getDb();
    const [raw] = await db
      .select({ toRecipients: outlookMessages.toRecipients })
      .from(outlookMessages)
      .where(eq(outlookMessages.id, message.rawSourceId))
      .limit(1);
    if (raw) toRecipients = extractEmailAddresses(raw.toRecipients);
  }

  return {
    channelType: message.channelType,
    conversationId: message.conversationId,
    conversationExternalId: conversation?.externalId,
    conversationTitle: conversation?.title ?? null,
    subject: message.subject,
    text: message.text,
    authorPersonId: message.authorPersonId,
    authorEmail: identity?.email ?? null,
    toRecipients,
  };
}

/** Graph の toRecipients JSON からアドレスを抽出する（形式差異に耐える）。 */
export function extractEmailAddresses(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const emailAddress = (item as { emailAddress?: { address?: string } }).emailAddress;
          if (emailAddress?.address) return emailAddress.address;
          const address = (item as { address?: string }).address;
          if (address) return address;
        }
        return null;
      })
      .filter((v): v is string => !!v);
  } catch {
    return [];
  }
}

async function applyLlmOutput(messageId: string, output: LlmClassificationOutput): Promise<void> {
  // unknown 基準 (issues/06 §8.3)
  if (output.decision === "unknown" || output.confidence < UNKNOWN_CONFIDENCE_THRESHOLD || !output.projectId) {
    await persistClassification(messageId, {
      projectId: null,
      topicId: null,
      confidence: output.confidence,
      source: "llm",
      classifierVersion: LLM_CLASSIFIER_VERSION,
      reason: output.reason || "unknown",
      evidenceMessageIds: output.evidenceMessageIds,
    });
    return;
  }

  let topicId = output.topicId;

  if (output.decision === "new_topic") {
    topicId = await maybeCreateTopic(output);
  }

  await persistClassification(messageId, {
    projectId: output.projectId,
    topicId,
    confidence: output.confidence,
    source: "llm",
    classifierVersion: LLM_CLASSIFIER_VERSION,
    reason: output.reason,
    evidenceMessageIds: output.evidenceMessageIds,
  });
}

/** Topic 自動作成 (issues/06 §9)。条件を満たさない場合は null（候補止まり）。 */
async function maybeCreateTopic(output: LlmClassificationOutput): Promise<string | null> {
  if (!output.projectId) return null;
  const title = output.proposedTopicTitle?.trim();
  if (!title || title.length < TOPIC_TITLE_MIN_LENGTH) return null;
  if (output.confidence < TOPIC_AUTO_CREATE_MIN_CONFIDENCE) return null;

  // 同名 Topic があれば新規作成せず既存を使う
  const existing = await findTopicByTitle(output.projectId, title);
  if (existing) return existing.id;

  return createTopic({ projectId: output.projectId, title });
}

async function persistClassification(
  messageId: string,
  input: {
    projectId: string | null;
    topicId: string | null;
    confidence: number;
    source: "rule" | "llm";
    classifierVersion: string;
    reason: string;
    evidenceMessageIds?: string[];
  },
): Promise<void> {
  const saved = await saveClassification({ messageId, ...input });
  if (saved && input.topicId) {
    await enqueueContextJob(
      "update_topic_summary",
      { topicId: input.topicId, messageId },
      `${input.topicId}:${messageId}`,
    );
  }
}
