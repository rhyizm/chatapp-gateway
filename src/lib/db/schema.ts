import { sqliteTable, text, primaryKey, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const tenants = sqliteTable("tenants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  root: text("root").notNull(),
  description: text("description"),
  // Cross-Channel Context Layer (issues/03 §10)
  aliasesJson: text("aliases_json").notNull().default("[]"),
  status: text("status", { enum: ["active", "paused", "completed", "archived"] })
    .notNull()
    .default("active"),
});

export const tenantProjects = sqliteTable(
  "tenant_projects",
  {
    tenantId: text("tenant_id").notNull().references(() => tenants.id),
    projectId: text("project_id").notNull().references(() => projects.id),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.tenantId, table.projectId] }),
  }),
);

// アプリのアカウント状態のみを持つ。人物プロフィールは persons / identities が担う
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  role: text("role", { enum: ["admin", "user"] }),
  tenantId: text("tenant_id").references(() => tenants.id),
  lineId: text("line_id").notNull().default(""),
  currentProjectId: text("current_project_id").references(() => projects.id),
  mode: text("mode"),
});

export const threads = sqliteTable("threads", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  history: text("history").notNull(),
  previousResponseId: text("previous_response_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull(),
});

export const userChatRollups = sqliteTable(
  "user_chat_rollups",
  {
    userId: text("user_id").notNull().references(() => users.id),
    periodType: text("period_type", { enum: ["day", "month"] }).notNull(),
    periodStart: text("period_start").notNull(),
    chatCount: integer("chat_count").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.periodType, table.periodStart] }),
  }),
);

export const lineMessages = sqliteTable(
  "line_messages",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id),
    lineUserId: text("line_user_id"),
    replyToken: text("reply_token"),
    messageType: text("message_type").notNull(),
    text: text("text").notNull().default(""),
    sourceType: text("source_type", { enum: ["user", "group", "room"] }),
    sourceId: text("source_id"),
    timestamp: integer("timestamp"),
    rawEvent: text("raw_event"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    lineUserIdIdx: index("line_messages_line_user_id_idx").on(table.lineUserId),
    createdAtIdx: index("line_messages_created_at_idx").on(table.createdAt),
  }),
);

export const outlookMessages = sqliteTable(
  "outlook_messages",
  {
    id: text("id").primaryKey(),
    subject: text("subject").notNull(),
    receivedDateTime: text("received_date_time").notNull(),
    conversationId: text("conversation_id").notNull(),
    fromAddress: text("from_address").notNull(),
    fromName: text("from_name").notNull(),
    toRecipients: text("to_recipients").notNull(),
    ccRecipients: text("cc_recipients").notNull(),
    bccRecipients: text("bcc_recipients").notNull(),
    replyTo: text("reply_to").notNull(),
    bodyContentType: text("body_content_type").notNull(),
    bodyContent: text("body_content").notNull(),
    hasAttachments: integer("has_attachments", { mode: "boolean" }).notNull(),
    importance: text("importance", { enum: ["low", "normal", "high"] }).notNull(),
    isRead: integer("is_read", { mode: "boolean" }).notNull(),
    internetMessageId: text("internet_message_id").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    conversationIdIdx: index("outlook_messages_conversation_id_idx").on(table.conversationId),
  }),
);

