CREATE TABLE `teams_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`name` text NOT NULL,
	`content_type` text NOT NULL,
	`content_url` text,
	`thumbnail_url` text,
	`file_path` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `teams_messages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `teams_conversation_refs` (
	`conversation_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text,
	`team_id` text,
	`channel_id` text,
	`service_url` text NOT NULL,
	`bot_id` text,
	`bot_name` text,
	`reference` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `teams_conversation_refs_channel_idx` ON `teams_conversation_refs` (`channel_id`);--> statement-breakpoint
CREATE TABLE `teams_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text,
	`team_id` text,
	`channel_id` text,
	`conversation_id` text NOT NULL,
	`message_id` text NOT NULL,
	`root_message_id` text NOT NULL,
	`reply_to_id` text,
	`from_user_id` text,
	`from_name` text,
	`recipient_id` text,
	`recipient_name` text,
	`text` text DEFAULT '' NOT NULL,
	`text_format` text,
	`locale` text,
	`service_url` text,
	`channel_data` text,
	`entities` text,
	`has_attachments` integer DEFAULT false NOT NULL,
	`created_date_time` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `teams_messages_channel_root_idx` ON `teams_messages` (`channel_id`,`root_message_id`);--> statement-breakpoint
CREATE INDEX `teams_messages_channel_created_idx` ON `teams_messages` (`channel_id`,`created_date_time`);--> statement-breakpoint
CREATE INDEX `teams_messages_conversation_idx` ON `teams_messages` (`conversation_id`);