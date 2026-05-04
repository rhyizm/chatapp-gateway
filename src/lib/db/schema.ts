import { sqliteTable, text, primaryKey, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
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

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name"),
  family: text("family"),
  assets: text("assets"),
  birthYear: integer("birth_year"),
  sex: text("sex", { enum: ["male", "female", "other"] }),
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