export const outlookAttachments = sqliteTable("outlook_attachments", {
  id: text("id").primaryKey(),
  messageId: text("message_id").notNull().references(() => outlookMessages.id),
  name: text("name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  isInline: integer("is_inline", { mode: "boolean" }).notNull(),
  filePath: text("file_path"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const outlookSubscriptions = sqliteTable(
  "outlook_subscriptions",
  {
    subscriptionId: text("subscription_id").primaryKey(),
    userId: text("user_id").notNull(),
    resource: text("resource").notNull(),
    clientState: text("client_state").notNull(),
    expirationDateTime: text("expiration_date_time").notNull(),
    notificationUrl: text("notification_url").notNull(),
    status: text("status", { enum: ["active", "expired", "failed"] }).notNull().default("active"),
    lastRenewedAt: text("last_renewed_at"),
    lastError: text("last_error"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    userResourceUniq: uniqueIndex("outlook_subs_user_resource_uniq").on(table.userId, table.resource),
    expirationIdx: index("outlook_subs_exp_idx").on(table.expirationDateTime),
  }),
);

export const slackMessages = sqliteTable(
  "slack_messages",
  {
    id: text("id").primaryKey(), // 外側の event_id（グローバル一意）
    teamId: text("team_id").notNull(),
    channelId: text("channel_id").notNull(),
    channelType: text("channel_type").notNull(),
    userId: text("user_id").notNull(),
    text: text("text").notNull().default(""),
    ts: text("ts").notNull(),
    eventTs: text("event_ts").notNull(),
    clientMsgId: text("client_msg_id"),
    subtype: text("subtype"),
    threadTs: text("thread_ts"),
    parentUserId: text("parent_user_id"),
    blocks: text("blocks"),
    hasFiles: integer("has_files", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    channelIdTsIdx: index("slack_messages_channel_id_ts_idx").on(table.channelId, table.ts),
    threadTsIdx: index("slack_messages_thread_ts_idx").on(table.threadTs),
  }),
);

export const slackCodexThreads = sqliteTable(
  "slack_codex_threads",
  {
    channelId: text("channel_id").notNull(),
    slackThreadTs: text("slack_thread_ts").notNull(),
    codexThreadId: text("codex_thread_id").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.channelId, table.slackThreadTs] }),
  }),
);

