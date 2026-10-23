import { relations, sql } from "drizzle-orm";
import { sqliteTable, text, integer, index, check, primaryKey, unique, uniqueIndex, foreignKey } from "drizzle-orm/sqlite-core";
import { DEFAULT_CART_APPEARANCE, type CartAppearance } from "@sepetkit/contracts/cart-appearance";

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .default(false)
    .notNull(),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => new Date())
    .notNull(),
  username: text("username").unique(),
  displayUsername: text("display_username"),
  onboardingCompletedAt: integer("onboarding_completed_at"),
});

export const merchant = sqliteTable("merchant", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  websiteUrl: text("website_url").notNull(),
  siteOrigin: text("site_origin").notNull(),
  currency: text("currency", { enum: ["TRY", "USD", "EUR"] }).notNull(),
  timeZone: text("time_zone").notNull().default("Europe/Istanbul"),
  privacyUrl: text("privacy_url"),
  termsUrl: text("terms_url"),
  refundPolicyUrl: text("refund_policy_url"),
  status: text("status", { enum: ["draft", "live"] }).notNull().default("draft"),
  publishedAt: integer("published_at"),
  siteRevision: integer("site_revision").notNull().default(1),
  draftRevision: integer("draft_revision").notNull().default(1),
  liveRevision: integer("live_revision").notNull().default(0),
  liveSiteRevision: integer("live_site_revision").notNull().default(1),
  liveConfigPublishedAt: integer("live_config_published_at", { mode: "timestamp_ms" }),
  cartAppearance: text("cart_appearance", { mode: "json" }).$type<CartAppearance>().notNull().default(DEFAULT_CART_APPEARANCE),
  cartAppearanceRevision: integer("cart_appearance_revision").notNull().default(1),
  lastSeenAt: integer("last_seen_at"),
  lastSeenScriptVersion: integer("last_seen_script_version"),
  verifiedAt: integer("verified_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [
  check("merchant_status", sql`${table.status} IN ('draft', 'live')`),
  check("merchant_site_revision", sql`${table.siteRevision} >= 1`),
  check("merchant_cart_appearance_revision", sql`${table.cartAppearanceRevision} >= 1`),
  index("merchant_owner_user_id_idx").on(table.ownerUserId),
]);

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", {
      mode: "timestamp_ms",
    }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", {
      mode: "timestamp_ms",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [uniqueIndex("verification_identifier_idx").on(table.identifier), index("verification_expiry_idx").on(table.expiresAt)],
);

