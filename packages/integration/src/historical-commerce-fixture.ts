import type { D1Database } from "@cloudflare/workers-types";
import { encryptCredentials, type PaytrCredentials } from "@sepetkit/api/tooling/paytr";
import { signToken } from "@sepetkit/api/tooling/token";

export async function seedHistoricalPaymentSettings(db: D1Database, merchantId: string, masterKey: string, keyVersion: string, credentials: PaytrCredentials) {
  const id = crypto.randomUUID();
  const envelope = await encryptCredentials(masterKey, merchantId, keyVersion, credentials);
  await db.batch([
    db.prepare("INSERT INTO payment_credential_version(id,merchant_id,key_version,iv,ciphertext,masked_merchant_id,masked_merchant_key,masked_merchant_salt,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(id, merchantId, envelope.keyVersion, envelope.iv, envelope.ciphertext, "••••9999", "••••key", "••••salt", Date.now()),
    db.prepare("INSERT INTO payment_setting(merchant_id,credential_version_id,mode,checkout_enabled,updated_at) VALUES(?,?,'test',1,?) ON CONFLICT(merchant_id) DO UPDATE SET credential_version_id=excluded.credential_version_id,mode='test',checkout_enabled=1,updated_at=excluded.updated_at")
      .bind(merchantId, id, Date.now()),
  ]);
}

export async function seedHistoricalPaidOrder(db: D1Database, options: {
  merchantId: string; productId: string; quantity: number; customerEmail: string;
  origin: string; keyVersion?: string; masterKey?: string;
}) {
  const id = crypto.randomUUID(), publicId = crypto.randomUUID(), nonce = crypto.randomUUID(), fingerprint = crypto.randomUUID();
  const now = Date.now(), keyVersion = options.keyVersion ?? "historical-fixture";
  const source = await db.prepare("SELECT p.name,p.price_minor AS priceMinor,COALESCE(p.image_url,'') AS imageUrl,m.site_revision AS siteRevision,m.live_revision AS publicationRevision,cs.store_name AS storeName,u.email AS merchantEmail FROM catalog_product p JOIN merchant m ON m.id=p.merchant_id JOIN catalog_state cs ON cs.merchant_id=m.id AND cs.channel='live' JOIN user u ON u.id=m.owner_user_id WHERE p.merchant_id=? AND p.channel='live' AND p.id=?")
    .bind(options.merchantId, options.productId).first<{ name: string; priceMinor: number; imageUrl: string; siteRevision: number; publicationRevision: number; storeName: string; merchantEmail: string }>();
  if (!source) throw new Error("Historical fixture requires an actual published product");
  const amountMinor = source.priceMinor * options.quantity;
  await db.batch([
    db.prepare("INSERT INTO commerce_order(id,public_id,merchant_id,idempotency_key,fingerprint,access_key_version,store_name,merchant_email,customer_name,customer_email,customer_phone,customer_address,consent_at,amount_minor,currency,is_test,publication_revision,site_revision,payment_status,fulfillment_status,active_attempt_id,paid_event_id,created_at,expires_at,paid_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'TRY',1,?,?,'paid','unfulfilled',?,?,?,?,?)")
      .bind(id, publicId, options.merchantId, nonce, fingerprint, keyVersion, source.storeName, source.merchantEmail, "Historical buyer", options.customerEmail, "+905550000001", "Historical address 12", now, amountMinor, source.publicationRevision, source.siteRevision, crypto.randomUUID(), crypto.randomUUID(), now, now + 1_800_000, now),
    db.prepare("INSERT INTO commerce_order_item(order_id,product_id,name,unit_price_minor,quantity,image_url) VALUES(?,?,?,?,?,?)")
      .bind(id, options.productId, source.name, source.priceMinor, options.quantity, source.imageUrl),
    ...(["customer_paid", "merchant_paid"] as const).map(kind => db.prepare("INSERT INTO notification_outbox(id,order_id,merchant_id,kind,recipient,idempotency_key,available_at,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), id, options.merchantId, kind, kind === "customer_paid" ? options.customerEmail : source.merchantEmail, `sepetkit-paid-${id}-${kind}`, now, now)),
  ]);
  const orderAccessToken = options.masterKey ? await signToken(JSON.stringify(["sepet-buyer-v1", publicId, options.merchantId, nonce, fingerprint, keyVersion]), options.masterKey) : null;
  return { id, orderPublicId: publicId, amountMinor, orderAccessToken, statusUrl: new URL(`/api/public/orders/${publicId}/status`, options.origin).href };
}
