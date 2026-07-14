import { listActionItemsByProject, type ActionItemRecord } from "../../db/actionItems";
import { listDecisionsByProject, type DecisionRecord } from "../../db/decisions";
import {
  findProjectForConversation,
  getActiveClassification,
  listParticipantsForTopic,
  listRecentMessagesForTopic,
  type TopicParticipant,
  type TopicRecentMessage,
} from "../../db/messageClassifications";
import { getProjectById } from "../../db/projects";
import {
  getTopicById,
  listRecentTopicsByProject,
  searchTopicsByTitleLike,
  type TopicRecord,
} from "../../db/topics";
import { getLatestTopicSummary, parseTopicSummary, type TopicSummaryContent } from "../../db/topicSummaries";

// --- 型 (issues/06 §14, §15) --------------------------------------------------

export type ContextRetrievalInput = {
  query?: string;
  projectId?: string;
  topicId?: string;
  conversationId?: string;
  messageId?: string;
  maxTopics?: number;
  maxRecentMessagesPerTopic?: number;
};

export type AiTopicContext = {
  topic: {
    id: string;
    title: string;
    status: string;
  };
  summary: (TopicSummaryContent & { summaryVersion: string; validFrom: string }) | null;
  participants: TopicParticipant[];
  recentMessages: TopicRecentMessage[];
};

export type AiProjectContext = {
  project: {
    id: string;
    name: string;
    description?: string | null;
  };
  relevantTopics: AiTopicContext[];
  decisions: DecisionRecord[];
  actionItems: ActionItemRecord[];
};

const DEFAULT_MAX_TOPICS = 3;
const DEFAULT_MAX_RECENT_MESSAGES = 5;

/**
 * AI エージェントに渡す文脈を構築する (issues/06 §14, §15)。
 *
 * 取得順序 (§15.2):
 * 1. 明示 projectId / topicId
 * 2. messageId / conversationId から関連 classification
 * 3. query から Topic 検索（LIKE。embedding は Phase 8）
 * 対象 Project を特定できない場合は null を返す。
 */
export async function buildProjectContext(input: ContextRetrievalInput): Promise<AiProjectContext | null> {
  const maxTopics = input.maxTopics ?? DEFAULT_MAX_TOPICS;
  const maxMessages = input.maxRecentMessagesPerTopic ?? DEFAULT_MAX_RECENT_MESSAGES;

  const resolved = await resolveTarget(input, maxTopics);
  if (!resolved) return null;

  const project = await getProjectById(resolved.projectId);
  if (!project) return null;

  const relevantTopics: AiTopicContext[] = [];
  for (const topic of resolved.topics) {
    const latestSummary = await getLatestTopicSummary(topic.id);
    relevantTopics.push({
      topic: { id: topic.id, title: topic.title, status: topic.status },
      summary: latestSummary
        ? {
            ...parseTopicSummary(latestSummary),
            summaryVersion: latestSummary.summaryVersion,
            validFrom: latestSummary.validFrom,
          }
        : null,
      participants: await listParticipantsForTopic(topic.id, resolved.projectId),
      recentMessages: await listRecentMessagesForTopic(topic.id, maxMessages),
    });
  }

  return {
    project: { id: project.id, name: project.name, description: project.description },
    relevantTopics,
    decisions: await listDecisionsByProject(resolved.projectId),
    actionItems: await listActionItemsByProject(resolved.projectId),
  };
}

type ResolvedTarget = { projectId: string; topics: TopicRecord[] };

async function resolveTarget(input: ContextRetrievalInput, maxTopics: number): Promise<ResolvedTarget | null> {
  // 1. 明示 topicId
  if (input.topicId) {
    const topic = await getTopicById(input.topicId);
    if (!topic) return null;
    return { projectId: topic.projectId, topics: [topic] };
  }

  // 1'. 明示 projectId
  if (input.projectId) {
    return { projectId: input.projectId, topics: await listRecentTopicsByProject(input.projectId, maxTopics) };
  }

  // 2. messageId → active classification
  if (input.messageId) {
    const classification = await getActiveClassification(input.messageId);
    if (classification?.topicId) {
      const topic = await getTopicById(classification.topicId);
      if (topic) return { projectId: topic.projectId, topics: [topic] };
    }
    if (classification?.projectId) {
      return {
        projectId: classification.projectId,
        topics: await listRecentTopicsByProject(classification.projectId, maxTopics),
      };
    }
    return null;
  }

  // 2'. conversationId → 最頻出 project
  if (input.conversationId) {
    const projectId = await findProjectForConversation(input.conversationId);
    if (!projectId) return null;
    return { projectId, topics: await listRecentTopicsByProject(projectId, maxTopics) };
  }

  // 3. query → Topic LIKE 検索
  if (input.query) {
    const matched = await searchTopicsByTitleLike(input.query, maxTopics);
    if (matched.length === 0) return null;
    // 最多一致の project を採用し、その project の topic に絞る
    const counts = new Map<string, number>();
    for (const t of matched) counts.set(t.projectId, (counts.get(t.projectId) ?? 0) + 1);
    const projectId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return { projectId, topics: matched.filter((t) => t.projectId === projectId) };
  }

  return null;
}
