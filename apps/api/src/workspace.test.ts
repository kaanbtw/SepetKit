import { describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { fileURLToPath } from "node:url";
import type { D1Database } from "@cloudflare/workers-types";
import type { WorkspaceResponse } from "@sepetkit/contracts/workspace";
import type { CommerceCurrency, PaymentStatus, SalesOverviewResponse } from "@sepetkit/contracts/commerce";
import { createAuth } from "./auth";
import { handleWorkspaceRequest } from "./workspace";
import { handleMerchantRequest } from "./merchants";
import { handleCommerceRequest, type CommerceEnv } from "./commerce";
import { handleAccountRequest } from "./account";
import { encryptCredentials } from "./paytr";

const firstStore = "11111111-1111-4111-8111-111111111111";
const secondStore = "22222222-2222-4222-8222-222222222222";
const foreignStore = "33333333-3333-4333-8333-333333333333";
const missingStore = "44444444-4444-4444-8444-444444444444";

async function fixture() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  const migrationsRoot = new URL("../../../drizzle/", import.meta.url);
  const migrations = await Array.fromAsync(new Bun.Glob("*.sql").scan({ cwd: fileURLToPath(migrationsRoot) }));
  for (const file of migrations.sort()) sqlite.exec(await Bun.file(new URL(file, migrationsRoot)).text());
  const hooks: { beforeBatch: (() => void) | null; beforeRead: ((sql: string) => void) | null } = { beforeBatch: null, beforeRead: null };
  function prepare(sql: string, values: (string | number | null)[] = []) {
    const execute = () => {
      hooks.beforeRead?.(sql);
      const results = sqlite.query(sql).all(...values);
      const changes = sqlite.query<{ changes: number }, []>("SELECT changes() AS changes").get()?.changes ?? 0;
      return { success: true, results, meta: { changes } };
    };
    return {
      bind: (...bindings: (string | number | null)[]) => prepare(sql, bindings),
      first: async () => { hooks.beforeRead?.(sql); return sqlite.query(sql).get(...values); },
      all: async () => execute(),
      raw: async () => { hooks.beforeRead?.(sql); return sqlite.query(sql).values(...values); },
      run: async () => execute(),
      execute,
    };
  }
  const adapter = {
    prepare,
    batch: async (statements: { execute(): unknown }[]) => {
      const before = hooks.beforeBatch;
      hooks.beforeBatch = null;
      before?.();
      return sqlite.transaction(() => statements.map(statement => statement.execute()))();
    },
  };
  const env: CommerceEnv & { AUTH_RATE_LIMIT: CommerceEnv["CHECKOUT_RATE_LIMIT"]; EMBED_RATE_LIMIT: CommerceEnv["CHECKOUT_RATE_LIMIT"] } = {
    DB: adapter as unknown as D1Database,
    AUTH_ORIGIN: "https://app.example", BETTER_AUTH_SECRET: "workspace-private-test-secret-at-least-32-characters", APP_ENV: "local",
    PAYMENT_CREDENTIALS_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(37))),
    CHECKOUT_RATE_LIMIT: { limit: async () => ({ success: true }) }, ORDER_STATUS_RATE_LIMIT: { limit: async () => ({ success: true }) },
    AUTH_RATE_LIMIT: { limit: async () => ({ success: true }) }, EMBED_RATE_LIMIT: { limit: async () => ({ success: true }) },
    RESEND_API_KEY: "test-only", RESEND_FROM_EMAIL: "sender@example.com", RESEND_FROM_NAME: "SepetKit",
  };
  sqlite.exec("INSERT INTO user(id,name,email,email_verified,created_at,updated_at,onboarding_completed_at) VALUES('owner','Store Owner','owner@example.com',1,1,1,1),('other','Other Owner','other@example.com',1,1,1,1)");
  for (const [id, owner, name, created] of [[firstStore, "owner", "First", 1], [secondStore, "owner", "Second", 2], [foreignStore, "other", "Private Foreign Store", 0]] satisfies [string, string, string, number][]) {
    sqlite.query("INSERT INTO merchant(id,owner_user_id,name,website_url,site_origin,currency,created_at,updated_at,status,verified_at,live_revision) VALUES(?,?,?,'https://merchant.example/','https://merchant.example','TRY',?,1,'live',1,1)").run(id, owner, name, created);
    sqlite.query("INSERT INTO merchant_membership VALUES(?,?,'owner',1)").run(id, owner);
    sqlite.query("INSERT INTO catalog_state(merchant_id,channel,store_name,currency) VALUES(?,'draft',?,'TRY'),(?,'live',?,'TRY')").run(id, name, id, name);
  }
  sqlite.query("INSERT INTO catalog_product(merchant_id,channel,id,name,price_minor,status,created_at,updated_at) VALUES(?,'draft','draft-product','Product',1200,'active',1,1),(?,'live','live-product','Product',1200,'active',1,1),(?,'draft','foreign-product','Foreign',9999,'active',1,1)").run(secondStore, secondStore, foreignStore);
  sqlite.query("INSERT INTO catalog_binding(merchant_id,channel,id,product_id,pathname,selector) VALUES(?,'draft','binding','draft-product','/','#buy')").run(secondStore);
  sqlite.query("INSERT INTO commerce_order(id,public_id,merchant_id,idempotency_key,fingerprint,access_key_version,store_name,merchant_email,customer_name,customer_email,customer_phone,customer_address,consent_at,amount_minor,currency,is_test,publication_revision,site_revision,payment_status,active_attempt_id,paid_event_id,created_at,expires_at,paid_at) VALUES('paid-order','public-order',?,'unique-checkout-key','fingerprint','1','Second','owner@example.com','Ada Buyer','buyer@example.com','+905551234567','Test Street 1',1,1200,'TRY',0,1,1,'paid','attempt','paid-event',2,9999999999999,3)").run(secondStore);
  const envelope = await encryptCredentials(env.PAYMENT_CREDENTIALS_ENCRYPTION_KEY, secondStore, "1", { merchantId: "123456", merchantKey: "private-provider-key", merchantSalt: "private-provider-salt" });
  sqlite.query("INSERT INTO payment_credential_version VALUES('credential',?,?,?,?,?,?,?,1)").run(secondStore, envelope.keyVersion, envelope.iv, envelope.ciphertext, "••3456", "••key", "••salt");
  sqlite.query("INSERT INTO payment_setting VALUES(?,'credential','test',1,1)").run(secondStore);
  const issued = await createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.issueAccountSession({ body: { userId: "owner" }, headers: new Headers(), asResponse: true });
  const cookie = issued.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  async function workspace(query = "", headers: HeadersInit = { Cookie: cookie }) {
    const response = await handleWorkspaceRequest(new Request(`${env.AUTH_ORIGIN}/api/workspace${query}`, { headers }), env);
    if (!response) throw new Error("Workspace route missing");
    return response;
  }
  return { sqlite, env, cookie, workspace, hooks, envelope };
}

