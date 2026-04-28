ALTER TABLE `mail_messages` RENAME TO `outlook_messages`;--> statement-breakpoint
ALTER TABLE `mail_attachments` RENAME TO `outlook_attachments`;--> statement-breakpoint
DROP INDEX `mail_messages_conversation_id_idx`;--> statement-breakpoint
CREATE INDEX `outlook_messages_conversation_id_idx` ON `outlook_messages` (`conversation_id`);
