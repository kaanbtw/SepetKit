import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { Miniflare } from "miniflare";
import type { D1Database } from "@cloudflare/workers-types/experimental";
import type { BuyerOrderStatus, CheckoutCustomer, CheckoutRequest, CheckoutResponse, CommerceCurrency, OrderItem } from "@sepetkit/contracts/commerce";
import type { PaytrCredentials } from "@sepetkit/api/tooling/paytr";
import { canonicalCartAppearance,DEFAULT_CART_APPEARANCE,parseAppearanceSnapshot } from "@sepetkit/contracts/cart-appearance";
import { parseStoreDocument,type Binding } from "@sepetkit/contracts/editor-document";
import { repositoryPaths } from "./repository-paths";

type BoundaryRequest = Readonly<{ url: string; method: string; headers: { get(name: string): string | null }; text(): Promise<string>; json(): Promise<unknown> }>;
type ExpectedPayment = Readonly<{ credentials: PaytrCredentials; customer: CheckoutCustomer; items: readonly OrderItem[]; amountMinor: number; currency: CommerceCurrency; isTest: boolean }>;
type PaymentCall = Readonly<{ merchantOid: string; form: URLSearchParams; token: string; credentials: PaytrCredentials }>;
type ReceiptCall = Readonly<{ recipient: string; subject: string; text: string; html: string; idempotencyKey: string; providerId: string }>;
type PaymentPlan =
  | Readonly<{ kind: "ready" | "rejected" | "ambiguous"; expected: ExpectedPayment }>
  | Readonly<{ kind: "blocked"; expected: ExpectedPayment; entered: (call: PaymentCall) => void; released: Promise<void> }>;
type ReceiptPolicy = "ambiguous_once" | "rejected";
type StoreFixture = Readonly<{ id: string; siteOrigin: string; installationToken: string; siteRevision: number; publicationRevision: number; draftRevision: number; name: string; items: readonly OrderItem[] }>;
type OrderState = { id: string; paymentStatus: string; paidEventId: string | null; paidAt: number | null; activeAttemptId: string; amountMinor: number; currency: string; isTest: number; storeName: string; accessKeyVersion: string };
type AttemptState = { id: string; credentialVersionId: string; merchantOid: string; attemptNumber: number; status: string; providerToken: string | null; terminalEventId: string | null; releasedAt: number | null };
type OutboxState = { kind: string; status: string; attempts: number; idempotencyKey: string; providerMessageId: string | null; lastError: string | null; firstAttemptAt: number | null };
type PublicConfigRead = Readonly<{ kind: "modified"; etag: string; value: Record<string, unknown> }> | Readonly<{ kind: "unchanged"; etag: string }>;
export type CommerceAcceptanceOptions = Readonly<{ runtime: Miniflare; origin: string; ownerCookie: string; ownerEmail: string; fixture: CommerceFixture; fixtureOtp: ReadonlyMap<string, string>; injectedPaymentRequest: (request: Request) => Promise<Response>; rotateEncryptionKey: () => Promise<void>; setPaymentPolicy: (appEnv: string, allowLivePayments: string | undefined) => Promise<void> }>;

const credentialsA: PaytrCredentials = { merchantId: "123456", merchantKey: "acceptance-key-a-0123456789", merchantSalt: "acceptance-salt-a-0123456789" };
const credentialsB: PaytrCredentials = { merchantId: "234567", merchantKey: "acceptance-key-b-0123456789", merchantSalt: "acceptance-salt-b-0123456789" };
const credentialsC: PaytrCredentials = { merchantId: "345678", merchantKey: "acceptance-key-c-0123456789", merchantSalt: "acceptance-salt-c-0123456789" };
const customer: CheckoutCustomer = { name: "Deniz Acceptance", email: "buyer-smoke@sepetkit.example", phone: "+905550000001", address: "Acceptance fixture address 12" };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function object(value: unknown): Record<string, unknown> {
  assert(isObject(value), "Expected an HTTP JSON object");
  return value;
}
function text(value: unknown, label: string): string {
  assert(typeof value === "string", label);
  return value;
}
function integer(value: unknown, label: string): number {
  assert(typeof value === "number" && Number.isSafeInteger(value), label);
  return value;
}
function same(actual: unknown, expected: unknown, label: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), label);
}
function parseItems(value: unknown): OrderItem[] {
  assert(Array.isArray(value), "Order response contains snapshot items");
  return value.map(entry => {
    const item = object(entry);
    return { productId: text(item.productId, "Snapshot product ID"), name: text(item.name, "Snapshot product name"), unitPriceMinor: integer(item.unitPriceMinor, "Snapshot integer price"), quantity: integer(item.quantity, "Snapshot integer quantity"), imageUrl: text(item.imageUrl, "Snapshot image URL") };
  });
}
function parseStatus(input: unknown): BuyerOrderStatus {
  const value = object(input);
  assert(value.status === "pending" || value.status === "paid" || value.status === "failed" || value.status === "expired", "Buyer response contains a payment state");
  assert(value.fulfillmentStatus === "unfulfilled" || value.fulfillmentStatus === "fulfilled", "Buyer response contains a separate fulfillment state");
  assert(value.currency === "TRY" || value.currency === "USD" || value.currency === "EUR", "Buyer response contains supported currency");
  assert(typeof value.isTest === "boolean" && typeof value.canRetry === "boolean", "Buyer response contains test/retry flags");
  assert(value.paymentUrl === null || typeof value.paymentUrl === "string", "Buyer payment URL is nullable");
  assert(value.paymentRestriction === null || value.paymentRestriction === "live_payments_disabled", "Buyer response contains an explicit nullable payment restriction");
  return { orderPublicId: text(value.orderPublicId, "Buyer public ID"), status: value.status, fulfillmentStatus: value.fulfillmentStatus, amountMinor: integer(value.amountMinor, "Buyer integer total"), currency: value.currency, isTest: value.isTest, canRetry: value.canRetry, expiresAt: integer(value.expiresAt, "Buyer expiry"), paymentUrl: value.paymentUrl, paymentRestriction: value.paymentRestriction };
}
function parseCheckout(input: unknown): CheckoutResponse {
  const value = object(input);
  const token = text(value.orderAccessToken, "Checkout issues a buyer capability");
  assert(/^[0-9a-f]{64}$/.test(token), "Buyer capability has the documented shape");
  return { ...parseStatus(value), orderAccessToken: token, statusUrl: text(value.statusUrl, "Checkout status URL"), items: parseItems(value.items) };
}
async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
  const deadline = Promise.withResolvers<never>();
  const timer = setTimeout(() => deadline.reject(new Error(label)), 15_000);
  try { return await Promise.race([pending, deadline.promise]); }
  finally { clearTimeout(timer); }
}
function callbackForm(call: PaymentCall, status: "success" | "failed", amount: string, credentials = call.credentials): URLSearchParams {
  return new URLSearchParams({ merchant_oid: call.merchantOid, status, total_amount: amount, hash: createHmac("sha256", credentials.merchantKey).update(call.merchantOid + credentials.merchantSalt + status + amount).digest("base64"), payment_type: "card", ...(call.form.get("test_mode") === "1" ? { test_mode: "1" } : {}), ...(status === "success" ? { payment_amount: text(call.form.get("payment_amount"), "Original PayTR order amount"), currency: text(call.form.get("currency"), "Original PayTR currency") } : { failed_reason_code: "0", failed_reason_msg: "Isolated fixture failure" }) });
}

