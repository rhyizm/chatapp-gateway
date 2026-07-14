CREATE TABLE `line_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`line_user_id` text,
	`reply_token` text,
	`message_type` text NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`source_type` text,
	`source_id` text,
	`timestamp` integer,
	`raw_event` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `line_messages_line_user_id_idx` ON `line_messages` (`line_user_id`);--> statement-breakpoint
CREATE INDEX `line_messages_created_at_idx` ON `line_messages` (`created_at`);--> statement-breakpoint
ALTER TABLE `ocr_results` ADD `document_type` text;--> statement-breakpoint
ALTER TABLE `ocr_results` ADD `summary` text;