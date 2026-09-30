ALTER TABLE `merchant` ADD `status` text DEFAULT 'draft' NOT NULL CONSTRAINT `merchant_status` CHECK (`status` IN ('draft', 'live'));--> statement-breakpoint
ALTER TABLE `merchant` ADD `published_at` integer;--> statement-breakpoint
ALTER TABLE `merchant` ADD `site_revision` integer DEFAULT 1 NOT NULL CONSTRAINT `merchant_site_revision` CHECK (`site_revision` >= 1);