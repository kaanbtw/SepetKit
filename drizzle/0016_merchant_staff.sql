CREATE TABLE `merchant_staff_access` (
	`merchant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`merchant_id`, `user_id`),
	FOREIGN KEY (`merchant_id`) REFERENCES `merchant`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `merchant_staff_user_idx` ON `merchant_staff_access` (`user_id`,`merchant_id`);--> statement-breakpoint
CREATE TABLE `merchant_staff_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`email` text NOT NULL,
	`invited_by_user_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`state` text NOT NULL,
	`decided_by_user_id` text,
	`decided_at` integer,
	`delivery_attempt_id` text NOT NULL,
	`delivery_attempted_at` integer NOT NULL,
	`delivery_state` text NOT NULL,
	`sent_at` integer,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchant`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "staff_invitation_email" CHECK("merchant_staff_invitation"."email"=lower(trim("merchant_staff_invitation"."email"))),
	CONSTRAINT "staff_invitation_expiry" CHECK("merchant_staff_invitation"."expires_at">"merchant_staff_invitation"."created_at"),
	CONSTRAINT "staff_invitation_state" CHECK("merchant_staff_invitation"."state" IN ('pending','accepted','declined','cancelled','expired')),
	CONSTRAINT "staff_invitation_decision" CHECK(("merchant_staff_invitation"."state"='pending' AND "merchant_staff_invitation"."decided_at" IS NULL) OR ("merchant_staff_invitation"."state"!='pending' AND "merchant_staff_invitation"."decided_at" IS NOT NULL)),
	CONSTRAINT "staff_invitation_delivery" CHECK("merchant_staff_invitation"."delivery_state" IN ('sending','sent','failed')),
	CONSTRAINT "staff_invitation_sent" CHECK(("merchant_staff_invitation"."delivery_state"='sent' AND "merchant_staff_invitation"."sent_at" IS NOT NULL) OR ("merchant_staff_invitation"."delivery_state"!='sent' AND "merchant_staff_invitation"."sent_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_invitation_pending` ON `merchant_staff_invitation` (`merchant_id`,`email`) WHERE "merchant_staff_invitation"."state"='pending';--> statement-breakpoint
CREATE INDEX `staff_invitation_inbox` ON `merchant_staff_invitation` (`email`,`state`,`expires_at`);--> statement-breakpoint
CREATE INDEX `staff_invitation_team` ON `merchant_staff_invitation` (`merchant_id`,`state`,`created_at`);--> statement-breakpoint