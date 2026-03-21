DROP INDEX `slack_messages_channel_id_idx`;--> statement-breakpoint
CREATE INDEX `slack_messages_channel_id_ts_idx` ON `slack_messages` (`channel_id`,`ts`);