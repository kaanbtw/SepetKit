UPDATE `merchant`
SET `draft_document` = json_set(`draft_document`, '$.bindings', json((
  SELECT json_group_array(json(`value`))
  FROM (
    SELECT `value` FROM json_each(`merchant`.`draft_document`, '$.bindings')
    WHERE json_extract(`value`, '$.kind') IS NOT 'inserted'
    ORDER BY CAST(`key` AS INTEGER)
  )
)))
WHERE EXISTS (
  SELECT 1 FROM json_each(`merchant`.`draft_document`, '$.bindings')
  WHERE json_extract(`value`, '$.kind') = 'inserted'
);--> statement-breakpoint
UPDATE `merchant`
SET `live_document` = json_set(`live_document`, '$.bindings', json((
  SELECT json_group_array(json(`value`))
  FROM (
    SELECT `value` FROM json_each(`merchant`.`live_document`, '$.bindings')
    WHERE json_extract(`value`, '$.kind') IS NOT 'inserted'
    ORDER BY CAST(`key` AS INTEGER)
  )
)))
WHERE EXISTS (
  SELECT 1 FROM json_each(`merchant`.`live_document`, '$.bindings')
  WHERE json_extract(`value`, '$.kind') = 'inserted'
);