async function authenticated(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: WorkspaceResponse = await response.json();
  if (body.kind !== "authenticated") throw new Error("Authenticated workspace missing");
  return body;
}

describe("fresh authenticated workspace bootstrap", () => {
  test("returns anonymous and rejects foreign origin, metadata and invalid queries", async () => {
    const f = await fixture();
    try {
      const anonymous = await f.workspace("", {});
      expect(await anonymous.json()).toEqual({ kind: "anonymous" });
      expect(anonymous.headers.get("cache-control")).toBe("no-store");
      expect((await f.workspace("", { Cookie: f.cookie, Origin: "https://foreign.example" })).status).toBe(403);
      expect((await f.workspace("", { Cookie: f.cookie, "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
      expect((await handleWorkspaceRequest(new Request("https://foreign.example/api/workspace"), f.env))?.status).toBe(404);
      expect((await handleWorkspaceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/workspace`, { method: "POST", headers: { Origin: f.env.AUTH_ORIGIN } }), f.env))?.status).toBe(405);
      for (const query of ["?unknown=1", "?merchant=", "?merchant=invalid", `?merchant=${firstStore}&merchant=${secondStore}`]) expect((await f.workspace(query)).status).toBe(400);
    } finally { f.sqlite.close(); }
  });

  test("returns the full selected store snapshot without secrets", async () => {
    const f = await fixture();
    try {
      const response = await f.workspace(`?merchant=${secondStore}`);
      const text = await response.clone().text();
      const body = await authenticated(response);
      expect(body.session).toMatchObject({ user: { id: "owner", name: "Store Owner", email: "owner@example.com", image: null } });
      expect(body.account.user).toEqual({ id: "owner", name: "Store Owner", email: "owner@example.com", emailVerified: true, requiresEmailAttachment: false });
      expect(body.stores.merchants.map(store => store.id)).toEqual([firstStore, secondStore]);
      expect(body.initial).toMatchObject({ merchantId: secondStore, overview: { revenue: [{ currency: "TRY", amountMinor: 1200 }], paidOrders: 1, unfulfilledOrders: 1, products: 1, liveProducts: 1, bindings: 1, recentOrders: [{ id: "paid-order", customerName: "Ada Buyer" }] }, payments: { configured: true, merchantId: "••3456", merchantKey: "••key", merchantSalt: "••salt", checkoutEnabled: false, livePaymentsAllowed: false, readiness: false, readinessReasons: ["checkout_disabled"] } });
      expect(body.initial?.overview.checklist.filter(item => item.id !== "payment").every(item => item.complete)).toBe(true);
      expect(body.initial?.overview.checklist.find(item => item.id === "payment")?.complete).toBe(false);
      const token = f.sqlite.query<{ token: string }, []>("SELECT token FROM session").get()?.token;
      for (const secret of [f.envelope.ciphertext, f.envelope.iv, "private-provider-key", "private-provider-salt", f.env.BETTER_AUTH_SECRET, "Private Foreign Store", foreignStore, token]) {
        if (secret) expect(text).not.toContain(secret);
      }
      expect(body.session.session).not.toHaveProperty("token");
      const context = { waitUntil() {} };
      const headers = { Cookie: f.cookie };
      const merchantResponse = await handleMerchantRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants`, { headers }), f.env, context);
      expect(await merchantResponse?.json()).toEqual(body.stores);
      const overviewResponse = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview`, { headers }), f.env, context);
      expect(await overviewResponse?.json()).toEqual(body.initial?.overview);
      const paymentResponse = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/payments`, { headers }), f.env, context);
      expect(await paymentResponse?.json()).toEqual(body.initial?.role === "owner" ? body.initial.payments : undefined);
      const accountResponse = await handleAccountRequest(new Request(`${f.env.AUTH_ORIGIN}/api/account`, { headers }), { ...f.env, APP_ENV: "local" }, context);
      expect(await accountResponse?.json()).toEqual(body.account);
    } finally { f.sqlite.close(); }
  });

  test("falls back to the first owned store without disclosing foreign or unknown selection", async () => {
    const f = await fixture();
    try {
      const baseline = await authenticated(await f.workspace());
      expect(baseline.initial?.merchantId).toBe(firstStore);
      for (const selected of [foreignStore, missingStore]) expect(await authenticated(await f.workspace(`?merchant=${selected}`))).toEqual(baseline);
      f.sqlite.exec("DELETE FROM merchant_membership WHERE user_id='owner'");
      const removed = await authenticated(await f.workspace(`?merchant=${secondStore}`));
      expect(removed.stores.merchants).toEqual([]);
      expect(removed.initial).toBeNull();
    } finally { f.sqlite.close(); }
  });

  test("requires fresh enrollment and onboarding before returning initial commerce data", async () => {
    const f = await fixture();
    try {
      f.sqlite.exec("UPDATE user SET onboarding_completed_at=NULL WHERE id='owner'");
      const onboarding = await authenticated(await f.workspace());
      expect(onboarding.stores.merchants).toHaveLength(2);
      expect(onboarding.stores.onboardingCompletedAt).toBeNull();
      expect(onboarding.initial).toBeNull();
      for (const update of ["email_verified=0", "email_verified=1,email='legacy@accounts.invalid'"]) {
        f.sqlite.exec(`UPDATE user SET onboarding_completed_at=1,${update} WHERE id='owner'`);
        const attachment = await authenticated(await f.workspace());
        expect(attachment.account.user.requiresEmailAttachment).toBe(true);
        expect(attachment.stores).toEqual({ merchants: [], onboardingCompletedAt: null });
        expect(attachment.initial).toBeNull();
      }
    } finally { f.sqlite.close(); }
  });

  test("rejects revoked and expired sessions even with an existing signed cookie", async () => {
    for (const revoke of ["DELETE FROM session", "UPDATE session SET expires_at=0"]) {
      const f = await fixture();
      try {
        f.sqlite.exec(revoke);
        expect(await (await f.workspace()).json()).toEqual({ kind: "anonymous" });
      } finally { f.sqlite.close(); }
    }
  });

  test("rechecks session and membership inside the snapshot after fresh session lookup", async () => {
    const f = await fixture();
    try {
      f.hooks.beforeBatch = () => { f.sqlite.query("DELETE FROM merchant_membership WHERE merchant_id=?").run(secondStore); };
      const membershipRevoked = await authenticated(await f.workspace(`?merchant=${secondStore}`));
      expect(membershipRevoked.stores.merchants.map(store => store.id)).toEqual([firstStore]);
      expect(membershipRevoked.initial?.merchantId).toBe(firstStore);
      expect(membershipRevoked.initial?.overview.recentOrders).toEqual([]);
      f.hooks.beforeBatch = () => { f.sqlite.exec("DELETE FROM session"); };
      expect(await (await f.workspace()).json()).toEqual({ kind: "anonymous" });
    } finally { f.sqlite.close(); }
  });
});

describe("uncached private dashboard reads", () => {
  test("preserves product authority errors before query-validation errors", async () => {
    const f = await fixture();
    try {
      for (const merchantId of [foreignStore, missingStore]) {
        for (const query of ["", "?limit=0", "?cursor=invalid"]) {
          const response = await handleMerchantRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${merchantId}/products${query}`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
          expect(response?.status).toBe(403);
          expect(await response?.json()).toEqual({ error: "merchant_forbidden" });
        }
      }
      for (const query of ["?limit=0", "?cursor=invalid"]) {
        const response = await handleMerchantRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/products${query}`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
        expect(response?.status).toBe(400);
        expect(await response?.json()).toEqual({ error: "invalid_input" });
      }
    } finally { f.sqlite.close(); }
  });

  test("redacts private payment credentials and hides stores after membership removal", async () => {
    const f = await fixture();
    try {
      for (const resource of ["payments", "overview"]) {
        const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/${resource}`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
        expect(response?.status).toBe(200);
        expect(response?.headers.get("cache-control")).toBe("no-store");
        const text = await response?.text();
        expect(text).not.toContain(f.envelope.ciphertext);
        expect(text).not.toContain("private-provider-key");
        expect(text).not.toContain("private-provider-salt");
      }
      f.sqlite.query("DELETE FROM merchant_membership WHERE merchant_id=?").run(secondStore);
      for (const resource of ["payments", "overview"]) {
        const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/${resource}`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
        expect(response?.status).toBe(404);
        expect(await response?.json()).toEqual({ error: "store_not_found" });
      }
    } finally { f.sqlite.close(); }
  });

  test("rechecks session and ownership in each optimized read after fresh authentication", async () => {
    for (const resource of ["products", "payments", "overview"]) {
      for (const revoke of ["DELETE FROM session", `DELETE FROM merchant_membership WHERE merchant_id='${secondStore}'`]) {
        const f = await fixture();
        try {
          f.hooks.beforeRead = sql => {
            if (!/FROM merchant/.test(sql)) return;
            f.hooks.beforeRead = null;
            f.sqlite.exec(revoke);
          };
          const request = new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/${resource}`, { headers: { Cookie: f.cookie } });
          const response = resource === "products"
            ? await handleMerchantRequest(request, f.env, { waitUntil() {} })
            : await handleCommerceRequest(request, f.env, { waitUntil() {} });
          expect(f.hooks.beforeRead).toBeNull();
          expect(response?.status).toBe(resource === "products" ? 403 : 404);
          expect(await response?.json()).toEqual({ error: resource === "products" ? "merchant_forbidden" : "store_not_found" });
        } finally { f.sqlite.close(); }
      }
    }
  });

  test("rejects revoked or expired cookies before optimized private reads", async () => {
    for (const resource of ["products", "payments", "overview"]) {
      for (const revoke of ["DELETE FROM session", "UPDATE session SET expires_at=0"]) {
        const f = await fixture();
        try {
          f.sqlite.exec(revoke);
          const request = new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/${resource}`, { headers: { Cookie: f.cookie } });
          const response = resource === "products"
            ? await handleMerchantRequest(request, f.env, { waitUntil() {} })
            : await handleCommerceRequest(request, f.env, { waitUntil() {} });
          expect(response?.status).toBe(401);
          expect(await response?.json()).toEqual({ error: resource === "products" ? "unauthenticated" : "sign_in_required" });
        } finally { f.sqlite.close(); }
      }
    }
  });
});

function insertSale(sqlite: Database, input: { id: string; paidAt: number | null; createdAt?: number; merchantId?: string; currency?: CommerceCurrency; amountMinor?: number; isTest?: number; paymentStatus?: PaymentStatus; paidEventId?: string | null }) {
  sqlite.query(`INSERT INTO commerce_order(id,public_id,merchant_id,idempotency_key,fingerprint,access_key_version,store_name,merchant_email,customer_name,customer_email,customer_phone,customer_address,consent_at,amount_minor,currency,is_test,publication_revision,site_revision,payment_status,active_attempt_id,paid_event_id,created_at,expires_at,paid_at)
    VALUES(?,?,?,?,'fingerprint','1','Second','owner@example.com','Ada Buyer','buyer@example.com','+905551234567','Test Street 1',1,?,?,?,1,1,?,'attempt',?,?,9999999999999,?)`)
    .run(input.id, `public-${input.id}`, input.merchantId ?? secondStore, `nonce-${input.id}`, input.amountMinor ?? 100, input.currency ?? "TRY", input.isTest ?? 0, input.paymentStatus ?? "paid", input.paidEventId === undefined ? `event-${input.id}` : input.paidEventId, input.createdAt ?? 1, input.paidAt);
}

describe("trusted demo commerce", () => {
  test("applies the same account and runtime eligibility to snapshots, chart, queue and fulfillment", async () => {
    for (const policy of [
      { APP_ENV: "local", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: "owner", eligible: true },
      { APP_ENV: "staging", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: "owner", eligible: true },
      { APP_ENV: "local", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: "other", eligible: false },
      { APP_ENV: "local", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: undefined, eligible: false },
      { APP_ENV: "local", ALLOW_LIVE_PAYMENTS: undefined, DEMO_ACCOUNT_ID: "owner", eligible: false },
      { APP_ENV: "local", ALLOW_LIVE_PAYMENTS: "1", DEMO_ACCOUNT_ID: "owner", eligible: false },
      { APP_ENV: "production", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: "owner", eligible: false },
      { APP_ENV: "production", ALLOW_LIVE_PAYMENTS: "1", DEMO_ACCOUNT_ID: "owner", eligible: false },
    ]) {
      const f = await fixture();
      f.sqlite.exec("UPDATE session SET expires_at=4102444800000");
      const clock = spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-19T12:00:00Z"));
      try {
        Object.assign(f.env, policy);
        const paidAt = Date.now();
        insertSale(f.sqlite, { id: "demo-paid", paidAt, isTest: 1, amountMinor: 750 });
        insertSale(f.sqlite, { id: "foreign-demo", merchantId: foreignStore, paidAt, isTest: 1, amountMinor: 99999 });
        insertSale(f.sqlite, { id: "demo-pending", paidAt: null, isTest: 1, paymentStatus: "pending" });
        const request = (resource: string, method = "GET") => handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/${resource}`, { method, headers: { Cookie: f.cookie, Origin: f.env.AUTH_ORIGIN } }), f.env, { waitUntil() {} });
        const snapshot = await authenticated(await f.workspace(`?merchant=${secondStore}`));
        expect(snapshot.initial?.overview).toMatchObject({
          demoMode: policy.eligible, paidOrders: policy.eligible ? 2 : 1,
          unfulfilledOrders: policy.eligible ? 2 : 1, pendingOrders: 1,
          revenue: [{ currency: "TRY", amountMinor: policy.eligible ? 1950 : 1200 }],
        });
        expect(await (await request("overview"))?.json()).toEqual(snapshot.initial?.overview);
        const sales: SalesOverviewResponse = await (await request("overview/sales"))!.json();
        expect(sales.demoMode).toBe(policy.eligible);
        expect(sales.days.reduce((sum, day) => sum + day.paidOrders, 0)).toBe(policy.eligible ? 1 : 0);
        expect(sales.days.flatMap(day => day.revenue)).toEqual(policy.eligible ? [{ currency: "TRY", amountMinor: 750 }] : []);
        const queue = await (await request("orders?status=awaiting_fulfillment"))?.json();
        expect(queue.demoMode).toBe(policy.eligible);
        expect(queue.items.map((order: { id: string }) => order.id).sort()).toEqual(policy.eligible ? ["demo-paid", "paid-order"] : ["paid-order"]);
        const liveMode = await (await request("orders?mode=live"))?.json();
        expect(liveMode.items.some((order: { id: string }) => order.id === "demo-paid")).toBe(policy.eligible);
        const detail = await (await request("orders/demo-paid"))?.json();
        expect(detail).toMatchObject({ demoMode: policy.eligible, isTest: true, paymentStatus: "paid" });
        expect((await request("orders/demo-pending/fulfill", "POST"))?.status).toBe(409);
        const fulfilled = await request("orders/demo-paid/fulfill", "POST");
        expect(fulfilled?.status).toBe(policy.eligible ? 200 : 409);
        if (policy.eligible) {
          const body = await fulfilled?.json();
          expect(body.order).toMatchObject({ demoMode: true, isTest: true, fulfillmentStatus: "fulfilled" });
          const duplicate = await request("orders/demo-paid/fulfill", "POST");
          expect(duplicate?.status).toBe(200);
          expect(await duplicate?.json()).toEqual(body);
          const remaining = await (await request("orders?status=awaiting_fulfillment"))?.json();
          expect(remaining.items.map((order: { id: string }) => order.id)).toEqual(["paid-order"]);
          const after = await authenticated(await f.workspace(`?merchant=${secondStore}`));
          expect(after.initial?.overview).toMatchObject({ paidOrders: 2, unfulfilledOrders: 1, revenue: [{ currency: "TRY", amountMinor: 1950 }] });
        }
        expect(f.sqlite.query("SELECT is_test,fulfillment_status FROM commerce_order WHERE id='demo-paid'").get()).toEqual({ is_test: 1, fulfillment_status: policy.eligible ? "fulfilled" : "unfulfilled" });
        expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_audit WHERE action='order_fulfilled'").get()).toEqual({ count: policy.eligible ? 1 : 0 });
      } finally { clock.mockRestore(); f.sqlite.close(); }
    }
  });

  test("rechecks owner, membership, and session inside demo fulfillment's atomic batch", async () => {
    for (const revoke of [
      "DELETE FROM session",
      `DELETE FROM merchant_membership WHERE merchant_id='${secondStore}'`,
      `UPDATE merchant SET owner_user_id='other' WHERE id='${secondStore}'`,
    ]) {
      const f = await fixture();
      try {
        Object.assign(f.env, { DEMO_ACCOUNT_ID: "owner", ALLOW_LIVE_PAYMENTS: "0" });
        insertSale(f.sqlite, { id: "demo-guarded", paidAt: 3, isTest: 1 });
        f.hooks.beforeRead = sql => { if (sql.startsWith("UPDATE commerce_order")) { f.hooks.beforeRead = null; f.sqlite.exec(revoke); } };
        const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/orders/demo-guarded/fulfill`, { method: "POST", headers: { Cookie: f.cookie, Origin: f.env.AUTH_ORIGIN } }), f.env, { waitUntil() {} });
        expect(response?.ok).toBe(false);
        expect(f.sqlite.query("SELECT fulfillment_status,is_test FROM commerce_order WHERE id='demo-guarded'").get()).toEqual({ fulfillment_status: "unfulfilled", is_test: 1 });
        expect(f.sqlite.query("SELECT COUNT(*) AS count FROM commerce_audit").get()).toEqual({ count: 0 });
      } finally { f.sqlite.close(); }
    }
  });
});

