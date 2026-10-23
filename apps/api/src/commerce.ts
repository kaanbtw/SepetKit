import type { D1Database, D1Result, ExecutionContext, RateLimit } from "@cloudflare/workers-types";
import { createAuth } from "./auth";
import { inputJson, json, ownerGuard, operationalGuard, operationalMerchantQuery, ownedMerchantQuery, record, sqlNow, type Authority, type SessionAuthority, type MerchantSelection } from "./contracts";
import type { BuyerOrderStatus, CheckoutContext, CheckoutCustomer, CheckoutRequest, CheckoutResponse, CommerceCurrency, FulfillmentStatus, OrderDetail, OrderItem, OrderNotification, OrderSummary, OverviewResponse, PaymentReadinessReason, PaymentSettingsResponse, PaymentStatus, SalesOverviewResponse } from "@sepetkit/contracts/commerce";
import type { WorkspaceInitial } from "@sepetkit/contracts/workspace";
import { localDayBoundary } from "@sepetkit/contracts/date-time";
import { decryptCredentials, encryptCredentials, verifyPaytrCallback, type CredentialEnvelope } from "./paytr";
import { paytrPaymentProvider, type PaymentProvider } from "./payment-provider";
import { signToken, verifyToken } from "./token";
import { sendEmail, type MailEnv } from "./mailer";
import { consumeOutbox } from "./outbox";
import { livePaymentsAllowed, paymentInitiationBoundary, PAYMENTS_ENABLED } from "./payment-policy";

export interface CommerceEnv extends MailEnv {
  DB: D1Database; AUTH_ORIGIN: string; BETTER_AUTH_SECRET: string; APP_ENV: string;
  ALLOW_LIVE_PAYMENTS?: string;
  DEMO_ACCOUNT_ID?: string;
  PAYMENT_CREDENTIALS_ENCRYPTION_KEY: string; PAYMENT_CREDENTIALS_KEY_VERSION?: string;
  PAYMENT_CREDENTIALS_PREVIOUS_KEYS?: string;
  CHECKOUT_RATE_LIMIT: RateLimit; ORDER_STATUS_RATE_LIMIT: RateLimit;
}
type Context = Pick<ExecutionContext, "waitUntil">;
export interface CommerceHandlers {
  handleCommerceRequest(request: Request, env: CommerceEnv, ctx: Context): Promise<Response | null>;
  runCommerceMaintenance(env: CommerceEnv, ctx: Context): Promise<void>;
}
type Dependencies = Readonly<{ provider: PaymentProvider; sendEmail: typeof sendEmail }>;
type Store = { id: string; ownerUserId: string; siteOrigin: string; siteRevision: number; liveSiteRevision: number; liveRevision: number; verifiedAt: number | null; status: string; storeName: string; currency: CommerceCurrency; privacyUrl: string | null; termsUrl: string | null; refundPolicyUrl: string | null; merchantEmail: string; emailVerified: number; credentialVersionId: string | null; mode: "test" | "live"; checkoutEnabled: number };
type PaymentStore = Store & { savedCredentialId: string | null; maskedMerchantId: string | null; maskedMerchantKey: string | null; maskedMerchantSalt: string | null };
type OrderRow = { id: string; publicId: string; merchantId: string; idempotencyKey: string; fingerprint: string; accessKeyVersion: string; storeName: string; merchantEmail: string; customerName: string; customerEmail: string; customerPhone: string; customerAddress: string; consentAt: number; amountMinor: number; currency: CommerceCurrency; isTest: number; publicationRevision: number; siteRevision: number; paymentStatus: PaymentStatus; fulfillmentStatus: FulfillmentStatus; activeAttemptId: string; createdAt: number; expiresAt: number; paidAt: number | null; fulfilledAt: number | null };
type Attempt = { id: string; orderId: string; merchantId: string; credentialVersionId: string; merchantOid: string; attemptNumber: number; status: string; providerToken: string | null; terminalEventId: string | null };
type CredentialRow = CredentialEnvelope & { merchantId: string; maskedMerchantId: string; maskedMerchantKey: string; maskedMerchantSalt: string };
class CommerceError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }
const storeColumns = "merchant.id,merchant.owner_user_id AS ownerUserId,merchant.site_origin AS siteOrigin,merchant.site_revision AS siteRevision,merchant.live_site_revision AS liveSiteRevision,merchant.live_revision AS liveRevision,merchant.verified_at AS verifiedAt,merchant.status,merchant.privacy_url AS privacyUrl,merchant.terms_url AS termsUrl,merchant.refund_policy_url AS refundPolicyUrl,cs.store_name AS storeName,cs.currency,u.email AS merchantEmail,u.email_verified AS emailVerified,ps.credential_version_id AS credentialVersionId,COALESCE(ps.mode,'test') AS mode,COALESCE(ps.checkout_enabled,0) AS checkoutEnabled";
const storeJoins = "JOIN catalog_state cs ON cs.merchant_id=merchant.id AND cs.channel='live' JOIN user u ON u.id=merchant.owner_user_id LEFT JOIN payment_setting ps ON ps.merchant_id=merchant.id";
const paymentStoreColumns = `${storeColumns},pc.id AS savedCredentialId,pc.masked_merchant_id AS maskedMerchantId,pc.masked_merchant_key AS maskedMerchantKey,pc.masked_merchant_salt AS maskedMerchantSalt`;
const paymentStoreJoins = `${storeJoins} LEFT JOIN payment_credential_version pc ON pc.id=ps.credential_version_id AND pc.merchant_id=merchant.id`;
const orderColumns = "id,public_id AS publicId,merchant_id AS merchantId,idempotency_key AS idempotencyKey,fingerprint,access_key_version AS accessKeyVersion,store_name AS storeName,merchant_email AS merchantEmail,customer_name AS customerName,customer_email AS customerEmail,customer_phone AS customerPhone,customer_address AS customerAddress,consent_at AS consentAt,amount_minor AS amountMinor,currency,is_test AS isTest,publication_revision AS publicationRevision,site_revision AS siteRevision,payment_status AS paymentStatus,fulfillment_status AS fulfillmentStatus,active_attempt_id AS activeAttemptId,created_at AS createdAt,expires_at AS expiresAt,paid_at AS paidAt,fulfilled_at AS fulfilledAt";
const attemptColumns = "id,order_id AS orderId,merchant_id AS merchantId,credential_version_id AS credentialVersionId,merchant_oid AS merchantOid,attempt_number AS attemptNumber,status,provider_token AS providerToken,terminal_event_id AS terminalEventId";
const noncePattern = /^[A-Za-z0-9_-]{16,128}$/;
const sessionLifetime = 30 * 60 * 1000;

function demoAccountId(env: Pick<CommerceEnv, "APP_ENV" | "ALLOW_LIVE_PAYMENTS" | "DEMO_ACCOUNT_ID">): string | null {
  return env.APP_ENV !== "production" && env.ALLOW_LIVE_PAYMENTS === "0" && env.DEMO_ACCOUNT_ID ? env.DEMO_ACCOUNT_ID : null;
}
function demoMode(env: CommerceReadEnv, ownerUserId: string): boolean {
  return demoAccountId(env) === ownerUserId;
}