export const slackAttachments = sqliteTable("slack_attachments", {
  id: text("id").primaryKey(), // Slack file ID
  messageId: text("message_id").notNull().references(() => slackMessages.id),
  name: text("name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  urlPrivate: text("url_private").notNull(),
  permalink: text("permalink"),
  filePath: text("file_path"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const teamsMessages = sqliteTable(
  "teams_messages",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id"),
    teamId: text("team_id"),
    channelId: text("channel_id"),
    conversationId: text("conversation_id").notNull(),
    messageId: text("message_id").notNull(),
    rootMessageId: text("root_message_id").notNull(),
    replyToId: text("reply_to_id"),
    fromUserId: text("from_user_id"),
    fromName: text("from_name"),
    recipientId: text("recipient_id"),
    recipientName: text("recipient_name"),
    text: text("text").notNull().default(""),
    textFormat: text("text_format"),
    locale: text("locale"),
    serviceUrl: text("service_url"),
    channelData: text("channel_data"),
    entities: text("entities"),
    hasAttachments: integer("has_attachments", { mode: "boolean" }).notNull().default(false),
    createdDateTime: text("created_date_time"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    channelRootIdx: index("teams_messages_channel_root_idx").on(table.channelId, table.rootMessageId),
    channelCreatedIdx: index("teams_messages_channel_created_idx").on(table.channelId, table.createdDateTime),
    conversationIdx: index("teams_messages_conversation_idx").on(table.conversationId),
  }),
);

export const teamsAttachments = sqliteTable("teams_attachments", {
  id: text("id").primaryKey(),
  messageId: text("message_id").notNull().references(() => teamsMessages.id),
  name: text("name").notNull(),
  contentType: text("content_type").notNull(),
  contentUrl: text("content_url"),
  thumbnailUrl: text("thumbnail_url"),
  filePath: text("file_path"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const ocrResults = sqliteTable(
  "ocr_results",
  {
    id: text("id").primaryKey(),
    sourceType: text("source_type", { enum: ["outlook", "slack", "teams"] }).notNull(),
    attachmentId: text("attachment_id").notNull(),
    filePath: text("file_path"),
    presetId: text("preset_id").notNull(),
    status: text("status", { enum: ["pending", "processing", "completed", "failed"] }).notNull().default("pending"),
    jobId: text("job_id"),
    result: text("result"),
    documentType: text("document_type", { enum: ["invoice", "receipt", "other"] }),
    summary: text("summary"),
    errorMessage: text("error_message"),
    retryCount: integer("retry_count").notNull().default(0),
    requestedAt: text("requested_at"),
    completedAt: text("completed_at"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    sourceAttachmentUniq: uniqueIndex("ocr_results_source_attachment_uniq").on(table.sourceType, table.attachmentId),
    statusIdx: index("ocr_results_status_idx").on(table.status),
  }),
);

export const teamsConversationRefs = sqliteTable(
  "teams_conversation_refs",
  {
    conversationId: text("conversation_id").primaryKey(),
    tenantId: text("tenant_id"),
    teamId: text("team_id"),
    channelId: text("channel_id"),
    serviceUrl: text("service_url").notNull(),
    botId: text("bot_id"),
    botName: text("bot_name"),
    reference: text("reference").notNull(),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    channelIdx: index("teams_conversation_refs_channel_idx").on(table.channelId),
  }),
);

// ---------------------------------------------------------------------------
// Cross-Channel Context Layer (issues/03)
// ---------------------------------------------------------------------------

export const unifiedConversations = sqliteTable(
  "unified_conversations",
  {
    id: text("id").primaryKey(),
    channelType: text("channel_type", { enum: ["outlook", "teams", "slack", "line"] }).notNull(),
    conversationType: text("conversation_type").notNull(),
    level: text("level", { enum: ["space", "thread"] }).notNull(),
    externalId: text("external_id").notNull(),
    externalWorkspaceId: text("external_workspace_id"),
    externalTenantId: text("external_tenant_id"),
    parentConversationId: text("parent_conversation_id"),
    title: text("title"),
    description: text("description"),
    permalink: text("permalink"),
    stableKey: text("stable_key").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    stableKeyUniq: uniqueIndex("unified_conversations_stable_key_uniq").on(table.stableKey),
    channelTypeIdx: index("unified_conversations_channel_type_idx").on(table.channelType, table.conversationType),
    parentIdx: index("unified_conversations_parent_idx").on(table.parentConversationId),
  }),
);

export const unifiedMessages = sqliteTable(
  "unified_messages",
  {
    id: text("id").primaryKey(),
    channelType: text("channel_type", { enum: ["outlook", "teams", "slack", "line"] }).notNull(),
    conversationId: text("conversation_id").notNull().references(() => unifiedConversations.id),
    externalMessageId: text("external_message_id").notNull(),
    externalThreadId: text("external_thread_id"),
    parentMessageId: text("parent_message_id"),
    authorIdentityId: text("author_identity_id"),
    authorPersonId: text("author_person_id"),
    subject: text("subject"),
    text: text("text").notNull().default(""),
    html: text("html"),
    sentAt: text("sent_at").notNull(),
    receivedAt: text("received_at").notNull(),
    editedAt: text("edited_at"),
    deletedAt: text("deleted_at"),
    permalink: text("permalink"),
    rawSourceTable: text("raw_source_table").notNull(),
    rawSourceId: text("raw_source_id").notNull(),
    rawPayloadJson: text("raw_payload_json"),
    stableKey: text("stable_key").notNull(),
    normalizationStatus: text("normalization_status", { enum: ["pending", "normalized", "failed"] })
      .notNull()
      .default("pending"),
    normalizationError: text("normalization_error"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    stableKeyUniq: uniqueIndex("unified_messages_stable_key_uniq").on(table.stableKey),
    conversationSentIdx: index("unified_messages_conversation_sent_idx").on(table.conversationId, table.sentAt),
    authorPersonSentIdx: index("unified_messages_author_person_sent_idx").on(table.authorPersonId, table.sentAt),
    rawSourceIdx: index("unified_messages_raw_source_idx").on(table.rawSourceTable, table.rawSourceId),
    normalizationStatusIdx: index("unified_messages_normalization_status_idx").on(table.normalizationStatus),
  }),
);

export const unifiedAttachments = sqliteTable(
  "unified_attachments",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id").notNull().references(() => unifiedMessages.id),
    channelType: text("channel_type", { enum: ["outlook", "teams", "slack", "line"] }).notNull(),
    externalAttachmentId: text("external_attachment_id"),
    filename: text("filename"),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    storagePath: text("storage_path"),
    ocrResultId: text("ocr_result_id"),
    extractedText: text("extracted_text"),
    rawSourceTable: text("raw_source_table"),
    rawSourceId: text("raw_source_id"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    messageIdx: index("unified_attachments_message_idx").on(table.messageId),
    ocrResultIdx: index("unified_attachments_ocr_result_idx").on(table.ocrResultId),
    messageExternalUniq: uniqueIndex("unified_attachments_message_external_uniq").on(
      table.messageId,
      table.externalAttachmentId,
    ),
  }),
);

export const persons = sqliteTable(
  "persons",
  {
    id: text("id").primaryKey(),
    displayName: text("display_name").notNull(),
    canonicalEmail: text("canonical_email"),
    aliasesJson: text("aliases_json").notNull().default("[]"),
    organization: text("organization"),
    role: text("role"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    canonicalEmailIdx: index("persons_canonical_email_idx").on(table.canonicalEmail),
    displayNameIdx: index("persons_display_name_idx").on(table.displayName),
  }),
);

export const identities = sqliteTable(
  "identities",
  {
    id: text("id").primaryKey(),
    personId: text("person_id").references(() => persons.id),
    channelType: text("channel_type", { enum: ["outlook", "teams", "slack", "line"] }).notNull(),
    externalUserId: text("external_user_id"),
    externalWorkspaceId: text("external_workspace_id"),
    externalTenantId: text("external_tenant_id"),
    email: text("email"),
    displayName: text("display_name"),
    username: text("username"),
    stableKey: text("stable_key").notNull(),
    confidence: real("confidence").notNull().default(0),
    verified: integer("verified", { mode: "boolean" }).notNull().default(false),
    source: text("source", { enum: ["system", "rule", "llm", "human"] }).notNull().default("system"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    stableKeyUniq: uniqueIndex("identities_stable_key_uniq").on(table.stableKey),
    personIdx: index("identities_person_idx").on(table.personId),
    emailIdx: index("identities_email_idx").on(table.email),
    displayNameIdx: index("identities_display_name_idx").on(table.displayName),
  }),
);

export const identityMergeCandidates = sqliteTable(
  "identity_merge_candidates",
  {
    id: text("id").primaryKey(),
    identityAId: text("identity_a_id").notNull().references(() => identities.id),
    identityBId: text("identity_b_id").notNull().references(() => identities.id),
    suggestedPersonId: text("suggested_person_id").references(() => persons.id),
    score: real("score").notNull(),
    reason: text("reason").notNull(),
    evidenceJson: text("evidence_json"),
    status: text("status", { enum: ["pending", "approved", "rejected", "auto_merged"] })
      .notNull()
      .default("pending"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    reviewedAt: text("reviewed_at"),
    reviewedBy: text("reviewed_by"),
  },
  (table) => ({
    pairUniq: uniqueIndex("identity_merge_candidates_pair_uniq").on(table.identityAId, table.identityBId),
    statusIdx: index("identity_merge_candidates_status_idx").on(table.status),
  }),
);

export const projectMembers = sqliteTable(
  "project_members",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    personId: text("person_id").notNull().references(() => persons.id),
    role: text("role", {
      enum: ["owner", "developer", "designer", "reviewer", "client", "stakeholder", "unknown"],
    })
      .notNull()
      .default("unknown"),
    confidence: real("confidence").notNull().default(0),
    source: text("source", { enum: ["manual", "rule", "llm"] }).notNull().default("manual"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    projectPersonUniq: uniqueIndex("project_members_project_person_uniq").on(table.projectId, table.personId),
  }),
);

export const topics = sqliteTable(
  "topics",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    title: text("title").notNull(),
    description: text("description"),
    aliasesJson: text("aliases_json").notNull().default("[]"),
    status: text("status", { enum: ["open", "in_progress", "blocked", "resolved", "archived"] })
      .notNull()
      .default("open"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    projectStatusIdx: index("topics_project_status_idx").on(table.projectId, table.status),
  }),
);

export const messageClassifications = sqliteTable(
  "message_classifications",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id").notNull().references(() => unifiedMessages.id),
    projectId: text("project_id").references(() => projects.id),
    topicId: text("topic_id").references(() => topics.id),
    confidence: real("confidence").notNull().default(0),
    source: text("source", { enum: ["rule", "embedding", "llm", "human"] }).notNull(),
    classifierVersion: text("classifier_version").notNull(),
    reason: text("reason"),
    evidenceMessageIdsJson: text("evidence_message_ids_json").notNull().default("[]"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    messageActiveIdx: index("message_classifications_message_active_idx").on(table.messageId, table.isActive),
    projectTopicIdx: index("message_classifications_project_topic_idx").on(table.projectId, table.topicId),
    classifierVersionIdx: index("message_classifications_classifier_version_idx").on(table.classifierVersion),
  }),
);

export const topicSummaries = sqliteTable(
  "topic_summaries",
  {
    id: text("id").primaryKey(),
    topicId: text("topic_id").notNull().references(() => topics.id),
    summary: text("summary").notNull(),
    currentStatus: text("current_status"),
    latestProgressJson: text("latest_progress_json").notNull().default("[]"),
    openQuestionsJson: text("open_questions_json").notNull().default("[]"),
    decisionsJson: text("decisions_json").notNull().default("[]"),
    actionItemsJson: text("action_items_json").notNull().default("[]"),
    risksJson: text("risks_json").notNull().default("[]"),
    sourceMessageIdsJson: text("source_message_ids_json").notNull().default("[]"),
    summaryVersion: text("summary_version").notNull(),
    validFrom: text("valid_from").notNull(),
    validTo: text("valid_to"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    topicValidIdx: index("topic_summaries_topic_valid_idx").on(table.topicId, table.validTo),
  }),
);

export const decisions = sqliteTable(
  "decisions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    topicId: text("topic_id").references(() => topics.id),
    title: text("title").notNull(),
    detail: text("detail"),
    decidedAt: text("decided_at"),
    decidedByPersonId: text("decided_by_person_id").references(() => persons.id),
    sourceMessageIdsJson: text("source_message_ids_json").notNull().default("[]"),
    confidence: real("confidence").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    projectTopicIdx: index("decisions_project_topic_idx").on(table.projectId, table.topicId),
  }),
);

