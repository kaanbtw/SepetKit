ALTER TABLE `merchant` ADD `cart_appearance` text DEFAULT '{"version":1,"theme":"dark","accent":"#0485f7","radius":12,"position":"bottom-right","launcherLabel":"Sepeti aç"}' NOT NULL;--> statement-breakpoint
ALTER TABLE `merchant` ADD `cart_appearance_revision` integer DEFAULT 1 NOT NULL CONSTRAINT `merchant_cart_appearance_revision` CHECK (`cart_appearance_revision` >= 1);