function validateEnvironment(env: CommerceEnv): void {
  if (!["local", "staging", "production"].includes(env.APP_ENV) || env.BETTER_AUTH_SECRET.length < 32) throw new CommerceError(503, "commerce_configuration");
  const origin = new URL(env.AUTH_ORIGIN);
  if (env.APP_ENV !== "local" && origin.protocol !== "https:") throw new CommerceError(503, "commerce_configuration");
  const version = env.PAYMENT_CREDENTIALS_KEY_VERSION ?? "1";
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(version)) throw new CommerceError(503, "commerce_configuration");
  masterKey(env, version);
}
function masterKey(env: CommerceEnv, version: string): string {
  let value = env.PAYMENT_CREDENTIALS_ENCRYPTION_KEY;
  if (version !== (env.PAYMENT_CREDENTIALS_KEY_VERSION ?? "1")) {
    let previous: unknown;
    try { previous = JSON.parse(env.PAYMENT_CREDENTIALS_PREVIOUS_KEYS ?? "{}"); } catch { throw new CommerceError(503, "commerce_configuration"); }
    const keys = record(previous); const saved = keys[version];
    if (typeof saved !== "string") throw new CommerceError(503, "credential_key_unavailable");
    value = saved;
  }
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new CommerceError(503, "commerce_configuration");
  try { if (atob(value).length !== 32) throw new Error(); } catch { throw new CommerceError(503, "commerce_configuration"); }
  return value;
}
function parseCustomer(input: unknown): CheckoutCustomer {
  const value = record(input);
  if (typeof value.name !== "string") throw new CommerceError(400, "invalid_customer_name");
  if (typeof value.email !== "string") throw new CommerceError(400, "invalid_customer_email");
  if (typeof value.phone !== "string") throw new CommerceError(400, "invalid_customer_phone");
  if (typeof value.address !== "string") throw new CommerceError(400, "invalid_customer_address");
  const customer = { name: value.name.trim().normalize("NFC"), email: value.email.trim().toLowerCase(), phone: value.phone.trim(), address: value.address.trim().normalize("NFC") };
  if (customer.name.length < 2 || customer.name.length > 60 || /[\u0000-\u001f\u007f]/.test(customer.name)) throw new CommerceError(400, "invalid_customer_name");
  if (customer.email.length > 100 || !/^[\x21-\x7e]+$/.test(customer.email) || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(customer.email) || /@(?:accounts\.)?invalid$/.test(customer.email)) throw new CommerceError(400, "invalid_customer_email");
  if (!/^[+0-9() .-]{7,20}$/.test(customer.phone)) throw new CommerceError(400, "invalid_customer_phone");
  if (customer.address.length < 5 || customer.address.length > 400 || /[\u0000-\u001f\u007f]/.test(customer.address)) throw new CommerceError(400, "invalid_customer_address");
  return customer;
}
export function parseCheckout(input: unknown): CheckoutRequest {
  const value = record(input);
  if (typeof value.merchantId !== "string" || value.merchantId.length > 128 || typeof value.installationToken !== "string" || typeof value.idempotencyKey !== "string" || !noncePattern.test(value.idempotencyKey) || !Number.isSafeInteger(value.siteRevision) || !Number.isSafeInteger(value.publicationRevision) || typeof value.siteRevision !== "number" || typeof value.publicationRevision !== "number" || value.siteRevision < 1 || value.publicationRevision < 1 || value.consent !== true || !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 50) throw new CommerceError(400, "invalid_checkout");
  const seen = new Set<string>(); const items: { productId: string; quantity: number }[] = [];
  for (const entry of value.items) {
    const item = record(entry);
    if (Object.keys(item).some(key => key !== "productId" && key !== "quantity") || typeof item.productId !== "string" || item.productId.length < 1 || item.productId.length > 128 || typeof item.quantity !== "number" || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 || seen.has(item.productId)) throw new CommerceError(400, "invalid_items");
    seen.add(item.productId); items.push({ productId: item.productId, quantity: item.quantity });
  }
  items.sort((a, b) => a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0);
  return { merchantId: value.merchantId, installationToken: value.installationToken, siteRevision: value.siteRevision, publicationRevision: value.publicationRevision, idempotencyKey: value.idempotencyKey, items, customer: parseCustomer(value.customer), consent: true };
}
async function getStore(env: CommerceEnv, id: string): Promise<Store> {
  const store = await env.DB.prepare(`SELECT ${storeColumns} FROM merchant ${storeJoins} WHERE merchant.id=?`).bind(id).first<Store>();
  if (!store) throw new CommerceError(404, "store_not_found"); return store;
}
async function checkoutContext(request: Request, env: CommerceEnv): Promise<CheckoutContext> {
  const input = await inputJson(request, 4096);
  if (Object.keys(input).some(key => !["merchantId", "installationToken", "siteRevision", "publicationRevision"].includes(key)) || typeof input.merchantId !== "string" || input.merchantId.length > 128 || typeof input.installationToken !== "string" || !/^[0-9a-f]{64}$/.test(input.installationToken) || !Number.isSafeInteger(input.siteRevision) || !Number.isSafeInteger(input.publicationRevision)) throw new CommerceError(400, "invalid_checkout");
  if (!(await env.ORDER_STATUS_RATE_LIMIT.limit({ key: `checkout-context:${request.headers.get("CF-Connecting-IP") ?? "unknown"}` })).success) throw new CommerceError(429, "rate_limited");
  const store = await getStore(env, input.merchantId);
  if (!await verifyToken(`sepet-embed-v1:${store.id}:${store.siteOrigin}`, input.installationToken, env.BETTER_AUTH_SECRET)) throw new CommerceError(403, "invalid_installation");
  const origin = request.headers.get("Origin");
  if (origin !== new URL(env.AUTH_ORIGIN).origin && origin !== store.siteOrigin) throw new CommerceError(403, "invalid_origin");
  if (!store.credentialVersionId || !store.checkoutEnabled || !store.verifiedAt || !store.emailVerified || store.status !== "live" || store.liveSiteRevision !== store.siteRevision || input.siteRevision !== store.siteRevision || input.publicationRevision !== store.liveRevision) throw new CommerceError(409, "checkout_not_ready");
  if (store.mode === "live" && !livePaymentsAllowed(env)) throw new CommerceError(409, "live_payments_disabled");
  return { storeName: store.storeName, privacyUrl: store.privacyUrl, termsUrl: store.termsUrl, refundPolicyUrl: store.refundPolicyUrl };
}
async function sessionAuthority(request: Request, env: CommerceEnv, merchantId: string): Promise<Authority> {
  const result = await createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
  if (!result) throw new CommerceError(401, "sign_in_required");
  return { merchantId, userId: result.user.id, sessionId: result.session.id };
}
async function credential(env: CommerceEnv, id: string, merchantId: string) {
  const row = await env.DB.prepare("SELECT merchant_id AS merchantId,key_version AS keyVersion,iv,ciphertext,masked_merchant_id AS maskedMerchantId,masked_merchant_key AS maskedMerchantKey,masked_merchant_salt AS maskedMerchantSalt FROM payment_credential_version WHERE id=? AND merchant_id=?").bind(id, merchantId).first<CredentialRow>();
  if (!row) throw new CommerceError(503, "payment_credentials_unavailable");
  return decryptCredentials(masterKey(env, row.keyVersion), merchantId, row);
}
async function buyerToken(order: OrderRow, env: CommerceEnv): Promise<string> {
  return signToken(JSON.stringify(["sepet-buyer-v1", order.publicId, order.merchantId, order.idempotencyKey, order.fingerprint, order.accessKeyVersion]), masterKey(env, order.accessKeyVersion));
}
async function buyerOrder(request: Request, env: CommerceEnv, publicId: string): Promise<OrderRow> {
  if (!(await env.ORDER_STATUS_RATE_LIMIT.limit({ key: `buyer-ip:${request.headers.get("CF-Connecting-IP") ?? "unknown"}` })).success || !(await env.ORDER_STATUS_RATE_LIMIT.limit({ key: `buyer:${request.headers.get("CF-Connecting-IP") ?? "unknown"}:${publicId}` })).success) throw new CommerceError(429, "rate_limited");
  const order = await env.DB.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE public_id=?`).bind(publicId).first<OrderRow>();
  const token = request.headers.get("Authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if (!order || !token || !await verifyToken(JSON.stringify(["sepet-buyer-v1", order.publicId, order.merchantId, order.idempotencyKey, order.fingerprint, order.accessKeyVersion]), token, masterKey(env, order.accessKeyVersion))) throw new CommerceError(404, "order_not_found");
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(env.AUTH_ORIGIN).origin) {
    const store = await getStore(env, order.merchantId);
    if (origin !== store.siteOrigin) throw new CommerceError(403, "invalid_origin");
  }
  return order;
}
async function orderItems(env: CommerceEnv, orderId: string): Promise<OrderItem[]> {
  return (await env.DB.prepare("SELECT product_id AS productId,name,unit_price_minor AS unitPriceMinor,quantity,image_url AS imageUrl FROM commerce_order_item WHERE order_id=? ORDER BY product_id").bind(orderId).all<OrderItem>()).results;
}
async function statusDto(env: CommerceEnv, order: OrderRow): Promise<BuyerOrderStatus> {
  const attempt = await env.DB.prepare(`SELECT ${attemptColumns} FROM payment_attempt WHERE id=? AND order_id=?`).bind(order.activeAttemptId, order.id).first<Attempt>();
  const paymentRestriction = !order.isTest && !livePaymentsAllowed(env) && (order.paymentStatus === "pending" || order.paymentStatus === "failed") && order.expiresAt > Date.now() ? "live_payments_disabled" : null;
  const paymentUrl = !paymentRestriction && order.paymentStatus === "pending" && order.expiresAt > Date.now() && attempt?.status === "released" && attempt.providerToken ? `https://www.paytr.com/odeme/guvenli/${attempt.providerToken}` : null;
  return { orderPublicId: order.publicId, status: order.paymentStatus, fulfillmentStatus: order.fulfillmentStatus, paymentUrl, amountMinor: order.amountMinor, currency: order.currency, isTest: Boolean(order.isTest), expiresAt: order.expiresAt, paymentRestriction, canRetry: !paymentRestriction && order.paymentStatus === "failed" && attempt?.status === "failed" && order.expiresAt > Date.now() && attempt.attemptNumber < 5 };
}
async function checkoutDto(env: CommerceEnv, order: OrderRow): Promise<CheckoutResponse> {
  return { ...await statusDto(env, order), orderAccessToken: await buyerToken(order, env), statusUrl: new URL(`/api/public/orders/${order.publicId}/status`, env.AUTH_ORIGIN).href, items: await orderItems(env, order.id) };
}
async function admit(request: Request, env: CommerceEnv, input: CheckoutRequest, forceTest: boolean, owner?: Authority): Promise<{ order: OrderRow; created: boolean }> {
  if (!(await env.CHECKOUT_RATE_LIMIT.limit({ key: `checkout-ip:${request.headers.get("CF-Connecting-IP") ?? "unknown"}` })).success || !(await env.CHECKOUT_RATE_LIMIT.limit({ key: `checkout:${request.headers.get("CF-Connecting-IP") ?? "unknown"}:${input.merchantId}` })).success) throw new CommerceError(429, "rate_limited");
  const store = await getStore(env, input.merchantId);
  if (!owner && !await verifyToken(`sepet-embed-v1:${store.id}:${store.siteOrigin}`, input.installationToken, env.BETTER_AUTH_SECRET)) throw new CommerceError(403, "invalid_installation");
  const origin = request.headers.get("Origin");
  if (origin !== new URL(env.AUTH_ORIGIN).origin && origin !== store.siteOrigin) throw new CommerceError(403, "invalid_origin");
  const fingerprint = await signToken(JSON.stringify([store.id,input.siteRevision,input.publicationRevision,input.items,input.customer,true,forceTest]), env.BETTER_AUTH_SECRET);
  const existing = await env.DB.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE merchant_id=? AND idempotency_key=?`).bind(store.id,input.idempotencyKey).first<OrderRow>();
  if (existing) {
    if (!existing.isTest && !livePaymentsAllowed(env)) throw new CommerceError(409, "live_payments_disabled");
    if (existing.fingerprint !== fingerprint) throw new CommerceError(409,"idempotency_conflict");
    return {order:existing,created:false};
  }
  if (!forceTest && store.mode === "live" && !livePaymentsAllowed(env)) throw new CommerceError(409, "live_payments_disabled");
  if (!store.credentialVersionId || (!forceTest && !store.checkoutEnabled) || !store.verifiedAt || !store.emailVerified || store.status !== "live" || store.liveRevision < 1 || store.liveSiteRevision !== store.siteRevision || input.siteRevision !== store.siteRevision || input.publicationRevision !== store.liveRevision) throw new CommerceError(409,"checkout_not_ready");
  const products = (await env.DB.prepare(`SELECT id AS productId,name,price_minor AS unitPriceMinor,image_url AS imageUrl FROM catalog_product WHERE merchant_id=? AND channel='live' AND status='active' AND id IN (${input.items.map(()=>"?").join(",")})`).bind(store.id,...input.items.map(item=>item.productId)).all<Omit<OrderItem,"quantity">>()).results;
  if (products.length !== input.items.length) throw new CommerceError(409,"product_unavailable");
  const items: OrderItem[] = products.map(product=>{const selection=input.items.find(item=>item.productId===product.productId); if(!selection) throw new CommerceError(409,"product_unavailable"); return {...product,quantity:selection.quantity};});
  const amount = items.reduce((sum,item)=>sum+item.unitPriceMinor*item.quantity,0);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999999999) throw new CommerceError(400,"invalid_amount");
  const id=crypto.randomUUID(), publicId=crypto.randomUUID(), attemptId=crypto.randomUUID(), now=Date.now(), expires=now+sessionLifetime;
  const guard = owner ? ` AND ${ownerGuard}` : "";
  const guardArgs = owner ? [owner.userId,owner.sessionId] : [];
  const statements = [env.DB.prepare(`INSERT OR IGNORE INTO commerce_order(id,public_id,merchant_id,idempotency_key,fingerprint,access_key_version,store_name,merchant_email,customer_name,customer_email,customer_phone,customer_address,consent_at,amount_minor,currency,is_test,publication_revision,site_revision,active_attempt_id,created_at,expires_at) SELECT ?,?,merchant.id,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM merchant ${storeJoins} WHERE merchant.id=? AND merchant.live_revision=? AND merchant.site_revision=? AND merchant.live_site_revision=merchant.site_revision AND merchant.verified_at IS NOT NULL AND merchant.status='live' AND ps.credential_version_id=? AND (?=1 OR ps.checkout_enabled=1) AND ps.mode=? AND u.email_verified=1 AND (SELECT COUNT(*) FROM commerce_order co WHERE co.merchant_id=merchant.id AND co.payment_status='pending' AND co.expires_at>${sqlNow})<1000 AND (SELECT COUNT(*) FROM commerce_order co WHERE co.merchant_id=merchant.id AND co.created_at>${sqlNow}-60000)<120${guard}`).bind(id,publicId,input.idempotencyKey,fingerprint,env.PAYMENT_CREDENTIALS_KEY_VERSION??"1",store.storeName,store.merchantEmail,input.customer.name,input.customer.email,input.customer.phone,input.customer.address,now,amount,store.currency,forceTest||store.mode==="test"?1:0,store.liveRevision,store.siteRevision,attemptId,now,expires,store.id,store.liveRevision,store.siteRevision,store.credentialVersionId,forceTest?1:0,store.mode,...guardArgs),
    env.DB.prepare("INSERT OR IGNORE INTO checkout_session(id,merchant_id,order_id,idempotency_key,fingerprint,expires_at,created_at) SELECT ?,merchant_id,id,idempotency_key,fingerprint,expires_at,created_at FROM commerce_order WHERE id=?").bind(crypto.randomUUID(),id),
    ...items.map(item=>env.DB.prepare("INSERT INTO commerce_order_item(order_id,product_id,name,unit_price_minor,quantity,image_url) SELECT id,?,?,?,?,? FROM commerce_order WHERE id=?").bind(item.productId,item.name,item.unitPriceMinor,item.quantity,item.imageUrl??"",id)),
    env.DB.prepare("INSERT INTO payment_attempt(id,order_id,merchant_id,credential_version_id,merchant_oid,attempt_number,retry_key,status,created_at) SELECT ?,id,merchant_id,?,?,1,?,'preparing',? FROM commerce_order WHERE id=?").bind(attemptId,store.credentialVersionId,`sk${attemptId.replaceAll("-","")}`,input.idempotencyKey,now,id)];
  await env.DB.batch(statements);
  const order=await env.DB.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE merchant_id=? AND idempotency_key=?`).bind(store.id,input.idempotencyKey).first<OrderRow>();
  if(!order) throw new CommerceError(429,"checkout_capacity_or_revision");
  if(!order.isTest&&!livePaymentsAllowed(env)) throw new CommerceError(409,"live_payments_disabled");
  if(order.fingerprint!==fingerprint) throw new CommerceError(409,"idempotency_conflict");
  return {order,created:order.id===id};
}
async function initiate(request:Request,env:CommerceEnv,order:OrderRow,provider:PaymentProvider):Promise<OrderRow>{
  const allowLivePayments=livePaymentsAllowed(env);
  if(!order.isTest&&!allowLivePayments) throw new CommerceError(409,"live_payments_disabled");
  const attempt=await env.DB.prepare(`SELECT ${attemptColumns} FROM payment_attempt WHERE id=? AND order_id=?`).bind(order.activeAttemptId,order.id).first<Attempt>();
  if(!attempt || attempt.status!=="preparing") return order;
  const access=await buyerToken(order,env);
  const fragment=btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({orderPublicId:order.publicId,orderAccessToken:access})))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
  const result=await provider.initiate({credentials:await credential(env,attempt.credentialVersionId,order.merchantId),merchantOid:attempt.merchantOid,customer:{name:order.customerName,email:order.customerEmail,phone:order.customerPhone,address:order.customerAddress},items:await orderItems(env,order.id),amountMinor:order.amountMinor,currency:order.currency,isTest:Boolean(order.isTest),allowLivePayments,userIp:request.headers.get("CF-Connecting-IP")??"127.0.0.1",returnUrl:new URL(`/checkout/result#${fragment}`,env.AUTH_ORIGIN).href});
  if(result.kind==="blocked"||!order.isTest&&!livePaymentsAllowed(env)) throw new CommerceError(409,"live_payments_disabled");
  if(result.kind==="ready"){
    await env.DB.prepare(`UPDATE payment_attempt SET status='released',provider_token=?,released_at=? WHERE id=? AND status='preparing' AND terminal_event_id IS NULL AND EXISTS(SELECT 1 FROM commerce_order WHERE id=payment_attempt.order_id AND active_attempt_id=payment_attempt.id AND payment_status='pending' AND expires_at>${sqlNow})`).bind(result.token,Date.now(),attempt.id).run();
  }else{
    const status=result.kind==="failed"?"failed":"ambiguous";
    await env.DB.batch([env.DB.prepare("UPDATE payment_attempt SET status=?,failure_code=?,settled_at=? WHERE id=? AND status='preparing' AND terminal_event_id IS NULL").bind(status,result.code,Date.now(),attempt.id),env.DB.prepare("UPDATE commerce_order SET payment_status='failed' WHERE id=? AND active_attempt_id=? AND payment_status='pending' AND EXISTS(SELECT 1 FROM payment_attempt WHERE id=? AND status='failed')").bind(order.id,attempt.id,attempt.id)]);
  }
  const fresh=await env.DB.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE id=?`).bind(order.id).first<OrderRow>();
  if(!fresh) throw new CommerceError(503,"order_unavailable"); return fresh;
}
async function callback(request:Request,env:CommerceEnv):Promise<Response>{
  if(request.headers.get("Content-Type")?.split(";")[0].trim()!=="application/x-www-form-urlencoded") throw new CommerceError(415,"expected_form");
  const reader=request.body?.getReader(); if(!reader) throw new CommerceError(400,"invalid_callback");
  const bytes=new Uint8Array(8192);let length=0;
  try{while(true){const chunk=await reader.read();if(chunk.done)break;if(length+chunk.value.length>bytes.length){await reader.cancel();throw new CommerceError(413,"invalid_callback");}bytes.set(chunk.value,length);length+=chunk.value.length;}}finally{reader.releaseLock();}
  const form=new URLSearchParams(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,length)));
  for(const field of ["merchant_oid","status","total_amount","hash"]) if(form.getAll(field).length!==1) throw new CommerceError(400,"invalid_callback");
  for(const field of ["test_mode","payment_amount","currency"]) if(form.getAll(field).length>1) throw new CommerceError(400,"invalid_callback");
  const testMode=form.get("test_mode"),paymentAmount=form.get("payment_amount"),currency=form.get("currency");
  if(testMode!==null&&testMode!=="0"&&testMode!=="1") throw new CommerceError(400,"invalid_callback_mode");
  const merchantOid=form.get("merchant_oid")??"",status=form.get("status"),totalAmount=form.get("total_amount")??"",hash=form.get("hash")??"";
  if(!/^[A-Za-z0-9]{1,64}$/.test(merchantOid)||(status!=="success"&&status!=="failed")||!/^\d{1,12}$/.test(totalAmount)) throw new CommerceError(400,"invalid_callback");
  const attempt=await env.DB.prepare(`SELECT ${attemptColumns} FROM payment_attempt WHERE merchant_oid=?`).bind(merchantOid).first<Attempt>();
  if(!attempt || !await verifyPaytrCallback(await credential(env,attempt.credentialVersionId,attempt.merchantId),{merchantOid,status,totalAmount,hash})) throw new CommerceError(400,"invalid_callback");
  const order=await env.DB.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE id=? AND merchant_id=?`).bind(attempt.orderId,attempt.merchantId).first<OrderRow>();
  if(!order||(status==="success"&&Number(totalAmount)<order.amountMinor)) throw new CommerceError(400,"invalid_callback_amount");
  if((testMode==="1")!==Boolean(order.isTest)) throw new CommerceError(400,"invalid_callback_mode");
  if(paymentAmount!==null&&(!/^\d{1,12}$/.test(paymentAmount)||Number(paymentAmount)!==order.amountMinor)) throw new CommerceError(400,"invalid_callback_amount");
  if(currency!==null&&currency!==(order.currency==="TRY"?"TL":order.currency)&&currency!==order.currency) throw new CommerceError(400,"invalid_callback_currency");
  const eventId=await signToken(JSON.stringify([attempt.id,status,totalAmount,hash]),env.BETTER_AUTH_SECRET),now=Date.now();
  const terminal=status==="success"?"paid":"failed";
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO payment_event(id,attempt_id,merchant_id,status,total_amount,signature_hash,created_at) VALUES(?,?,?,?,?,?,?)").bind(eventId,attempt.id,attempt.merchantId,status,totalAmount,hash,now),
    env.DB.prepare("UPDATE payment_attempt SET status=?,terminal_event_id=?,settled_at=? WHERE id=? AND terminal_event_id IS NULL AND status IN('preparing','ready','released','ambiguous','expired') AND EXISTS(SELECT 1 FROM commerce_order WHERE id=payment_attempt.order_id AND active_attempt_id=payment_attempt.id AND payment_status IN('pending','expired'))").bind(terminal,eventId,now,attempt.id),
    env.DB.prepare("UPDATE commerce_order SET payment_status=?,paid_event_id=CASE WHEN ?='paid' THEN ? ELSE NULL END,paid_at=CASE WHEN ?='paid' THEN ? ELSE NULL END WHERE id=? AND active_attempt_id=? AND payment_status IN('pending','expired') AND EXISTS(SELECT 1 FROM payment_attempt WHERE id=? AND terminal_event_id=? AND status=?)").bind(terminal,terminal,eventId,terminal,now,order.id,attempt.id,attempt.id,eventId,terminal),
    ...(["customer_paid","merchant_paid"] as const).map(kind=>env.DB.prepare(`INSERT OR IGNORE INTO notification_outbox(id,order_id,merchant_id,kind,recipient,idempotency_key,available_at,created_at) SELECT ?,id,merchant_id,?,${kind==="customer_paid"?"customer_email":"merchant_email"},?,?,? FROM commerce_order WHERE id=? AND payment_status='paid' AND paid_event_id=?`).bind(`${order.id}:${kind}`,kind,`sepetkit-paid-${order.publicId}-${kind}`,now,now,order.id,eventId)),
    env.DB.prepare("INSERT OR IGNORE INTO commerce_audit(id,merchant_id,order_id,action,created_at) SELECT ?,merchant_id,id,?,? FROM commerce_order WHERE id=? AND EXISTS(SELECT 1 FROM payment_attempt WHERE id=? AND terminal_event_id=?)").bind(`settle:${eventId}`,`payment_${terminal}`,now,order.id,attempt.id,eventId),
  ]);
  return new Response("OK",{headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"}});
}
async function retry(request:Request,env:CommerceEnv,publicId:string,provider:PaymentProvider):Promise<CheckoutResponse>{
  const order=await buyerOrder(request,env,publicId);
  if(!order.isTest&&!livePaymentsAllowed(env)) throw new CommerceError(409,"live_payments_disabled");
  if(!(await env.CHECKOUT_RATE_LIMIT.limit({key:`checkout-ip:${request.headers.get("CF-Connecting-IP")??"unknown"}`})).success || !(await env.CHECKOUT_RATE_LIMIT.limit({key:`checkout:${request.headers.get("CF-Connecting-IP")??"unknown"}:${order.merchantId}`})).success) throw new CommerceError(429,"rate_limited");
  const input=await inputJson(request,4096); if(typeof input.idempotencyKey!=="string"||!noncePattern.test(input.idempotencyKey)) throw new CommerceError(400,"invalid_retry");
  const replay=await env.DB.prepare(`SELECT ${attemptColumns} FROM payment_attempt WHERE order_id=? AND retry_key=?`).bind(order.id,input.idempotencyKey).first<Attempt>();
  if(replay){if(replay.id!==order.activeAttemptId)throw new CommerceError(409,"stale_retry");return checkoutDto(env,order);}
  const store=await getStore(env,order.merchantId);
  if(request.headers.get("Origin")!==new URL(env.AUTH_ORIGIN).origin&&request.headers.get("Origin")!==store.siteOrigin) throw new CommerceError(403,"invalid_origin");
  if(!store.checkoutEnabled||!store.credentialVersionId||!store.verifiedAt||(!order.isTest&&store.mode!=="live")) throw new CommerceError(409,"checkout_not_ready");
  const id=crypto.randomUUID(),now=Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO payment_attempt(id,order_id,merchant_id,credential_version_id,merchant_oid,attempt_number,retry_key,status,created_at) SELECT ?,co.id,co.merchant_id,?,?,pa.attempt_number+1,?,'preparing',? FROM commerce_order co JOIN payment_attempt pa ON pa.id=co.active_attempt_id JOIN payment_setting ps ON ps.merchant_id=co.merchant_id JOIN merchant ON merchant.id=co.merchant_id WHERE co.id=? AND co.payment_status='failed' AND co.expires_at>${sqlNow} AND pa.status='failed' AND pa.attempt_number<5 AND ps.credential_version_id=? AND ps.checkout_enabled=1 AND ps.mode=? AND merchant.verified_at IS NOT NULL AND merchant.status='live' AND merchant.site_revision=merchant.live_site_revision AND (SELECT COUNT(*) FROM payment_attempt recent WHERE recent.merchant_id=co.merchant_id AND recent.created_at>${sqlNow}-60000)<120 AND (SELECT COUNT(*) FROM commerce_order pending WHERE pending.merchant_id=co.merchant_id AND pending.payment_status='pending' AND pending.expires_at>${sqlNow})<1000`).bind(id,store.credentialVersionId,`sk${id.replaceAll("-","")}`,input.idempotencyKey,now,order.id,store.credentialVersionId,store.mode),
    env.DB.prepare("UPDATE commerce_order SET payment_status='pending',active_attempt_id=? WHERE id=? AND payment_status='failed' AND active_attempt_id=? AND EXISTS(SELECT 1 FROM payment_attempt WHERE id=? AND order_id=commerce_order.id)").bind(id,order.id,order.activeAttemptId,id),
  ]);
  const fresh=await env.DB.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE id=?`).bind(order.id).first<OrderRow>();
  if(!fresh)throw new CommerceError(409,"retry_not_allowed");
  if(!fresh.isTest&&!livePaymentsAllowed(env))throw new CommerceError(409,"live_payments_disabled");
  if(fresh.activeAttemptId!==id){
    const winner=await env.DB.prepare("SELECT id FROM payment_attempt WHERE order_id=? AND retry_key=? AND id=?").bind(order.id,input.idempotencyKey,fresh.activeAttemptId).first();
    if(!winner)throw new CommerceError(409,"retry_not_allowed");
    return checkoutDto(env,fresh);
  }
  return checkoutDto(env,await initiate(request,env,fresh,provider));
}