export const actionItems = sqliteTable(
  "action_items",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    topicId: text("topic_id").references(() => topics.id),
    title: text("title").notNull(),
    detail: text("detail"),
    assigneePersonId: text("assignee_person_id").references(() => persons.id),
    requesterPersonId: text("requester_person_id").references(() => persons.id),
    dueDate: text("due_date"),
    status: text("status", { enum: ["open", "in_progress", "done", "blocked", "cancelled"] })
      .notNull()
      .default("open"),
    sourceMessageIdsJson: text("source_message_ids_json").notNull().default("[]"),
    confidence: real("confidence").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    projectStatusIdx: index("action_items_project_status_idx").on(table.projectId, table.status),
    assigneeStatusIdx: index("action_items_assignee_status_idx").on(table.assigneePersonId, table.status),
  }),
);

export const projectRoutingRules = sqliteTable(
  "project_routing_rules",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    topicId: text("topic_id").references(() => topics.id),
    channelType: text("channel_type", { enum: ["outlook", "teams", "slack", "line"] }),
    conversationId: text("conversation_id"),
    conversationExternalId: text("conversation_external_id"),
    emailTo: text("email_to"),
    emailFromDomain: text("email_from_domain"),
    subjectIncludes: text("subject_includes"),
    keywordIncludesJson: text("keyword_includes_json"),
    authorPersonId: text("author_person_id").references(() => persons.id),
    confidence: real("confidence").notNull().default(0.9),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    enabledIdx: index("project_routing_rules_enabled_idx").on(table.enabled),
    projectIdx: index("project_routing_rules_project_idx").on(table.projectId),
  }),
);

export const contextJobs = sqliteTable(
  "context_jobs",
  {
    id: text("id").primaryKey(),
    jobType: text("job_type", {
      enum: [
        "normalize_message",
        "resolve_identity",
        "classify_message",
        "update_topic_summary",
        "extract_decisions",
        "extract_action_items",
      ],
    }).notNull(),
    payload: text("payload").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status", { enum: ["pending", "processing", "completed", "failed"] })
      .notNull()
      .default("pending"),
    retryCount: integer("retry_count").notNull().default(0),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    completedAt: text("completed_at"),
  },
  (table) => ({
    idempotencyUniq: uniqueIndex("context_jobs_idempotency_uniq").on(table.jobType, table.idempotencyKey),
    statusIdx: index("context_jobs_status_idx").on(table.status, table.createdAt),
  }),
);
