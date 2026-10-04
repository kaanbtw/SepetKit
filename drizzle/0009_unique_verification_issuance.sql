DELETE FROM verification WHERE identifier IN (
  SELECT identifier FROM verification GROUP BY identifier HAVING COUNT(*) > 1
);
--> statement-breakpoint
DROP INDEX verification_identifier_idx;
--> statement-breakpoint
CREATE UNIQUE INDEX verification_identifier_idx ON verification(identifier);
