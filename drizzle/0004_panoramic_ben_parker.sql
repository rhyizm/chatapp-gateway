CREATE TABLE `slack_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`name` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`url_private` text NOT NULL,
	`permalink` text,
	`file_path` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `slack_messages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `slack_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`channel_type` text NOT NULL,
	`user_id` text NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`ts` text NOT NULL,
	`event_ts` text NOT NULL,
	`client_msg_id` text,
	`subtype` text,
	`thread_ts` text,
	`parent_user_id` text,
	`blocks` text,
	`has_files` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `slack_messages_channel_id_idx` ON `slack_messages` (`channel_id`);--> statement-breakpoint
CREATE INDEX `slack_messages_thread_ts_idx` ON `slack_messages` (`thread_ts`);