describe("merchant daily sales overview", () => {
  test("returns a dense merchant-local range with verified live sales separated by currency and paid date", async () => {
    const f = await fixture();
    f.sqlite.exec("UPDATE session SET expires_at=4102444800000");
    const clock = spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-10T22:00:00Z"));
    try {
      f.sqlite.query("UPDATE merchant SET time_zone='Europe/Istanbul' WHERE id=?").run(secondStore);
      const paidAt = Date.parse("2026-11-09T21:00:00Z");
      insertSale(f.sqlite, { id: "try-one", paidAt, amountMinor: 1200 });
      insertSale(f.sqlite, { id: "try-two", paidAt, amountMinor: 300 });
      insertSale(f.sqlite, { id: "usd", paidAt, currency: "USD", amountMinor: 450 });
      insertSale(f.sqlite, { id: "eur", paidAt, currency: "EUR", amountMinor: 700 });
      insertSale(f.sqlite, { id: "test", paidAt, isTest: 1 });
      insertSale(f.sqlite, { id: "pending", paidAt, paymentStatus: "pending" });
      insertSale(f.sqlite, { id: "failed", paidAt, paymentStatus: "failed" });
      insertSale(f.sqlite, { id: "unverified", paidAt, paidEventId: null });
      insertSale(f.sqlite, { id: "no-paid-time", paidAt: null });
      insertSale(f.sqlite, { id: "created-today-paid-before-range", createdAt: paidAt, paidAt: Date.parse("2026-10-12T20:59:59.999Z") });
      insertSale(f.sqlite, { id: "first-instant", paidAt: Date.parse("2026-10-12T21:00:00Z") });
      insertSale(f.sqlite, { id: "after-range", paidAt: Date.parse("2026-11-11T21:00:00Z") });
      insertSale(f.sqlite, { id: "foreign", merchantId: foreignStore, paidAt, amountMinor: 99999 });
      const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
      expect(response?.status).toBe(200);
      expect(response?.headers.get("cache-control")).toBe("no-store");
      const body: SalesOverviewResponse = await response!.json();
      expect(body).toMatchObject({ timeZone: "Europe/Istanbul", from: "2026-10-13", through: "2026-11-11" });
      expect(body.days).toHaveLength(30);
      expect(body.days.map(day => day.date)).toEqual(Array.from({ length: 30 }, (_, index) => new Date(Date.UTC(2026, 9, 13 + index)).toISOString().slice(0, 10)));
      expect(body.days[0]).toEqual({ date: "2026-10-13", revenue: [{ currency: "TRY", amountMinor: 100 }], paidOrders: 1 });
      expect(body.days.find(day => day.date === "2026-11-10")).toEqual({ date: "2026-11-10", revenue: [{ currency: "EUR", amountMinor: 700 }, { currency: "TRY", amountMinor: 1500 }, { currency: "USD", amountMinor: 450 }], paidOrders: 4 });
      expect(body.days.filter(day => day.paidOrders === 0)).toHaveLength(28);
      expect(body.days.filter(day => day.paidOrders === 0).every(day => day.revenue.length === 0)).toBe(true);
      const empty = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${firstStore}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
      const emptyBody: SalesOverviewResponse = await empty!.json();
      expect(emptyBody.days).toHaveLength(30);
      expect(emptyBody.days.every(day => day.paidOrders === 0 && day.revenue.length === 0)).toBe(true);
      expect(JSON.stringify(body)).not.toContain("buyer@example.com");
    } finally { clock.mockRestore(); f.sqlite.close(); }
  });

  test("uses exclusive next-local-midnight bounds through DST and fractional offsets", async () => {
    for (const sample of [
      { timeZone: "America/New_York", date: "2026-03-08", today: "2026-03-10T12:00:00Z", start: "2026-03-08T05:00:00Z", end: "2026-03-09T04:00:00Z" },
      { timeZone: "America/New_York", date: "2026-11-01", today: "2026-11-03T12:00:00Z", start: "2026-11-01T04:00:00Z", end: "2026-11-02T05:00:00Z" },
      { timeZone: "Asia/Kathmandu", date: "2026-10-04", today: "2026-10-06T12:00:00Z", start: "2026-10-03T18:15:00Z", end: "2026-10-04T18:15:00Z" },
      { timeZone: "Asia/Tokyo", date: "2026-10-04", today: "2026-10-06T12:00:00Z", start: "2026-10-03T15:00:00Z", end: "2026-10-04T15:00:00Z" },
    ]) {
      const f = await fixture();
      f.sqlite.exec("UPDATE session SET expires_at=4102444800000");
      const clock = spyOn(Date, "now").mockReturnValue(Date.parse(sample.today));
      try {
        f.sqlite.query("UPDATE merchant SET time_zone=? WHERE id=?").run(sample.timeZone, secondStore);
        insertSale(f.sqlite, { id: "before", paidAt: Date.parse(sample.start) - 1 });
        insertSale(f.sqlite, { id: "start", paidAt: Date.parse(sample.start), amountMinor: 200 });
        insertSale(f.sqlite, { id: "last", paidAt: Date.parse(sample.end) - 1, amountMinor: 300 });
        insertSale(f.sqlite, { id: "next", paidAt: Date.parse(sample.end), amountMinor: 400 });
        const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
        expect(response?.status).toBe(200);
        const body: SalesOverviewResponse = await response!.json();
        expect(body.timeZone).toBe(sample.timeZone);
        expect(body.days.find(day => day.date === sample.date)).toEqual({ date: sample.date, revenue: [{ currency: "TRY", amountMinor: 500 }], paidOrders: 2 });
        expect(body.days.reduce((sum, day) => sum + day.paidOrders, 0)).toBe(4);
      } finally { clock.mockRestore(); f.sqlite.close(); }
    }
  });

  test("rejects anonymous, foreign, missing, non-owner, revoked and expired access", async () => {
    const f = await fixture();
    try {
      const anonymous = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview/sales`), f.env, { waitUntil() {} });
      expect(anonymous?.status).toBe(401);
      for (const merchant of [foreignStore, missingStore]) {
        const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${merchant}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
        expect(response?.status).toBe(404);
        expect(await response?.json()).toEqual({ error: "store_not_found" });
      }
      f.sqlite.query("DELETE FROM merchant_membership WHERE merchant_id=?").run(secondStore);
      expect((await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} }))?.status).toBe(404);
      f.sqlite.exec("UPDATE session SET expires_at=0");
      expect((await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} }))?.status).toBe(401);
      f.sqlite.exec("DELETE FROM session");
      expect((await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} }))?.status).toBe(401);
    } finally { f.sqlite.close(); }
  });

  test("rechecks session and membership inside the aggregation after selecting the store", async () => {
    for (const revoke of ["DELETE FROM session", "UPDATE session SET expires_at=0", `DELETE FROM merchant_membership WHERE merchant_id='${secondStore}'`]) {
      const f = await fixture();
      try {
        f.hooks.beforeRead = sql => {
          if (!sql.includes("WITH selected AS")) return;
          f.hooks.beforeRead = null;
          f.sqlite.exec(revoke);
        };
        const response = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${secondStore}/overview/sales`, { headers: { Cookie: f.cookie } }), f.env, { waitUntil() {} });
        expect(response?.status).toBe(404);
        expect(await response?.json()).toEqual({ error: "store_not_found" });
      } finally { f.sqlite.close(); }
    }
  });
});

