CREATE TABLE `merchant` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`website_url` text NOT NULL,
	`site_origin` text NOT NULL,
	`currency` text NOT NULL,
	`last_seen_at` integer,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merchant_owner_user_id_unique` ON `merchant` (`owner_user_id`);