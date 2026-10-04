ALTER TABLE `merchant` ADD `time_zone` text DEFAULT 'Europe/Istanbul' NOT NULL;
--> statement-breakpoint
ALTER TABLE `merchant` ADD `privacy_url` text;
--> statement-breakpoint
ALTER TABLE `merchant` ADD `terms_url` text;
--> statement-breakpoint
ALTER TABLE `merchant` ADD `refund_policy_url` text;
--> statement-breakpoint
ALTER TABLE `merchant` ADD `last_seen_script_version` integer;
