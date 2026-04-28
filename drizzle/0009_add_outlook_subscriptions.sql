CREATE TABLE `outlook_subscriptions` (
	`subscription_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`resource` text NOT NULL,
	`client_state` text NOT NULL,
	`expiration_date_time` text NOT NULL,
	`notification_url` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`last_renewed_at` text,
	`last_error` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outlook_subs_user_resource_uniq` ON `outlook_subscriptions` (`user_id`,`resource`);--> statement-breakpoint
CREATE INDEX `outlook_subs_exp_idx` ON `outlook_subscriptions` (`expiration_date_time`);