export const rateLimit = sqliteTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: integer("last_request").notNull(),
}, table => [index("rate_limit_retention_idx").on(table.lastRequest)]);

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  merchants: many(merchant),
}));
export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const merchantRelations = relations(merchant, ({ one }) => ({
  owner: one(user, {
    fields: [merchant.ownerUserId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));
export const paymentCredentialVersion = sqliteTable("payment_credential_version", {
  id: text("id").primaryKey(), merchantId: text("merchant_id").notNull().references(() => merchant.id), keyVersion: text("key_version").notNull(), iv: text("iv").notNull(), ciphertext: text("ciphertext").notNull(), maskedMerchantId: text("masked_merchant_id").notNull(), maskedMerchantKey: text("masked_merchant_key").notNull(), maskedMerchantSalt: text("masked_merchant_salt").notNull(), createdAt: integer("created_at").notNull(),
}, table => [index("payment_credential_store").on(table.merchantId,table.createdAt)]);
export const paymentSetting = sqliteTable("payment_setting", {
  merchantId: text("merchant_id").primaryKey().references(() => merchant.id), credentialVersionId: text("credential_version_id").references(() => paymentCredentialVersion.id), mode: text("mode",{enum:["test","live"]}).notNull().default("test"), checkoutEnabled: integer("checkout_enabled",{mode:"boolean"}).notNull().default(false), updatedAt: integer("updated_at").notNull(),
}, table => [
  check("payment_setting_mode", sql`${table.mode} IN ('test','live')`),
  check("payment_setting_checkout_enabled", sql`${table.checkoutEnabled} IN (0,1)`),
]);
export const commerceOrder = sqliteTable("commerce_order", {
 id:text("id").primaryKey(), publicId:text("public_id").notNull().unique(), merchantId:text("merchant_id").notNull().references(()=>merchant.id), idempotencyKey:text("idempotency_key").notNull(), fingerprint:text("fingerprint").notNull(), accessKeyVersion:text("access_key_version").notNull(), storeName:text("store_name").notNull(), merchantEmail:text("merchant_email").notNull(), customerName:text("customer_name").notNull(), customerEmail:text("customer_email").notNull(), customerPhone:text("customer_phone").notNull(), customerAddress:text("customer_address").notNull(), consentAt:integer("consent_at").notNull(), amountMinor:integer("amount_minor").notNull(), currency:text("currency",{enum:["TRY","USD","EUR"]}).notNull(), isTest:integer("is_test",{mode:"boolean"}).notNull(), publicationRevision:integer("publication_revision").notNull(), siteRevision:integer("site_revision").notNull(), paymentStatus:text("payment_status",{enum:["pending","paid","failed","expired"]}).notNull().default("pending"), fulfillmentStatus:text("fulfillment_status",{enum:["unfulfilled","fulfilled"]}).notNull().default("unfulfilled"), activeAttemptId:text("active_attempt_id").notNull(), paidEventId:text("paid_event_id"), createdAt:integer("created_at").notNull(), expiresAt:integer("expires_at").notNull(), paidAt:integer("paid_at"), fulfilledAt:integer("fulfilled_at"),
}, table => [
  unique("commerce_order_nonce").on(table.merchantId, table.idempotencyKey),
  index("commerce_order_store_page").on(table.merchantId, sql`${table.createdAt} DESC`, sql`${table.id} DESC`),
  index("commerce_order_pending").on(table.merchantId, table.paymentStatus, table.expiresAt),
  check("commerce_order_amount", sql`${table.amountMinor}>0`),
  check("commerce_order_currency", sql`${table.currency} IN ('TRY','USD','EUR')`),
  check("commerce_order_is_test", sql`${table.isTest} IN (0,1)`),
  check("commerce_order_payment_status", sql`${table.paymentStatus} IN ('pending','paid','failed','expired')`),
  check("commerce_order_fulfillment_status", sql`${table.fulfillmentStatus} IN ('unfulfilled','fulfilled')`),
]);
export const commerceOrderItem = sqliteTable("commerce_order_item",{
 orderId:text("order_id").notNull().references(()=>commerceOrder.id), productId:text("product_id").notNull(),name:text("name").notNull(),unitPriceMinor:integer("unit_price_minor").notNull(),quantity:integer("quantity").notNull(),imageUrl:text("image_url").notNull(),
}, table => [
  primaryKey({ columns: [table.orderId, table.productId] }),
  check("commerce_item_unit_price", sql`${table.unitPriceMinor}>=0`),
  check("commerce_item_quantity", sql`${table.quantity} BETWEEN 1 AND 99`),
]);
export const checkoutSession = sqliteTable("checkout_session",{
 id:text("id").primaryKey(),merchantId:text("merchant_id").notNull().references(()=>merchant.id),orderId:text("order_id").notNull().unique().references(()=>commerceOrder.id),idempotencyKey:text("idempotency_key").notNull(),fingerprint:text("fingerprint").notNull(),expiresAt:integer("expires_at").notNull(),createdAt:integer("created_at").notNull(),
}, table => [
  unique("checkout_session_nonce").on(table.merchantId, table.idempotencyKey),
  index("checkout_session_expiry").on(table.expiresAt),
]);
export const paymentAttempt = sqliteTable("payment_attempt",{
 id:text("id").primaryKey(),orderId:text("order_id").notNull().references(()=>commerceOrder.id),merchantId:text("merchant_id").notNull().references(()=>merchant.id),credentialVersionId:text("credential_version_id").notNull().references(()=>paymentCredentialVersion.id),merchantOid:text("merchant_oid").notNull().unique(),attemptNumber:integer("attempt_number").notNull(),retryKey:text("retry_key").notNull(),status:text("status",{enum:["preparing","ready","released","paid","failed","ambiguous","expired"]}).notNull(),providerToken:text("provider_token"),terminalEventId:text("terminal_event_id"),failureCode:text("failure_code"),createdAt:integer("created_at").notNull(),releasedAt:integer("released_at"),settledAt:integer("settled_at"),
}, table => [
  unique("payment_attempt_number").on(table.orderId, table.attemptNumber),
  unique("payment_attempt_retry_key").on(table.orderId, table.retryKey),
  index("payment_attempt_order").on(table.orderId, table.attemptNumber),
  index("payment_attempt_merchant_time").on(table.merchantId, table.createdAt),
  check("payment_attempt_merchant_oid", sql`${table.merchantOid} NOT GLOB '*[^a-zA-Z0-9]*'`),
  check("payment_attempt_number_positive", sql`${table.attemptNumber}>0`),
  check("payment_attempt_status", sql`${table.status} IN ('preparing','ready','released','paid','failed','ambiguous','expired')`),
]);
export const paymentEvent = sqliteTable("payment_event",{
 id:text("id").primaryKey(),attemptId:text("attempt_id").notNull().references(()=>paymentAttempt.id),merchantId:text("merchant_id").notNull().references(()=>merchant.id),status:text("status",{enum:["success","failed"]}).notNull(),totalAmount:text("total_amount").notNull(),signatureHash:text("signature_hash").notNull(),createdAt:integer("created_at").notNull(),
}, table => [
  unique("payment_event_dedupe").on(table.attemptId, table.status, table.totalAmount, table.signatureHash),
  check("payment_event_status", sql`${table.status} IN ('success','failed')`),
]);
export const notificationOutbox = sqliteTable("notification_outbox",{
 id:text("id").primaryKey(),orderId:text("order_id").notNull().references(()=>commerceOrder.id),merchantId:text("merchant_id").notNull().references(()=>merchant.id),kind:text("kind",{enum:["customer_paid","merchant_paid"]}).notNull(),recipient:text("recipient").notNull(),status:text("status",{enum:["pending","leased","sent","held"]}).notNull().default("pending"),idempotencyKey:text("idempotency_key").notNull().unique(),attempts:integer("attempts").notNull().default(0),availableAt:integer("available_at").notNull(),leaseToken:text("lease_token"),leaseUntil:integer("lease_until"),firstAttemptAt:integer("first_attempt_at"),sentAt:integer("sent_at"),providerMessageId:text("provider_message_id"),lastError:text("last_error"),createdAt:integer("created_at").notNull(),
}, table => [
  unique("notification_outbox_once").on(table.orderId, table.kind),
  index("notification_outbox_due").on(table.status, table.availableAt, table.leaseUntil),
  check("notification_outbox_kind", sql`${table.kind} IN ('customer_paid','merchant_paid')`),
  check("notification_outbox_status", sql`${table.status} IN ('pending','leased','sent','held')`),
]);
export const commerceAudit = sqliteTable("commerce_audit",{
 id:text("id").primaryKey(),merchantId:text("merchant_id").notNull().references(()=>merchant.id),orderId:text("order_id"),actorUserId:text("actor_user_id"),action:text("action").notNull(),createdAt:integer("created_at").notNull(),
}, table => [index("commerce_audit_store_page").on(table.merchantId, sql`${table.createdAt} DESC`, sql`${table.id} DESC`)]);

export const merchantActivity = sqliteTable("merchant_activity", {
 id: text("id").primaryKey(),
 merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
 actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
 kind: text("kind", { enum: ["merchant.created", "merchant.updated", "site.verified", "product.created", "product.updated", "product.archived", "bindings.updated", "catalog.published", "catalog.rolled_back"] }).notNull(),
 category: text("category", { enum: ["catalog", "site", "store"] }).notNull(),
 subject: text("subject"), revision: integer("revision"), createdAt: integer("created_at").notNull(),
}, table => [
 index("merchant_activity_page").on(table.merchantId, sql`${table.createdAt} DESC`, sql`${table.id} DESC`),
 index("merchant_activity_category_page").on(table.merchantId, table.category, sql`${table.createdAt} DESC`, sql`${table.id} DESC`),
 check("merchant_activity_kind", sql`${table.kind} IN ('merchant.created','merchant.updated','site.verified','product.created','product.updated','product.archived','bindings.updated','catalog.published','catalog.rolled_back')`),
 check("merchant_activity_category", sql`${table.category} IN ('catalog','site','store')`),
 check("merchant_activity_revision", sql`${table.revision} IS NULL OR ${table.revision}>=1`),
 check("merchant_activity_created_at", sql`${table.createdAt}>=0`),
]);

export const merchantMembership = sqliteTable("merchant_membership", {
  merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner"] }).notNull().default("owner"),
  createdAt: integer("created_at").notNull(),
}, t => [primaryKey({ columns: [t.merchantId, t.userId] }), check("membership_owner", sql`${t.role}='owner'`), index("merchant_membership_user_idx").on(t.userId, t.merchantId)]);
export const merchantStaffAccess = sqliteTable("merchant_staff_access", {
  merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  createdAt: integer("created_at").notNull(),
}, t => [primaryKey({ columns: [t.merchantId, t.userId] }), index("merchant_staff_user_idx").on(t.userId, t.merchantId)]);

export const merchantStaffInvitation = sqliteTable("merchant_staff_invitation", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  invitedByUserId: text("invited_by_user_id").references(() => user.id, { onDelete: "set null" }),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  state: text("state", { enum: ["pending", "accepted", "declined", "cancelled", "expired"] }).notNull(),
  decidedByUserId: text("decided_by_user_id").references(() => user.id, { onDelete: "set null" }),
  decidedAt: integer("decided_at"),
  deliveryAttemptId: text("delivery_attempt_id").notNull(),
  deliveryAttemptedAt: integer("delivery_attempted_at").notNull(),
  deliveryState: text("delivery_state", { enum: ["sending", "sent", "failed"] }).notNull(),
  sentAt: integer("sent_at"),
}, t => [
  check("staff_invitation_email", sql`${t.email}=lower(trim(${t.email}))`),
  check("staff_invitation_expiry", sql`${t.expiresAt}>${t.createdAt}`),
  check("staff_invitation_state", sql`${t.state} IN ('pending','accepted','declined','cancelled','expired')`),
  check("staff_invitation_decision", sql`(${t.state}='pending' AND ${t.decidedAt} IS NULL) OR (${t.state}!='pending' AND ${t.decidedAt} IS NOT NULL)`),
  check("staff_invitation_delivery", sql`${t.deliveryState} IN ('sending','sent','failed')`),
  check("staff_invitation_sent", sql`(${t.deliveryState}='sent' AND ${t.sentAt} IS NOT NULL) OR (${t.deliveryState}!='sent' AND ${t.sentAt} IS NULL)`),
  uniqueIndex("staff_invitation_pending").on(t.merchantId, t.email).where(sql`${t.state}='pending'`),
  index("staff_invitation_inbox").on(t.email, t.state, t.expiresAt),
  index("staff_invitation_team").on(t.merchantId, t.state, t.createdAt),
]);
export const catalogState = sqliteTable("catalog_state", {
  merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
  channel: text("channel", { enum: ["draft", "live"] }).notNull(),
  storeName: text("store_name").notNull(), currency: text("currency", { enum: ["TRY", "USD", "EUR"] }).notNull(),
  metadataJson: text("metadata_json").notNull().default("{}"),
}, t => [
  primaryKey({ columns: [t.merchantId, t.channel] }),
  check("catalog_state_channel", sql`${t.channel} IN ('draft','live')`),
  check("catalog_state_currency", sql`${t.currency} IN ('TRY','USD','EUR')`),
]);
export const catalogProduct = sqliteTable("catalog_product", {
  merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
  channel: text("channel", { enum: ["draft", "live"] }).notNull(), id: text("id").notNull(),
  name: text("name").notNull(), priceMinor: integer("price_minor").notNull(), imageUrl: text("image_url"),
  status: text("status", { enum: ["active", "inactive", "archived"] }).notNull().default("active"),
  metadataJson: text("metadata_json").notNull().default("{}"), extraJson: text("extra_json").notNull().default("{}"),
  createdAt: integer("created_at").notNull(), updatedAt: integer("updated_at").notNull(),
}, t => [
  primaryKey({ columns: [t.merchantId, t.channel, t.id] }),
  index("catalog_product_name_idx").on(t.merchantId, t.channel, sql`${t.name} COLLATE NOCASE`, t.id),
  index("catalog_product_price_idx").on(t.merchantId, t.channel, t.priceMinor, t.id),
  index("catalog_product_created_idx").on(t.merchantId, t.channel, t.createdAt, t.id),
  check("catalog_product_channel", sql`${t.channel} IN ('draft','live')`),
  check("catalog_product_price", sql`${t.priceMinor}>0`),
  check("catalog_product_status", sql`${t.status} IN ('active','inactive','archived')`),
]);
export const catalogBinding = sqliteTable("catalog_binding", {
  merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
  channel: text("channel", { enum: ["draft", "live"] }).notNull(), id: text("id").notNull(),
  productId: text("product_id").notNull(), pathname: text("pathname").notNull(), selector: text("selector").notNull(),
  metadataJson: text("metadata_json").notNull().default("{}"),
}, t => [
  primaryKey({ columns: [t.merchantId, t.channel, t.id] }),
  unique("catalog_binding_position").on(t.merchantId, t.channel, t.pathname, t.selector),
  index("catalog_binding_path_idx").on(t.merchantId, t.channel, t.pathname, t.productId),
  check("catalog_binding_channel", sql`${t.channel} IN ('draft','live')`),
  foreignKey({ columns: [t.merchantId, t.channel, t.productId], foreignColumns: [catalogProduct.merchantId, catalogProduct.channel, catalogProduct.id] }).onDelete("restrict"),
]);
export const catalogWriteGate = sqliteTable("catalog_write_gate", {
  id: text("id"),
  merchantId: text("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" }),
  admittedRevision: integer("admitted_revision").notNull(),
  createdAt: integer("created_at").notNull(),
}, t => [primaryKey({ columns: [t.id] })]);
export const catalogPublication = sqliteTable("catalog_publication",{
  merchantId:text("merchant_id").notNull().references(()=>merchant.id,{onDelete:"cascade"}),revision:integer("revision").notNull(),siteRevision:integer("site_revision").notNull(),publishedAt:integer("published_at").notNull(),storeName:text("store_name").notNull(),currency:text("currency").notNull(),metadataJson:text("metadata_json").notNull().default("{}"),
},t=>[primaryKey({columns:[t.merchantId,t.revision]})]);
export const catalogPublicationProduct = sqliteTable("catalog_publication_product",{
  merchantId:text("merchant_id").notNull(),revision:integer("revision").notNull(),id:text("id").notNull(),name:text("name").notNull(),priceMinor:integer("price_minor").notNull(),imageUrl:text("image_url"),status:text("status").notNull(),metadataJson:text("metadata_json").notNull(),extraJson:text("extra_json").notNull(),createdAt:integer("created_at").notNull(),updatedAt:integer("updated_at").notNull(),
},t=>[primaryKey({columns:[t.merchantId,t.revision,t.id]}),foreignKey({columns:[t.merchantId,t.revision],foreignColumns:[catalogPublication.merchantId,catalogPublication.revision]}).onDelete("cascade")]);
export const catalogPublicationBinding = sqliteTable("catalog_publication_binding",{
  merchantId:text("merchant_id").notNull(),revision:integer("revision").notNull(),id:text("id").notNull(),productId:text("product_id").notNull(),pathname:text("pathname").notNull(),selector:text("selector").notNull(),metadataJson:text("metadata_json").notNull(),
},t=>[primaryKey({columns:[t.merchantId,t.revision,t.id]}),foreignKey({columns:[t.merchantId,t.revision],foreignColumns:[catalogPublication.merchantId,catalogPublication.revision]}).onDelete("cascade")]);

export const emailDelivery = sqliteTable("email_delivery", {
  providerMessageId: text("provider_message_id").primaryKey(),
  status: text("status", { enum: ["sent", "delivered", "delayed", "bounced", "complained", "failed", "suppressed"] }).notNull(),
  occurredAt: integer("occurred_at").notNull(),
  receivedAt: integer("received_at").notNull(),
}, table => [
  check("email_delivery_status", sql`${table.status} IN ('sent','delivered','delayed','bounced','complained','failed','suppressed')`),
  index("email_delivery_retention_idx").on(table.receivedAt),
]);
