CREATE TABLE email_delivery (
  provider_message_id TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent','delivered','delayed','bounced','complained','failed','suppressed')),
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX email_delivery_retention_idx ON email_delivery(received_at);
