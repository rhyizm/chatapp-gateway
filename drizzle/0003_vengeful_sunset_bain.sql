CREATE TABLE `mail_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`name` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`is_inline` integer NOT NULL,
	`file_path` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `mail_messages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `mail_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	`received_date_time` text NOT NULL,
	`conversation_id` text NOT NULL,
	`from_address` text NOT NULL,
	`from_name` text NOT NULL,
	`to_recipients` text NOT NULL,
	`cc_recipients` text NOT NULL,
	`bcc_recipients` text NOT NULL,
	`reply_to` text NOT NULL,
	`body_content_type` text NOT NULL,
	`body_content` text NOT NULL,
	`has_attachments` integer NOT NULL,
	`importance` text NOT NULL,
	`is_read` integer NOT NULL,
	`internet_message_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_messages_conversation_id_idx` ON `mail_messages` (`conversation_id`);