export class CommerceFixture {
  readonly payments: PaymentCall[] = [];
  readonly receipts: ReceiptCall[] = [];
  readonly acceptedReceipts = new Map<string, string>();
  readonly receiptPolicies = new Map<string, ReceiptPolicy>();
  readonly #plans: PaymentPlan[] = [];
  readonly #failures: string[] = [];
  readonly #origin: string;
  readonly #serve: boolean;
  constructor(origin: string, serve: boolean) { this.#origin = origin; this.#serve = serve; }
  plan(plan: PaymentPlan): void { this.#plans.push(plan); }
  assertHealthy(): void {
    assert(this.#failures.length === 0, this.#failures.join("; "));
  }
  assertConsumed(): void {
    this.assertHealthy();
    assert(this.#plans.length === 0, "Every expected official PayTR get-token call was exercised");
  }
  async writeServeCredentials(): Promise<void> {
    await writeFile(repositoryPaths.paymentCredentialsFixtureFile, JSON.stringify(credentialsA));
  }
  async handle(request: BoundaryRequest): Promise<Response> {
    try {
      const url = new URL(request.url);
      assert(url.href === "https://www.paytr.com/odeme/api/get-token", "Only the official PayTR get-token boundary may be simulated");
      assert(request.method === "POST", "PayTR initiation uses POST");
      assert(request.headers.get("Content-Type")?.split(";")[0] === "application/x-www-form-urlencoded", "PayTR receives an official form");
      const form = new URLSearchParams(await request.text());
      const plan = this.#plans.shift();
      assert(plan || this.#serve, "Unexpected PayTR initiation without an acceptance expectation");
      const credentials = plan?.expected.credentials ?? credentialsA;
      this.#verifyForm(form, credentials, plan?.expected);
      const call: PaymentCall = { merchantOid: text(form.get("merchant_oid"), "PayTR merchant order ID"), form, token: `acceptance_token_${this.payments.length + 1}`, credentials };
      this.payments.push(call);
      if (this.#serve) await writeFile(repositoryPaths.paytrFixtureFile, JSON.stringify({ token: call.token, successForm: callbackForm(call, "success", text(form.get("payment_amount"), "PayTR amount")).toString(), failureForm: callbackForm(call, "failed", "0").toString(), returnUrl: form.get("merchant_ok_url") }));
      if (plan?.kind === "blocked") {
        plan.entered(call);
        await bounded(plan.released, "Blocked PayTR acceptance boundary was not released");
      }
      if (plan?.kind === "rejected") return Response.json({ status: "failed", reason: "isolated acceptance rejection" });
      if (plan?.kind === "ambiguous") return new Response("isolated acceptance unavailable", { status: 503 });
      return Response.json({ status: "success", token: call.token });
    } catch (error) {
      const failure = error instanceof Error && error.name === "AssertionError" ? error.message : "PayTR boundary validation failed";
      this.#failures.push(failure);
      throw new Error(failure);
    }
  }
  #verifyForm(form: URLSearchParams, credentials: PaytrCredentials, expected?: ExpectedPayment): void {
    const fields = ["merchant_id", "user_ip", "merchant_oid", "email", "payment_amount", "user_basket", "paytr_token", "no_installment", "max_installment", "currency", "test_mode", "user_name", "user_address", "user_phone", "merchant_ok_url", "merchant_fail_url", "timeout_limit", "debug_on", "lang"];
    same([...form.keys()].sort(), [...fields].sort(), "Official PayTR form has exactly the supported fields without duplicates");
    assert(form.get("merchant_id") === credentials.merchantId, "PayTR uses the pinned dummy merchant credentials");
    assert(/^[A-Za-z0-9]{1,64}$/.test(form.get("merchant_oid") ?? ""), "PayTR merchant_oid is unique alphanumeric");
    assert(!this.payments.some(call => call.merchantOid === form.get("merchant_oid")), "Each payment attempt has a distinct merchant_oid");
    const amount = form.get("payment_amount") ?? "";
    assert(/^[1-9]\d*$/.test(amount) && Number.isSafeInteger(Number(amount)), "PayTR amount is a positive integer in minor units");
    same([form.get("no_installment"), form.get("max_installment"), form.get("timeout_limit"), form.get("debug_on"), form.get("lang")], ["1", "0", "30", "0", "tr"], "Official fixed PayTR options are explicit");
    assert(form.get("currency") === "TL" || form.get("currency") === "USD" || form.get("currency") === "EUR", "PayTR currency uses official TL mapping");
    assert(form.get("test_mode") === "0" || form.get("test_mode") === "1", "PayTR test mode is explicit");
    if (this.#serve) assert(form.get("test_mode") === "1", "Loopback UI fixture never admits live provider mode");
    const name = text(form.get("user_name"), "PayTR customer name");
    const address = text(form.get("user_address"), "PayTR customer address");
    const phone = text(form.get("user_phone"), "PayTR customer phone");
    const email = text(form.get("email"), "PayTR customer email");
    assert(name.length >= 2 && name.length <= 60 && !/[\u0000-\u001f\u007f]/.test(name), "Official PayTR name boundary is 60 characters");
    assert(address.length >= 5 && address.length <= 400 && !/[\u0000-\u001f\u007f]/.test(address), "Official PayTR address boundary is 400 characters");
    assert(/^[+0-9() .-]{7,20}$/.test(phone), "Official PayTR phone boundary is 20 characters");
    assert(email.length <= 100 && /^[\x21-\x7e]+$/.test(email) && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email), "Official PayTR email boundary is 100 ASCII characters");
    const basket = form.get("user_basket") ?? "";
    const decoded: unknown = JSON.parse(Buffer.from(basket, "base64").toString("utf8"));
    assert(Array.isArray(decoded) && decoded.length > 0, "PayTR basket is base64 UTF-8 JSON");
    let total = 0;
    for (const entry of decoded) {
      assert(Array.isArray(entry) && entry.length === 3 && typeof entry[0] === "string" && typeof entry[1] === "string" && /^\d+\.\d{2}$/.test(entry[1]) && typeof entry[2] === "number" && Number.isInteger(entry[2]) && entry[2] >= 1 && entry[2] <= 99, "PayTR basket entries have Unicode names, exact decimal prices and integer quantities");
      const [whole, minor] = entry[1].split(".");
      total += (Number(whole) * 100 + Number(minor)) * entry[2];
    }
    assert(total === Number(amount), "Independently summed basket equals the authoritative minor-unit total");
    const message = credentials.merchantId + form.get("user_ip") + form.get("merchant_oid") + form.get("email") + amount + basket + "1" + "0" + form.get("currency") + form.get("test_mode") + credentials.merchantSalt;
    assert(form.get("paytr_token") === createHmac("sha256", credentials.merchantKey).update(message).digest("base64"), "Independent Node HMAC verifies the emitted official PayTR signing concatenation");
    assert(!form.has("merchant_key") && !form.has("merchant_salt"), "Raw signing secrets are never submitted as provider form fields");
    const returnUrl = new URL(text(form.get("merchant_ok_url"), "PayTR return URL"));
    assert(returnUrl.origin === this.#origin && returnUrl.pathname === "/checkout/result" && !returnUrl.search && returnUrl.hash.length > 1, "PayTR returns to the configured result route with a fragment-only buyer capability");
    assert(form.get("merchant_ok_url") === form.get("merchant_fail_url"), "Both redirects use the same untrusted result page");
    if (expected) {
      assert(Number(amount) === expected.amountMinor, "PayTR receives the exact expected authoritative total");
      assert(form.get("test_mode") === (expected.isTest ? "1" : "0"), "PayTR uses the snapshotted payment mode");
      assert(form.get("currency") === (expected.currency === "TRY" ? "TL" : expected.currency), "PayTR uses the snapshotted currency");
      same([form.get("user_name"), form.get("email"), form.get("user_phone"), form.get("user_address")], [expected.customer.name, expected.customer.email, expected.customer.phone, expected.customer.address], "PayTR receives the snapshotted validated customer");
      const encoded = Buffer.from(JSON.stringify(expected.items.map(item => [item.name, `${Math.floor(item.unitPriceMinor / 100)}.${String(item.unitPriceMinor % 100).padStart(2, "0")}`, item.quantity])), "utf8").toString("base64");
      assert(basket === encoded, "Independent UTF-8 basket serialization matches immutable products, prices and quantities");
    }
  }
  async receipt(request: BoundaryRequest, input: unknown): Promise<Response> {
    try {
      const value = object(input);
      assert(Array.isArray(value.to) && value.to.length === 1, "Receipt is addressed to one snapshotted recipient");
      const key = text(request.headers.get("Idempotency-Key"), "Resend receives a stable receipt idempotency key");
      assert(/^sepetkit-paid-[0-9a-f-]+-(customer_paid|merchant_paid)$/.test(key), "Receipt idempotency key is stable per order and notification kind");
      const providerId = this.acceptedReceipts.get(key) ?? `acceptance-receipt-${this.acceptedReceipts.size + 1}`;
      const call: ReceiptCall = { recipient: text(value.to[0], "Receipt recipient"), subject: text(value.subject, "Receipt subject"), text: text(value.text, "Receipt text"), html: text(value.html, "Receipt HTML"), idempotencyKey: key, providerId };
      this.receipts.push(call);
      const policy = this.receiptPolicies.get(key);
      if (policy === "rejected") return Response.json({ message: "isolated permanent rejection" }, { status: 422 });
      this.acceptedReceipts.set(key, providerId);
      if (policy === "ambiguous_once" && this.receipts.filter(receipt => receipt.idempotencyKey === key).length === 1) return new Response("isolated lost provider acknowledgment", { status: 503 });
      return Response.json({ id: providerId });
    } catch (error) {
      const failure = error instanceof Error && error.name === "AssertionError" ? error.message : "Receipt boundary validation failed";
      this.#failures.push(failure);
      throw new Error(failure);
    }
  }
}

export async function runInjectedCommerceAcceptance(options: CommerceAcceptanceOptions): Promise<void> {
  const { runtime, origin, fixture, ownerCookie, ownerEmail } = options;
  let db: D1Database = await runtime.getD1Database("DB");
  let requestNumber = 0;
  const request = async (path: string, method = "GET", body?: unknown, cookie?: string, requestOrigin: string | null = origin, bearer?: string) => {
    const url = new URL(path, origin);
    const init = { method, headers: { ...(requestOrigin ? { Origin: requestOrigin } : {}), "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${++requestNumber % 250 + 1}`, ...(cookie ? { Cookie: cookie } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) };
    const paymentMutation = method !== "GET" && (path === "/api/public/checkout" || path === "/api/public/checkout/context" || /^\/api\/public\/orders\/[^/]+\/retry$/.test(path) || /^\/api\/merchants\/[^/]+\/payments(?:\/test)?$/.test(path));
    const result = paymentMutation ? await options.injectedPaymentRequest(new Request(url, init)) : await runtime.dispatchFetch(url, init);
    fixture.assertHealthy();
    return result;
  };
  const expectJson = async (response: { status: number; json(): Promise<unknown> }, status: number, label: string): Promise<Record<string, unknown>> => {
    assert(response.status === status, `${label}: expected HTTP ${status}, received ${response.status}`);
    return object(await response.json());
  };
  const reject = async (response: { status: number; json(): Promise<unknown> }, status: number, label: string): Promise<void> => { await expectJson(response, status, label); };
  const getOrder = async (order: CheckoutResponse): Promise<OrderState> => {
    const row = await db.prepare("SELECT id,payment_status AS paymentStatus,paid_event_id AS paidEventId,paid_at AS paidAt,active_attempt_id AS activeAttemptId,amount_minor AS amountMinor,currency,is_test AS isTest,store_name AS storeName,access_key_version AS accessKeyVersion FROM commerce_order WHERE public_id=?").bind(order.orderPublicId).first<OrderState>();
    assert(row, "Checkout persists the actual D1 order");
    return row;
  };
  const getAttempt = async (order: CheckoutResponse): Promise<AttemptState> => {
    const row = await db.prepare("SELECT pa.id,pa.credential_version_id AS credentialVersionId,pa.merchant_oid AS merchantOid,pa.attempt_number AS attemptNumber,pa.status,pa.provider_token AS providerToken,pa.terminal_event_id AS terminalEventId,pa.released_at AS releasedAt FROM payment_attempt pa JOIN commerce_order co ON co.active_attempt_id=pa.id WHERE co.public_id=?").bind(order.orderPublicId).first<AttemptState>();
    assert(row, "Checkout persists the actual active D1 attempt");
    return row;
  };
  const count = async (table: "commerce_order" | "checkout_session" | "payment_attempt" | "payment_event" | "notification_outbox" | "commerce_audit", column: "public_id" | "order_id" | "attempt_id", value: string): Promise<number> => {
    const row = await db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column}=?`).bind(value).first<{ count: number }>();
    assert(row, "D1 count returns a row");
    return row.count;
  };
  const outbox = async (order: CheckoutResponse): Promise<OutboxState[]> => {
    const saved = await getOrder(order);
    return (await db.prepare("SELECT kind,status,attempts,idempotency_key AS idempotencyKey,provider_message_id AS providerMessageId,last_error AS lastError,first_attempt_at AS firstAttemptAt FROM notification_outbox WHERE order_id=? ORDER BY kind").bind(saved.id).all<OutboxState>()).results;
  };
  const status = async (order: CheckoutResponse, requestOrigin: string | null = origin): Promise<BuyerOrderStatus> => {
    const response = await request(new URL(order.statusUrl).pathname, "GET", undefined, undefined, requestOrigin, order.orderAccessToken);
    assert(response.headers.get("Cache-Control") === "no-store", "Buyer status is never cached");
    const value = await expectJson(response, 200, "Buyer capability status");
    same(Object.keys(value).sort(), ["orderPublicId", "status", "fulfillmentStatus", "paymentUrl", "amountMinor", "currency", "isTest", "expiresAt", "canRetry", "paymentRestriction"].sort(), "Buyer status exposes only the documented minimal DTO, not customer/internal credential data");
    return parseStatus(value);
  };
  const callFor = (order: CheckoutResponse): PaymentCall => {
    const call = fixture.payments.find(payment => {
      const fragment = text(payment.form.get("merchant_ok_url"), "Captured return URL").split("#")[1];
      const value = object(JSON.parse(Buffer.from(fragment, "base64url").toString("utf8")));
      return value.orderPublicId === order.orderPublicId;
    });
    assert(call, "Checkout actually crossed the official PayTR get-token boundary");
    const fragment = new URL(text(call.form.get("merchant_ok_url"), "Captured return URL")).hash.slice(1);
    same(object(JSON.parse(Buffer.from(fragment, "base64url").toString("utf8"))), { orderPublicId: order.orderPublicId, orderAccessToken: order.orderAccessToken }, "Provider return capability matches the HTTP checkout capability");
    return call;
  };
  const postCallback = async (form: URLSearchParams, expectedStatus = 200): Promise<void> => {
    const response = await runtime.dispatchFetch(new URL("/api/payments/paytr/callback", origin), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString(), signal: AbortSignal.timeout(20_000) });
    fixture.assertHealthy();
    assert(response.status === expectedStatus, `Provider callback: expected HTTP ${expectedStatus}, received ${response.status}`);
    if (expectedStatus === 200) assert(await response.text() === "OK", "Authenticated durable callback is acknowledged with exact OK");
    else await response.body?.cancel();
  };
  const saveSettings = async (store: StoreFixture, credentials: PaytrCredentials | null, mode: "test" | "live", checkoutEnabled = true, cookie = ownerCookie): Promise<Record<string, unknown>> => {
    const value = await expectJson(await request(`/api/merchants/${store.id}/payments`, "PUT", { ...(credentials ?? {}), mode, checkoutEnabled }, cookie), 200, "Owner payment configuration");
    if (credentials) for (const key of ["merchantId", "merchantKey", "merchantSalt"] as const) assert(value[key] !== credentials[key] && typeof value[key] === "string" && value[key].startsWith("••••"), "Payment credentials are masked in owner HTTP responses");
    assert(value.callbackUrl === new URL("/api/payments/paytr/callback", origin).href, "Owner receives the exact provider callback URL");
    return value;
  };
  const embedConfig = async (store: StoreFixture, conditional?: string): Promise<PublicConfigRead> => {
    const query = new URLSearchParams({ merchantId: store.id, token: store.installationToken, pathname: "/products", cartProducts: store.items.map(item => item.productId).join(","), scriptVersion: "2" });
    const response = await runtime.dispatchFetch(new URL(`/api/embed/read?${query}`, origin), { headers: { Origin: store.siteOrigin, ...(conditional ? { "If-None-Match": conditional } : {}) }, signal: AbortSignal.timeout(20_000) });
    assert(response.headers.get("Access-Control-Allow-Origin") === store.siteOrigin && response.headers.get("Cache-Control") === "private, max-age=0, must-revalidate", "Live commerce configuration uses exact-origin, revalidated private caching");
    const etag = response.headers.get("ETag");
    assert(etag && /^"[0-9a-f]{64}"$/.test(etag), "Live commerce configuration exposes a strong scoped ETag");
    if (response.status === 304) { await response.body?.cancel(); return { kind: "unchanged", etag }; }
    return { kind: "modified", etag, value: await expectJson(response, 200, "Actual GET embed commerce configuration") };
  };
  const createStore = async (cookie: string, name: string, host: string, prices: readonly number[]): Promise<StoreFixture> => {
    const created = await expectJson(await request("/api/merchants", "POST", { name, websiteUrl: `https://${host}/products`, currency: "TRY" }, cookie), 201, "Authenticated owner creates a store");
    const merchant = object(created.merchant);
    const id = text(merchant.id, "Created store ID");
    const token = /data-sepet-token="([0-9a-f]{64})"/.exec(text(created.embedCode, "Actual installation code"))?.[1];
    assert(token, "Actual HTTP installation code includes a signed installation token");
    let draftRevision = integer(merchant.draftRevision, "Created draft revision");
    const siteRevision = integer(merchant.siteRevision, "Created site revision");
    const items: OrderItem[] = [];
    for (let index = 0; index < prices.length; index++) {
      const productName = index === 0 ? "Çay <Özel> ☕" : "İkinci ürün — ğüşiöç";
      const result = await expectJson(await request(`/api/merchants/${id}/products`, "POST", { expectedDraftRevision: draftRevision, product: { name: productName, priceMinor: prices[index], imageUrl: "https://cdn.sepetkit.example.com/fixture.png" } }, cookie), 201, "Owner creates authoritative draft product");
      const item = object(result.item);
      items.push({ productId: text(item.id, "Created product ID"), name: productName, unitPriceMinor: prices[index], quantity: index === 0 ? 3 : 2, imageUrl: "https://cdn.sepetkit.example.com/fixture.png" });
      draftRevision = integer(result.revision, "Product CAS increments the draft revision");
    }
    items.sort((a, b) => a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0);
    const seen = await runtime.dispatchFetch(new URL("/api/embed/seen?pathname=%2Fproducts", origin), { method: "POST", headers: { Origin: `https://${host}`, "Content-Type": "text/plain", "CF-Connecting-IP": "192.0.2.250" }, body: `${id}:${token}`, signal: AbortSignal.timeout(20_000) });
    await expectJson(seen, 200, "Signed embed installation observation");
    const verified = await expectJson(await request(`/api/merchants/${id}/verify`, "POST", {}, cookie), 200, "Owner verifies observed installation");
    assert(verified.verified === true, "Observed installation is verified by actual Worker SQL");
    const publication = await expectJson(await request(`/api/merchants/${id}/publish`, "POST", { expectedDraftRevision: draftRevision, siteRevision }, cookie), 200, "Owner publishes authoritative products");
    const published = object(publication.merchant);
    assert(published.status === "live", "Publication makes the store live");
    return { id, siteOrigin: `https://${host}`, installationToken: token, siteRevision, publicationRevision: integer(published.liveRevision, "Real publication revision"), draftRevision, name, items };
  };
  const assertRuntimePaymentsUnavailable = async (target: StoreFixture): Promise<void> => {
    const snapshot = async () => (await db.batch([
      db.prepare("SELECT * FROM commerce_order ORDER BY id"),
      db.prepare("SELECT * FROM payment_attempt ORDER BY id"),
      db.prepare("SELECT * FROM checkout_session ORDER BY id"),
      db.prepare("SELECT * FROM payment_setting ORDER BY merchant_id"),
      db.prepare("SELECT * FROM payment_credential_version ORDER BY id"),
      db.prepare("SELECT * FROM commerce_audit ORDER BY id"),
    ])).map(result => result.results);
    const before = await snapshot();
    const providerCalls = fixture.payments.length;
    for (const [method, path] of [
      ["POST", "/api/public/checkout"], ["POST", "/api/public/checkout/context"],
      ["POST", "/api/public/orders/historical-order/retry"],
      ["PUT", `/api/merchants/${target.id}/payments`], ["POST", `/api/merchants/${target.id}/payments/test`],
      ["POST", "/api/dev/payment-frame"],
    ]) {
      const response = await runtime.dispatchFetch(new URL(path, origin), {
        method, headers: { Origin: origin, Cookie: ownerCookie, "Content-Type": "application/json" }, body: "{}",
      });
      const value = await expectJson(response, 503, `Runtime rejects ${method} ${path}`);
      assert.equal(value.code, "payments_unavailable");
      assert.equal(value.error, "payments_unavailable");
      assert.equal(response.headers.get("Cache-Control"), "no-store");
    }
    same(await snapshot(), before, "Unavailable runtime payments create no orders, attempts, sessions, settings, credentials or audit mutations");
    assert.equal(fixture.payments.length, providerCalls, "Unavailable runtime payments never invoke PayTR");
  };
  const checkoutBody = (store: StoreFixture, key: string, items = store.items): CheckoutRequest => ({ merchantId: store.id, installationToken: store.installationToken, siteRevision: store.siteRevision, publicationRevision: store.publicationRevision, idempotencyKey: key, items: items.map(item => ({ productId: item.productId, quantity: item.quantity })), customer, consent: true });
  const expectation = (store: StoreFixture, credentials: PaytrCredentials, isTest = false, items = store.items): ExpectedPayment => ({ credentials, customer, items, amountMinor: items.reduce((sum, item) => sum + item.unitPriceMinor * item.quantity, 0), currency: "TRY", isTest });
  const checkout = async (store: StoreFixture, key: string, credentials: PaytrCredentials, kind: "ready" | "rejected" | "ambiguous" = "ready", isTest = false): Promise<CheckoutResponse> => {
    const expected = expectation(store, credentials, isTest);
    fixture.plan({ kind, expected });
    const value = parseCheckout(await expectJson(await request("/api/public/checkout", "POST", { ...checkoutBody(store, key), amountMinor: 1, price: 0.01, currency: "EUR" }, undefined, store.siteOrigin), 200, "Public HTTP checkout"));
    assert(value.amountMinor === expected.amountMinor && value.currency === "TRY" && value.isTest === isTest, "Forged client total/currency cannot replace authoritative catalog totals");
    same(value.items, store.items, "Checkout response is the immutable server-priced basket");
    callFor(value);
    return value;
  };
  const maintenance = async (): Promise<void> => {
    const worker = await runtime.getWorker();
    const result = await bounded(worker.scheduled({ cron: "*/5 * * * *", scheduledTime: new Date() }), "Actual scheduled commerce maintenance did not finish");
    fixture.assertHealthy();
    assert(result.outcome === "ok", "Actual Worker scheduled handler completes its waitUntil maintenance");
  };

  const secondEmail = "other-owner-smoke@sepetkit.example";
  await expectJson(await request("/api/account/otp/request", "POST", { email: secondEmail }), 200, "Second owner's actual OTP request");
  const secondOtp = options.fixtureOtp.get(secondEmail);
  assert(secondOtp, "Second owner's real OTP crosses the isolated Resend boundary");
  const secondVerified = await request("/api/account/otp/verify", "POST", { email: secondEmail, otp: secondOtp, name: "İkinci Merchant" });
  await expectJson(secondVerified, 200, "Second owner's actual OTP verification");
  const secondCookie = secondVerified.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  assert(secondCookie, "Second owner has an actual persisted verified session");
  const ownerIdentity = object((await expectJson(await request("/api/auth/get-session", "GET", undefined, ownerCookie), 200, "First owner verified session")).user);
  const secondIdentity = object((await expectJson(await request("/api/auth/get-session", "GET", undefined, secondCookie), 200, "Second owner verified session")).user);
  assert(ownerIdentity.emailVerified === true && secondIdentity.emailVerified === true && ownerIdentity.id !== secondIdentity.id, "Commerce owners are distinct actual email-verified identities");
  let store = await createStore(ownerCookie, "Acceptance Store A", "store-a.sepetkit.example.com", [12345, 205]);
  const otherStore = await createStore(secondCookie, "Acceptance Store B", "store-b.sepetkit.example.com", [599]);
  await assertRuntimePaymentsUnavailable(store);
  {
    const preservedStore = await createStore(ownerCookie, "Preserved cart appearance", "preserved-cart.sepetkit.example.com", [321]);
    const base = `/api/merchants/${preservedStore.id}`;
    const appearance = parseAppearanceSnapshot({ merchantId: preservedStore.id, revision: 7, appearance: { ...DEFAULT_CART_APPEARANCE, accent: "#305b43", radius: 0, position: "bottom-left", launcherLabel: "Çantam", cartTitle: "Korunan sepet", showImages: true } });
    const seeded = await db.prepare("UPDATE merchant SET cart_appearance=?,cart_appearance_revision=? WHERE id=? AND owner_user_id=?")
      .bind(canonicalCartAppearance(appearance.appearance), appearance.revision, preservedStore.id, text(ownerIdentity.id, "Fixture owner identity")).run();
    assert.equal(seeded.meta.changes, 1, "Customized appearance is seeded only into this isolated owner's fixture store");
    const persistedAppearance = async () => db.prepare("SELECT cart_appearance,cart_appearance_revision FROM merchant WHERE id=?").bind(preservedStore.id).first();
    const originalAppearance = await persistedAppearance();
    const grant = await expectJson(await request(`${base}/editor-session`, "POST", { siteRevision: preservedStore.siteRevision, channelId: crypto.randomUUID() }, ownerCookie), 200, "Issue actual session-bound mapping editor grant");
    const token = text(grant.token, "Native editor grant");
    const read = async () => expectJson(await request(`${base}/editor/read`, "POST", { token, pathname: "/products" }, ownerCookie), 200, "Read preserved appearance through the existing editor");
    const snapshot = async () => (await db.batch([
      db.prepare("SELECT * FROM merchant WHERE id=?").bind(preservedStore.id),
      db.prepare("SELECT * FROM catalog_product WHERE merchant_id=? ORDER BY channel,id").bind(preservedStore.id),
      db.prepare("SELECT * FROM catalog_binding WHERE merchant_id=? ORDER BY channel,id").bind(preservedStore.id),
      db.prepare("SELECT * FROM catalog_state WHERE merchant_id=? ORDER BY channel").bind(preservedStore.id),
      db.prepare("SELECT * FROM catalog_publication WHERE merchant_id=? ORDER BY revision").bind(preservedStore.id),
    ])).map(result => result.results);
    const retiredBody = { expectedRevision: appearance.revision, appearance: { ...appearance.appearance, accent: "#112233", launcherLabel: "Rejected replacement" } };
    const rejectRetiredWrites = async () => {
      const before = await snapshot();
      await reject(await request(`${base}/cart-appearance`, "GET", undefined, ownerCookie), 404, "Retired owner appearance read route is also removed");
      for (const method of ["POST", "PUT"]) {
        const rejected = await expectJson(await request(`${base}/cart-appearance`, method, retiredBody, ownerCookie), 404, `Retired owner ${method} cart appearance route`);
        assert.equal(rejected.error, "not_found");
      }
      const rejected = await expectJson(await request(`${base}/editor/appearance-save`, "POST", { token, pathname: "/products", ...retiredBody }, ownerCookie), 404, "Retired editor write rejects an actual session-bound grant");
      assert.equal(rejected.error, "not_found");
      for (const action of ["appearance-save", "unknown-action"]) {
        await reject(await request(`${base}/editor/${action}`, "POST", { token, pathname: 42, expectedRevision: -1, appearance: null, bindings: [{ kind: "inline" }] }, ownerCookie), 404, "Unknown editor actions reject before parsing write fields");
        const malformed = await runtime.dispatchFetch(new URL(`${base}/editor/${action}`, origin), { method: "POST", headers: { Origin: origin, Cookie: ownerCookie, "Content-Type": "application/json" }, body: "{", signal: AbortSignal.timeout(20_000) });
        await reject(malformed, 404, "Unknown editor actions reject before parsing the request body");
      }
      assert.deepEqual(await snapshot(), before, "Retired writes cannot mutate appearance, drafts, live catalogs or publications");
    };
    const initialEditor = await read();
    assert.deepEqual(parseAppearanceSnapshot(initialEditor.cartAppearance), appearance, "Editor reads retain the saved appearance and revision");
    const initialPublic = await embedConfig(preservedStore);
    assert(initialPublic.kind === "modified");
    assert.deepEqual(parseAppearanceSnapshot(initialPublic.value.cartAppearance), appearance, "Public cart reads retain the saved appearance and revision");
    await rejectRetiredWrites();
    assert((await embedConfig(preservedStore, initialPublic.etag)).kind === "unchanged", "Rejected writes leave the public cart validator unchanged");
    const product = preservedStore.items[0];
    assert(product);
    const changed = await expectJson(await request(`${base}/products/${product.productId}`, "PATCH", { expectedDraftRevision: preservedStore.draftRevision, product: { name: "Independent mapping product", priceMinor: 654 } }, ownerCookie), 200, "Product draft editing remains available");
    const binding: Binding = { kind: "existing", id: crypto.randomUUID(), productId: product.productId, target: { pathname: "/products", selector: "#preserved-cart-product" } };
    const mapped = await expectJson(await request(`${base}/editor/save`, "POST", { token, pathname: "/products", expectedDraftRevision: integer(changed.revision, "Product draft revision"), bindings: [binding] }, ownerCookie), 200, "Mapping editor saves independently of retired cart writes");
    const draft = object(mapped.draft);
    assert.deepEqual(parseStoreDocument(draft.document).bindings, [binding]);
    assert.deepEqual(mapped.live, initialEditor.live, "Saving a mapping cannot publish pending products");
    assert.deepEqual(parseAppearanceSnapshot(mapped.cartAppearance), appearance);
    await rejectRetiredWrites();
    assert.deepEqual(await read(), mapped, "Rejected writes cannot replace a pending mapping or product draft");
    assert((await embedConfig(preservedStore, initialPublic.etag)).kind === "unchanged", "Draft-only edits do not invalidate the live public cart");
    const published = await expectJson(await request(`${base}/editor/publish`, "POST", { token, pathname: "/products", expectedDraftRevision: integer(draft.revision, "Mapped draft revision") }, ownerCookie), 200, "Mapping editor publication remains available");
    assert.deepEqual(parseStoreDocument(object(published.live).document).bindings, [binding]);
    const publishedPublic = await embedConfig(preservedStore, initialPublic.etag);
    assert(publishedPublic.kind === "modified" && publishedPublic.etag !== initialPublic.etag, "Independent publication invalidates the public cart validator");
    const publishedDocument = parseStoreDocument(object(publishedPublic.value.live).document);
    assert.equal(publishedDocument.products[0]?.priceMinor, 654, "Public cart receives the independently published product price");
    assert.deepEqual(publishedDocument.bindings, [binding]);
    assert.deepEqual(parseAppearanceSnapshot(publishedPublic.value.cartAppearance), appearance, "Publication preserves the customized cart read payload");
    assert.deepEqual(await persistedAppearance(), originalAppearance, "Retired writes and mapping publication preserve the exact appearance DB record");
  }
  {
    const cartStore = await createStore(ownerCookie, "Mapped empty cart", "mapped-cart.sepetkit.example.com", []);
    const base = `/api/merchants/${cartStore.id}`;
    const grant = await expectJson(await request(`${base}/editor-session`, "POST", { siteRevision: cartStore.siteRevision, channelId: crypto.randomUUID() }, ownerCookie), 200, "Issue a real cart mapping editor grant");
    let token = text(grant.token, "Cart mapping editor token");
    let revision = cartStore.draftRevision;
    const read = async (path: string) => expectJson(await request(`${base}/editor/read`, "POST", { token, pathname: path }, ownerCookie), 200, "Read path-scoped cart mappings");
    const save = async (path: string, bindings: readonly Binding[]) => {
      const result = await expectJson(await request(`${base}/editor/save`, "POST", { token, pathname: path, expectedDraftRevision: revision, bindings }, ownerCookie), 200, "Save merchant cart mappings without a product");
      revision = integer(object(result.draft).revision, "Cart mapping draft revision");
      return result;
    };
    const productsCart: Binding = { kind: "cart", id: crypto.randomUUID(), target: { pathname: "/products", selector: "#merchant-cart" } };
    const offersCart: Binding = { kind: "cart", id: crypto.randomUUID(), target: { pathname: "/offers", selector: "#offers-cart" } };
    const initial = await embedConfig(cartStore);
    assert(initial.kind === "modified");
    const saved = await save("/products", [productsCart]);
    assert.equal(parseStoreDocument(object(saved.draft).document).products.length, 0, "A real product-free store can map its cart");
    assert.deepEqual(parseStoreDocument(object(saved.live).document).bindings, [], "Cart saves cannot publish themselves");
    await reject(await request(`${base}/editor/save`, "POST", { token, pathname: "/products", expectedDraftRevision: cartStore.draftRevision, bindings: [] }, ownerCookie), 409, "Stale cart removal cannot overwrite a saved mapping");
    await reject(await request(`${base}/editor/save`, "POST", { token, pathname: "/products", expectedDraftRevision: revision, bindings: [{ ...productsCart, productId: crypto.randomUUID() }] }, ownerCookie), 400, "Cart mappings cannot carry a product reference");
    await save("/offers", [offersCart]);
    assert.deepEqual(parseStoreDocument(object((await read("/products")).draft).document).bindings, [productsCart], "Saving another path retains the first cart mapping");
    assert((await embedConfig(cartStore, initial.etag)).kind === "unchanged", "Cart drafts leave the live public cache unchanged");
    const summary = object((await expectJson(await request(base, "GET", undefined, ownerCookie), 200, "Read cart-only draft summary")).draftSummary);
    assert.equal(summary.hasSavedMapping, true, "Cart-only stores report saved mappings");
    assert.equal(summary.bindingCount, 2, "The mapping summary includes cart controls on both paths");
    const published = await expectJson(await request(`${base}/editor/publish`, "POST", { token, pathname: "/products", expectedDraftRevision: revision }, ownerCookie), 200, "Publish the cart mapping with the normal revision-bound editor action");
    const firstPublication = integer(object(published.live).revision, "First cart publication revision");
    const live = await embedConfig(cartStore, initial.etag);
    assert(live.kind === "modified" && live.etag !== initial.etag, "Publishing a cart mapping invalidates its public validator");
    assert.deepEqual(parseStoreDocument(object(live.value.live).document).bindings, [productsCart], "Visitors receive the published cart mapping without catalog products");
    const changedCart: Binding = { ...productsCart, target: { pathname: "/products", selector: "#replacement-cart" } };
    await save("/products", [changedCart]);
    await expectJson(await request(`${base}/editor/publish`, "POST", { token, pathname: "/products", expectedDraftRevision: revision }, ownerCookie), 200, "Publish a remapped merchant cart control");
    await save("/products", []);
    const beforeRollback = await embedConfig(cartStore);
    assert(beforeRollback.kind === "modified");
    assert.deepEqual(parseStoreDocument(object(beforeRollback.value.live).document).bindings, [changedCart], "Removing a draft mapping leaves the published cart opener intact");
    const rollback = await expectJson(await request(`${base}/rollback`, "POST", { publicationRevision: firstPublication, expectedDraftRevision: revision, siteRevision: cartStore.siteRevision }, ownerCookie), 200, "Rollback restores cart mappings through the existing publication snapshot");
    revision = integer(object(rollback.merchant).draftRevision, "Rolled-back draft revision");
    for (const [path, binding] of [["/products", productsCart], ["/offers", offersCart]] as const) {
      const restored = await read(path);
      assert.deepEqual(parseStoreDocument(object(restored.draft).document).bindings, [binding], "Rollback restores the original path's cart draft");
      assert.deepEqual(parseStoreDocument(object(restored.live).document).bindings, [binding], "Rollback atomically restores its public cart mapping");
    }
    const moved = await expectJson(await request(base, "PATCH", { expectedDraftRevision: revision, websiteUrl: "https://new-cart.sepetkit.example.com/products" }, ownerCookie), 200, "Move a mapped store to a new site");
    revision = integer(object(moved.merchant).draftRevision, "Site-change revision");
    await reject(await request(`${base}/editor/save`, "POST", { token, pathname: "/products", expectedDraftRevision: revision, bindings: [productsCart] }, ownerCookie), 409, "The prior site's editor grant cannot recreate cart mappings");
    const returned = await expectJson(await request(base, "PATCH", { expectedDraftRevision: revision, websiteUrl: `${cartStore.siteOrigin}/products` }, ownerCookie), 200, "Return to the original origin without reviving old selectors");
    const siteRevision = integer(object(returned.merchant).siteRevision, "Returned site revision");
    token = text((await expectJson(await request(`${base}/editor-session`, "POST", { siteRevision, channelId: crypto.randomUUID() }, ownerCookie), 200, "Open a current-site cart editor grant")).token, "Current cart editor token");
    for (const path of ["/products", "/offers"]) {
      const reset = await read(path);
      assert.deepEqual(parseStoreDocument(object(reset.draft).document).bindings, [], "Switching origins does not resurrect draft cart selectors");
      assert.deepEqual(parseStoreDocument(object(reset.live).document).bindings, [], "Old-site cart publications stay hidden after switching back");
    }
  }
  const savedA = await saveSettings(store, credentialsA, "live");
  assert(savedA.readiness === false && savedA.checkoutEnabled === false, "Runtime settings remain intentionally unavailable despite configured injected test credentials");
  const enabledConfig = await embedConfig(store);
  assert(enabledConfig.kind === "modified" && enabledConfig.value.checkoutEnabled === false && enabledConfig.value.providerReady === true, "Published embed preserves configured credentials without enabling runtime checkout");
  const configuredProducts = object(object(enabledConfig.value.live).document).products;
  assert(Array.isArray(configuredProducts), "Actual public cart projection includes referenced live products");
  same(configuredProducts.map(item => text(object(item).id, "Public live product ID")).sort(), store.items.map(item => item.productId).sort(), "Public configuration resolves persisted product identities without remapping");
  assert((await embedConfig(store, enabledConfig.etag)).kind === "unchanged", "Unchanged payment readiness configuration revalidates with 304");
  await saveSettings(otherStore, credentialsB, "live", true, secondCookie);
  for (const resource of ["payments", "orders", "overview"]) await reject(await request(`/api/merchants/${store.id}/${resource}`, "GET", undefined, secondCookie), 404, "Cross-owner commerce read is rejected");
  await reject(await request(`/api/merchants/${store.id}/payments`, "PUT", { ...credentialsC, mode: "live", checkoutEnabled: true }, secondCookie), 404, "Cross-owner credential mutation is rejected");
  await reject(await request("/api/public/checkout", "POST", { ...checkoutBody(store, "forged-item-price-0001"), items: store.items.map(item => ({ productId: item.productId, quantity: item.quantity, priceMinor: 1 })) }, undefined, store.siteOrigin), 400, "Client per-item prices are rejected, not trusted");
  await reject(await request("/api/public/checkout", "POST", { ...checkoutBody(store, "invalid-installation-01"), installationToken: "0".repeat(64) }, undefined, store.siteOrigin), 403, "Public checkout still verifies installation identity");
  await reject(await request("/api/public/checkout", "POST", checkoutBody(store, "cross-origin-checkout-1"), undefined, otherStore.siteOrigin), 403, "Another live merchant origin cannot authorize this checkout");
  await reject(await request("/api/public/checkout", "POST", { ...checkoutBody(store, "stale-publication-0001"), publicationRevision: store.publicationRevision + 1 }, undefined, store.siteOrigin), 409, "Checkout rejects stale publication references");
  const ordersBeforeInvalidCustomer = await db.prepare("SELECT COUNT(*) AS count FROM commerce_order").first<{ count: number }>();
  assert(ordersBeforeInvalidCustomer, "Customer boundary admission baseline exists");
  for (const entry of [
    { field: "name", value: "a".repeat(61) },
    { field: "address", value: "a".repeat(401) },
    { field: "phone", value: `+${"5".repeat(20)}` },
    { field: "email", value: `${"a".repeat(89)}@example.com` },
    { field: "email", value: "çağrı@example.com" },
    { field: "email", value: "buyer@éxample.com" },
  ]) {
    const result = await expectJson(await request("/api/public/checkout", "POST", { ...checkoutBody(store, `invalid-customer-${entry.field}-01`), customer: { ...customer, [entry.field]: entry.value } }, undefined, store.siteOrigin), 400, "Official customer field violation is rejected before immutable insertion");
    assert(result.error === `invalid_customer_${entry.field}`, "Rejected customer receives a safe field-specific error without echoing PII");
  }
  const ordersAfterInvalidCustomer = await db.prepare("SELECT COUNT(*) AS count FROM commerce_order").first<{ count: number }>();
  assert(ordersAfterInvalidCustomer?.count === ordersBeforeInvalidCustomer.count, "Invalid PayTR customer fields never persist immutable customer snapshots");
  assert(fixture.payments.length === 0, "Rejected checkout boundaries create no provider attempt");
  const primary = await checkout(store, "primary-checkout-00001", credentialsA);
  const primaryCall = callFor(primary);
  const primaryState = await getOrder(primary);
  const primaryAttempt = await getAttempt(primary);
  assert(primary.status === "pending" && primary.paymentUrl === `https://www.paytr.com/odeme/guvenli/${primaryCall.token}`, "Provider token initializes pending payment without settling it");
  assert(primaryAttempt.credentialVersionId === savedA.credentialVersion && primaryAttempt.status === "released", "Initial attempt pins the immutable credential version");
  assert(await count("checkout_session", "order_id", primaryState.id) === 1 && await count("payment_attempt", "order_id", primaryState.id) === 1, "Checkout atomically creates one session and one attempt");
  await reject(await request(new URL(primary.statusUrl).pathname), 404, "Buyer status requires its separate capability");
  await reject(await request(new URL(primary.statusUrl).pathname, "GET", undefined, undefined, store.siteOrigin, store.installationToken), 404, "Public installation token is not buyer authorization");
  await reject(await request(new URL(primary.statusUrl).pathname, "GET", undefined, undefined, store.siteOrigin, "0".repeat(64)), 404, "Incorrect buyer capability does not disclose an order");
  await reject(await request(new URL(primary.statusUrl).pathname, "GET", undefined, undefined, otherStore.siteOrigin, primary.orderAccessToken), 403, "Buyer capability is not permission for a different merchant origin");
  const allowedStatus = await request(new URL(primary.statusUrl).pathname, "GET", undefined, undefined, store.siteOrigin, primary.orderAccessToken);
  await expectJson(allowedStatus, 200, "Exact merchant origin status");
  assert(allowedStatus.headers.get("Access-Control-Allow-Origin") === store.siteOrigin && allowedStatus.headers.get("Vary")?.split(",").map(value => value.trim()).includes("Origin"), "Buyer CORS reflects only the exact allowed origin and varies cache keys");
  for (const path of ["/api/public/checkout", new URL(primary.statusUrl).pathname]) {
    const preflight = await runtime.dispatchFetch(new URL(path, origin), { method: "OPTIONS", headers: { Origin: store.siteOrigin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" }, signal: AbortSignal.timeout(20_000) });
    assert(preflight.status === 204 && preflight.headers.get("Access-Control-Allow-Origin") === store.siteOrigin, "Exact-origin commerce preflight succeeds");
    assert(preflight.headers.get("Access-Control-Allow-Headers")?.toLowerCase().includes("authorization") && preflight.headers.get("Access-Control-Allow-Methods")?.includes("POST"), "Preflight explicitly permits capability and JSON headers");
    for (const deniedOrigin of ["https://attacker.example.com", `${store.siteOrigin}:444`, store.siteOrigin.replace("https:", "http:")]) {
      const denied = await runtime.dispatchFetch(new URL(path, origin), { method: "OPTIONS", headers: { Origin: deniedOrigin }, signal: AbortSignal.timeout(20_000) });
      assert(denied.headers.get("Access-Control-Allow-Origin") === null, "Origin protocol/port/lookalike variants receive no CORS authorization");
      await denied.body?.cancel();
    }
  }
  const replay = parseCheckout(await expectJson(await request("/api/public/checkout", "POST", checkoutBody(store, "primary-checkout-00001"), undefined, store.siteOrigin), 200, "Identical idempotency replay"));
  same(replay, primary, "Lost checkout response replay returns the same immutable order, capability and payment URL");
  assert.equal(fixture.payments.length, 1, "Idempotency replay does not initiate PayTR again");
  await reject(await request("/api/public/checkout", "POST", { ...checkoutBody(store, "primary-checkout-00001"), customer: { ...customer, address: "Conflicting fixture address" } }, undefined, store.siteOrigin), 409, "Same idempotency key with a conflicting payload is rejected");
  const simultaneousBody = checkoutBody(store, "concurrent-checkout-01");
  fixture.plan({ kind: "ready", expected: expectation(store, credentialsA) });
  const concurrentResponses = await Promise.all([request("/api/public/checkout", "POST", simultaneousBody, undefined, store.siteOrigin), request("/api/public/checkout", "POST", simultaneousBody, undefined, store.siteOrigin)]);
  const concurrentOrders = await Promise.all(concurrentResponses.map(async response => parseCheckout(await expectJson(response, 200, "Concurrent identical checkout"))));
  assert(concurrentOrders[0].orderPublicId === concurrentOrders[1].orderPublicId && concurrentOrders[0].orderAccessToken === concurrentOrders[1].orderAccessToken, "Concurrent identical HTTP checkouts converge on one order/capability");
  const simultaneous = concurrentOrders[0];
  const simultaneousState = await getOrder(simultaneous);
  assert(await count("payment_attempt", "order_id", simultaneousState.id) === 1 && fixture.payments.length === 2, "Concurrent admission persists one attempt and makes one provider call");
  const otherOrder = await checkout(otherStore, "other-owner-checkout1", credentialsB);
  await reject(await request(new URL(otherOrder.statusUrl).pathname, "GET", undefined, undefined, otherStore.siteOrigin, primary.orderAccessToken), 404, "A valid capability for one order cannot read another order");
  for (const cookie of [secondCookie]) {
    await reject(await request(`/api/merchants/${store.id}/orders/${primaryState.id}`, "GET", undefined, cookie), 404, "Cross-owner immutable order detail is rejected");
    await reject(await request(`/api/merchants/${store.id}/orders/${primaryState.id}/fulfill`, "POST", {}, cookie), 404, "Cross-owner manual fulfillment is rejected");
  }
  const redirect = new URL(text(primaryCall.form.get("merchant_ok_url"), "Provider success redirect"));
  redirect.hash = "";
  redirect.search = "?status=success&total_amount=37445";
  const redirected = await runtime.dispatchFetch(redirect, { signal: AbortSignal.timeout(20_000) });
  assert(redirected.status === 200, "Actual SPA result route loads");
  await redirected.body?.cancel();
  assert((await status(primary)).status === "pending" && (await outbox(primary)).length === 0, "Visiting a forged success redirect never settles payment or creates receipts");

  const originalItems = store.items;
  const changedItem = store.items[0];
  const changed = await expectJson(await request(`/api/merchants/${store.id}/products/${changedItem.productId}`, "PATCH", { expectedDraftRevision: store.draftRevision, product: { name: "Changed after checkout", priceMinor: 99999, imageUrl: "https://cdn.sepetkit.example.com/changed.png" } }, ownerCookie), 200, "Owner changes catalog after order creation");
  const renamed = await expectJson(await request(`/api/merchants/${store.id}`, "PATCH", { expectedDraftRevision: integer(changed.revision, "Changed draft revision"), name: "Changed Store A" }, ownerCookie), 200, "Owner changes store settings after order creation");
  const renamedMerchant = object(renamed.merchant);
  const renamedRevision = integer(renamedMerchant.draftRevision, "Renamed draft revision");
  const republished = await expectJson(await request(`/api/merchants/${store.id}/publish`, "POST", { expectedDraftRevision: renamedRevision, siteRevision: store.siteRevision }, ownerCookie), 200, "Owner republishes a different catalog");
  store = { ...store, name: "Changed Store A", draftRevision: renamedRevision, publicationRevision: integer(object(republished.merchant).liveRevision, "Changed publication revision"), items: originalItems.map(item => item.productId === changedItem.productId ? { ...item, name: "Changed after checkout", unitPriceMinor: 99999, imageUrl: "https://cdn.sepetkit.example.com/changed.png" } : item) };
  const republishedConfig = await embedConfig(store);
  assert(republishedConfig.kind === "modified", "A new actual publication invalidates prior public configuration");
  const savedB = await saveSettings(store, credentialsB, "test", false);
  const disabledConfig = await embedConfig(store, republishedConfig.etag);
  assert(disabledConfig.kind === "modified" && disabledConfig.etag !== republishedConfig.etag && disabledConfig.value.checkoutEnabled === false && disabledConfig.value.providerReady === true, "Payment enablement changes invalidate public cache without hiding pinned provider readiness");
  assert(savedB.credentialVersion !== savedA.credentialVersion, "Credential rotation creates an independent immutable version");
  assert((await getAttempt(primary)).credentialVersionId === savedA.credentialVersion, "Existing attempts remain pinned after provider credentials rotate");
  const detail = await expectJson(await request(`/api/merchants/${store.id}/orders/${primaryState.id}`, "GET", undefined, ownerCookie), 200, "Owner reads immutable old order");
  same(parseItems(detail.items), originalItems, "Catalog changes cannot modify historical item names/prices/images/quantities");
  assert(detail.storeName === "Acceptance Store A" && detail.amountMinor === primary.amountMinor && detail.currency === "TRY" && detail.isTest === false, "Store/provider mode changes cannot alter order store/amount/currency/mode snapshots");
  const snapshotReplay = parseCheckout(await expectJson(await request("/api/public/checkout", "POST", { ...simultaneousBody, idempotencyKey: "primary-checkout-00001" }, undefined, store.siteOrigin), 200, "Replay after store/catalog/provider changes"));
  assert(snapshotReplay.orderPublicId === primary.orderPublicId && snapshotReplay.orderAccessToken === primary.orderAccessToken, "Original checkout payload remains replayable after readiness/catalog changes");
  same(snapshotReplay.items, originalItems, "Idempotency replay does not re-price an old order");
  await assert.rejects(() => db.prepare("UPDATE payment_credential_version SET masked_merchant_key='changed' WHERE id=?").bind(primaryAttempt.credentialVersionId).run(), /immutable payment credentials/, "Real D1 enforces immutable credential versions");
  await assert.rejects(() => db.prepare("UPDATE commerce_order SET amount_minor=1 WHERE id=?").bind(primaryState.id).run(), /immutable order snapshot/, "Real D1 enforces immutable order totals");
  await assert.rejects(() => db.prepare("UPDATE commerce_order_item SET unit_price_minor=1 WHERE order_id=?").bind(primaryState.id).run(), /immutable order items/, "Real D1 enforces immutable item snapshots");
  await options.rotateEncryptionKey();
  db = await runtime.getD1Database("DB");
  assert((await status(primary)).status === "pending", "Prior buyer capability remains usable through master-key rotation");
  let savedC = await saveSettings(store, credentialsC, "live");
  const restoredConfig = await embedConfig(store, disabledConfig.etag);
  assert(restoredConfig.kind === "modified" && restoredConfig.value.checkoutEnabled === false, "Credential changes invalidate configuration without enabling runtime checkout");
  savedC = await saveSettings(store, credentialsC, "live");
  const rotatedConfig = await embedConfig(store, restoredConfig.etag);
  assert(rotatedConfig.kind === "modified" && rotatedConfig.etag !== restoredConfig.etag, "Credential-version-only rotation invalidates public configuration even when visible readiness is unchanged");
  same(rotatedConfig.value, restoredConfig.value, "Credential-only rotation does not expose secret/version internals in the public configuration body");
  const keyVersion = await db.prepare("SELECT key_version AS keyVersion,ciphertext FROM payment_credential_version WHERE id=?").bind(savedC.credentialVersion).first<{ keyVersion: string; ciphertext: string }>();
  assert(keyVersion?.keyVersion === "2" && !keyVersion.ciphertext.includes(credentialsC.merchantKey) && !keyVersion.ciphertext.includes(credentialsC.merchantSalt), "Rotated provider version is encrypted under the new master-key version");
  await postCallback(callbackForm({ ...primaryCall, merchantOid: "unknownAcceptanceOrder" }, "success", String(primary.amountMinor)), 400);
  const badSignature = callbackForm(primaryCall, "success", String(primary.amountMinor));
  badSignature.set("hash", Buffer.alloc(32).toString("base64"));
  await postCallback(badSignature, 400);
  await postCallback(callbackForm(primaryCall, "success", String(primary.amountMinor), credentialsB), 400);
  await postCallback(callbackForm(primaryCall, "success", String(primary.amountMinor - 1)), 400);
  const tamperedCollectedTotal = callbackForm(primaryCall, "success", String(primary.amountMinor));
  tamperedCollectedTotal.set("total_amount", String(primary.amountMinor + 1));
  await postCallback(tamperedCollectedTotal, 400);
  for (const [field, value] of [["test_mode", "1"], ["test_mode", "invalid"], ["payment_amount", "1"], ["currency", "USD"]]) {
    const inconsistent = callbackForm(primaryCall, "success", String(primary.amountMinor + 1250));
    inconsistent.set(field, value);
    await postCallback(inconsistent, 400);
  }
  for (const field of ["test_mode", "payment_amount", "currency"]) {
    const duplicated = callbackForm(primaryCall, "success", String(primary.amountMinor));
    duplicated.append(field, field === "test_mode" ? "0" : text(duplicated.get(field), "Existing official field"));
    if (field === "test_mode") duplicated.append(field, "1");
    await postCallback(duplicated, 400);
  }
  const duplicateFields = callbackForm(primaryCall, "success", String(primary.amountMinor));
  duplicateFields.append("total_amount", String(primary.amountMinor));
  await postCallback(duplicateFields, 400);
  assert(await count("payment_event", "attempt_id", primaryAttempt.id) === 0 && (await outbox(primary)).length === 0 && (await status(primary)).status === "pending", "Unknown/invalid/rotated-key/underpaid/tampered/mode-inconsistent callbacks persist no settlement or outbox");
  const collectedTotal = primary.amountMinor + 1250;
  await db.exec(`CREATE TRIGGER acceptance_outbox_atomicity BEFORE INSERT ON notification_outbox WHEN NEW.order_id='${primaryState.id}' BEGIN SELECT RAISE(ABORT,'acceptance atomic rollback'); END;`);
  try {
    await postCallback(callbackForm(primaryCall, "success", String(collectedTotal)), 503);
    assert((await status(primary)).status === "pending" && await count("payment_event", "attempt_id", primaryAttempt.id) === 0 && await count("commerce_audit", "order_id", primaryState.id) === 0 && (await outbox(primary)).length === 0, "Real D1 batch failure rolls back payment event, settlement, audit and notifications atomically");
  } finally { await db.exec("DROP TRIGGER IF EXISTS acceptance_outbox_atomicity"); }
  const success = callbackForm(primaryCall, "success", String(collectedTotal));
  success.set("payment_type", "eft");
  await Promise.all([postCallback(success), postCallback(success), postCallback(success), postCallback(success)]);
  const paidState = await getOrder(primary);
  const paidAttempt = await getAttempt(primary);
  assert(paidState.paymentStatus === "paid" && paidState.paidEventId === paidAttempt.terminalEventId && paidState.paidAt !== null && paidAttempt.status === "paid", "Authenticated collected-total surcharge callback settles order and pinned attempt consistently");
  const collectedEvent = await db.prepare("SELECT total_amount AS collectedAmount FROM payment_event WHERE id=?").bind(paidState.paidEventId).first<{ collectedAmount: string }>();
  assert(Number(collectedEvent?.collectedAmount) === collectedTotal && paidState.amountMinor === primary.amountMinor, "Signed provider-collected total is retained separately; immutable goods prices never absorb provider surcharges");
  assert(await count("payment_event", "attempt_id", primaryAttempt.id) === 1 && await count("commerce_audit", "order_id", primaryState.id) === 1 && (await outbox(primary)).length === 2, "Duplicate/concurrent successful callbacks create one event/audit and exactly two durable notifications");
  await postCallback(success);
  await postCallback(callbackForm(primaryCall, "failed", "0"));
  same(await getOrder(primary), paidState, "Contradictory signed failure cannot reverse a paid terminal order");
  assert((await outbox(primary)).length === 2 && await count("payment_event", "attempt_id", primaryAttempt.id) === 2 && await count("commerce_audit", "order_id", primaryState.id) === 1, "Contradiction is recorded but cannot duplicate settlement audit/outbox");
  assert((await status(primary)).paymentUrl === null, "Settled order no longer exposes a payable provider URL");

  const failed = await checkout(store, "signed-zero-failure-01", credentialsC);
  let failureCall = callFor(failed);
  await postCallback(callbackForm(failureCall, "failed", "0"));
  assert((await status(failed)).status === "failed" && (await status(failed)).canRetry && (await outbox(failed)).length === 0, "Signed zero-amount failure settles failure and permits a bounded explicit retry without receipts");
  await postCallback(callbackForm(failureCall, "success", String(failed.amountMinor)));
  assert((await status(failed)).status === "failed" && (await outbox(failed)).length === 0, "Contradictory success cannot reverse an already failed terminal attempt");
  await reject(await request(`/api/public/orders/${failed.orderPublicId}/retry`, "POST", { idempotencyKey: "unauthorized-retry-01" }, undefined, store.siteOrigin, store.installationToken), 404, "Retry requires buyer capability, not installation identity");
  let previousRetryKey = "";
  for (let attemptNumber = 2; attemptNumber <= 5; attemptNumber++) {
    const retryKey = `bounded-retry-${String(attemptNumber).padStart(8, "0")}`;
    const before: number = fixture.payments.length;
    fixture.plan({ kind: "ready", expected: expectation(store, credentialsC) });
    const retried = parseCheckout(await expectJson(await request(`/api/public/orders/${failed.orderPublicId}/retry`, "POST", { idempotencyKey: retryKey }, undefined, store.siteOrigin, failed.orderAccessToken), 200, "Explicit buyer failed-payment retry"));
    const active = await getAttempt(retried);
    assert(active.attemptNumber === attemptNumber && active.credentialVersionId === savedC.credentialVersion && retried.orderPublicId === failed.orderPublicId && retried.orderAccessToken === failed.orderAccessToken, "Retry is a new pinned attempt on the same immutable order/capability");
    failureCall = fixture.payments[fixture.payments.length - 1];
    assert(failureCall.merchantOid === active.merchantOid && fixture.payments.length === before + 1, "Retry initiates exactly one distinct official provider order");
    const retryReplay = parseCheckout(await expectJson(await request(`/api/public/orders/${failed.orderPublicId}/retry`, "POST", { idempotencyKey: retryKey }, undefined, store.siteOrigin, failed.orderAccessToken), 200, "Same retry-key replay"));
    assert(retryReplay.paymentUrl === retried.paymentUrl && fixture.payments.length === before + 1, "Retry replay does not create another attempt/provider call");
    if (previousRetryKey) await reject(await request(`/api/public/orders/${failed.orderPublicId}/retry`, "POST", { idempotencyKey: previousRetryKey }, undefined, store.siteOrigin, failed.orderAccessToken), 409, "Superseded retry key cannot revive an old attempt");
    await postCallback(callbackForm(failureCall, "failed", "0"));
    assert((await status(failed)).status === "failed" && (await status(failed)).canRetry === (attemptNumber < 5), "Buyer canRetry reflects the finite five-attempt bound");
    previousRetryKey = retryKey;
  }
  await reject(await request(`/api/public/orders/${failed.orderPublicId}/retry`, "POST", { idempotencyKey: "sixth-attempt-denied1" }, undefined, store.siteOrigin, failed.orderAccessToken), 409, "Sixth payment attempt is rejected");
  assert(await count("payment_attempt", "order_id", (await getOrder(failed)).id) === 5 && (await outbox(failed)).length === 0, "Failed retries remain bounded and never enqueue paid notifications");
  const rejected = await checkout(store, "get-token-rejected-01", credentialsC, "rejected");
  assert((await status(rejected)).status === "failed" && (await status(rejected)).canRetry && (await outbox(rejected)).length === 0, "Explicit official get-token rejection records failure without pretending payment");
  const ambiguous = await checkout(store, "get-token-ambiguous01", credentialsC, "ambiguous");
  assert((await status(ambiguous)).status === "pending" && !(await status(ambiguous)).canRetry && (await status(ambiguous)).paymentUrl === null && (await getAttempt(ambiguous)).status === "ambiguous", "Ambiguous get-token result preserves pending payment and prevents blind retry");
  await reject(await request(`/api/public/orders/${ambiguous.orderPublicId}/retry`, "POST", { idempotencyKey: "ambiguous-no-retry-01" }, undefined, store.siteOrigin, ambiguous.orderAccessToken), 409, "Ambiguous initiation cannot make an unsafe second attempt");
  await postCallback(callbackForm(callFor(ambiguous), "success", String(ambiguous.amountMinor)));
  assert((await status(ambiguous)).status === "paid" && (await outbox(ambiguous)).length === 2, "A later authenticated provider callback resolves an ambiguous initiation exactly once");
  const entered = Promise.withResolvers<PaymentCall>();
  const released = Promise.withResolvers<void>();
  fixture.plan({ kind: "blocked", expected: expectation(store, credentialsC), entered: entered.resolve, released: released.promise });
  const raceRequest = request("/api/public/checkout", "POST", checkoutBody(store, "callback-before-token1"), undefined, store.siteOrigin);
  let race: CheckoutResponse;
  try {
    const call = await bounded(entered.promise, "PayTR initialization race never crossed the provider boundary");
    const preparing = await db.prepare("SELECT co.payment_status AS paymentStatus,pa.status AS attemptStatus FROM commerce_order co JOIN payment_attempt pa ON pa.id=co.active_attempt_id WHERE pa.merchant_oid=?").bind(call.merchantOid).first<{ paymentStatus: string; attemptStatus: string }>();
    assert(preparing?.paymentStatus === "pending" && preparing.attemptStatus === "preparing", "Race reaches real persisted preparing state before provider token release");
    await postCallback(callbackForm(call, "success", text(call.form.get("payment_amount"), "Race amount")));
    released.resolve();
    race = parseCheckout(await expectJson(await bounded(raceRequest, "Checkout did not finish after raced callback"), 200, "Callback-before-token checkout response"));
  } finally {
    released.resolve();
    await raceRequest;
  }
  const racedAttempt = await getAttempt(race);
  assert(race.status === "paid" && race.paymentUrl === null && racedAttempt.status === "paid" && racedAttempt.providerToken === null && racedAttempt.releasedAt === null && racedAttempt.terminalEventId !== null && (await outbox(race)).length === 2, "Late get-token success cannot overwrite authenticated callback-before-token settlement or reopen payment");
  const failureEntered = Promise.withResolvers<PaymentCall>();
  const failureReleased = Promise.withResolvers<void>();
  fixture.plan({ kind: "blocked", expected: expectation(store, credentialsC), entered: failureEntered.resolve, released: failureReleased.promise });
  const failureRaceRequest = request("/api/public/checkout", "POST", checkoutBody(store, "failure-before-token1"), undefined, store.siteOrigin);
  let failureRace: CheckoutResponse;
  try {
    const call = await bounded(failureEntered.promise, "Failed callback race never crossed the provider boundary");
    await postCallback(callbackForm(call, "failed", "0"));
    failureReleased.resolve();
    failureRace = parseCheckout(await expectJson(await bounded(failureRaceRequest, "Failed callback checkout race did not finish"), 200, "Signed failure before token response"));
  } finally {
    failureReleased.resolve();
    await failureRaceRequest;
  }
  const failureRaceAttempt = await getAttempt(failureRace);
  assert(failureRace.status === "failed" && failureRace.canRetry && failureRace.paymentUrl === null && failureRaceAttempt.status === "failed" && failureRaceAttempt.providerToken === null && failureRaceAttempt.releasedAt === null && (await outbox(failureRace)).length === 0, "Late provider token cannot reopen a signed failure settled during initialization");
  const boundaryCustomer: CheckoutCustomer = { name: "İ".repeat(60), email: `${"a".repeat(88)}@example.com`, phone: `+${"5".repeat(19)}`, address: "ş".repeat(400) };
  fixture.plan({ kind: "ready", expected: { ...expectation(store, credentialsC), customer: boundaryCustomer } });
  const boundaryOrder = parseCheckout(await expectJson(await request("/api/public/checkout", "POST", { ...checkoutBody(store, "customer-boundary-0001"), customer: boundaryCustomer }, undefined, store.siteOrigin), 200, "Exact official customer maximums cross the actual provider boundary"));
  assert((await status(boundaryOrder)).status === "pending", "Boundary customer creates a real immutable pending order without false settlement");
  const testItems = [{ ...store.items[0], quantity: 1 }];
  fixture.plan({ kind: "ready", expected: expectation(store, credentialsC, true, testItems) });
  const testOrder = parseCheckout(await expectJson(await request(`/api/merchants/${store.id}/payments/test`, "POST", { idempotencyKey: "owner-forced-test-0001", productId: testItems[0].productId, customer, consent: true }, ownerCookie), 200, "Owner launches a real provider-mode test payment"));
  assert(testOrder.isTest && (await getOrder(testOrder)).accessKeyVersion === "2", "Owner test snapshots test mode and rotated buyer-key version");
  for (const value of [null, "0", "", "invalid"]) {
    const mismatchedTest = callbackForm(callFor(testOrder), "success", String(testOrder.amountMinor));
    if (value === null) mismatchedTest.delete("test_mode"); else mismatchedTest.set("test_mode", value);
    await postCallback(mismatchedTest, 400);
  }
  assert((await status(testOrder)).status === "pending" && (await outbox(testOrder)).length === 0, "Missing/live/malformed unsigned mode indicators cannot settle a pinned test order");
  await postCallback(callbackForm(callFor(testOrder), "success", String(testOrder.amountMinor)));
  assert((await outbox(testOrder)).length === 2 && (await status(testOrder)).status === "paid", "Authenticated test transition retains one customer and one merchant TEST notification");
  await reject(await request(`/api/merchants/${store.id}/orders/${(await getOrder(testOrder)).id}/fulfill`, "POST", {}, ownerCookie), 409, "Test payment cannot trigger live manual fulfillment");
  const overview = await expectJson(await request(`/api/merchants/${store.id}/overview`, "GET", undefined, ownerCookie), 200, "Real owner revenue overview");
  const liveTotal = primary.amountMinor + ambiguous.amountMinor + race.amountMinor;
  same(overview.revenue, [{ currency: "TRY", amountMinor: liveTotal }], "Revenue includes immutable goods totals of authenticated paid live orders only, never collected provider surcharges/test/failed/pending/redirect amounts");
  assert(overview.paidOrders === 3, "Live paid order count excludes paid tests");

  const primaryRows = await outbox(primary);
  const customerRow = primaryRows.find(row => row.kind === "customer_paid");
  const merchantRow = primaryRows.find(row => row.kind === "merchant_paid");
  assert(customerRow && merchantRow, "Paid transition atomically creates exactly one row of each receipt kind");
  fixture.receiptPolicies.set(customerRow.idempotencyKey, "ambiguous_once");
  fixture.receiptPolicies.set(merchantRow.idempotencyKey, "rejected");
  await db.prepare("UPDATE notification_outbox SET first_attempt_at=?,available_at=? WHERE order_id=?").bind(Date.now() - 25 * 60 * 60 * 1000, Date.now() - 1000, (await getOrder(race)).id).run();
  await maintenance();
  const firstDelivery = await outbox(primary);
  assert(firstDelivery.find(row => row.kind === "customer_paid")?.status === "pending" && firstDelivery.find(row => row.kind === "customer_paid")?.attempts === 1, "Ambiguous receipt acknowledgment remains retryable with its stable idempotency key");
  assert(firstDelivery.find(row => row.kind === "merchant_paid")?.status === "held" && firstDelivery.find(row => row.kind === "merchant_paid")?.lastError === "rejected", "Permanent delivery rejection is held rather than silently marked sent");
  assert((await outbox(race)).every(row => row.status === "held" && row.lastError === "deduplication_window_elapsed" && row.attempts === 0), "Elapsed provider deduplication window holds delivery without unsafe resend");
  assert(fixture.receipts.every(receipt => !receipt.idempotencyKey.includes(race.orderPublicId) && !receipt.idempotencyKey.includes(failed.orderPublicId) && !receipt.idempotencyKey.includes(failureRace.orderPublicId) && !receipt.idempotencyKey.includes(simultaneous.orderPublicId) && !receipt.idempotencyKey.includes(otherOrder.orderPublicId)), "Held-window, failed and unpaid orders make no receipt provider calls");
  const testReceipts = fixture.receipts.filter(receipt => receipt.idempotencyKey.includes(testOrder.orderPublicId));
  assert(testReceipts.length === 2 && testReceipts.every(receipt => receipt.subject.startsWith("[TEST ÖDEMESİ] ") && receipt.text.startsWith("[TEST ÖDEMESİ] ") && receipt.html.includes("[TEST ÖDEMESİ]")), "Both real test receipt kinds clearly label TEST in subject, text and HTML");
  const customerReceipt = fixture.receipts.find(receipt => receipt.idempotencyKey === customerRow.idempotencyKey);
  const merchantReceipt = fixture.receipts.find(receipt => receipt.idempotencyKey === merchantRow.idempotencyKey);
  assert(customerReceipt && merchantReceipt && customerReceipt.recipient === customer.email && merchantReceipt.recipient === ownerEmail, "Receipts use immutable buyer and owner recipients");
  assert(customerReceipt.text.includes("Acceptance Store A") && !customerReceipt.text.includes("Changed Store A") && originalItems.every(item => customerReceipt.text.includes(item.name)), "Receipt uses original immutable store and product snapshots");
  assert(customerReceipt.html.includes("&lt;Özel&gt;") && !customerReceipt.html.includes("<Özel>"), "Actual outbox receipt HTML escapes Unicode product markup");
  assert(!customerReceipt.text.includes(customer.phone) && !customerReceipt.text.includes(customer.address) && merchantReceipt.text.includes(customer.phone) && merchantReceipt.text.includes(customer.address), "Full customer delivery details appear only in the merchant receipt");
  const initialCalls = fixture.receipts.length;
  await db.prepare("UPDATE notification_outbox SET available_at=? WHERE idempotency_key=? AND status='pending'").bind(Date.now() - 1000, customerRow.idempotencyKey).run();
  await Promise.all([maintenance(), maintenance()]);
  const retriedDelivery = (await outbox(primary)).find(row => row.kind === "customer_paid");
  assert(retriedDelivery?.status === "sent" && retriedDelivery.attempts === 2 && retriedDelivery.providerMessageId === fixture.acceptedReceipts.get(customerRow.idempotencyKey), "Scheduled retry records the same provider acceptance after an ambiguous acknowledgment");
  const retryCalls = fixture.receipts.filter(receipt => receipt.idempotencyKey === customerRow.idempotencyKey);
  assert(retryCalls.length === 2 && retryCalls[0].providerId === retryCalls[1].providerId && fixture.receipts.length === initialCalls + 1, "Concurrent scheduled workers lease once and reuse Resend idempotency instead of duplicating accepted mail");
  assert(fixture.receipts.filter(receipt => receipt.idempotencyKey === merchantRow.idempotencyKey).length === 1, "Held permanent rejection is never retried");
  await maintenance();
  assert(fixture.receipts.length === initialCalls + 1, "Repeated maintenance never redelivers sent/held receipts");
  const cardinality = await db.prepare("SELECT (SELECT COUNT(*) FROM commerce_order WHERE payment_status='paid' AND paid_event_id IS NOT NULL) AS paid,(SELECT COUNT(*) FROM notification_outbox) AS outbox,(SELECT COUNT(*) FROM notification_outbox n JOIN commerce_order co ON co.id=n.order_id WHERE co.payment_status!='paid' OR co.paid_event_id IS NULL) AS invalid,(SELECT COUNT(*) FROM (SELECT order_id,kind,COUNT(*) AS n FROM notification_outbox GROUP BY order_id,kind HAVING n!=1)) AS duplicates").first<{ paid: number; outbox: number; invalid: number; duplicates: number }>();
  assert(cardinality?.paid === 4 && cardinality.outbox === cardinality.paid * 2 && cardinality.invalid === 0 && cardinality.duplicates === 0, "Stable actual D1 outbox cardinality is exactly one buyer/merchant receipt per authenticated paid order");
  const fulfilled = object((await expectJson(await request(`/api/merchants/${store.id}/orders/${primaryState.id}/fulfill`, "POST", {}, ownerCookie), 200, "Paid live order permits actual owner fulfillment")).order);
  assert(fulfilled.paymentStatus === "paid" && fulfilled.fulfillmentStatus === "fulfilled" && fulfilled.isTest === false && typeof fulfilled.fulfilledAt === "number", "Live fulfillment records a separate timestamp without altering authenticated payment settlement");
  const fulfilledAuditCount = await count("commerce_audit", "order_id", primaryState.id);
  const fulfilledReplay = object((await expectJson(await request(`/api/merchants/${store.id}/orders/${primaryState.id}/fulfill`, "POST", {}, ownerCookie), 200, "Repeated live fulfillment is idempotent")).order);
  same(fulfilledReplay, fulfilled, "Repeated owner fulfillment retains the same paid live order and fulfillment timestamp");
  assert(await count("commerce_audit", "order_id", primaryState.id) === fulfilledAuditCount && (await outbox(primary)).length === 2 && (await status(primary)).fulfillmentStatus === "fulfilled", "Live fulfillment replay creates no duplicate audit or receipts and reaches buyer status");
  const fulfilledOverview = await expectJson(await request(`/api/merchants/${store.id}/overview`, "GET", undefined, ownerCookie), 200, "Revenue overview after live fulfillment");
  same(fulfilledOverview.revenue, overview.revenue, "Manual live fulfillment never changes authenticated goods revenue");

  const queuePage = async (cursor = "") => expectJson(await request(`/api/merchants/${store.id}/orders?${new URLSearchParams({ status: "awaiting_fulfillment", limit: "1", cursor })}`, "GET", undefined, ownerCookie), 200, "Live paid unfulfilled work queue");
  const firstQueuePage = await queuePage();
  assert(Array.isArray(firstQueuePage.items) && firstQueuePage.items.length === 1, "Queue filters before pagination, retaining a full first page despite newer pending, paid-test and fulfilled orders");
  const firstQueueOrder = object(firstQueuePage.items[0]);
  const queueCursor = text(firstQueuePage.nextCursor, "Queue has a second matching order");
  const secondQueuePage = await queuePage(queueCursor);
  assert(Array.isArray(secondQueuePage.items) && secondQueuePage.items.length === 1 && secondQueuePage.nextCursor === null, "Queue cursor returns exactly the remaining matching order without false extra pages");
  const secondQueueOrder = object(secondQueuePage.items[0]);
  same([firstQueueOrder.orderPublicId, secondQueueOrder.orderPublicId].sort(), [ambiguous.orderPublicId, race.orderPublicId].sort(), "Queue excludes pending payments, paid tests and fulfilled live payments across all pages");
  for (const order of [firstQueueOrder, secondQueueOrder]) assert(order.paymentStatus === "paid" && order.isTest === false && order.fulfillmentStatus === "unfulfilled", "Every returned queue order satisfies all three independent conditions");
  const otherQueue = await expectJson(await request(`/api/merchants/${otherStore.id}/orders?status=awaiting_fulfillment&limit=1`, "GET", undefined, secondCookie), 200, "Second merchant work queue");
  same(otherQueue.items, [], "Queue remains scoped to its merchant even when another merchant has matching paid orders");
  const testQueue = await expectJson(await request(`/api/merchants/${store.id}/orders?status=awaiting_fulfillment&mode=test`, "GET", undefined, ownerCookie), 200, "Test-mode intersection with live queue");
  same(testQueue.items, [], "Explicit test mode cannot broaden the live-only fulfillment queue");

  const restrictedStore = await createStore(ownerCookie, "Restricted Store A", "restricted-a.sepetkit.example.com", [1700]);
  const restrictedOtherStore = await createStore(secondCookie, "Restricted Store B", "restricted-b.sepetkit.example.com", [2900]);
  const restrictedSettings = await saveSettings(restrictedStore, credentialsA, "live");
  const restrictedOtherSettings = await saveSettings(restrictedOtherStore, credentialsB, "live", true, secondCookie);
  assert(restrictedSettings.livePaymentsAllowed === false && restrictedOtherSettings.livePaymentsAllowed === false, "Runtime settings never advertise live payment availability");
  const legacyConfig = await embedConfig(restrictedStore);
  assert(legacyConfig.kind === "modified" && legacyConfig.value.checkoutEnabled === false, "Injected legacy orders never enable public runtime admission");
  const legacyPendingKey = "restricted-legacy-pending1";
  const legacyFailedKey = "restricted-legacy-failed01";
  const legacyRetryKey = "restricted-legacy-retry01";
  const legacyPending = await checkout(restrictedStore, legacyPendingKey, credentialsA);
  const legacyFailed = await checkout(restrictedStore, legacyFailedKey, credentialsA);
  await postCallback(callbackForm(callFor(legacyFailed), "failed", "0"));
  fixture.plan({ kind: "ready", expected: expectation(restrictedStore, credentialsA) });
  const legacyRetried = parseCheckout(await expectJson(await request(`/api/public/orders/${legacyFailed.orderPublicId}/retry`, "POST", { idempotencyKey: legacyRetryKey }, undefined, restrictedStore.siteOrigin, legacyFailed.orderAccessToken), 200, "Synthetic live retry exists before restricting the environment"));
  const legacyRetryCall = fixture.payments[fixture.payments.length - 1];
  assert(legacyRetried.paymentUrl === `https://www.paytr.com/odeme/guvenli/${legacyRetryCall.token}`, "Legacy retry fixture actually issued a synthetic live provider token");
  await postCallback(callbackForm(legacyRetryCall, "failed", "0"));
  const legacyPendingState = await getOrder(legacyPending);
  const legacyFailedState = await getOrder(legacyFailed);
  assert((await status(legacyPending)).paymentUrl !== null && (await status(legacyFailed)).canRetry && await count("payment_attempt", "order_id", legacyFailedState.id) === 2, "Legacy fixtures have actionable live tokens and bounded failed retries before policy changes");
  const paymentSnapshot = async (target: StoreFixture) => ({
    settings: (await db.prepare("SELECT * FROM payment_setting WHERE merchant_id=? ORDER BY merchant_id").bind(target.id).all()).results,
    credentials: (await db.prepare("SELECT * FROM payment_credential_version WHERE merchant_id=? ORDER BY id").bind(target.id).all()).results,
    audit: (await db.prepare("SELECT * FROM commerce_audit WHERE merchant_id=? ORDER BY id").bind(target.id).all()).results,
    orders: (await db.prepare("SELECT * FROM commerce_order WHERE merchant_id=? ORDER BY id").bind(target.id).all()).results,
    attempts: (await db.prepare("SELECT pa.* FROM payment_attempt pa JOIN commerce_order co ON co.id=pa.order_id WHERE co.merchant_id=? ORDER BY pa.id").bind(target.id).all()).results,
    sessions: (await db.prepare("SELECT cs.* FROM checkout_session cs JOIN commerce_order co ON co.id=cs.order_id WHERE co.merchant_id=? ORDER BY cs.id").bind(target.id).all()).results,
  });
  const restrictedRejection = async (response: { status: number; json(): Promise<unknown> }, label: string): Promise<void> => {
    const value = await expectJson(response, 409, label);
    assert(value.error === "live_payments_disabled", "Restricted HTTP response names the effective live payment policy");
    assert(!JSON.stringify(value).includes("acceptance_token_") && !("orderAccessToken" in value) && !("paymentUrl" in value), "Restricted rejection cannot leak issued synthetic live tokens, buyer capabilities or payable URLs");
  };
  for (const policy of [
    { appEnv: "local", allowLivePayments: "0" },
    { appEnv: "local", allowLivePayments: "1" },
    { appEnv: "staging", allowLivePayments: "0" },
    { appEnv: "staging", allowLivePayments: "1" },
    { appEnv: "production", allowLivePayments: "0" },
    { appEnv: "production", allowLivePayments: undefined },
    { appEnv: "production", allowLivePayments: "true" },
  ]) {
    await options.setPaymentPolicy(policy.appEnv, policy.allowLivePayments);
    db = await runtime.getD1Database("DB");
    await assertRuntimePaymentsUnavailable(restrictedStore);
    assert((await getOrder(legacyPending)).id === legacyPendingState.id && (await getOrder(legacyFailed)).id === legacyFailedState.id, "Binding replacement retains the same isolated temporary D1 and immutable orders");
    const before = await paymentSnapshot(restrictedStore);
    const otherBefore = await paymentSnapshot(restrictedOtherStore);
    const providerCalls: number = fixture.payments.length;
    for (const target of [
      { store: restrictedStore, cookie: ownerCookie, version: restrictedSettings.credentialVersion },
      { store: restrictedOtherStore, cookie: secondCookie, version: restrictedOtherSettings.credentialVersion },
    ]) {
      const value = await expectJson(await request(`/api/merchants/${target.store.id}/payments`, "GET", undefined, target.cookie), 200, "Restricted owner reads truthful persisted payment settings");
      assert(value.livePaymentsAllowed === false && value.mode === "live" && value.checkoutEnabled === false && value.credentialVersion === target.version && value.readiness === false, "Runtime restriction preserves saved live mode and pinned credentials without advertising availability");
      assert(Array.isArray(value.readinessReasons) && value.readinessReasons.includes("live_payments_disabled"), "Owner readiness exposes the restrictive environment reason");
      await restrictedRejection(await request(`/api/merchants/${target.store.id}/payments`, "PUT", { ...credentialsC, mode: "live", checkoutEnabled: false }, target.cookie), "Restricted owner cannot rotate credentials or save live settings");
      await restrictedRejection(await request(`/api/merchants/${target.store.id}/payments`, "PUT", { mode: "live", checkoutEnabled: true }, target.cookie), "Restricted owner cannot save live settings without credential fields");
      await restrictedRejection(await request("/api/public/checkout", "POST", checkoutBody(target.store, "restricted-new-checkout01"), undefined, target.store.siteOrigin), "Saved live mode blocks new public checkout admission");
    }
    const blockedConfig = await embedConfig(restrictedStore, legacyConfig.etag);
    assert(blockedConfig.kind === "unchanged" && blockedConfig.etag === legacyConfig.etag, "Environment flags cannot enable payments or invalidate an already unavailable public configuration");
    assert((await embedConfig(restrictedStore, blockedConfig.etag)).kind === "unchanged", "Restricted public readiness remains safely revalidated");
    for (const target of [
      { order: legacyPending, key: legacyPendingKey, expectedStatus: "pending" },
      { order: legacyFailed, key: legacyFailedKey, expectedStatus: "failed" },
    ]) {
      const value = await status(target.order, restrictedStore.siteOrigin);
      assert(value.isTest === false && value.status === target.expectedStatus && value.paymentRestriction === "live_payments_disabled" && value.paymentUrl === null && value.canRetry === false, "Legacy live buyer status preserves its mode/state while redacting URLs and disabling retries");
      const responses = await Promise.all([
        request("/api/public/checkout", "POST", checkoutBody(restrictedStore, target.key), undefined, restrictedStore.siteOrigin),
        request("/api/public/checkout", "POST", checkoutBody(restrictedStore, target.key), undefined, restrictedStore.siteOrigin),
      ]);
      for (const response of responses) await restrictedRejection(response, "Concurrent legacy live checkout replays remain blocked");
    }
    for (const idempotencyKey of [legacyRetryKey, "restricted-new-retry0001"]) {
      await restrictedRejection(await request(`/api/public/orders/${legacyFailed.orderPublicId}/retry`, "POST", { idempotencyKey }, undefined, restrictedStore.siteOrigin, legacyFailed.orderAccessToken), "Failed legacy live retry and issued retry-key replay are blocked");
    }
    assert(await count("payment_attempt", "order_id", legacyPendingState.id) === 1 && await count("payment_attempt", "order_id", legacyFailedState.id) === 2 && fixture.payments.length === providerCalls, "Restricted admission/status/replays/retries create no attempts or provider traffic");
    same(await paymentSnapshot(restrictedStore), before, "Rejected live settings and buyer operations leave all credential/settings/audit/order/session/attempt rows unchanged");
    same(await paymentSnapshot(restrictedOtherStore), otherBefore, "Independent merchant restriction leaves its credentials, settings and audit rows unchanged");
  }
  await options.setPaymentPolicy("local", "0");
  db = await runtime.getD1Database("DB");
  const ownerTestItems = [{ ...restrictedStore.items[0], quantity: 1 }];
  fixture.plan({ kind: "ready", expected: expectation(restrictedStore, credentialsA, true, ownerTestItems) });
  const restrictedOwnerTest = parseCheckout(await expectJson(await request(`/api/merchants/${restrictedStore.id}/payments/test`, "POST", { idempotencyKey: "restricted-owner-test01", productId: ownerTestItems[0].productId, customer, consent: true }, ownerCookie), 200, "Restricted owner may explicitly test saved live credentials"));
  assert(restrictedOwnerTest.isTest && restrictedOwnerTest.paymentRestriction === null && callFor(restrictedOwnerTest).form.get("test_mode") === "1", "Explicit owner test remains immutable test mode even with saved live settings");
  const testSettingsA = await saveSettings(restrictedStore, null, "test");
  const testSettingsB = await saveSettings(restrictedOtherStore, null, "test", true, secondCookie);
  assert(testSettingsA.livePaymentsAllowed === false && testSettingsB.livePaymentsAllowed === false && testSettingsA.readiness === false && testSettingsB.readiness === false, "Injected test mode never restores runtime payment readiness");
  assert(testSettingsA.credentialVersion === restrictedSettings.credentialVersion && testSettingsB.credentialVersion === restrictedOtherSettings.credentialVersion && testSettingsA.credentialVersion !== testSettingsB.credentialVersion, "Two merchants retain separate encrypted pinned credential versions through mode changes");
  const restrictedTestA = await checkout(restrictedStore, "restricted-public-test-a1", credentialsA, "ready", true);
  const restrictedTestB = await checkout(restrictedOtherStore, "restricted-public-test-b1", credentialsB, "ready", true);
  assert(callFor(restrictedTestA).credentials.merchantId !== callFor(restrictedTestB).credentials.merchantId && callFor(restrictedTestA).form.get("test_mode") === "1" && callFor(restrictedTestB).form.get("test_mode") === "1", "Actual restricted test-mode provider forms use distinct merchant credentials and independent Node-verified signatures");
  assert((await getAttempt(restrictedTestA)).credentialVersionId === restrictedSettings.credentialVersion && (await getAttempt(restrictedTestB)).credentialVersionId === restrictedOtherSettings.credentialVersion, "Restricted test attempts pin their own merchant's unchanged encrypted credentials");
  assert((await status(restrictedTestA)).paymentRestriction === null && (await status(restrictedTestB)).paymentRestriction === null, "Restricted environment still exposes actionable synthetic test URLs");
  const testConfig = await embedConfig(restrictedStore, legacyConfig.etag);
  assert(testConfig.kind === "modified" && testConfig.value.checkoutEnabled === false && testConfig.value.providerReady === true, "Injected test mode preserves configured credentials without restoring public checkout");
  const testSnapshot = await paymentSnapshot(restrictedStore);
  const stillRestrictedLive = await status(legacyPending);
  assert(!stillRestrictedLive.isTest && stillRestrictedLive.paymentRestriction === "live_payments_disabled" && stillRestrictedLive.paymentUrl === null, "Changing merchant settings to test cannot relabel or expose an existing live order");
  await restrictedRejection(await request("/api/public/checkout", "POST", checkoutBody(restrictedStore, legacyPendingKey), undefined, restrictedStore.siteOrigin), "Saved test mode cannot bypass immutable legacy live checkout replay policy");
  await restrictedRejection(await request(`/api/public/orders/${legacyFailed.orderPublicId}/retry`, "POST", { idempotencyKey: legacyRetryKey }, undefined, restrictedStore.siteOrigin, legacyFailed.orderAccessToken), "Saved test mode cannot bypass immutable legacy live retry replay policy");
  await restrictedRejection(await request(`/api/merchants/${restrictedStore.id}/payments`, "PUT", { ...credentialsC, mode: "live", checkoutEnabled: true }, ownerCookie), "Restricted test merchant cannot switch to live or replace its credentials");
  same(await paymentSnapshot(restrictedStore), testSnapshot, "Rejected test-to-live transition leaves persisted merchant payment data unchanged");
  await options.setPaymentPolicy("production", "1");
  db = await runtime.getD1Database("DB");
  const restoredLegacyStatus = await status(legacyPending);
  assert(restoredLegacyStatus.isTest === false && restoredLegacyStatus.paymentRestriction === null && restoredLegacyStatus.paymentUrl === legacyPending.paymentUrl, "Restoring isolated opted-in production-shaped bindings preserves the legacy live order and token without another attempt");
  assert((await status(legacyFailed)).canRetry && await count("payment_attempt", "order_id", legacyFailedState.id) === 2, "Isolated production-shaped restoration restores failed live retry semantics without inserting an attempt");
  console.log("Worker restrictive payment acceptance passed: independent environment/opt-in gates, unchanged live settings/credentials/audit, two-merchant test signatures and pins, legacy admission/replay/token redaction, failed retry replay/count preservation, policy-scoped ETags and temporary D1 continuity.");
  fixture.assertConsumed();
  console.log(`Injected commerce acceptance passed alongside native auth/catalog/callback/order/outbox coverage: authoritative totals, provider boundaries, tenant isolation, immutable snapshots, idempotency, pinned credential/key rotation, callback races/mode guards/surcharges, retry bounds and outbox leases; ${fixture.payments.length} injected PayTR calls and ${fixture.receipts.length} isolated receipt calls.`);
}
