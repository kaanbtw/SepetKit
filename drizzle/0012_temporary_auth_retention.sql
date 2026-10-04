CREATE INDEX verification_expiry_idx ON verification(expires_at);
--> statement-breakpoint
CREATE INDEX rate_limit_retention_idx ON rate_limit(last_request);
