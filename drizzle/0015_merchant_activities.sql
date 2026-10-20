CREATE TABLE merchant_activity (
 id TEXT PRIMARY KEY NOT NULL,
 merchant_id TEXT NOT NULL REFERENCES merchant(id) ON DELETE CASCADE,
 actor_user_id TEXT REFERENCES user(id) ON DELETE SET NULL,
 kind TEXT NOT NULL CHECK(kind IN ('merchant.created','merchant.updated','site.verified','product.created','product.updated','product.archived','bindings.updated','catalog.published','catalog.rolled_back')),
 category TEXT NOT NULL CHECK(category IN ('catalog','site','store')),
 subject TEXT,
 revision INTEGER CHECK(revision IS NULL OR revision>=1),
 created_at INTEGER NOT NULL CHECK(created_at>=0)
);
--> statement-breakpoint
CREATE INDEX merchant_activity_page ON merchant_activity(merchant_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX merchant_activity_category_page ON merchant_activity(merchant_id,category,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX commerce_audit_store_page ON commerce_audit(merchant_id,created_at DESC,id DESC);
