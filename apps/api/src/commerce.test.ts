import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import { createCommerceHandlers, handleCommerceRequest, type CommerceEnv } from "./commerce";
import { encryptCredentials } from "./paytr";
import { signToken } from "./token";
import type { PaymentProvider } from "./payment-provider";
import { createAuth } from "./auth";
import { fileURLToPath } from "node:url";
const migrationsRoot = new URL("../../../drizzle/", import.meta.url);

const master = btoa(String.fromCharCode(...new Uint8Array(32).fill(37)));
const credentials = { merchantId: "123456", merchantKey: "test-private-key", merchantSalt: "test-private-salt" };
const customer = { name: "Ada Lovelace", email: "ada@example.com", phone: "+905551234567", address: "Test Street 12, Istanbul" };
function d1(sqlite: Database): D1Database {
  const prepare = (sql: string, values: unknown[] = []) => {
    const execute = () => {
      const results = sqlite.query(sql).all(...values as (string | number | null)[]);
      const changes = sqlite.query<{ changes: number }, []>("SELECT changes() AS changes").get()?.changes ?? 0;
      return { success: true, results, meta: { changes } };
    };
    return {
      bind: (...args: unknown[]) => prepare(sql, args),
      first: async () => sqlite.query(sql).get(...values as (string | number | null)[]),
      all: async () => ({ success: true, results: sqlite.query(sql).all(...values as (string | number | null)[]), meta: {} }),
      raw: async () => sqlite.query(sql).values(...values as (string | number | null)[]),
      run: async () => execute(), execute,
    };
  };
  return { prepare, batch: async (statements: { execute(): unknown }[]) => sqlite.transaction(() => statements.map(statement => statement.execute()))() } as unknown as D1Database;
}
async function fixture(provider?: PaymentProvider) {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON; CREATE TABLE user(id TEXT PRIMARY KEY,email TEXT,email_verified INTEGER,name TEXT,image TEXT,username TEXT,display_username TEXT,created_at INTEGER,updated_at INTEGER,onboarding_completed_at INTEGER); CREATE TABLE session(id TEXT PRIMARY KEY,user_id TEXT,expires_at INTEGER,token TEXT UNIQUE,created_at INTEGER,updated_at INTEGER,ip_address TEXT,user_agent TEXT); CREATE TABLE merchant_membership(merchant_id TEXT,user_id TEXT,role TEXT); CREATE TABLE merchant(id TEXT PRIMARY KEY,owner_user_id TEXT,name TEXT,site_origin TEXT,status TEXT,site_revision INTEGER,live_site_revision INTEGER,live_revision INTEGER,verified_at INTEGER); CREATE TABLE catalog_state(merchant_id TEXT,channel TEXT,store_name TEXT,currency TEXT); CREATE TABLE catalog_product(merchant_id TEXT,channel TEXT,id TEXT,name TEXT,price_minor INTEGER,image_url TEXT,status TEXT);");
  const files = await Array.fromAsync(new Bun.Glob("*.sql").scan({ cwd: fileURLToPath(migrationsRoot) }));
  const migration = await Promise.all(files.map(file => Bun.file(new URL(file, migrationsRoot)).text()));
  const commerce = migration.find(sql => sql.includes("CREATE TABLE payment_credential_version") || sql.includes('CREATE TABLE `payment_credential_version`'));
  if (!commerce) throw new Error("Commerce migration missing");
  sqlite.exec(commerce);
  sqlite.exec(await Bun.file(new URL("0010_email_delivery.sql", migrationsRoot)).text());
  sqlite.exec("INSERT INTO user(id,email,email_verified,name,created_at,updated_at) VALUES('owner','owner@example.com',1,'Store Owner',1,1); INSERT INTO merchant_membership VALUES('store-a','owner','owner'); INSERT INTO merchant_membership VALUES('store-b','owner','owner'); INSERT INTO merchant VALUES('store-a','owner','Store','https://merchant.example','live',1,1,2,1); INSERT INTO merchant VALUES('store-b','owner','Other','https://other.example','live',1,1,2,1); INSERT INTO catalog_state VALUES('store-a','live','Store','TRY'); INSERT INTO catalog_state VALUES('store-b','live','Other','TRY'); INSERT INTO catalog_product VALUES('store-a','live','product-a','Published product',12345,'','active');");
  sqlite.exec(await Bun.file(new URL("0013_merchant_settings.sql", migrationsRoot)).text());
  sqlite.exec(await Bun.file(new URL("0016_merchant_staff.sql", migrationsRoot)).text());
  const envelope = await encryptCredentials(master, "store-a", "1", credentials);
  sqlite.query("INSERT INTO payment_credential_version VALUES(?,?,?,?,?,?,?,?,?)").run("credential-1", "store-a", envelope.keyVersion, envelope.iv, envelope.ciphertext, "••3456", "••key", "••salt", Date.now());
  sqlite.exec("INSERT INTO payment_setting VALUES('store-a','credential-1','test',1,1)");
  const env: CommerceEnv = { DB: d1(sqlite), AUTH_ORIGIN: "https://app.example", BETTER_AUTH_SECRET: "a-real-long-unit-test-secret-that-is-private", APP_ENV: "local", PAYMENT_CREDENTIALS_ENCRYPTION_KEY: master, PAYMENT_CREDENTIALS_KEY_VERSION: "1", CHECKOUT_RATE_LIMIT: { limit: async () => ({ success: true }) }, ORDER_STATUS_RATE_LIMIT: { limit: async () => ({ success: true }) }, RESEND_API_KEY: "unit-test", RESEND_FROM_EMAIL: "sender@example.com", RESEND_FROM_NAME: "SepetKit" };
  let initiations = 0;
  const deliveries: { to: string; idempotencyKey: string; html: string }[] = [];
  const handlers = createCommerceHandlers({ provider: provider ?? { initiate: async () => { initiations++; return { kind: "ready", token: "abc123" }; } }, sendEmail: async (_env, message) => { deliveries.push(message); return { ok: true, providerId: `test-mail-${deliveries.length}` }; } });
  const input = { merchantId: "store-a", installationToken: await signToken("sepet-embed-v1:store-a:https://merchant.example", env.BETTER_AUTH_SECRET), siteRevision: 1, publicationRevision: 2, idempotencyKey: "checkout-client-nonce-0001", items: [{ productId: "product-a", quantity: 2 }], customer, consent: true };
  const request = (body: unknown) => new Request("https://app.example/api/public/checkout", { method: "POST", headers: { Origin: env.AUTH_ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.10" }, body: JSON.stringify(body) });
  const checkout = async (body: unknown = input) => { const response = await handlers.handleCommerceRequest(request(body), env, { waitUntil() {} }); if (!response) throw new Error("Route missing"); return response; };
  let ownerCookie: string | undefined;
  const ownerRequest = async (resource: string, method: string, body?: unknown, merchantId = "store-a") => {
    if (!ownerCookie) {
      const session = await createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.issueAccountSession({ body: { userId: "owner" }, headers: new Headers(), asResponse: true });
      ownerCookie = session.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
    }
    return handlers.handleCommerceRequest(new Request(`${env.AUTH_ORIGIN}/api/merchants/${merchantId}/${resource}`, { method, headers: { Origin: env.AUTH_ORIGIN, Cookie: ownerCookie, "Content-Type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), env, { waitUntil() {} });
  };
  const callback = async (status: "success" | "failed", amount = "24690", key = credentials.merchantKey, oid?: string, amend?: (form: URLSearchParams) => void) => {
    const row = sqlite.query("SELECT merchant_oid FROM payment_attempt ORDER BY attempt_number DESC LIMIT 1").get() as { merchant_oid: string };
    const merchantOid = oid ?? row.merchant_oid;
    const signingKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", signingKey, new TextEncoder().encode(merchantOid + credentials.merchantSalt + status + amount)));
    const hash = btoa(String.fromCharCode(...bytes));
    const form = new URLSearchParams({ merchant_oid: merchantOid, status, total_amount: amount, hash, payment_type: "card", ...(status === "success" ? { payment_amount: "24690", currency: "TL" } : { failed_reason_code: "0", failed_reason_msg: "Fixture failure" }) });
    if (sqlite.query<{ is_test: number }, [string]>("SELECT co.is_test FROM commerce_order co JOIN payment_attempt pa ON pa.order_id=co.id WHERE pa.merchant_oid=?").get(merchantOid)?.is_test === 1) form.set("test_mode", "1");
    amend?.(form);
    return handlers.handleCommerceRequest(new Request("https://app.example/api/payments/paytr/callback", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form }), env, { waitUntil() {} });
  };
  return { sqlite, env, handlers, input, checkout, callback, ownerRequest, deliveries, initiations: () => initiations };
}

describe("disabled payment initiation boundary", () => {
  test("rejects public, merchant and simulated payments before database or provider access", async () => {
    const f = await fixture();
    try {
      f.env.DB = new Proxy(f.env.DB, {
        get() { throw new Error("Disabled payment must not access the database"); },
      });
      for (const appEnv of ["local", "staging", "production"]) {
        f.env.APP_ENV = appEnv;
        f.env.ALLOW_LIVE_PAYMENTS = "1";
        for (const [method, path] of [
          ["POST", "/api/public/checkout"],
          ["POST", "/api/public/checkout/context"],
          ["POST", "/api/public/orders/historical-order/retry"],
          ["PUT", "/api/merchants/store-a/payments"],
          ["POST", "/api/merchants/store-a/payments/test"],
          ["POST", "/api/dev/payment-frame"],
          ["GET", "/dev/payment/historical-frame"],
          ["POST", "/dev/payment/historical-frame"],
        ]) {
          const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}${path}`, {
            method, headers: { Origin: f.env.AUTH_ORIGIN },
          }), f.env, { waitUntil() {} });
          expect(response?.status).toBe(503);
          expect(await response?.json()).toEqual({
            code: "payments_unavailable",
            error: "payments_unavailable",
            message: "Ödemeler şu anda kullanım dışı. Yeni ödeme işlemi başlatılamaz.",
          });
        }
      }
      expect(f.initiations()).toBe(0);
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_order").get()).toEqual({ count: 0 });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual({ count: 0 });
    } finally { f.sqlite.close(); }
  });

  test("keeps historical buyer status, order reads and signed callbacks available", async () => {
    const f = await fixture();
    try {
      const historical = await (await f.checkout()).json();
      const response = await handleCommerceRequest(new Request(historical.statusUrl, {
        headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${historical.orderAccessToken}` },
      }), f.env, { waitUntil() {} });
      expect(response?.status).toBe(200);
      expect(await response?.json()).toMatchObject({ status: "pending" });
      expect((await f.callback("success"))?.status).toBe(200);
      expect((await f.ownerRequest("orders", "GET"))?.status).toBe(200);
      expect(await (await f.ownerRequest("payments", "GET"))?.json()).toMatchObject({
        configured: true, checkoutEnabled: false, readiness: false, readinessReasons: ["checkout_disabled"],
      });
    } finally { f.sqlite.close(); }
  });
});

describe("merchant dashboard overview", () => {
  test("keeps live revenue, test orders, catalog counts and payment readiness tenant scoped", async () => {
    const f = await fixture();
    try {
      f.sqlite.exec("CREATE TABLE catalog_binding(merchant_id TEXT,channel TEXT); INSERT INTO catalog_product VALUES('store-a','draft','draft-active','Active',100,'','active'),('store-a','draft','draft-inactive','Inactive',100,'','inactive'),('store-a','draft','draft-archived','Archived',100,'','archived'),('store-b','draft','other-product','Other',100,'','active'); INSERT INTO catalog_binding VALUES('store-a','draft'),('store-a','live'),('store-b','draft')");
      f.env.APP_ENV = "production";
      f.env.ALLOW_LIVE_PAYMENTS = "1";
      f.sqlite.exec("UPDATE payment_setting SET mode='live'");
      expect((await f.checkout()).status).toBe(200);
      expect((await f.callback("success"))?.status).toBe(200);
      f.sqlite.exec("UPDATE payment_setting SET mode='test'");
      expect((await f.checkout({ ...f.input, idempotencyKey: "overview-test-paid-0001" })).status).toBe(200);
      const paidAttempt = f.sqlite.query<{ merchant_oid: string }, []>("SELECT pa.merchant_oid FROM payment_attempt pa JOIN commerce_order o ON o.id=pa.order_id WHERE o.idempotency_key='overview-test-paid-0001'").get();
      if (!paidAttempt) throw new Error("Paid test order missing");
      expect((await f.callback("success", "24690", credentials.merchantKey, paidAttempt.merchant_oid))?.status).toBe(200);
      expect((await f.checkout({ ...f.input, idempotencyKey: "overview-test-failed-0001" })).status).toBe(200);
      const failedAttempt = f.sqlite.query<{ merchant_oid: string }, []>("SELECT pa.merchant_oid FROM payment_attempt pa JOIN commerce_order o ON o.id=pa.order_id WHERE o.idempotency_key='overview-test-failed-0001'").get();
      if (!failedAttempt) throw new Error("Failed test order missing");
      expect((await f.callback("failed", "0", credentials.merchantKey, failedAttempt.merchant_oid))?.status).toBe(200);
      expect((await f.checkout({ ...f.input, idempotencyKey: "overview-test-pending-0001" })).status).toBe(200);
      const response = await f.ownerRequest("overview", "GET");
      expect(response?.status).toBe(200);
      const overview = await response?.json();
      expect(overview).toMatchObject({
        demoMode: false,
        revenue: [{ currency: "TRY", amountMinor: 24690 }],
        paidOrders: 1, pendingOrders: 1, failedOrders: 1, unfulfilledOrders: 1,
        products: 2, liveProducts: 1, bindings: 1,
        checklist: [
          { id: "site", complete: true }, { id: "products", complete: true },
          { id: "bindings", complete: true }, { id: "publish", complete: true },
          { id: "payment", complete: false },
        ],
      });
      expect(overview.recentOrders.map((order: { paymentStatus: string; isTest: boolean }) => `${order.paymentStatus}:${order.isTest}`).sort()).toEqual([
        "failed:true", "paid:false", "paid:true", "pending:true",
      ]);
      f.env.ALLOW_LIVE_PAYMENTS = "0";
      f.sqlite.exec("UPDATE payment_setting SET mode='live'");
      const restricted = await f.ownerRequest("overview", "GET");
      expect((await restricted?.json()).checklist.at(-1)).toMatchObject({ id: "payment", complete: false });
      const unconfigured = await f.ownerRequest("overview", "GET", undefined, "store-b");
      expect(await unconfigured?.json()).toMatchObject({
        revenue: [], paidOrders: 0, pendingOrders: 0, failedOrders: 0, unfulfilledOrders: 0,
        products: 1, liveProducts: 0, bindings: 1, recentOrders: [],
        checklist: [
          { id: "site", complete: true }, { id: "products", complete: true },
          { id: "bindings", complete: true }, { id: "publish", complete: true },
          { id: "payment", complete: false },
        ],
      });
      f.sqlite.exec("DELETE FROM merchant_membership WHERE merchant_id='store-a'");
      expect((await f.ownerRequest("overview", "GET"))?.status).toBe(404);
    } finally { f.sqlite.close(); }
  });

  test("counts and completes a real simulated payment without changing its payment mode", async () => {
    const f = await fixture();
    try {
      Object.assign(f.env, { DEMO_ACCOUNT_ID: "owner", ALLOW_LIVE_PAYMENTS: "0" });
      f.sqlite.exec("CREATE TABLE catalog_binding(merchant_id TEXT,channel TEXT)");
      const checkout = await (await f.checkout()).json();
      expect(checkout.isTest).toBe(true);
      expect((await f.callback("success"))?.status).toBe(200);
      expect(await (await f.ownerRequest("overview", "GET"))?.json()).toMatchObject({
        demoMode: true, paidOrders: 1, unfulfilledOrders: 1, revenue: [{ currency: "TRY", amountMinor: 24690 }],
      });
      const queue = await (await f.ownerRequest("orders?status=awaiting_fulfillment&mode=live", "GET"))?.json();
      expect(queue).toMatchObject({ demoMode: true, items: [{ orderPublicId: checkout.orderPublicId, isTest: true, paymentStatus: "paid" }] });
      const orderId = queue.items[0].id;
      const fulfilled = await f.ownerRequest(`orders/${orderId}/fulfill`, "POST");
      expect(fulfilled?.status).toBe(200);
      const body = await fulfilled?.json();
      expect(body.order).toMatchObject({ demoMode: true, isTest: true, fulfillmentStatus: "fulfilled" });
      expect(await (await f.ownerRequest(`orders/${orderId}/fulfill`, "POST"))?.json()).toEqual(body);
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_audit WHERE action='order_fulfilled'").get()).toEqual({ count: 1 });
      expect(f.sqlite.query("SELECT is_test,payment_status FROM commerce_order").get()).toEqual({ is_test: 1, payment_status: "paid" });
      expect(f.sqlite.query("SELECT mode FROM payment_setting").get()).toEqual({ mode: "test" });
    } finally { f.sqlite.close(); }
  });
});

describe("immutable guest checkout", () => {
  test("rejects client price tampering before provider admission", async () => { const f = await fixture(); const response = await f.checkout({ ...f.input, items: [{ productId: "product-a", quantity: 2, price: 1 }] }); expect(response.status).toBe(400); expect(f.initiations()).toBe(0); });
  test("accepts official customer maximums and preserves Unicode names and addresses", async () => {
    const f = await fixture();
    const boundary = { name: "İ".repeat(60), email: `${"a".repeat(88)}@example.com`, phone: `+${"5".repeat(19)}`, address: "ş".repeat(400) };
    expect((await f.checkout({ ...f.input, customer: boundary })).status).toBe(200);
    expect(f.sqlite.query("SELECT customer_name,customer_email,customer_phone,customer_address FROM commerce_order").get()).toEqual({ customer_name: boundary.name, customer_email: boundary.email, customer_phone: boundary.phone, customer_address: boundary.address });
    expect(f.initiations()).toBe(1);
  });
  test("rejects each provider-invalid customer field before immutable admission", async () => {
    const invalid = [
      { field: "name", value: "a".repeat(61) },
      { field: "address", value: "a".repeat(401) },
      { field: "phone", value: `+${"5".repeat(20)}` },
      { field: "email", value: `${"a".repeat(89)}@example.com` },
      { field: "email", value: "çağrı@example.com" },
      { field: "email", value: "buyer@éxample.com" },
      { field: "name", value: 123 },
      { field: "address", value: "line\u0000break" },
    ];
    for (const entry of invalid) {
      const f = await fixture();
      const response = await f.checkout({ ...f.input, customer: { ...customer, [entry.field]: entry.value } });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: `invalid_customer_${entry.field}` });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_order").get()).toEqual({ count: 0 });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual({ count: 0 });
      expect(f.initiations()).toBe(0);
    }
  });
  test("rejects another tenant's installation token", async () => { const f = await fixture(); expect((await f.checkout({ ...f.input, merchantId: "store-b" })).status).toBe(403); });
  test("checkout disclosure is store-bound and cannot create an order or expose private identity", async () => {
    const f = await fixture();
    const { merchantId, installationToken, siteRevision, publicationRevision } = f.input;
    const request = (body: unknown) => new Request(`${f.env.AUTH_ORIGIN}/api/public/checkout/context`, { method: "POST", headers: { Origin: f.env.AUTH_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const response = await f.handlers.handleCommerceRequest(request({ merchantId, installationToken, siteRevision, publicationRevision }), f.env, { waitUntil() {} });
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).not.toHaveProperty("merchantEmail");
    expect(body).not.toHaveProperty("credentialVersionId");
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_order").get()).toEqual({ count: 0 });
    expect((await f.handlers.handleCommerceRequest(request({ merchantId: "store-b", installationToken, siteRevision, publicationRevision }), f.env, { waitUntil() {} }))?.status).toBe(403);
    expect((await f.handlers.handleCommerceRequest(request({ merchantId, installationToken, siteRevision: 2, publicationRevision }), f.env, { waitUntil() {} }))?.status).toBe(409);
  });
  test("lost response replays the same order, capability and price snapshot", async () => { const f = await fixture(); const first = await (await f.checkout()).json(); f.sqlite.exec("UPDATE catalog_product SET price_minor=99999"); const replay = await (await f.checkout()).json(); expect(replay).toEqual(first); expect(first.amountMinor).toBe(24690); expect(f.initiations()).toBe(1); });
  test("same nonce with changed customer is rejected", async () => { const f = await fixture(); await f.checkout(); expect((await f.checkout({ ...f.input, customer: { ...customer, email: "another@example.com" } })).status).toBe(409); });
  test("unresolved released attempt cannot be retried", async () => { const f = await fixture(); const order = await (await f.checkout()).json(); const response = await f.handlers.handleCommerceRequest(new Request(`https://app.example/api/public/orders/${order.orderPublicId}/retry`, { method: "POST", headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${order.orderAccessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: "safe-retry-nonce-0001" }) }), f.env, { waitUntil() {} }); expect(response?.status).toBe(409); expect(f.initiations()).toBe(1); });
});
describe("authenticated atomic settlement", () => {
  test("wrong signature and wrong successful amount do not settle", async () => { const f = await fixture(); await f.checkout(); expect((await f.callback("success", "24690", "wrong-key"))?.status).toBe(400); expect((await f.callback("success", "1"))?.status).toBe(400); expect(f.sqlite.query("SELECT payment_status FROM commerce_order").get()).toEqual({ payment_status: "pending" }); });
  test("authenticated collected surcharge settles without changing immutable goods total", async () => {
    const f = await fixture(); await f.checkout();
    expect(await (await f.callback("success", "26000", credentials.merchantKey, undefined, form => form.set("payment_type", "eft")))?.text()).toBe("OK");
    expect(f.sqlite.query("SELECT payment_status,amount_minor,currency FROM commerce_order").get()).toEqual({ payment_status: "paid", amount_minor: 24690, currency: "TRY" });
    expect(f.sqlite.query("SELECT total_amount FROM payment_event").get()).toEqual({ total_amount: "26000" });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM notification_outbox").get()).toEqual({ count: 2 });
  });
  test("unsigned original amount cannot authorize signed underpayment or repair tampered totals", async () => {
    const f = await fixture(); await f.checkout();
    expect((await f.callback("success", "24689"))?.status).toBe(400);
    expect((await f.callback("success", "24690", credentials.merchantKey, undefined, form => form.set("total_amount", "26000")))?.status).toBe(400);
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_event").get()).toEqual({ count: 0 });
    expect(f.sqlite.query("SELECT payment_status FROM commerce_order").get()).toEqual({ payment_status: "pending" });
  });
  test("unsigned original amount and currency only veto inconsistent callbacks", async () => {
    const f = await fixture(); await f.checkout();
    for (const amend of [
      (form: URLSearchParams) => form.set("payment_amount", "1"),
      (form: URLSearchParams) => form.set("payment_amount", "not-an-amount"),
      (form: URLSearchParams) => form.set("currency", "USD"),
      (form: URLSearchParams) => form.append("payment_amount", "24690"),
      (form: URLSearchParams) => form.append("currency", "TL"),
    ]) expect((await f.callback("success", "26000", credentials.merchantKey, undefined, amend))?.status).toBe(400);
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_event").get()).toEqual({ count: 0 });
    expect(await (await f.callback("success", "26000", credentials.merchantKey, undefined, form => { form.delete("payment_amount"); form.delete("currency"); }))?.text()).toBe("OK");
  });
  test("pinned live order rejects provider tests and accepts documented missing live flag", async () => {
    const f = await fixture(); f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1"; f.sqlite.exec("UPDATE payment_setting SET mode='live'"); await f.checkout();
    expect((await f.callback("success", "24690", credentials.merchantKey, undefined, form => form.set("test_mode", "1")))?.status).toBe(400);
    expect(f.sqlite.query("SELECT payment_status FROM commerce_order").get()).toEqual({ payment_status: "pending" });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM notification_outbox").get()).toEqual({ count: 0 });
    expect(await (await f.callback("success"))?.text()).toBe("OK");
  });
  test("pinned test order rejects missing, live, malformed and duplicate test indicators", async () => {
    const f = await fixture(); await f.checkout();
    for (const amend of [
      (form: URLSearchParams) => form.delete("test_mode"),
      (form: URLSearchParams) => form.set("test_mode", "0"),
      (form: URLSearchParams) => form.set("test_mode", "true"),
      (form: URLSearchParams) => form.set("test_mode", ""),
      (form: URLSearchParams) => form.append("test_mode", "1"),
    ]) expect((await f.callback("success", "24690", credentials.merchantKey, undefined, amend))?.status).toBe(400);
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_event").get()).toEqual({ count: 0 });
    expect(await (await f.callback("success"))?.text()).toBe("OK");
  });
  test("explicit live indicator is accepted but malformed and duplicate flags are not", async () => {
    const f = await fixture(); f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1"; f.sqlite.exec("UPDATE payment_setting SET mode='live'"); await f.checkout();
    for (const amend of [
      (form: URLSearchParams) => form.set("test_mode", "2"),
      (form: URLSearchParams) => { form.set("test_mode", "0"); form.append("test_mode", "1"); },
    ]) expect((await f.callback("failed", "0", credentials.merchantKey, undefined, amend))?.status).toBe(400);
    expect(await (await f.callback("success", "24690", credentials.merchantKey, undefined, form => { form.set("test_mode", "0"); form.set("currency", "TRY"); }))?.text()).toBe("OK");
  });
  test("failure amount zero is valid and duplicate failures produce one audit without paid notifications", async () => { const f = await fixture(); await f.checkout(); expect(await (await f.callback("failed", "0"))?.text()).toBe("OK"); expect(await (await f.callback("failed", "0"))?.text()).toBe("OK"); expect(f.sqlite.query("SELECT payment_status FROM commerce_order").get()).toEqual({ payment_status: "failed" }); expect(f.sqlite.query("SELECT count(*) AS count FROM notification_outbox").get()).toEqual({ count: 0 }); expect(f.sqlite.query("SELECT count(*) AS count FROM commerce_audit WHERE action='payment_failed'").get()).toEqual({ count: 1 }); });
  test("duplicate concurrent successes insert one notification per recipient and one activity audit", async () => { const f = await fixture(); await f.checkout(); const responses = await Promise.all([f.callback("success"), f.callback("success"), f.callback("success")]); for (const response of responses) expect(await response?.text()).toBe("OK"); expect(f.sqlite.query("SELECT count(*) AS count FROM notification_outbox").get()).toEqual({ count: 2 }); expect(f.sqlite.query("SELECT count(*) AS count FROM payment_event").get()).toEqual({ count: 1 }); expect(f.sqlite.query("SELECT count(*) AS count FROM commerce_audit WHERE action='payment_paid'").get()).toEqual({ count: 1 }); });
  test("callback before token storage cannot regress paid state", async () => { let settle: (() => Promise<unknown>) | undefined; const f = await fixture({ initiate: async () => { await settle?.(); return { kind: "ready", token: "early123" }; } }); settle = () => f.callback("success"); const response = await (await f.checkout()).json(); expect(response.status).toBe("paid"); expect(response.paymentUrl).toBeNull(); expect(f.sqlite.query("SELECT status FROM payment_attempt").get()).toEqual({ status: "paid" }); });
  test("credential rotation does not invalidate pinned attempts", async () => { const f = await fixture(); await f.checkout(); const envelope = await encryptCredentials(master, "store-a", "1", { ...credentials, merchantKey: "rotated" }); f.sqlite.query("INSERT INTO payment_credential_version VALUES(?,?,?,?,?,?,?,?,?)").run("credential-2","store-a","1",envelope.iv,envelope.ciphertext,"masked","masked","masked",Date.now()); f.sqlite.exec("UPDATE payment_setting SET credential_version_id='credential-2'"); expect(await (await f.callback("success"))?.text()).toBe("OK"); });
  test("redirects and buyer polling never settle payment", async () => { const f = await fixture(); const order = await (await f.checkout()).json(); const response = await f.handlers.handleCommerceRequest(new Request(`https://app.example/api/public/orders/${order.orderPublicId}/status?status=success`, { headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${order.orderAccessToken}` } }),f.env,{waitUntil(){}}); expect((await response?.json()).status).toBe("pending"); expect(f.sqlite.query("SELECT count(*) AS count FROM notification_outbox").get()).toEqual({count:0}); });
});

describe("attempt fences and durable email leases", () => {
  test("known failed order can retry once and old attempt cannot settle the retry", async () => {
    const f = await fixture(); const order = await (await f.checkout()).json();
    const old = f.sqlite.query("SELECT merchant_oid FROM payment_attempt").get() as { merchant_oid: string };
    await f.callback("failed", "0");
    const request = () => new Request(`https://app.example/api/public/orders/${order.orderPublicId}/retry`, { method: "POST", headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${order.orderAccessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: "safe-retry-nonce-0001" }) });
    const first = await f.handlers.handleCommerceRequest(request(), f.env, { waitUntil() {} });
    expect(first?.status).toBe(200);
    const replay = await f.handlers.handleCommerceRequest(request(), f.env, { waitUntil() {} });
    expect(await replay?.json()).toEqual(await first?.json());
    expect(f.initiations()).toBe(2);
    expect(await (await f.callback("success", "24690", credentials.merchantKey, old.merchant_oid))?.text()).toBe("OK");
    expect(f.sqlite.query("SELECT payment_status FROM commerce_order").get()).toEqual({ payment_status: "pending" });
    await f.callback("success");
    expect(f.sqlite.query("SELECT payment_status FROM commerce_order").get()).toEqual({ payment_status: "paid" });
  });
  test("overlapping maintenance sends each paid recipient only once", async () => {
    const f = await fixture(); await f.checkout(); await f.callback("success");
    await Promise.all([f.handlers.runCommerceMaintenance(f.env, { waitUntil() {} }), f.handlers.runCommerceMaintenance(f.env, { waitUntil() {} })]);
    await f.handlers.runCommerceMaintenance(f.env, { waitUntil() {} });
    expect(f.deliveries).toHaveLength(2);
    expect(new Set(f.deliveries.map(message => message.idempotencyKey)).size).toBe(2);
    expect(f.sqlite.query("SELECT count(*) AS count FROM notification_outbox WHERE status='sent'").get()).toEqual({ count: 2 });
  });
  test("uncertain delivery beyond Resend deduplication window is held", async () => {
    const f = await fixture(); await f.checkout(); await f.callback("success");
    f.sqlite.query("UPDATE notification_outbox SET status='leased',first_attempt_at=?,lease_until=0").run(Date.now() - 25 * 60 * 60 * 1000);
    await f.handlers.runCommerceMaintenance(f.env, { waitUntil() {} });
    expect(f.deliveries).toHaveLength(0);
    expect(f.sqlite.query("SELECT count(*) AS count FROM notification_outbox WHERE status='held'").get()).toEqual({ count: 2 });
  });
  test("retained master key versions preserve buyer capability and callback verification", async () => {
    const f = await fixture(); const first = await (await f.checkout()).json();
    f.env.PAYMENT_CREDENTIALS_PREVIOUS_KEYS = JSON.stringify({ "1": master });
    f.env.PAYMENT_CREDENTIALS_KEY_VERSION = "2";
    f.env.PAYMENT_CREDENTIALS_ENCRYPTION_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(91)));
    const replay = await (await f.checkout()).json();
    expect(replay.orderAccessToken).toBe(first.orderAccessToken);
    expect(await (await f.callback("success"))?.text()).toBe("OK");
  });
  test("public status never returns buyer identity or internal payment identifiers", async () => {
    const f = await fixture(); const order = await (await f.checkout()).json();
    const response = await f.handlers.handleCommerceRequest(new Request(order.statusUrl, { headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${order.orderAccessToken}` } }), f.env, { waitUntil() {} });
    const body = await response?.json();
    expect(body.customerEmail).toBeUndefined(); expect(body.customer).toBeUndefined(); expect(body.id).toBeUndefined(); expect(body.merchantOid).toBeUndefined(); expect(body.credentialVersionId).toBeUndefined();
  });
});

describe("development payment isolation", () => {
  test("rejects saved live merchant checkout before creating any payment", async () => {
    for (const environment of ["local", "staging", "production"]) {
      const f = await fixture();
      f.env.APP_ENV = environment;
      f.sqlite.exec("UPDATE payment_setting SET mode='live'");
      const response = await f.checkout();
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "live_payments_disabled" });
      expect(f.initiations()).toBe(0);
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_order").get()).toEqual({ count: 0 });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual({ count: 0 });
    }
  });
  test("non-production opt-in and malformed production opt-in cannot override live denial", async () => {
    for (const policy of [
      { APP_ENV: "local", ALLOW_LIVE_PAYMENTS: "1" },
      { APP_ENV: "staging", ALLOW_LIVE_PAYMENTS: "1" },
      ...["0", "", "true", "01", " 1", "1 ", "2"].map(ALLOW_LIVE_PAYMENTS => ({ APP_ENV: "production", ALLOW_LIVE_PAYMENTS })),
    ]) {
      const f = await fixture();
      Object.assign(f.env, policy);
      f.sqlite.exec("UPDATE payment_setting SET mode='live'");
      const response = await f.checkout({ ...f.input, allowLivePayments: true, isTest: true, mode: "test" });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "live_payments_disabled" });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_order").get()).toEqual({ count: 0 });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual({ count: 0 });
      expect(f.initiations()).toBe(0);
      const { merchantId, installationToken, siteRevision, publicationRevision } = f.input;
      const context = await f.handlers.handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/public/checkout/context`, { method: "POST", headers: { Origin: f.env.AUTH_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ merchantId, installationToken, siteRevision, publicationRevision }) }), f.env, { waitUntil() {} });
      expect(context?.status).toBe(409);
      expect(await context?.json()).toEqual({ error: "live_payments_disabled" });
    }
  });
  test("settings preserve saved live mode and reject owner live writes before credential or audit mutation", async () => {
    const f = await fixture();
    f.sqlite.exec("UPDATE payment_setting SET mode='live'");
    const settings = await f.ownerRequest("payments", "GET");
    expect(settings?.status).toBe(200);
    expect(await settings?.json()).toMatchObject({ configured: true, mode: "live", checkoutEnabled: false, livePaymentsAllowed: false, readiness: false, readinessReasons: ["checkout_disabled", "live_payments_disabled"] });
    const denied = await f.ownerRequest("payments", "PUT", { ...credentials, mode: "live", checkoutEnabled: true, allowLivePayments: true });
    expect(denied?.status).toBe(409);
    expect(await denied?.json()).toEqual({ error: "live_payments_disabled" });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_credential_version").get()).toEqual({ count: 1 });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_audit").get()).toEqual({ count: 0 });
    expect(f.sqlite.query("SELECT mode,credential_version_id,checkout_enabled FROM payment_setting WHERE merchant_id='store-a'").get()).toEqual({ mode: "live", credential_version_id: "credential-1", checkout_enabled: 1 });
    const testSettings = await f.ownerRequest("payments", "PUT", { mode: "test", checkoutEnabled: true });
    expect(testSettings?.status).toBe(200);
    expect(await testSettings?.json()).toMatchObject({ mode: "test", checkoutEnabled: false, livePaymentsAllowed: false, readiness: false, readinessReasons: ["checkout_disabled"] });
    expect((await f.checkout()).status).toBe(200);
  });
  test("owner test remains explicitly test even with saved live settings", async () => {
    let admittedMode: { isTest: boolean; allowLivePayments: boolean } | undefined;
    const f = await fixture({ initiate: async input => {
      admittedMode = { isTest: input.isTest, allowLivePayments: input.allowLivePayments };
      return { kind: "ready", token: "owner-test-token" };
    } });
    f.sqlite.exec("UPDATE payment_setting SET mode='live'");
    const response = await f.ownerRequest("payments/test", "POST", { idempotencyKey: "owner-test-nonce-0001", productId: "product-a", customer, consent: true, allowLivePayments: true });
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ isTest: true, paymentRestriction: null });
    expect(admittedMode).toEqual({ isTest: true, allowLivePayments: false });
    expect(f.sqlite.query("SELECT is_test FROM commerce_order").get()).toEqual({ is_test: 1 });
    expect(f.sqlite.query("SELECT mode FROM payment_setting").get()).toEqual({ mode: "live" });
  });
  test("legacy released live capabilities are redacted and checkout replay cannot resume them", async () => {
    const f = await fixture();
    f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1";
    f.sqlite.exec("UPDATE payment_setting SET mode='live'");
    const order = await (await f.checkout()).json();
    expect(order.isTest).toBe(false);
    expect(order.paymentUrl).toBe("https://www.paytr.com/odeme/guvenli/abc123");
    f.env.APP_ENV = "local";
    f.sqlite.exec("UPDATE payment_setting SET mode='test'");
    const status = await f.handlers.handleCommerceRequest(new Request(order.statusUrl, { headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${order.orderAccessToken}` } }), f.env, { waitUntil() {} });
    expect(status?.status).toBe(200);
    expect(await status?.json()).toMatchObject({ status: "pending", isTest: false, paymentUrl: null, canRetry: false, paymentRestriction: "live_payments_disabled" });
    const replay = await f.checkout();
    expect(replay.status).toBe(409);
    expect(await replay.json()).toEqual({ error: "live_payments_disabled" });
    expect(f.initiations()).toBe(1);
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual({ count: 1 });
    expect(f.sqlite.query("SELECT is_test FROM commerce_order").get()).toEqual({ is_test: 0 });
    expect(await (await f.callback("success"))?.text()).toBe("OK");
    expect(f.sqlite.query("SELECT payment_status,is_test FROM commerce_order").get()).toEqual({ payment_status: "paid", is_test: 0 });
  });
  test("legacy live retry and retry-key replay are denied before attempts or tokens are released", async () => {
    for (const releaseRetry of [false, true]) {
      const f = await fixture();
      f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1";
      f.sqlite.exec("UPDATE payment_setting SET mode='live'");
      const order = await (await f.checkout()).json();
      await f.callback("failed", "0");
      const retryRequest = () => new Request(`${f.env.AUTH_ORIGIN}/api/public/orders/${order.orderPublicId}/retry`, { method: "POST", headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${order.orderAccessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: "live-retry-nonce-0001", allowLivePayments: true }) });
      if (releaseRetry) expect((await f.handlers.handleCommerceRequest(retryRequest(), f.env, { waitUntil() {} }))?.status).toBe(200);
      f.env.APP_ENV = "staging";
      const before = f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get();
      const response = await f.handlers.handleCommerceRequest(retryRequest(), f.env, { waitUntil() {} });
      expect(response?.status).toBe(409);
      expect(await response?.json()).toEqual({ error: "live_payments_disabled" });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual(before);
      expect(f.initiations()).toBe(releaseRetry ? 2 : 1);
      const status = await f.handlers.handleCommerceRequest(new Request(order.statusUrl, { headers: { Authorization: `Bearer ${order.orderAccessToken}` } }), f.env, { waitUntil() {} });
      expect(await status?.json()).toMatchObject({ isTest: false, paymentUrl: null, canRetry: false, paymentRestriction: "live_payments_disabled" });
    }
  });
  test("a live admission race winner cannot bypass restricted replay denial", async () => {
    const f = await fixture();
    f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1";
    f.sqlite.exec("UPDATE payment_setting SET mode='live'");
    await f.checkout();
    f.env.APP_ENV = "local";
    f.sqlite.exec("UPDATE payment_setting SET mode='test'");
    const db = f.env.DB;
    let hidden = false;
    f.env.DB = new Proxy(db, { get(target, key, receiver) {
      if (key !== "prepare") return Reflect.get(target, key, receiver);
      return (sql: string) => {
      const statement = db.prepare(sql);
      if (!sql.includes("FROM commerce_order WHERE merchant_id=? AND idempotency_key=?")) return statement;
      return new Proxy(statement, { get(target, key, receiver) {
        if (key === "bind") return (...values: unknown[]) => new Proxy(target.bind(...values), { get(bound, operation, boundReceiver) {
          if (operation === "first" && !hidden) { hidden = true; return async () => null; }
          return Reflect.get(bound, operation, boundReceiver);
        } });
        return Reflect.get(target, key, receiver);
      } });
      };
    } });
    const response = await f.checkout();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "live_payments_disabled" });
    expect(f.initiations()).toBe(1);
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual({ count: 1 });
  });
  test("merchant credential ciphertext and pinned initiation remain tenant scoped", async () => {
    const captured: { merchantId: string; merchantKey: string; merchantSalt: string }[] = [];
    const f = await fixture({ initiate: async input => { captured.push(input.credentials); return { kind: "ready", token: "tenant-test-token" }; } });
    const other = { merchantId: "654321", merchantKey: "other-test-key", merchantSalt: "other-test-salt" };
    const saved = await f.ownerRequest("payments", "PUT", { ...other, mode: "test", checkoutEnabled: true }, "store-b");
    expect(saved?.status).toBe(200);
    const encrypted = f.sqlite.query<{ merchant_id: string; ciphertext: string }, []>("SELECT merchant_id,ciphertext FROM payment_credential_version ORDER BY merchant_id").all();
    expect(encrypted.map(row => row.merchant_id)).toEqual(["store-a", "store-b"]);
    for (const row of encrypted) expect(row.ciphertext).not.toContain("test-key");
    f.sqlite.exec("INSERT INTO catalog_product VALUES('store-b','live','product-b','Other product',12345,'','active')");
    expect((await f.checkout()).status).toBe(200);
    const otherOrder = await f.checkout({ ...f.input, merchantId: "store-b", installationToken: await signToken("sepet-embed-v1:store-b:https://other.example", f.env.BETTER_AUTH_SECRET), items: [{ productId: "product-b", quantity: 2 }] });
    expect(otherOrder.status).toBe(200);
    expect(captured).toEqual([credentials, other]);
    expect(f.sqlite.query("SELECT pa.merchant_id FROM payment_attempt pa JOIN payment_credential_version cv ON cv.id=pa.credential_version_id WHERE pa.merchant_id!=cv.merchant_id").all()).toEqual([]);
  });
  test("keeps injected production opt-in initiation testable without advertising runtime readiness", async () => {
    let initiation: { isTest: boolean; allowLivePayments: boolean } | undefined;
    const f = await fixture({ initiate: async input => {
      initiation = { isTest: input.isTest, allowLivePayments: input.allowLivePayments };
      return { kind: "ready", token: "synthetic-live-token" };
    } });
    f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1";
    const settings = await f.ownerRequest("payments", "PUT", { mode: "live", checkoutEnabled: true });
    expect(settings?.status).toBe(200);
    expect(await settings?.json()).toMatchObject({ mode: "live", checkoutEnabled: false, livePaymentsAllowed: false, readiness: false, readinessReasons: ["checkout_disabled"] });
    const order = await (await f.checkout()).json();
    expect(order).toMatchObject({ isTest: false, paymentRestriction: null, paymentUrl: "https://www.paytr.com/odeme/guvenli/synthetic-live-token" });
    expect(initiation).toEqual({ isTest: false, allowLivePayments: true });
  });
  test("initiation rechecks live policy before decrypting a just-admitted order", async () => {
    const f = await fixture();
    f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1";
    f.sqlite.exec("UPDATE payment_setting SET mode='live'");
    const db = f.env.DB;
    f.env.DB = new Proxy(db, { get(target, key, receiver) {
      if (key !== "batch") return Reflect.get(target, key, receiver);
      return async <T = unknown>(statements: Parameters<D1Database["batch"]>[0]) => {
      const result = await db.batch<T>(statements);
      f.env.ALLOW_LIVE_PAYMENTS = "0";
      f.env.PAYMENT_CREDENTIALS_ENCRYPTION_KEY = "invalid";
      return result;
      };
    } });
    const response = await f.checkout();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "live_payments_disabled" });
    expect(f.initiations()).toBe(0);
    expect(f.sqlite.query("SELECT is_test,payment_status FROM commerce_order").get()).toEqual({ is_test: 0, payment_status: "pending" });
    expect(f.sqlite.query("SELECT status,provider_token FROM payment_attempt").get()).toEqual({ status: "preparing", provider_token: null });
  });
  test("a live retry race winner cannot release a token after policy is restricted", async () => {
    const f = await fixture();
    f.env.APP_ENV = "production"; f.env.ALLOW_LIVE_PAYMENTS = "1";
    f.sqlite.exec("UPDATE payment_setting SET mode='live'");
    const order = await (await f.checkout()).json();
    await f.callback("failed", "0");
    const retryRequest = () => new Request(`${f.env.AUTH_ORIGIN}/api/public/orders/${order.orderPublicId}/retry`, { method: "POST", headers: { Origin: f.env.AUTH_ORIGIN, Authorization: `Bearer ${order.orderAccessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: "racing-live-retry-0001" }) });
    expect((await f.handlers.handleCommerceRequest(retryRequest(), f.env, { waitUntil() {} }))?.status).toBe(200);
    const db = f.env.DB;
    f.env.DB = new Proxy(db, { get(target, key, receiver) {
      if (key === "prepare") return (sql: string) => {
      const statement = db.prepare(sql);
      if (!sql.includes("FROM payment_attempt WHERE order_id=? AND retry_key=?")) return statement;
      return new Proxy(statement, { get(target, key, receiver) {
        if (key === "bind") return (...values: unknown[]) => new Proxy(target.bind(...values), { get(bound, operation, boundReceiver) {
          if (operation === "first") return async () => null;
          return Reflect.get(bound, operation, boundReceiver);
        } });
        return Reflect.get(target, key, receiver);
      } });
      };
      if (key === "batch") return async <T = unknown>(statements: Parameters<D1Database["batch"]>[0]) => {
      const result = await db.batch<T>(statements);
      f.env.APP_ENV = "local";
      return result;
      };
      return Reflect.get(target, key, receiver);
    } });
    const response = await f.handlers.handleCommerceRequest(retryRequest(), f.env, { waitUntil() {} });
    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ error: "live_payments_disabled" });
    expect(f.initiations()).toBe(2);
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM payment_attempt").get()).toEqual({ count: 2 });
    expect(f.sqlite.query("SELECT is_test FROM commerce_order").get()).toEqual({ is_test: 0 });
  });
});
