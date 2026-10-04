CREATE TABLE payment_credential_version (
 id TEXT PRIMARY KEY NOT NULL, merchant_id TEXT NOT NULL REFERENCES merchant(id), key_version TEXT NOT NULL, iv TEXT NOT NULL, ciphertext TEXT NOT NULL, masked_merchant_id TEXT NOT NULL, masked_merchant_key TEXT NOT NULL, masked_merchant_salt TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX payment_credential_store ON payment_credential_version(merchant_id,created_at);
CREATE TABLE payment_setting (
 merchant_id TEXT PRIMARY KEY NOT NULL REFERENCES merchant(id), credential_version_id TEXT REFERENCES payment_credential_version(id), mode TEXT NOT NULL DEFAULT 'test' CHECK(mode IN ('test','live')), checkout_enabled INTEGER NOT NULL DEFAULT 0 CHECK(checkout_enabled IN (0,1)), updated_at INTEGER NOT NULL
);
CREATE TABLE commerce_order (
 id TEXT PRIMARY KEY NOT NULL, public_id TEXT NOT NULL UNIQUE, merchant_id TEXT NOT NULL REFERENCES merchant(id), idempotency_key TEXT NOT NULL, fingerprint TEXT NOT NULL, access_key_version TEXT NOT NULL, store_name TEXT NOT NULL, merchant_email TEXT NOT NULL, customer_name TEXT NOT NULL, customer_email TEXT NOT NULL, customer_phone TEXT NOT NULL, customer_address TEXT NOT NULL, consent_at INTEGER NOT NULL, amount_minor INTEGER NOT NULL CHECK(amount_minor>0), currency TEXT NOT NULL CHECK(currency IN ('TRY','USD','EUR')), is_test INTEGER NOT NULL CHECK(is_test IN (0,1)), publication_revision INTEGER NOT NULL, site_revision INTEGER NOT NULL, payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending','paid','failed','expired')), fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled' CHECK(fulfillment_status IN ('unfulfilled','fulfilled')), active_attempt_id TEXT NOT NULL, paid_event_id TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, paid_at INTEGER, fulfilled_at INTEGER, UNIQUE(merchant_id,idempotency_key)
);
CREATE INDEX commerce_order_store_page ON commerce_order(merchant_id,created_at DESC,id DESC);
CREATE INDEX commerce_order_pending ON commerce_order(merchant_id,payment_status,expires_at);
CREATE TABLE commerce_order_item (
 order_id TEXT NOT NULL REFERENCES commerce_order(id), product_id TEXT NOT NULL, name TEXT NOT NULL, unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor>=0), quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99), image_url TEXT NOT NULL, PRIMARY KEY(order_id,product_id)
);
CREATE TABLE checkout_session (
 id TEXT PRIMARY KEY NOT NULL, merchant_id TEXT NOT NULL REFERENCES merchant(id), order_id TEXT NOT NULL UNIQUE REFERENCES commerce_order(id), idempotency_key TEXT NOT NULL, fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(merchant_id,idempotency_key)
);
CREATE INDEX checkout_session_expiry ON checkout_session(expires_at);
CREATE TABLE payment_attempt (
 id TEXT PRIMARY KEY NOT NULL, order_id TEXT NOT NULL REFERENCES commerce_order(id), merchant_id TEXT NOT NULL REFERENCES merchant(id), credential_version_id TEXT NOT NULL REFERENCES payment_credential_version(id), merchant_oid TEXT NOT NULL UNIQUE CHECK(merchant_oid NOT GLOB '*[^a-zA-Z0-9]*'), attempt_number INTEGER NOT NULL CHECK(attempt_number>0), retry_key TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('preparing','ready','released','paid','failed','ambiguous','expired')), provider_token TEXT, terminal_event_id TEXT, failure_code TEXT, created_at INTEGER NOT NULL, released_at INTEGER, settled_at INTEGER, UNIQUE(order_id,attempt_number), UNIQUE(order_id,retry_key)
);
CREATE INDEX payment_attempt_order ON payment_attempt(order_id,attempt_number);
CREATE TABLE payment_event (
 id TEXT PRIMARY KEY NOT NULL, attempt_id TEXT NOT NULL REFERENCES payment_attempt(id), merchant_id TEXT NOT NULL REFERENCES merchant(id), status TEXT NOT NULL CHECK(status IN ('success','failed')), total_amount TEXT NOT NULL, signature_hash TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(attempt_id,status,total_amount,signature_hash)
);
CREATE TABLE notification_outbox (
 id TEXT PRIMARY KEY NOT NULL, order_id TEXT NOT NULL REFERENCES commerce_order(id), merchant_id TEXT NOT NULL REFERENCES merchant(id), kind TEXT NOT NULL CHECK(kind IN ('customer_paid','merchant_paid')), recipient TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','leased','sent','held')), idempotency_key TEXT NOT NULL UNIQUE, attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL, lease_token TEXT, lease_until INTEGER, first_attempt_at INTEGER, sent_at INTEGER, provider_message_id TEXT, last_error TEXT, created_at INTEGER NOT NULL, UNIQUE(order_id,kind)
);
CREATE INDEX notification_outbox_due ON notification_outbox(status,available_at,lease_until);
CREATE TABLE commerce_audit (
 id TEXT PRIMARY KEY NOT NULL, merchant_id TEXT NOT NULL REFERENCES merchant(id), order_id TEXT, actor_user_id TEXT, action TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TRIGGER payment_credentials_immutable BEFORE UPDATE ON payment_credential_version BEGIN SELECT RAISE(ABORT,'immutable payment credentials'); END;
CREATE TRIGGER order_snapshot_immutable BEFORE UPDATE OF id,public_id,merchant_id,idempotency_key,fingerprint,access_key_version,store_name,merchant_email,customer_name,customer_email,customer_phone,customer_address,consent_at,amount_minor,currency,is_test,publication_revision,site_revision,created_at,expires_at ON commerce_order BEGIN SELECT RAISE(ABORT,'immutable order snapshot'); END;
CREATE TRIGGER order_items_immutable BEFORE UPDATE ON commerce_order_item BEGIN SELECT RAISE(ABORT,'immutable order items'); END;
CREATE TRIGGER order_items_no_delete BEFORE DELETE ON commerce_order_item BEGIN SELECT RAISE(ABORT,'immutable order items'); END;
CREATE TRIGGER payment_attempt_snapshot_immutable BEFORE UPDATE OF id,order_id,merchant_id,credential_version_id,merchant_oid,attempt_number,retry_key,created_at ON payment_attempt BEGIN SELECT RAISE(ABORT,'immutable payment attempt'); END;
CREATE TRIGGER payment_events_immutable BEFORE UPDATE ON payment_event BEGIN SELECT RAISE(ABORT,'immutable payment event'); END;
