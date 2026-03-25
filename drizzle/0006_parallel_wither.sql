CREATE TABLE `slack_codex_threads` (
	`channel_id` text NOT NULL,
	`slack_thread_ts` text NOT NULL,
	`codex_thread_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`channel_id`, `slack_thread_ts`)
);
