// Cross-Channel Context Layer 共通型定義 (issues/02, 03 準拠)

export const channelTypes = ["outlook", "teams", "slack", "line"] as const;
export type ChannelType = (typeof channelTypes)[number];

export const conversationLevels = ["space", "thread"] as const;
export type ConversationLevel = (typeof conversationLevels)[number];

export const conversationTypes = [
  "outlook_thread",
  "teams_channel",
  "teams_post_thread",
  "slack_channel",
  "slack_thread",
  "line_room",
  "line_group",
  "line_user_chat",
] as const;
export type ConversationType = (typeof conversationTypes)[number];

export const classificationSources = ["rule", "embedding", "llm", "human"] as const;
export type ClassificationSource = (typeof classificationSources)[number];

export const topicStatuses = ["open", "in_progress", "blocked", "resolved", "archived"] as const;
export type TopicStatus = (typeof topicStatuses)[number];

export const identitySources = ["system", "rule", "llm", "human"] as const;
export type IdentitySource = (typeof identitySources)[number];

export const normalizationStatuses = ["pending", "normalized", "failed"] as const;
export type NormalizationStatus = (typeof normalizationStatuses)[number];

export const contextJobTypes = [
  "normalize_message",
  "resolve_identity",
  "classify_message",
  "update_topic_summary",
  "extract_decisions",
  "extract_action_items",
] as const;
export type ContextJobType = (typeof contextJobTypes)[number];

export const contextJobStatuses = ["pending", "processing", "completed", "failed"] as const;
export type ContextJobStatus = (typeof contextJobStatuses)[number];

// --- Job payloads -------------------------------------------------------

export type NormalizeMessagePayload = {
  channelType: ChannelType;
  rawSourceTable: string;
  rawSourceId: string;
};

export type ResolveIdentityPayload = {
  messageId: string;
};

export type ClassifyMessagePayload = {
  messageId: string;
};

export type UpdateTopicSummaryPayload = {
  topicId: string;
  messageId: string;
};

export type ExtractDecisionsPayload = {
  messageId: string;
  topicId?: string | null;
};

export type ExtractActionItemsPayload = {
  messageId: string;
  topicId?: string | null;
};

export type ContextJobPayloadMap = {
  normalize_message: NormalizeMessagePayload;
  resolve_identity: ResolveIdentityPayload;
  classify_message: ClassifyMessagePayload;
  update_topic_summary: UpdateTopicSummaryPayload;
  extract_decisions: ExtractDecisionsPayload;
  extract_action_items: ExtractActionItemsPayload;
};

// --- Normalization interfaces (issues/04 §3, §13) ------------------------

export type NormalizeMessageInput = NormalizeMessagePayload;

export type NormalizeMessageOutput = {
  conversationId: string;
  messageId: string;
  attachmentIds: string[];
  status: "normalized" | "failed";
  error?: string;
};

export type ActorCandidate = {
  channelType: ChannelType;
  externalUserId?: string | null;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  email?: string | null;
  displayName?: string | null;
  username?: string | null;
};

// --- Stable keys (issues/04 §10) -----------------------------------------

const NIL = "-";

export function buildConversationStableKey(params: {
  channelType: ChannelType;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  externalId: string;
}): string {
  return [
    params.channelType,
    params.externalWorkspaceId ?? NIL,
    params.externalTenantId ?? NIL,
    params.externalId,
  ].join(":");
}

export function buildMessageStableKey(params: {
  channelType: ChannelType;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  externalMessageId: string;
}): string {
  return [
    params.channelType,
    params.externalWorkspaceId ?? NIL,
    params.externalTenantId ?? NIL,
    params.externalMessageId,
  ].join(":");
}
