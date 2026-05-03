CREATE TABLE `ocr_results` (
	`id` text PRIMARY KEY NOT NULL,
	`source_type` text NOT NULL,
	`attachment_id` text NOT NULL,
	`file_path` text,
	`preset_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`job_id` text,
	`result` text,
	`error_message` text,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`requested_at` text,
	`completed_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ocr_results_source_attachment_uniq` ON `ocr_results` (`source_type`,`attachment_id`);--> statement-breakpoint
CREATE INDEX `ocr_results_status_idx` ON `ocr_results` (`status`);