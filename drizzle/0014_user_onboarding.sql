ALTER TABLE `user` ADD `onboarding_completed_at` integer;
--> statement-breakpoint
UPDATE `user`
SET `onboarding_completed_at` = CAST(unixepoch('subsecond') * 1000 AS INTEGER)
WHERE EXISTS (
  SELECT 1
  FROM `merchant_membership` mm
  JOIN `merchant` m ON m.id = mm.merchant_id
  WHERE mm.user_id = `user`.id AND mm.role = 'owner'
);