function summary(order: OrderRow): OrderSummary {
  return { id: order.id, orderPublicId: order.publicId, customerName: order.customerName, customerEmail: order.customerEmail, amountMinor: order.amountMinor, currency: order.currency, isTest: Boolean(order.isTest), paymentStatus: order.paymentStatus, fulfillmentStatus: order.fulfillmentStatus, createdAt: order.createdAt, paidAt: order.paidAt, fulfilledAt: order.fulfilledAt };
}
function paymentSettings(env: CommerceReadEnv, store: PaymentStore): PaymentSettingsResponse {
  const reasons: PaymentReadinessReason[] = [];
  if (!store.savedCredentialId) reasons.push("payment_credentials");
  if (!PAYMENTS_ENABLED || !store.checkoutEnabled) reasons.push("checkout_disabled");
  if (!store.verifiedAt) reasons.push("site_unverified");
  if (!store.emailVerified) reasons.push("owner_email_unverified");
  if (store.status !== "live" || store.liveRevision < 1 || store.siteRevision !== store.liveSiteRevision) reasons.push("publication_required");
  if (store.mode === "live" && !livePaymentsAllowed(env)) reasons.push("live_payments_disabled");
  return { configured: Boolean(store.savedCredentialId), merchantId: store.maskedMerchantId, merchantKey: store.maskedMerchantKey, merchantSalt: store.maskedMerchantSalt, currency: store.currency, mode: store.mode, checkoutEnabled: PAYMENTS_ENABLED && Boolean(store.checkoutEnabled), livePaymentsAllowed: PAYMENTS_ENABLED && livePaymentsAllowed(env), readiness: reasons.length === 0, readinessReasons: reasons, callbackUrl: new URL("/api/payments/paytr/callback", env.AUTH_ORIGIN).href, credentialVersion: store.credentialVersionId };
}
async function settings(env: CommerceEnv, auth: Authority): Promise<PaymentSettingsResponse> {
  const selection = ownedMerchantQuery(auth);
  const store = await env.DB.prepare(`SELECT ${paymentStoreColumns} FROM merchant ${paymentStoreJoins} WHERE merchant.id=(${selection.sql})`).bind(...selection.bindings).first<PaymentStore>();
  if (!store) throw new CommerceError(404, "store_not_found");
  return paymentSettings(env, store);
}
async function saveSettings(request: Request, env: CommerceEnv, auth: Authority): Promise<PaymentSettingsResponse> {
  const input = await inputJson(request, 8192);
  if ((input.mode !== "test" && input.mode !== "live") || typeof input.checkoutEnabled !== "boolean") throw new CommerceError(400, "invalid_payment_settings");
  if (input.mode === "live" && !livePaymentsAllowed(env)) throw new CommerceError(409, "live_payments_disabled");
  const credentialsProvided = input.merchantId !== undefined || input.merchantKey !== undefined || input.merchantSalt !== undefined;
  const current = await getStore(env, auth.merchantId);
  let versionId = current.credentialVersionId;
  const statements = [];
  const now = Date.now();
  if (credentialsProvided) {
    if (typeof input.merchantId !== "string" || !/^\d{3,20}$/.test(input.merchantId) || typeof input.merchantKey !== "string" || input.merchantKey.length < 8 || input.merchantKey.length > 256 || typeof input.merchantSalt !== "string" || input.merchantSalt.length < 8 || input.merchantSalt.length > 256 || /[\s\u0000-\u001f\u007f]/.test(input.merchantKey + input.merchantSalt)) throw new CommerceError(400, "invalid_payment_credentials");
    const envelope = await encryptCredentials(masterKey(env, env.PAYMENT_CREDENTIALS_KEY_VERSION ?? "1"), auth.merchantId, env.PAYMENT_CREDENTIALS_KEY_VERSION ?? "1", { merchantId: input.merchantId, merchantKey: input.merchantKey, merchantSalt: input.merchantSalt });
    versionId = crypto.randomUUID();
    statements.push(env.DB.prepare(`INSERT INTO payment_credential_version(id,merchant_id,key_version,iv,ciphertext,masked_merchant_id,masked_merchant_key,masked_merchant_salt,created_at) SELECT ?,merchant.id,?,?,?,?,?,?,? FROM merchant WHERE merchant.id=? AND ${ownerGuard}`).bind(versionId, envelope.keyVersion, envelope.iv, envelope.ciphertext, `••••${input.merchantId.slice(-4)}`, `••••${input.merchantKey.slice(-4)}`, `••••${input.merchantSalt.slice(-4)}`, now, auth.merchantId, auth.userId, auth.sessionId));
  }
  if (input.checkoutEnabled && !versionId) throw new CommerceError(409, "payment_credentials_required");
  statements.push(env.DB.prepare(`INSERT INTO payment_setting(merchant_id,credential_version_id,mode,checkout_enabled,updated_at) SELECT merchant.id,?,?,?,? FROM merchant WHERE merchant.id=? AND ${ownerGuard} AND (? IS NULL OR EXISTS(SELECT 1 FROM payment_credential_version WHERE id=? AND merchant_id=merchant.id)) ON CONFLICT(merchant_id) DO UPDATE SET credential_version_id=excluded.credential_version_id,mode=excluded.mode,checkout_enabled=excluded.checkout_enabled,updated_at=excluded.updated_at`).bind(versionId, input.mode, input.checkoutEnabled ? 1 : 0, now, auth.merchantId, auth.userId, auth.sessionId, versionId, versionId));
  statements.push(env.DB.prepare(`INSERT INTO commerce_audit(id,merchant_id,actor_user_id,action,created_at) SELECT ?,merchant.id,?,'payment_settings_changed',? FROM merchant WHERE changes()=1 AND merchant.id=? AND ${ownerGuard}`).bind(crypto.randomUUID(), auth.userId, now, auth.merchantId, auth.userId, auth.sessionId));
  const results = await env.DB.batch(statements);
  if (!results[credentialsProvided ? 1 : 0]?.meta.changes) throw new CommerceError(409, "authority_changed");
  return settings(env, auth);
}
async function listOrders(url: URL, env: CommerceEnv, auth: Authority) {
  const selected = operationalMerchantQuery(auth);
  const store = await env.DB.prepare(`SELECT owner_user_id AS ownerUserId FROM merchant WHERE id=(${selected.sql})`).bind(...selected.bindings).first<{ownerUserId:string}>();
  if (!store) throw new CommerceError(404, "store_not_found");
  const demoMode = demoAccountId(env) === store.ownerUserId;
  const limit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : 25;
  const query = url.searchParams.get("q")?.trim() ?? "";
  const status = url.searchParams.get("status") ?? "";
  const mode = url.searchParams.get("mode") ?? "";
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || query.length > 120 || (status && !["pending", "paid", "failed", "expired", "fulfilled", "unfulfilled", "awaiting_fulfillment"].includes(status)) || (mode && mode !== "test" && mode !== "live")) throw new CommerceError(400, "invalid_order_filter");
  let where = `merchant_id=(${selected.sql})`;
  const args: (string | number | null)[] = [...selected.bindings];
  if (query) { where += " AND (customer_name LIKE ? ESCAPE '\\' OR customer_email LIKE ? ESCAPE '\\' OR public_id LIKE ? ESCAPE '\\')"; const term = `%${query.replace(/[\\%_]/g, "\\$&")}%`; args.push(term, term, term); }
  if (status === "awaiting_fulfillment") where += ` AND payment_status='paid'${demoMode ? "" : " AND is_test=0"} AND fulfillment_status='unfulfilled'`;
  else if (status) { where += status === "fulfilled" || status === "unfulfilled" ? " AND fulfillment_status=?" : " AND payment_status=?"; args.push(status); }
  if (mode && !demoMode) { where += " AND is_test=?"; args.push(mode === "test" ? 1 : 0); }
  const from = url.searchParams.has("from") ? Number(url.searchParams.get("from")) : null;
  const to = url.searchParams.has("to") ? Number(url.searchParams.get("to")) : null;
  for (const key of ["from", "to"]) if (url.searchParams.has(key) && (!url.searchParams.get(key) || url.searchParams.getAll(key).length !== 1)) throw new CommerceError(400, "invalid_order_filter");
  if (from !== null && (!Number.isSafeInteger(from) || Math.abs(from) > 8640000000000000) || to !== null && (!Number.isSafeInteger(to) || Math.abs(to) > 8640000000000000) || from !== null && to !== null && from > to) throw new CommerceError(400, "invalid_order_filter");
  if (from !== null) { where += " AND created_at>=?"; args.push(from); }
  if (to !== null) { where += " AND created_at<?"; args.push(to); }
  const cursor = url.searchParams.get("cursor");
  if (cursor) {
    let value: unknown;
    try { value = JSON.parse(atob(cursor)); } catch { throw new CommerceError(400, "invalid_cursor"); }
    if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== "number" || !Number.isSafeInteger(value[0]) || typeof value[1] !== "string" || value[1].length > 128) throw new CommerceError(400, "invalid_cursor");
    where += " AND (created_at<? OR (created_at=? AND id<?))"; args.push(value[0], value[0], value[1]);
  }
  const [authority, orderRows] = await env.DB.batch([
    env.DB.prepare(selected.sql).bind(...selected.bindings),
    env.DB.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT ?`).bind(...args, limit + 1),
  ]) as [D1Result, D1Result<OrderRow>];
  if (!authority.results.length) throw new CommerceError(404, "store_not_found");
  const rows = orderRows.results;
  const page = rows.slice(0, limit), last = page[page.length - 1];
  return { demoMode, items: page.map(summary), nextCursor: rows.length > limit && last ? btoa(JSON.stringify([last.createdAt, last.id])) : null };
}
async function detail(env: CommerceEnv, auth: Authority, orderId: string): Promise<OrderDetail> {
  const selected = operationalMerchantQuery(auth), scope = `(${selected.sql})`;
  const [authority, orders, items, attempts, notifications] = await env.DB.batch([
    env.DB.prepare(selected.sql).bind(...selected.bindings),
    env.DB.prepare(`SELECT ${orderColumns},(SELECT owner_user_id FROM merchant WHERE merchant.id=commerce_order.merchant_id) AS ownerUserId FROM commerce_order WHERE id=? AND merchant_id=${scope}`).bind(orderId, ...selected.bindings),
    env.DB.prepare(`SELECT product_id AS productId,name,unit_price_minor AS unitPriceMinor,quantity,image_url AS imageUrl FROM commerce_order_item WHERE order_id IN(SELECT id FROM commerce_order WHERE id=? AND merchant_id=${scope}) ORDER BY product_id`).bind(orderId, ...selected.bindings),
    env.DB.prepare(`SELECT attempt_number AS attemptNumber,merchant_oid AS merchantOid,status,created_at AS createdAt,released_at AS releasedAt,settled_at AS settledAt FROM payment_attempt WHERE order_id=? AND merchant_id=${scope} ORDER BY attempt_number`).bind(orderId, ...selected.bindings),
    env.DB.prepare(`SELECT n.kind,n.status,d.status AS deliveryStatus,n.attempts,n.last_error AS errorCode,n.sent_at AS sentAt FROM notification_outbox n JOIN commerce_order o ON o.id=n.order_id LEFT JOIN email_delivery d ON d.provider_message_id=n.provider_message_id WHERE o.id=? AND o.merchant_id=${scope} ORDER BY n.kind`).bind(orderId, ...selected.bindings),
  ]) as [D1Result, D1Result<OrderRow & {ownerUserId:string}>, D1Result<OrderItem>, D1Result<OrderDetail["attempts"][number]>, D1Result<OrderNotification>];
  if (!authority.results.length) throw new CommerceError(404, "store_not_found");
  const order = orders.results[0];
  if (!order) throw new CommerceError(404, "order_not_found");
  return { ...summary(order), demoMode: demoMode(env, order.ownerUserId), storeName: order.storeName, customer: { name: order.customerName, email: order.customerEmail, phone: order.customerPhone, address: order.customerAddress }, consentAt: order.consentAt, publicationRevision: order.publicationRevision, siteRevision: order.siteRevision, items: items.results, attempts: attempts.results, notifications: notifications.results };
}
async function fulfill(env: CommerceEnv, auth: Authority, orderId: string): Promise<OrderDetail> {
  const current = await detail(env, auth, orderId);
  if (current.paymentStatus !== "paid" || current.isTest && !current.demoMode) throw new CommerceError(409, "fulfillment_requires_live_payment");
  if (current.fulfillmentStatus === "fulfilled") return current;
  const now = Date.now(), auditId = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE commerce_order SET fulfillment_status='fulfilled',fulfilled_at=? WHERE id=? AND merchant_id=? AND payment_status='paid' AND fulfillment_status='unfulfilled' AND EXISTS(SELECT 1 FROM merchant WHERE merchant.id=commerce_order.merchant_id AND (commerce_order.is_test=0 OR merchant.owner_user_id=?) AND ${operationalGuard})`).bind(now, orderId, auth.merchantId, demoAccountId(env), auth.userId, auth.sessionId),
    env.DB.prepare(`INSERT INTO commerce_audit(id,merchant_id,order_id,actor_user_id,action,created_at) SELECT ?,co.merchant_id,co.id,?,'order_fulfilled',? FROM commerce_order co JOIN merchant ON merchant.id=co.merchant_id WHERE changes()=1 AND co.id=? AND co.merchant_id=? AND co.fulfilled_at=? AND ${operationalGuard}`).bind(auditId, auth.userId, now, orderId, auth.merchantId, now, auth.userId, auth.sessionId),
  ]);
  if (!results[0]?.meta.changes) {
    const fresh = await detail(env, auth, orderId);
    if (fresh.fulfillmentStatus !== "fulfilled") throw new CommerceError(409, "authority_changed");
    return fresh;
  }
  return detail(env, auth, orderId);
}
export type CommerceReadEnv = Pick<CommerceEnv, "DB" | "AUTH_ORIGIN" | "ALLOW_LIVE_PAYMENTS" | "APP_ENV" | "DEMO_ACCOUNT_ID">;
export type CommerceSnapshotResults = [
  D1Result<{id:string;ownerUserId:string;verifiedAt:number|null;status:string;liveRevision:number;liveSiteRevision:number;siteRevision:number}>,
  D1Result<Pick<OverviewResponse, "paidOrders" | "pendingOrders" | "failedOrders" | "unfulfilledOrders">>,
  D1Result<OverviewResponse["revenue"][number]>,
  D1Result<Pick<OverviewResponse, "products" | "liveProducts" | "bindings">>,
  D1Result<OrderRow>,
  D1Result<PaymentStore>,
];
export function commerceSnapshotStatements(env: CommerceReadEnv, selection: MerchantSelection, auth: SessionAuthority) {
  const db = env.DB, selected = `(${selection.sql})`, bindings = selection.bindings, demoOwner = demoAccountId(env);
  return [
    db.prepare(`SELECT merchant.id,merchant.owner_user_id AS ownerUserId,merchant.verified_at AS verifiedAt,merchant.status,merchant.live_revision AS liveRevision,merchant.live_site_revision AS liveSiteRevision,merchant.site_revision AS siteRevision FROM merchant WHERE merchant.id=${selected}`).bind(...bindings),
    db.prepare(`SELECT COALESCE(SUM(payment_status='paid' AND (is_test=0 OR merchant.owner_user_id=?)),0) AS paidOrders,COALESCE(SUM(payment_status='pending'),0) AS pendingOrders,COALESCE(SUM(payment_status='failed'),0) AS failedOrders,COALESCE(SUM(payment_status='paid' AND (is_test=0 OR merchant.owner_user_id=?) AND fulfillment_status='unfulfilled'),0) AS unfulfilledOrders FROM commerce_order JOIN merchant ON merchant.id=commerce_order.merchant_id WHERE merchant_id=${selected}`).bind(demoOwner, demoOwner, ...bindings),
    db.prepare(`SELECT commerce_order.currency,SUM(amount_minor) AS amountMinor FROM commerce_order JOIN merchant ON merchant.id=commerce_order.merchant_id WHERE merchant_id=${selected} AND payment_status='paid' AND (is_test=0 OR merchant.owner_user_id=?) AND paid_event_id IS NOT NULL GROUP BY commerce_order.currency`).bind(...bindings, demoOwner),
    db.prepare(`SELECT (SELECT COUNT(*) FROM catalog_product WHERE merchant_id=${selected} AND channel='draft' AND status!='archived') AS products,(SELECT COUNT(*) FROM catalog_product WHERE merchant_id=${selected} AND channel='live' AND status='active') AS liveProducts,(SELECT COUNT(*) FROM catalog_binding WHERE merchant_id=${selected} AND channel='draft') AS bindings`).bind(...bindings, ...bindings, ...bindings),
    db.prepare(`SELECT ${orderColumns} FROM commerce_order WHERE merchant_id=${selected} ORDER BY created_at DESC,id DESC LIMIT 5`).bind(...bindings),
    db.prepare(`SELECT ${paymentStoreColumns} FROM merchant ${paymentStoreJoins} WHERE merchant.id=${selected} AND ${ownerGuard}`).bind(...bindings, auth.userId, auth.sessionId),
  ];
}
export function commerceSnapshot(env: CommerceReadEnv, results: CommerceSnapshotResults): WorkspaceInitial | null {
  const [storeRows, countRows, revenueRows, catalogRows, recentRows, paymentRows] = results;
  const store = storeRows.results[0];
  if (!store) return null;
  const counts = countRows.results[0], revenue = revenueRows.results, catalog = catalogRows.results[0], recent = recentRows.results;
  const paymentStore = paymentRows.results[0];
  const payments = paymentStore ? paymentSettings(env, paymentStore) : null;
  const overview: OverviewResponse = { demoMode: demoMode(env, store.ownerUserId), revenue, paidOrders: counts?.paidOrders ?? 0, pendingOrders: counts?.pendingOrders ?? 0, failedOrders: counts?.failedOrders ?? 0, unfulfilledOrders: counts?.unfulfilledOrders ?? 0, products: catalog?.products ?? 0, liveProducts: catalog?.liveProducts ?? 0, bindings: catalog?.bindings ?? 0, recentOrders: recent.map(summary), checklist: payments ? [{ id: "site", label: "Site kurulumu doğrulandı", complete: Boolean(store.verifiedAt) }, { id: "products", label: "Satılabilir ürünler eklendi", complete: (catalog?.products ?? 0) > 0 }, { id: "bindings", label: "Mevcut satış düğmeleri eşlendi", complete: (catalog?.bindings ?? 0) > 0 }, { id: "publish", label: "Mağaza yayına alındı", complete: store.status === "live" && store.liveRevision > 0 && store.liveSiteRevision === store.siteRevision }, { id: "payment", label: "PayTR ve ödeme etkinleştirildi", complete: payments.readiness }] : [{ id: "products", label: "Satılabilir ürünler eklendi", complete: (catalog?.products ?? 0) > 0 }] };
  return payments ? { role: "owner", merchantId: store.id, overview, payments } : { role: "staff", merchantId: store.id, overview };
}
async function overview(env: CommerceEnv, auth: Authority): Promise<OverviewResponse> {
  const results = await env.DB.batch(commerceSnapshotStatements(env, operationalMerchantQuery(auth), auth)) as CommerceSnapshotResults;
  const snapshot = commerceSnapshot(env, results);
  if (!snapshot) throw new CommerceError(404, "store_not_found");
  return snapshot.overview;
}
async function salesOverview(env: CommerceEnv, auth: Authority): Promise<SalesOverviewResponse> {
  const selection = operationalMerchantQuery(auth);
  const store = await env.DB.prepare(`SELECT time_zone AS timeZone,owner_user_id AS ownerUserId FROM merchant WHERE merchant.id=(${selection.sql})`).bind(...selection.bindings).first<{ timeZone: string; ownerUserId: string }>();
  if (!store) throw new CommerceError(404, "store_not_found");
  const parts = new Intl.DateTimeFormat("en", { timeZone: store.timeZone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(Date.now());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value;
  const through = `${part("year")}-${part("month")}-${part("day")}`;
  const calendar = new Date(`${through}T00:00:00Z`);
  calendar.setUTCDate(calendar.getUTCDate() - 29);
  const from = calendar.toISOString().slice(0, 10);
  const buckets: { date: string; start: number; end: number }[] = [];
  let start = localDayBoundary(from, store.timeZone);
  for (let index = 0; index < 30; index++) {
    const date = calendar.toISOString().slice(0, 10);
    const end = localDayBoundary(date, store.timeZone, true);
    buckets.push({ date, start, end });
    start = end;
    calendar.setUTCDate(calendar.getUTCDate() + 1);
  }
  const rows = (await env.DB.prepare(`
    WITH selected AS (${selection.sql}),
      days AS (SELECT json_extract(value,'$.date') AS date,json_extract(value,'$.start') AS start,json_extract(value,'$.end') AS end FROM json_each(?))
    SELECT days.date,o.currency,COALESCE(SUM(o.amount_minor),0) AS amountMinor,COUNT(o.id) AS paidOrders
    FROM days CROSS JOIN selected JOIN merchant ON merchant.id=selected.id
    LEFT JOIN commerce_order o ON o.merchant_id=selected.id AND o.payment_status='paid'
      AND (o.is_test=0 OR merchant.owner_user_id=?) AND o.paid_event_id IS NOT NULL AND o.paid_at>=days.start AND o.paid_at<days.end
    GROUP BY days.date,o.currency ORDER BY days.date,o.currency
  `).bind(...selection.bindings, JSON.stringify(buckets), demoAccountId(env)).all<{ date: string; currency: CommerceCurrency | null; amountMinor: number; paidOrders: number }>()).results;
  if (!rows.length) throw new CommerceError(404, "store_not_found");
  const days: { date: string; revenue: { currency: CommerceCurrency; amountMinor: number }[]; paidOrders: number }[] = [];
  for (const row of rows) {
    let day = days.at(-1);
    if (!day || day.date !== row.date) {
      day = { date: row.date, revenue: [], paidOrders: 0 };
      days.push(day);
    }
    day.paidOrders += row.paidOrders;
    if (row.currency !== null) day.revenue.push({ currency: row.currency, amountMinor: row.amountMinor });
  }
  return { demoMode: demoMode(env, store.ownerUserId), timeZone: store.timeZone, from, through, days };
}
async function cors(request: Request, env: CommerceEnv, response: Response): Promise<Response> {
  const origin = request.headers.get("Origin");
  if (!origin) return response;
  let allowed = origin === new URL(env.AUTH_ORIGIN).origin;
  if (!allowed) allowed = Boolean(await env.DB.prepare("SELECT id FROM merchant WHERE site_origin=? AND status='live' LIMIT 1").bind(origin).first());
  if (!allowed) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin); headers.set("Vary", "Origin"); headers.set("Access-Control-Allow-Headers", "Content-Type,Authorization"); headers.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS"); headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

export function createCommerceHandlers(dependencies: Dependencies): CommerceHandlers {
  async function handleCommerceRequest(request: Request, env: CommerceEnv, _ctx: Context): Promise<Response | null> {
    const url = new URL(request.url), path = url.pathname;
    const privateRoute = /^\/api\/merchants\/([^/]+)\/(payments(?:\/test)?|orders(?:\/[^/]+(?:\/fulfill)?)?|overview(?:\/sales)?)$/.exec(path);
    const publicOrder = /^\/api\/public\/orders\/([^/]+)\/(status|retry)$/.exec(path);
    const isPublic = path === "/api/public/checkout" || path === "/api/public/checkout/context" || Boolean(publicOrder);
    if (!privateRoute && !isPublic && path !== "/api/payments/paytr/callback") return null;
    let response: Response;
    try {
      validateEnvironment(env);
      if (isPublic && request.method === "OPTIONS") response = new Response(null, { status: 204 });
      else if (path === "/api/payments/paytr/callback") {
        if (request.method !== "POST") throw new CommerceError(405, "method_not_allowed");
        response = await callback(request, env);
      } else if (path === "/api/public/checkout/context") {
        if (request.method !== "POST") throw new CommerceError(405, "method_not_allowed");
        response = json(await checkoutContext(request, env));
      } else if (path === "/api/public/checkout") {
        if (request.method !== "POST") throw new CommerceError(405, "method_not_allowed");
        const input = parseCheckout(await inputJson(request, 32768));
        const admitted = await admit(request, env, input, false);
        response = json(await checkoutDto(env, admitted.created ? await initiate(request, env, admitted.order, dependencies.provider) : admitted.order));
      } else if (publicOrder) {
        if (publicOrder[2] === "status" && request.method === "GET") response = json(await statusDto(env, await buyerOrder(request, env, publicOrder[1])));
        else if (publicOrder[2] === "retry" && request.method === "POST") response = json(await retry(request, env, publicOrder[1], dependencies.provider));
        else throw new CommerceError(405, "method_not_allowed");
      } else if (privateRoute) {
        const merchantId = decodeURIComponent(privateRoute[1]), resource = privateRoute[2];
        if (request.method !== "GET" && request.headers.get("Origin") !== new URL(env.AUTH_ORIGIN).origin) throw new CommerceError(403, "invalid_origin");
        const auth = await sessionAuthority(request, env, merchantId);
        const guard = resource.startsWith("payments") ? ownerGuard : operationalGuard;
        const allowed = await env.DB.prepare(`SELECT merchant.id FROM merchant WHERE merchant.id=? AND ${guard}`).bind(merchantId, auth.userId, auth.sessionId).first();
        if (!allowed) throw new CommerceError(404, "store_not_found");
        if (resource === "payments" && request.method === "GET") response = json(await settings(env, auth));
        else if (resource === "payments" && request.method === "PUT") response = json(await saveSettings(request, env, auth));
        else if (resource === "payments/test" && request.method === "POST") {
          const input = await inputJson(request, 8192), store = await getStore(env, merchantId);
          const checkout = parseCheckout({ merchantId, installationToken: "", siteRevision: store.siteRevision, publicationRevision: store.liveRevision, idempotencyKey: input.idempotencyKey, items: [{ productId: input.productId, quantity: 1 }], customer: input.customer, consent: input.consent });
          const admitted = await admit(request, env, checkout, true, auth);
          response = json(await checkoutDto(env, admitted.created ? await initiate(request, env, admitted.order, dependencies.provider) : admitted.order));
        } else if (resource === "orders" && request.method === "GET") response = json(await listOrders(url, env, auth));
        else if (resource === "overview" && request.method === "GET") response = json(await overview(env, auth));
        else if (resource === "overview/sales" && request.method === "GET") response = json(await salesOverview(env, auth));
        else {
          const match = /^orders\/([^/]+)(\/fulfill)?$/.exec(resource);
          if (match && !match[2] && request.method === "GET") response = json(await detail(env, auth, decodeURIComponent(match[1])));
          else if (match?.[2] && request.method === "POST") response = json({ order: await fulfill(env, auth, decodeURIComponent(match[1])) });
          else throw new CommerceError(405, "method_not_allowed");
        }
      } else return null;
    } catch (error) {
      response = error instanceof CommerceError ? json({ error: error.code }, error.status) : error instanceof RangeError ? json({ error: "request_too_large" }, 413) : error instanceof TypeError || error instanceof SyntaxError ? json({ error: "invalid_request" }, 400) : json({ error: "commerce_unavailable" }, 503);
    }
    return isPublic ? cors(request, env, response) : response;
  }
  async function runCommerceMaintenance(env: CommerceEnv, _ctx: Context): Promise<void> {
    validateEnvironment(env);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("UPDATE commerce_order SET payment_status='expired' WHERE payment_status IN('pending','failed') AND expires_at<=?").bind(now),
      env.DB.prepare("UPDATE payment_attempt SET status='expired' WHERE status IN('preparing','ready','released','ambiguous') AND EXISTS(SELECT 1 FROM commerce_order WHERE commerce_order.id=payment_attempt.order_id AND commerce_order.payment_status='expired')"),
      env.DB.prepare("DELETE FROM checkout_session WHERE expires_at<=?").bind(now),
    ]);
    await consumeOutbox(env, dependencies.sendEmail);
  }
  return { handleCommerceRequest, runCommerceMaintenance };
}

const runtimeCommerce = createCommerceHandlers({ provider: paytrPaymentProvider, sendEmail });
export async function handleCommerceRequest(request: Request, env: CommerceEnv, ctx: Context): Promise<Response | null> {
  const unavailable = paymentInitiationBoundary(request);
  if (unavailable) return new URL(request.url).pathname.startsWith("/api/public/") ? cors(request, env, unavailable) : unavailable;
  return runtimeCommerce.handleCommerceRequest(request, env, ctx);
}
export const runCommerceMaintenance = runtimeCommerce.runCommerceMaintenance;