describe("staff and mixed-role workspace discovery", () => {
  test("staff with no owner onboarding selects operational stores without any owner payment row", async () => {
    const f = await fixture();
    try {
      f.sqlite.exec("INSERT INTO user(id,name,email,email_verified,created_at,updated_at) VALUES('staff','Staff','staff@example.com',1,1,1)");
      f.sqlite.query("INSERT INTO merchant_staff_access VALUES(?,'staff',1)").run(secondStore);
      const issued = await createAuth(f.env.DB, f.env.AUTH_ORIGIN, f.env.BETTER_AUTH_SECRET).api.issueAccountSession({ body: { userId: "staff" }, headers: new Headers(), asResponse: true });
      const cookie = issued.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
      const result = await authenticated(await f.workspace(`?merchant=${foreignStore}`, { Cookie: cookie }));
      expect(result.stores.onboardingCompletedAt).toBeNull();
      expect(result.stores.merchants.map(store => [store.id, store.role])).toEqual([[secondStore, "staff"]]);
      expect(result.initial?.role).toBe("staff");
      expect(result.initial).not.toHaveProperty("payments");
      expect(result.initial?.overview.checklist.map(item => item.id)).toEqual(["products"]);
      for (const forbidden of ["••3456", "••key", "••salt", "credentialVersion", "merchantKey", "merchantSalt", "embedCode"]) expect(JSON.stringify(result)).not.toContain(forbidden);
      f.hooks.beforeBatch = () => f.sqlite.exec("DELETE FROM merchant_staff_access");
      const removed = await authenticated(await f.workspace(`?merchant=${secondStore}`, { Cookie: cookie }));
      expect(removed.stores.merchants).toEqual([]); expect(removed.initial).toBeNull(); expect(removed.stores.onboardingCompletedAt).toBeNull();
    } finally { f.sqlite.close(); }
  });

  test("unfinished owner setup does not prevent selecting a staff store, and owner precedence is deterministic", async () => {
    const f = await fixture();
    try {
      f.sqlite.exec("UPDATE user SET onboarding_completed_at=NULL WHERE id='owner'");
      f.sqlite.query("INSERT INTO merchant_staff_access VALUES(?,'owner',1),(?,'owner',1)").run(foreignStore, firstStore);
      const staff = await authenticated(await f.workspace(`?merchant=${foreignStore}`));
      expect(staff.stores.merchants.map(store => [store.id, store.role])).toEqual([[foreignStore, "staff"], [firstStore, "owner"], [secondStore, "owner"]]);
      expect(staff.initial).toMatchObject({ merchantId: foreignStore, role: "staff" });
      expect(staff.initial).not.toHaveProperty("payments");
      f.sqlite.exec("UPDATE user SET onboarding_completed_at=1 WHERE id='owner'");
      const owner = await authenticated(await f.workspace(`?merchant=${firstStore}`));
      expect(owner.initial?.role).toBe("owner");
      expect(owner.initial).toHaveProperty("payments");
      expect(owner.stores.merchants.filter(store => store.id === firstStore)).toHaveLength(1);
    } finally { f.sqlite.close(); }
  });
});
