ALTER TABLE `merchant` ADD `draft_document` text DEFAULT '{"version":1,"storeName":"Sepet","currency":"TRY","products":[],"bindings":[]}' NOT NULL;--> statement-breakpoint
ALTER TABLE `merchant` ADD `draft_revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `merchant` ADD `live_document` text DEFAULT '{"version":1,"storeName":"Sepet","currency":"TRY","products":[],"bindings":[]}' NOT NULL;--> statement-breakpoint
ALTER TABLE `merchant` ADD `live_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `merchant` ADD `live_site_revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `merchant` ADD `live_config_published_at` integer;--> statement-breakpoint
UPDATE `merchant` SET
  `draft_document` = json_object('version', 1, 'storeName', `name`, 'currency', `currency`, 'products', json('[]'), 'bindings', json('[]')),
  `live_document` = json_object('version', 1, 'storeName', `name`, 'currency', `currency`, 'products', json('[]'), 'bindings', json('[]')),
  `live_site_revision` = `site_revision`;