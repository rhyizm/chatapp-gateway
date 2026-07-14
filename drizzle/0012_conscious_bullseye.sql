CREATE TABLE `action_items` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`topic_id` text,
	`title` text NOT NULL,
	`detail` text,
	`assignee_person_id` text,
	`requester_person_id` text,
	`due_date` text,
	`status` text DEFAULT 'open' NOT NULL,
	`source_message_ids_json` text DEFAULT '[]' NOT NULL,
	`confidence` real DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requester_person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `action_items_project_status_idx` ON `action_items` (`project_id`,`status`);--> statement-breakpoint
CREATE INDEX `action_items_assignee_status_idx` ON `action_items` (`assignee_person_id`,`status`);--> statement-breakpoint
CREATE TABLE `context_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`job_type` text NOT NULL,
	`payload` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`completed_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `context_jobs_idempotency_uniq` ON `context_jobs` (`job_type`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `context_jobs_status_idx` ON `context_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`topic_id` text,
	`title` text NOT NULL,
	`detail` text,
	`decided_at` text,
	`decided_by_person_id` text,
	`source_message_ids_json` text DEFAULT '[]' NOT NULL,
	`confidence` real DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by_person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `decisions_project_topic_idx` ON `decisions` (`project_id`,`topic_id`);--> statement-breakpoint
CREATE TABLE `identities` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text,
	`channel_type` text NOT NULL,
	`external_user_id` text,
	`external_workspace_id` text,
	`external_tenant_id` text,
	`email` text,
	`display_name` text,
	`username` text,
	`stable_key` text NOT NULL,
	`confidence` real DEFAULT 0 NOT NULL,
	`verified` integer DEFAULT false NOT NULL,
	`source` text DEFAULT 'system' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identities_stable_key_uniq` ON `identities` (`stable_key`);--> statement-breakpoint
CREATE INDEX `identities_person_idx` ON `identities` (`person_id`);--> statement-breakpoint
CREATE INDEX `identities_email_idx` ON `identities` (`email`);--> statement-breakpoint
CREATE INDEX `identities_display_name_idx` ON `identities` (`display_name`);--> statement-breakpoint
CREATE TABLE `identity_merge_candidates` (
	`id` text PRIMARY KEY NOT NULL,
	`identity_a_id` text NOT NULL,
	`identity_b_id` text NOT NULL,
	`suggested_person_id` text,
	`score` real NOT NULL,
	`reason` text NOT NULL,
	`evidence_json` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`reviewed_at` text,
	`reviewed_by` text,
	FOREIGN KEY (`identity_a_id`) REFERENCES `identities`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`identity_b_id`) REFERENCES `identities`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`suggested_person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identity_merge_candidates_pair_uniq` ON `identity_merge_candidates` (`identity_a_id`,`identity_b_id`);--> statement-breakpoint
CREATE INDEX `identity_merge_candidates_status_idx` ON `identity_merge_candidates` (`status`);--> statement-breakpoint
CREATE TABLE `message_classifications` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`project_id` text,
	`topic_id` text,
	`confidence` real DEFAULT 0 NOT NULL,
	`source` text NOT NULL,
	`classifier_version` text NOT NULL,
	`reason` text,
	`evidence_message_ids_json` text DEFAULT '[]' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `unified_messages`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `message_classifications_message_active_idx` ON `message_classifications` (`message_id`,`is_active`);--> statement-breakpoint
CREATE INDEX `message_classifications_project_topic_idx` ON `message_classifications` (`project_id`,`topic_id`);--> statement-breakpoint
CREATE INDEX `message_classifications_classifier_version_idx` ON `message_classifications` (`classifier_version`);--> statement-breakpoint
CREATE TABLE `persons` (
	`id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`canonical_email` text,
	`aliases_json` text DEFAULT '[]' NOT NULL,
	`organization` text,
	`role` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `persons_canonical_email_idx` ON `persons` (`canonical_email`);--> statement-breakpoint
CREATE INDEX `persons_display_name_idx` ON `persons` (`display_name`);--> statement-breakpoint
CREATE TABLE `project_members` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`person_id` text NOT NULL,
	`role` text DEFAULT 'unknown' NOT NULL,
	`confidence` real DEFAULT 0 NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_members_project_person_uniq` ON `project_members` (`project_id`,`person_id`);--> statement-breakpoint
CREATE TABLE `project_routing_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`topic_id` text,
	`channel_type` text,
	`conversation_id` text,
	`conversation_external_id` text,
	`email_to` text,
	`email_from_domain` text,
	`subject_includes` text,
	`keyword_includes_json` text,
	`author_person_id` text,
	`confidence` real DEFAULT 0.9 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `project_routing_rules_enabled_idx` ON `project_routing_rules` (`enabled`);--> statement-breakpoint
CREATE INDEX `project_routing_rules_project_idx` ON `project_routing_rules` (`project_id`);--> statement-breakpoint
CREATE TABLE `topic_summaries` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`summary` text NOT NULL,
	`current_status` text,
	`latest_progress_json` text DEFAULT '[]' NOT NULL,
	`open_questions_json` text DEFAULT '[]' NOT NULL,
	`decisions_json` text DEFAULT '[]' NOT NULL,
	`action_items_json` text DEFAULT '[]' NOT NULL,
	`risks_json` text DEFAULT '[]' NOT NULL,
	`source_message_ids_json` text DEFAULT '[]' NOT NULL,
	`summary_version` text NOT NULL,
	`valid_from` text NOT NULL,
	`valid_to` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `topic_summaries_topic_valid_idx` ON `topic_summaries` (`topic_id`,`valid_to`);--> statement-breakpoint
CREATE TABLE `topics` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`aliases_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `topics_project_status_idx` ON `topics` (`project_id`,`status`);--> statement-breakpoint
CREATE TABLE `unified_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`channel_type` text NOT NULL,
	`external_attachment_id` text,
	`filename` text,
	`mime_type` text,
	`size_bytes` integer,
	`storage_path` text,
	`ocr_result_id` text,
	`extracted_text` text,
	`raw_source_table` text,
	`raw_source_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `unified_messages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `unified_attachments_message_idx` ON `unified_attachments` (`message_id`);--> statement-breakpoint
CREATE INDEX `unified_attachments_ocr_result_idx` ON `unified_attachments` (`ocr_result_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `unified_attachments_message_external_uniq` ON `unified_attachments` (`message_id`,`external_attachment_id`);--> statement-breakpoint
CREATE TABLE `unified_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`channel_type` text NOT NULL,
	`conversation_type` text NOT NULL,
	`level` text NOT NULL,
	`external_id` text NOT NULL,
	`external_workspace_id` text,
	`external_tenant_id` text,
	`parent_conversation_id` text,
	`title` text,
	`description` text,
	`permalink` text,
	`stable_key` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unified_conversations_stable_key_uniq` ON `unified_conversations` (`stable_key`);--> statement-breakpoint
CREATE INDEX `unified_conversations_channel_type_idx` ON `unified_conversations` (`channel_type`,`conversation_type`);--> statement-breakpoint
CREATE INDEX `unified_conversations_parent_idx` ON `unified_conversations` (`parent_conversation_id`);--> statement-breakpoint
CREATE TABLE `unified_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`channel_type` text NOT NULL,
	`conversation_id` text NOT NULL,
	`external_message_id` text NOT NULL,
	`external_thread_id` text,
	`parent_message_id` text,
	`author_identity_id` text,
	`author_person_id` text,
	`subject` text,
	`text` text DEFAULT '' NOT NULL,
	`html` text,
	`sent_at` text NOT NULL,
	`received_at` text NOT NULL,
	`edited_at` text,
	`deleted_at` text,
	`permalink` text,
	`raw_source_table` text NOT NULL,
	`raw_source_id` text NOT NULL,
	`raw_payload_json` text,
	`stable_key` text NOT NULL,
	`normalization_status` text DEFAULT 'pending' NOT NULL,
	`normalization_error` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `unified_conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unified_messages_stable_key_uniq` ON `unified_messages` (`stable_key`);--> statement-breakpoint
CREATE INDEX `unified_messages_conversation_sent_idx` ON `unified_messages` (`conversation_id`,`sent_at`);--> statement-breakpoint
CREATE INDEX `unified_messages_author_person_sent_idx` ON `unified_messages` (`author_person_id`,`sent_at`);--> statement-breakpoint
CREATE INDEX `unified_messages_raw_source_idx` ON `unified_messages` (`raw_source_table`,`raw_source_id`);--> statement-breakpoint
CREATE INDEX `unified_messages_normalization_status_idx` ON `unified_messages` (`normalization_status`);--> statement-breakpoint
ALTER TABLE `projects` ADD `aliases_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `status` text DEFAULT 'active' NOT NULL;