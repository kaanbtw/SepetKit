import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request as rawHttpRequest } from "node:http";
import { createHash } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { z } from "zod";
import { startDevelopmentHost } from "./dev.ts";
import { repositoryPaths } from "./repository-paths";
import { bootstrapDevelopment, issueDevelopmentSession, DEMO_EMAIL, DEMO_USER_ID, object, text, type DevelopmentDatabase, type DevelopmentWorker } from "@sepetkit/api/tooling/development-bootstrap";
import { applyDevelopmentMigrations } from "./development-migrations";
import { DevelopmentProviders } from "@sepetkit/api/tooling/development-providers";
import { canonicalCartAppearance,parseAppearanceSnapshot } from "@sepetkit/contracts/cart-appearance";
import { SADE_PRODUCTS } from "@sepetkit/api/tooling/sade-store";
import { parseStoreDocument } from "@sepetkit/contracts/editor-document";
import { seedHistoricalPaidOrder, seedHistoricalPaymentSettings } from "./historical-commerce-fixture";

const workerPath = process.argv[2] ?? repositoryPaths.demoWorkerPath;
const stateDirectory = await mkdtemp(join(tmpdir(), "sepet-local-demo-proof-"));
const runtimeSchema = z.strictObject({ kind: z.literal("local-demo"), version: z.literal(1), appOrigin: z.string(), capability: z.string().min(32), demoEmail: z.literal("melike@sepetkit.com"), autoConfirm: z.literal(true), storeUrl: z.literal("/dev/store"), inboxUrl: z.literal("/dev/inbox") });
const merchantSchema = z.object({ id: z.string().uuid(), siteRevision: z.number().int(), draftRevision: z.number().int(), liveRevision: z.number().int(), status: z.string(), verifiedAt: z.number().nullable() });
const storesSchema = z.object({ merchants: z.array(merchantSchema), onboardingCompletedAt: z.number().nullable() });
const accountSchema = z.object({ user: z.object({ id: z.literal(DEMO_USER_ID), email: z.literal("melike@sepetkit.com"), emailVerified: z.boolean(), name: z.string() }) });
let host = await startDevelopmentHost({ port: 0, stateDirectory, workerPath });
let cookie = "";

async function request(path: string, options: RequestInit = {}) {
  return fetch(new URL(path, host.origin), { ...options, headers: { Origin: host.origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...options.headers }, signal: AbortSignal.timeout(20_000) });
}
async function json(path: string, options: RequestInit = {}) {
  const response = await request(path, options);
  assert.equal(response.status, 200, `${options.method ?? "GET"} ${path} succeeds`);
  return response.json();
}
async function signIn(capability: string) {
  const response = await request("/api/dev/session", { method: "POST", headers: { "X-Development-Capability": capability }, body: "{}" });
  assert.equal(response.status, 200);
  cookie = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  assert(cookie.includes("better-auth.session_token="), "Demo login issues a real Better Auth cookie");
}
async function signInWithOtp(development: z.infer<typeof runtimeSchema>) {
  cookie = "";
  const origin = new URL(development.appOrigin);
  const browserHeaders = { Origin: origin.origin, Referer: `${origin.origin}/login`, "Sec-Fetch-Site": "same-origin", "X-Forwarded-Host": origin.host, "X-Forwarded-Proto": origin.protocol.slice(0, -1) };
  const browserRequest = (path: string, options: RequestInit = {}) => request(path, { ...options, headers: { ...browserHeaders, ...options.headers } });
  const browserJson = async (path: string, options: RequestInit = {}) => {
    const response = await browserRequest(path, options);
    assert.equal(response.status, 200, `${path} succeeds for browser origin ${origin.origin}`);
    return response.json();
  };
  assert.equal((await browserRequest("/api/account")).status, 401, "Reading local runtime never authenticates the browser");
  const headers = { "X-Development-Capability": development.capability };
  assert.equal((await browserRequest("/api/dev/demo-code", { method: "POST", headers, body: "{}" })).status, 404, "No challenge means no demo OTP");
  await browserJson("/api/account/otp/request", { method: "POST", body: JSON.stringify({ email: development.demoEmail }) });
  const delivered = z.strictObject({ otp: z.string().regex(/^\d{6}$/u) }).parse(await browserJson("/api/dev/demo-code", { method: "POST", headers, body: "{}" }));
  assert((await (await browserRequest("/dev/inbox")).text()).includes(development.demoEmail), "Normal OTP request reaches only the simulated mail provider");
  const verified = await browserRequest("/api/account/otp/verify", { method: "POST", body: JSON.stringify({ email: development.demoEmail, otp: delivered.otp }) });
  assert.equal(verified.status, 200, "Existing demo owner signs in without new-account name onboarding");
  cookie = verified.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  assert(cookie.includes("better-auth.session_token="), "Normal OTP verification issues a Better Auth session");
  const session = z.object({ user: z.object({ id: z.literal(DEMO_USER_ID), email: z.literal("melike@sepetkit.com") }) }).parse(await browserJson("/api/auth/get-session"));
  assert.equal(session.user.id, DEMO_USER_ID);
  assert.equal((await browserRequest("/api/dev/demo-code", { method: "POST", headers, body: "{}" })).status, 404, "Consumed OTP mail is never disclosed");
  assert.equal((await browserRequest("/api/account/otp/verify", { method: "POST", body: JSON.stringify({ email: development.demoEmail, otp: delivered.otp }) })).status, 400, "Consumed demo OTP cannot be replayed");
}

async function persistedDatabase(action: (db: DevelopmentDatabase) => Promise<void>) {
  const fixture = new Miniflare({ ...convertV4MiniflareOptions({ modules: true, script: "export default { fetch() { return new Response('Fixture'); } };", compatibilityDate: "2026-09-29", d1Databases: ["DB"], port: 0, host: "127.0.0.1" }), resourcePersistencePath: join(stateDirectory, "resources") });
  try { await action(await fixture.getD1Database("DB")); }
  finally { await fixture.dispose(); }
}
async function paymentsUnavailable(path: string, method = "POST", body: unknown = {}, capability?: string) {
  const response = await request(path, { method, headers: capability ? { "X-Development-Capability": capability } : {}, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
  assert.equal(response.status, 503, `${method} ${path} is intentionally unavailable`);
  assert(response.headers.get("Cache-Control")?.split(",").some(directive => directive.trim() === "no-store"), "Unavailable responses must not be stored");
  z.object({ code: z.literal("payments_unavailable"), error: z.literal("payments_unavailable") }).parse(await response.json());
}
async function checkActiveDemoOtp() {
  const directory = await mkdtemp(join(tmpdir(), "sepet-demo-otp-proof-"));
  const origin = "http://127.0.0.1:8799";
  const resendKey = "local_dummy_otp_acceptance";
  let providers: DevelopmentProviders | undefined;
  const fixture = new Miniflare({ ...convertV4MiniflareOptions({
    modules: true, scriptPath: workerPath, compatibilityDate: "2026-09-29", compatibilityFlags: ["nodejs_compat"], port: 0, host: "127.0.0.1", d1Databases: ["DB"],
    bindings: { AUTH_ORIGIN: origin, APP_ENV: "local", BETTER_AUTH_SECRET: "isolated-demo-otp-acceptance-secret-at-least-32", RESEND_API_KEY: resendKey, RESEND_FROM_EMAIL: "demo@sepetkit.example", RESEND_FROM_NAME: "SepetKit Local Demo" },
    ratelimits: { AUTH_RATE_LIMIT: { namespace_id: "4", simple: { limit: 50, period: 60 } } },
    outboundService: async request => {
      if (!providers) throw new Error("OTP fixture provider is not initialized");
      return providers.handle(request);
    },
  }), resourcePersistencePath: directory });
  try {
    const db = await fixture.getD1Database("DB");
    await applyDevelopmentMigrations(db, repositoryPaths.migrationsRoot);
    providers = new DevelopmentProviders(db, origin, { merchantId: "999999", merchantKey: "local_dummy_otp_key", merchantSalt: "local_dummy_otp_salt" }, resendKey);
    await providers.initialize();
    await db.prepare("INSERT INTO user(id,name,email,email_verified,created_at,updated_at) VALUES(?,?,?,1,?,?)").bind(DEMO_USER_ID, "Demo Merchant", DEMO_EMAIL, Date.now(), Date.now()).run();
    const worker = await fixture.getWorker();
    assert.equal(await providers.activeDemoOtp(), null, "Absent challenge is not disclosed");
    const other = await worker.fetch(new URL("/api/account/otp/request", origin).href, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: "another-owner@example.com" }) });
    assert.equal(other.status, 200);
    assert((await providers.inbox()).some(message => message.recipient === "another-owner@example.com"), "Another identity receives its own simulated mail");
    assert.equal(await providers.activeDemoOtp(), null, "Another identity's active code is never returned");
    const requested = await worker.fetch(new URL("/api/account/otp/request", origin).href, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: DEMO_EMAIL }) });
    assert.equal(requested.status, 200);
    const otp = await providers.activeDemoOtp();
    assert(otp && /^\d{6}$/u.test(otp), "Current simulated demo delivery matches the actual challenge");
    const identifier = `sign-in-otp-${DEMO_EMAIL}`;
    const issuance = await db.prepare("SELECT id,value,expires_at AS expiresAt FROM verification WHERE identifier=?").bind(identifier).first<{ id: string; value: string; expiresAt: number }>();
    assert(issuance);
    const key = `otp:${createHash("sha256").update(issuance.id).digest("base64url")}`;
    const mail = await db.prepare("SELECT text FROM development_message WHERE idempotency_key=?").bind(key).first<{ text: string }>();
    assert(mail && mail.text.includes(otp));
    await db.prepare("UPDATE verification SET expires_at=? WHERE identifier=?").bind(Date.now() - 1, identifier).run();
    assert.equal(await providers.activeDemoOtp(), null, "Expired challenge cannot disclose retained mail");
    await db.prepare("UPDATE verification SET expires_at=?,value=? WHERE identifier=?").bind(issuance.expiresAt, `${issuance.value.split(":")[0]}:3`, identifier).run();
    assert.equal(await providers.activeDemoOtp(), null, "Exhausted challenge cannot disclose retained mail");
    await db.prepare("UPDATE verification SET value=? WHERE identifier=?").bind(issuance.value, identifier).run();
    await db.prepare("UPDATE development_message SET recipient=? WHERE idempotency_key=?").bind("another-owner@example.com", key).run();
    assert.equal(await providers.activeDemoOtp(), null, "Mail for another recipient is not accepted even with the same issuance key");
    await db.prepare("UPDATE development_message SET recipient=?,text=? WHERE idempotency_key=?").bind(DEMO_EMAIL, mail.text.replace(otp, otp === "000000" ? "111111" : "000000"), key).run();
    assert.equal(await providers.activeDemoOtp(), null, "Mail code must match the persisted challenge hash");
    await db.prepare("UPDATE development_message SET text=? WHERE idempotency_key=?").bind(mail.text, key).run();
    const cooldownKey = `account-send:${createHash("sha256").update(DEMO_EMAIL).digest("base64url")}`;
    await db.prepare("UPDATE rate_limit SET last_request=? WHERE key=?").bind(Date.now() - 61_000, cooldownKey).run();
    const rotated = await worker.fetch(new URL("/api/account/otp/request", origin).href, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: DEMO_EMAIL }) });
    assert.equal(rotated.status, 200);
    const current = await db.prepare("SELECT id FROM verification WHERE identifier=?").bind(identifier).first<{ id: string }>();
    assert(current && current.id !== issuance.id, "Real resend replaces the challenge issuance identity");
    const currentKey = `otp:${createHash("sha256").update(current.id).digest("base64url")}`;
    const currentOtp = await providers.activeDemoOtp();
    assert(currentOtp);
    await db.prepare("UPDATE development_message SET idempotency_key=? WHERE idempotency_key=?").bind(`otp:${createHash("sha256").update("undelivered-fixture").digest("base64url")}`, currentKey).run();
    assert.equal(await providers.activeDemoOtp(), null, "Retained stale delivery cannot stand in for the current issuance");
    await db.prepare("UPDATE development_message SET idempotency_key=? WHERE idempotency_key=?").bind(currentKey, `otp:${createHash("sha256").update("undelivered-fixture").digest("base64url")}`).run();
    assert.equal(await providers.activeDemoOtp(), currentOtp);
    const verified = await worker.fetch(new URL("/api/account/otp/verify", origin).href, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: DEMO_EMAIL, otp: currentOtp }) });
    assert.equal(verified.status, 200);
    assert.equal(await providers.activeDemoOtp(), null, "Normal verification consumes the challenge without deleting its simulated mail");
    assert((await providers.inbox()).some(message => message.text.includes(currentOtp)));
  } finally {
    await fixture.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

async function checkSadeCutover() {
  const directory = await mkdtemp(join(tmpdir(), "sepet-sade-cutover-proof-"));
  const origin = "http://127.0.0.1:8798";
  const secret = "isolated-sade-cutover-acceptance-secret-at-least-32";
  const resendKey = "local_dummy_sade_acceptance";
  const credentials = { merchantId: "999999", merchantKey: "local_dummy_sade_key", merchantSalt: "local_dummy_sade_salt" };
  let providers: DevelopmentProviders | undefined;
  const fixture = new Miniflare({ ...convertV4MiniflareOptions({
    modules: true, scriptPath: workerPath, compatibilityDate: "2026-09-29", compatibilityFlags: ["nodejs_compat"], port: 0, host: "127.0.0.1", d1Databases: ["DB"],
    bindings: { AUTH_ORIGIN: origin, APP_ENV: "local", LOCAL_TEST_ACCOUNT: "1", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: DEMO_USER_ID, BETTER_AUTH_SECRET: secret, RESEND_API_KEY: resendKey, RESEND_FROM_EMAIL: "demo@sepetkit.example", RESEND_FROM_NAME: "SepetKit Local Demo", PAYMENT_CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), PAYMENT_CREDENTIALS_KEY_VERSION: "sade-acceptance", PAYMENT_CREDENTIALS_PREVIOUS_KEYS: "{}" },
    ratelimits: { EMBED_RATE_LIMIT: { namespace_id: "1", simple: { limit: 300, period: 60 } }, CHECKOUT_RATE_LIMIT: { namespace_id: "2", simple: { limit: 10, period: 60 } }, ORDER_STATUS_RATE_LIMIT: { namespace_id: "3", simple: { limit: 60, period: 60 } }, AUTH_RATE_LIMIT: { namespace_id: "4", simple: { limit: 50, period: 60 } } },
    outboundService: async request => {
      if (!providers) throw new Error("Sade fixture provider is not initialized");
      return providers.handle(request);
    },
  }), resourcePersistencePath: directory });
  try {
    const db = await fixture.getD1Database("DB");
    await applyDevelopmentMigrations(db, repositoryPaths.migrationsRoot);
    providers = new DevelopmentProviders(db, origin, credentials, resendKey);
    await providers.initialize();
    await db.prepare("INSERT INTO user(id,name,email,email_verified,created_at,updated_at) VALUES(?,?,?,1,?,?)").bind(DEMO_USER_ID, "Korunan profil", DEMO_EMAIL, Date.now(), Date.now()).run();
    const issued = await issueDevelopmentSession(db, origin, secret);
    assert(issued.ok);
    const fixtureCookie = issued.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    const worker = await fixture.getWorker();
    const api = async (path: string, method = "GET", body?: unknown) => {
      const response = await worker.fetch(new URL(path, origin).href, { method, headers: { Origin: origin, Cookie: fixtureCookie, "Content-Type": "application/json", "CF-Connecting-IP": "127.0.0.1" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      assert(response.ok, `${method} ${path} succeeds with a real owner session`);
      return object(await response.json());
    };
    const bootstrap = (runtime: DevelopmentWorker = worker) => bootstrapDevelopment({ db, runtime, origin, secret });
    for (const pendingDraft of [false, true]) {
      const created = await api("/api/merchants", "POST", { name: "Korunan mağaza", websiteUrl: `${origin}/dev/store`, currency: "TRY" });
      const merchantId = text(object(created.merchant).id);
      const base = `/api/merchants/${merchantId}`;
      const read = async () => merchantSchema.extend({ name: z.string(), websiteUrl: z.string() }).parse(object((await api(base)).merchant));
      let merchant = await read();
      const legacyIds: string[] = [];
      for (const product of [{ name: "Demo çay", priceMinor: 12500 }, { name: "Demo kahve", priceMinor: 18500 }, { name: "Korunan ürün", priceMinor: 12345 }]) {
        legacyIds.push(text(object((await api(`${base}/products`, "POST", { expectedDraftRevision: merchant.draftRevision, product })).item).id));
        merchant = await read();
      }
      const teaId = legacyIds[0], coffeeId = legacyIds[1], unrelatedId = legacyIds[2];
      assert(teaId && coffeeId && unrelatedId);
      const ownerTarget = SADE_PRODUCTS[0];
      assert(ownerTarget);
      const ownerBinding = { id: crypto.randomUUID(), productId: unrelatedId, selector: ownerTarget.selector };
      const ownerCartBinding = { kind: "cart", id: crypto.randomUUID(), target: { pathname: "/dev/store", selector: ".cart-button" } };
      const archivedId = pendingDraft
        ? text(object((await api(`${base}/products`, "POST", { expectedDraftRevision: merchant.draftRevision, product: { name: "Arşivlenen ürün", priceMinor: 6200 } })).item).id)
        : null;
      if (archivedId) merchant = await read();
      const editorToken = text((await api(`${base}/editor-session`, "POST", { siteRevision: merchant.siteRevision, channelId: crypto.randomUUID() })).token);
      await api(`${base}/editor/save`, "POST", { token: editorToken, pathname: "/dev/store", expectedDraftRevision: merchant.draftRevision, bindings: [
        { kind: "existing", id: crypto.randomUUID(), productId: teaId, target: { pathname: "/dev/store", selector: "#buy-button" } },
        { kind: "existing", id: crypto.randomUUID(), productId: coffeeId, target: { pathname: "/dev/store", selector: "#add-point" } },
        { kind: "existing", id: crypto.randomUUID(), productId: unrelatedId, target: { pathname: "/dev/store", selector: ".merchant-owned-button" } },
        ...(pendingDraft ? [{ kind: "existing", id: ownerBinding.id, productId: ownerBinding.productId, target: { pathname: "/dev/store", selector: ownerBinding.selector } }] : []),
        ...(archivedId ? [{ kind: "existing", id: crypto.randomUUID(), productId: archivedId, target: { pathname: "/dev/store", selector: ".archived-merchant-button" } }] : []),
        ownerCartBinding,
      ] });
      const embedCode = text((await api(base)).embedCode);
      const installationToken = /data-sepet-token="([0-9a-f]{64})"/.exec(embedCode)?.[1];
      assert(installationToken);
      const seen = await worker.fetch(new URL("/api/embed/seen?pathname=%2Fdev%2Fstore&scriptVersion=2", origin).href, { method: "POST", headers: { Origin: origin, "Content-Type": "text/plain", "CF-Connecting-IP": "127.0.0.1" }, body: `${merchantId}:${installationToken}` });
      assert(seen.ok);
      assert.equal((await api(`${base}/verify`, "POST", {})).verified, true);
      merchant = await read();
      await api(`${base}/publish`, "POST", { expectedDraftRevision: merchant.draftRevision, siteRevision: merchant.siteRevision });
      await seedHistoricalPaymentSettings(db, merchantId, Buffer.alloc(32, 7).toString("base64"), "sade-acceptance", credentials);
      const appearance = parseAppearanceSnapshot((await api(`${base}/editor/read`, "POST", { token: editorToken, pathname: "/dev/store" })).cartAppearance);
      const savedAppearance = { ...appearance, revision: appearance.revision + 1, appearance: { ...appearance.appearance, accent: "#305b43", showImages: true } };
      const seededAppearance = await db.prepare("UPDATE merchant SET cart_appearance=?,cart_appearance_revision=? WHERE id=? AND owner_user_id=?")
        .bind(canonicalCartAppearance(savedAppearance.appearance), savedAppearance.revision, merchantId, DEMO_USER_ID).run();
      assert.equal(seededAppearance.meta.changes, 1, "Only the isolated fixture owner's merchant receives a preserved customized appearance");
      const legacyOrder = await seedHistoricalPaidOrder(db, { merchantId, productId: teaId, quantity: 1, customerEmail: "sade-cutover@sepetkit.example", origin });
      assert.equal(legacyOrder.amountMinor, 12500);
      if (pendingDraft) {
        await api(`${base}/products/${unrelatedId}`, "PATCH", { expectedDraftRevision: merchant.draftRevision, product: { priceMinor: 44444, description: "Yayımlanmamış kullanıcı düzenlemesi" } });
        merchant = await read();
        assert(archivedId);
        await api(`${base}/products/${archivedId}`, "DELETE", { expectedDraftRevision: merchant.draftRevision });
        await db.prepare("UPDATE payment_setting SET checkout_enabled=0 WHERE merchant_id=?").bind(merchantId).run();
      }
      const originalProducts = (await db.prepare("SELECT * FROM catalog_product WHERE merchant_id=? AND channel='draft' ORDER BY id").bind(merchantId).all()).results;
      const originalLive = await read();
      const liveSnapshot = async () => (await db.batch([
        db.prepare("SELECT * FROM catalog_product WHERE merchant_id=? AND channel='live' ORDER BY id").bind(merchantId),
        db.prepare("SELECT * FROM catalog_binding WHERE merchant_id=? AND channel='live' ORDER BY id").bind(merchantId),
        db.prepare("SELECT * FROM catalog_state WHERE merchant_id=? AND channel='live'").bind(merchantId),
      ])).map(result => result.results);
      const originalLiveDocument = await liveSnapshot();
      const preserved = async () => (await db.batch([
        db.prepare("SELECT name,email,email_verified,onboarding_completed_at FROM user WHERE id=?").bind(DEMO_USER_ID),
        db.prepare("SELECT * FROM payment_setting WHERE merchant_id=?").bind(merchantId),
        db.prepare("SELECT id,merchant_id,key_version,created_at FROM payment_credential_version WHERE merchant_id=? ORDER BY id").bind(merchantId),
        db.prepare("SELECT * FROM commerce_order WHERE merchant_id=? ORDER BY id").bind(merchantId),
      ])).map(result => result.results);
      await api(`${base}/onboarding/finish`, "POST", { siteRevision: merchant.siteRevision });
      const originalState = await preserved();
      await db.prepare("UPDATE development_bootstrap SET merchant_id=?,complete=1 WHERE id=1").bind(merchantId).run();
      let interrupted = false;
      const interruptedRuntime: DevelopmentWorker = {
        async fetch(input, init) {
          const response = await worker.fetch(input, init);
          if (!interrupted && init?.method === "POST" && new URL(input).pathname === `${base}/products` && response.ok) {
            interrupted = true;
            throw new Error("Sade cutover interrupted after a committed product");
          }
          return response;
        },
      };
      await assert.rejects(bootstrap(interruptedRuntime), /Sade cutover interrupted/u);
      if (!pendingDraft) {
        const publicationInterruptedRuntime: DevelopmentWorker = {
          async fetch(input, init) {
            const response = await worker.fetch(input, init);
            if (init?.method === "POST" && new URL(input).pathname === `${base}/publish` && response.ok) throw new Error("Sade cutover interrupted after a committed publication");
            return response;
          },
        };
        await assert.rejects(bootstrap(publicationInterruptedRuntime), /Sade cutover interrupted/u);
        const published = await read();
        assert.equal(await bootstrap(), merchantId);
        assert.equal((await read()).liveRevision, published.liveRevision, "Publication committed before interruption is not repeated");
      }
      assert.equal(await bootstrap(), merchantId);
      merchant = await read();
      assert.equal(merchant.name, originalLive.name, "Source cutover does not rename the merchant");
      assert.equal(merchant.websiteUrl, `${origin}/dev/store`, "Source cutover retains local origin authority");
      const restoredEditor = await api(`${base}/editor/read`, "POST", { token: editorToken, pathname: "/dev/store" });
      assert.deepEqual(parseAppearanceSnapshot(restoredEditor.cartAppearance), savedAppearance, "Source cutover retains saved appearance and its revision");
      assert.deepEqual(parseStoreDocument(object(restoredEditor.draft).document).bindings.filter(binding => binding.kind === "cart"), [ownerCartBinding], "Source cutover preserves the owner's draft cart button mapping");
      assert.deepEqual(parseStoreDocument(object(restoredEditor.live).document).bindings.filter(binding => binding.kind === "cart"), [ownerCartBinding], "Source cutover preserves the published cart button mapping");
      assert.deepEqual(await preserved(), originalState, "Source cutover preserves profile, orders and payment credentials");
      for (const original of originalProducts) {
        const id = text(object(original).id);
        assert.deepEqual(await db.prepare("SELECT * FROM catalog_product WHERE merchant_id=? AND channel='draft' AND id=?").bind(merchantId, id).first(), original, "Legacy and unrelated products are retained without overwrites");
      }
      const seeded = (await db.prepare(`SELECT p.id,p.price_minor AS priceMinor,b.selector FROM catalog_product p
        JOIN catalog_binding b ON b.merchant_id=p.merchant_id AND b.channel=p.channel AND b.product_id=p.id
        WHERE p.merchant_id=? AND p.channel='draft' AND b.pathname='/dev/store'`).bind(merchantId).all<{ id: string; priceMinor: number; selector: string }>()).results;
      assert.equal(seeded.filter(value => value.selector === ".merchant-owned-button" && value.id === unrelatedId).length, 1, "Unrelated mapping survives the old seed replacement");
      assert.equal(seeded.filter(value => ["#buy-button", "#add-point"].includes(value.selector)).length, 0);
      if (pendingDraft) {
        assert.deepEqual(await db.prepare(`SELECT id,product_id AS productId,selector FROM catalog_binding
          WHERE merchant_id=? AND channel='draft' AND pathname='/dev/store' AND selector=?`)
          .bind(merchantId, ownerBinding.selector).first(), ownerBinding, "Bootstrap completes without replacing the owner's canonical-button product mapping");
        assert.equal(await db.prepare("SELECT id FROM catalog_binding WHERE merchant_id=? AND channel='draft' AND product_id=?").bind(merchantId, archivedId).first(), null, "Archived products remain retained without invalid draft button mappings");
        assert.equal(merchant.liveRevision, originalLive.liveRevision, "Originally pending drafts are never automatically published");
        assert.deepEqual(await liveSnapshot(), originalLiveDocument, "Pending source cutover leaves the entire live document untouched");
        assert(merchant.draftRevision > merchant.liveRevision);
        assert.equal((await db.prepare("SELECT price_minor AS price FROM catalog_product WHERE merchant_id=? AND channel='live' AND id=?").bind(merchantId, unrelatedId).first<{ price: number }>())?.price, 12345);
      } else {
        assert.equal(merchant.liveRevision, merchant.draftRevision, "Originally clean stores publish the Sade mapping");
        const items = SADE_PRODUCTS.map(expected => {
          const mapped = seeded.find(value => value.selector === expected.selector);
          assert(mapped);
          return { productId: mapped.id, quantity: 1 };
        });
        assert.equal(items.reduce((sum, item) => sum + (seeded.find(product => product.id === item.productId)?.priceMinor ?? 0) * item.quantity, 0), 479000, "Published four-product cart retains actual Sade prices");
        const before = await db.prepare("SELECT COUNT(*) AS count FROM commerce_order WHERE merchant_id=?").bind(merchantId).first();
        const denied = await worker.fetch(new URL("/api/public/checkout", origin).href, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ merchantId, installationToken, siteRevision: merchant.siteRevision, publicationRevision: merchant.liveRevision, idempotencyKey: crypto.randomUUID(), items, customer: { name: "Sade alıcı", email: "sade-catalog@sepetkit.example", phone: "+905550000003", address: "Sade yerel adres 12" }, consent: true }) });
        assert.equal(denied.status, 503);
        z.object({ code: z.literal("payments_unavailable") }).parse(await denied.json());
        assert.deepEqual(await db.prepare("SELECT COUNT(*) AS count FROM commerce_order WHERE merchant_id=?").bind(merchantId).first(), before, "Sade cart payment rejection creates no order");
      }
      const editable = seeded.find(value => value.selector === SADE_PRODUCTS[0]?.selector);
      assert(editable);
      await api(`${base}/products/${editable.id}`, "PATCH", { expectedDraftRevision: merchant.draftRevision, product: { priceMinor: editable.priceMinor + 17 } });
      const restartSnapshot = async () => (await db.batch([
        db.prepare("SELECT * FROM merchant WHERE id=?").bind(merchantId),
        db.prepare("SELECT * FROM catalog_product WHERE merchant_id=? ORDER BY channel,id").bind(merchantId),
        db.prepare("SELECT * FROM catalog_binding WHERE merchant_id=? ORDER BY channel,id").bind(merchantId),
        db.prepare("SELECT * FROM catalog_state WHERE merchant_id=? ORDER BY channel").bind(merchantId),
      ])).map(result => result.results);
      const beforeRestart = await restartSnapshot();
      const beforeRestartState = await preserved();
      assert.equal(await bootstrap(), merchantId);
      assert.equal(await bootstrap(), merchantId);
      assert.deepEqual(await restartSnapshot(), beforeRestart, "Complete2 restarts retain pending user edits without seeding or republishing");
      assert.deepEqual(await preserved(), beforeRestartState);
    }
  } finally {
    await fixture.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

try {
  const development = runtimeSchema.parse(await json("/api/dev/runtime"));
  assert.equal(development.appOrigin, host.origin);
  const aliasNavigation = await fetch(new URL("/?panel=editor", host.origin.replace("127.0.0.1", "localhost")), {
    headers: { Accept: "text/html" },
    redirect: "manual",
  });
  assert.equal(aliasNavigation.status, 302, "Localhost documents use the same origin as the demo merchant and editor");
  assert.equal(aliasNavigation.headers.get("Location"), `${host.origin}/?panel=editor`, "Canonical navigation preserves the requested panel");
  const denied = await request("/api/dev/session", { method: "POST", body: "{}" });
  assert.equal(denied.status, 403, "Missing capability cannot issue a session");
  assert.equal(denied.headers.get("Set-Cookie"), null);
  const crossSite = await request("/api/dev/session", { method: "POST", headers: { Origin: "https://remote.example", "Sec-Fetch-Site": "cross-site", "X-Development-Capability": development.capability }, body: "{}" });
  assert.equal(crossSite.status, 403, "A valid capability does not override cross-site browser metadata");
  const spoofedHost = Promise.withResolvers<number>();
  const wireRequest = rawHttpRequest(new URL("/api/dev/runtime", host.origin), { headers: { Host: "remote.example" } }, response => {
    response.resume();
    if (response.statusCode === undefined) spoofedHost.reject(new Error("Missing HTTP status"));
    else spoofedHost.resolve(response.statusCode);
  });
  wireRequest.on("error", spoofedHost.reject);
  wireRequest.end();
  assert.equal(await spoofedHost.promise, 200, "Development supports a custom browser host");
  assert.equal((await request("/api/dev/runtime", { headers: { Origin: "https://remote.example", "X-Forwarded-Host": new URL(host.origin).host, "X-Forwarded-Proto": "http" } })).status, 403);
  const preflight = await request("/api/dev/session", { method: "OPTIONS", headers: { Origin: "https://remote.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "X-Development-Capability" } });
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await fetch(new URL("/api/dev/demo-code", host.origin), { method: "POST", headers: { "Content-Type": "application/json", "X-Development-Capability": development.capability }, body: "{}" })).status, 403, "A capability without Origin cannot retrieve demo OTP");
  const deniedCodeRequests: RequestInit[] = [
    { body: "{}", headers: {} },
    { body: "{}", headers: { "X-Development-Capability": "wrong-capability" } },
    { body: "{}", headers: { Origin: "https://remote.example", "X-Forwarded-Host": new URL(host.origin).host, "X-Forwarded-Proto": "http", "X-Development-Capability": development.capability } },
    { body: "{}", headers: { "Sec-Fetch-Site": "cross-site", "X-Development-Capability": development.capability } },
    { body: "{}", headers: { Referer: "https://remote.example/login", "X-Development-Capability": development.capability } },
    { body: "{}", headers: { "Content-Type": "text/plain", "X-Development-Capability": development.capability } },
  ];
  for (const options of deniedCodeRequests) {
    const response = await request("/api/dev/demo-code", { method: "POST", ...options });
    assert.equal(response.status, 403, "Demo OTP retrieval retains Origin, site, referer, content-type and capability fences");
    assert.equal(response.headers.get("Set-Cookie"), null);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  }
  for (const body of [{ email: development.demoEmail }, { email: "other@example.com" }, { userId: DEMO_USER_ID }, { arbitrary: true }, [], null]) {
    assert.equal((await request("/api/dev/demo-code", { method: "POST", headers: { "X-Development-Capability": development.capability }, body: JSON.stringify(body) })).status, 400, "Only an empty object may retrieve the fixed demo identity's code");
  }
  assert.equal((await request("/api/dev/demo-code?email=other%40example.com", { method: "POST", headers: { "X-Development-Capability": development.capability }, body: "{}" })).status, 400, "Query parameters cannot choose an OTP identity");
  assert.equal((await request("/api/dev/demo-code")).status, 404, "Demo code retrieval is POST-only");
  const tunnelOrigin = "https://underfoot-niece-affirm.ngrok-free.dev";
  const tunnelRuntime = runtimeSchema.parse(await json("/api/dev/runtime", { headers: { "X-Forwarded-Host": new URL(tunnelOrigin).host, "X-Forwarded-Proto": "https", Origin: tunnelOrigin } }));
  assert.equal(tunnelRuntime.appOrigin, tunnelOrigin, "Proxied runtime uses the browser's HTTPS origin");
  await signInWithOtp(tunnelRuntime);
  const account = accountSchema.parse(await json("/api/account"));
  assert.equal(account.user.emailVerified, true);
  const stores = storesSchema.parse(await json("/api/merchants"));
  const store = stores.merchants[0];
  assert(store && store.status === "live" && store.verifiedAt !== null && store.liveRevision > 0 && stores.onboardingCompletedAt !== null, "Demo is ready through normal merchant APIs");
  assert.equal((await fetch(new URL(`/api/merchants/${store.id}`, host.origin))).status, 401, "Local mode retains authentication");
  const payment = z.object({ mode: z.string(), checkoutEnabled: z.boolean(), livePaymentsAllowed: z.boolean(), readiness: z.boolean() }).parse(await json(`/api/merchants/${store.id}/payments`));
  assert.deepEqual(payment, { mode: "test", checkoutEnabled: false, livePaymentsAllowed: false, readiness: false });
  await paymentsUnavailable(`/api/merchants/${store.id}/payments`, "PUT", { mode: "live", checkoutEnabled: true });
  const details = z.object({ embedCode: z.string() }).parse(await json(`/api/merchants/${store.id}`));
  const token = /data-sepet-token="([0-9a-f]{64})"/.exec(details.embedCode)?.[1];
  assert(token);
  const configurationPath = `/api/embed/read?${new URLSearchParams({ merchantId: store.id, token, pathname: "/dev/store", scriptVersion: "2" })}`;
  assert.equal((await fetch(new URL(configurationPath, host.origin), { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403, "Originless cross-site reads are not upgraded");
  const configurationResponse = await fetch(new URL(configurationPath, host.origin), { headers: { "Sec-Fetch-Site": "same-origin" } });
  assert.equal(configurationResponse.status, 200, "Actual same-origin demo SDK can read its public configuration");
  const configuration = z.object({ siteRevision: z.number(), publicationRevision: z.number(), checkoutEnabled: z.boolean(), live: z.object({ document: z.unknown() }) }).parse(await configurationResponse.json());
  const document = parseStoreDocument(configuration.live.document);
  const product = document.products.find(value => value.status !== "inactive" && value.status !== "archived" && document.bindings.some(binding => binding.kind === "existing" && binding.productId === value.id && binding.target.pathname === "/dev/store"));
  assert(product && !configuration.checkoutEnabled, "Published mapped product remains available to the cart without enabling payment");
  const checkoutBody = { merchantId: store.id, installationToken: token, siteRevision: configuration.siteRevision, publicationRevision: configuration.publicationRevision, idempotencyKey: crypto.randomUUID(), items: [{ productId: product.id, quantity: 2 }], customer: { name: "Deniz Demo", email: "buyer-dev-smoke@sepetkit.example", phone: "+905550000001", address: "Yerel demo adresi 12" }, consent: true };
  const ordersBefore = await json(`/api/merchants/${store.id}/orders`);
  await paymentsUnavailable("/api/public/checkout", "POST", checkoutBody);
  await paymentsUnavailable("/api/public/checkout/context", "POST", checkoutBody);
  await paymentsUnavailable(`/api/merchants/${store.id}/payments/test`);
  await paymentsUnavailable("/api/public/orders/historical-order/retry");
  await paymentsUnavailable("/api/dev/payment-frame", "POST", { paymentUrl: "https://www.paytr.com/odeme/guvenli/historical" }, development.capability);
  await paymentsUnavailable("/dev/payment/historical", "GET");
  await paymentsUnavailable("/dev/payment/historical");
  assert.deepEqual(await json(`/api/merchants/${store.id}/orders`), ordersBefore, "Blocked payment routes create no new orders");
  const renamed = "Yerel Demo Korunan Profil";
  await json("/api/account", { method: "PATCH", body: JSON.stringify({ name: renamed }) });
  assert.equal(z.object({ user: z.object({ name: z.string() }) }).parse(await json("/api/account")).user.name, renamed, "Saved profile is visible before restart");
  const origin = host.origin;
  await host.dispose();
  await persistedDatabase(async db => {
    await db.prepare("UPDATE user SET email=? WHERE id=?").bind("demo.merchant@example.com", DEMO_USER_ID).run();
    assert.equal((await db.prepare("SELECT name FROM user WHERE id=?").bind(DEMO_USER_ID).first<{ name: string }>())?.name, renamed);
    assert.equal((await db.prepare("SELECT owner_user_id AS owner FROM merchant WHERE id=?").bind(store.id).first<{ owner: string }>())?.owner, DEMO_USER_ID, "Demo store belongs to the fixed persisted user");
    const cooldownKey = `account-send:${createHash("sha256").update(DEMO_EMAIL).digest("base64url")}`;
    await db.prepare("UPDATE rate_limit SET last_request=? WHERE key=?").bind(Date.now() - 61_000, cooldownKey).run();
    assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM payment_attempt").first<{ count: number }>())?.count, 0, "Unavailable payments never invoke the simulated provider");
    assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM checkout_session").first<{ count: number }>())?.count, 0, "Unavailable payments create no checkout session");
    assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM development_payment").first<{ count: number }>())?.count, 0, "Unavailable payments never reach the simulated provider transport");
    await seedHistoricalPaidOrder(db, { merchantId: store.id, productId: product.id, quantity: 2, customerEmail: checkoutBody.customer.email, origin });
  });
  host = await startDevelopmentHost({ port: Number(new URL(origin).port), stateDirectory, workerPath });
  assert.equal(host.origin, origin);
  const restarted = runtimeSchema.parse(await json("/api/dev/runtime"));
  assert.notEqual(restarted.capability, development.capability);
  assert.equal((await request("/api/dev/session", { method: "POST", headers: { "X-Development-Capability": development.capability }, body: "{}" })).status, 403, "Restart revokes runtime capabilities");
  await signIn(restarted.capability);
  await signInWithOtp(restarted);
  const restoredAccount = accountSchema.parse(await json("/api/account"));
  assert.equal(restoredAccount.user.name, renamed, "Bootstrap updates the old demo address without overwriting the edited profile");
  const retained = storesSchema.parse(await json("/api/merchants"));
  assert.deepEqual(retained.merchants, stores.merchants, "Restart retains merchant identity and revisions without republishing");
  await paymentsUnavailable("/api/public/checkout", "POST", checkoutBody);
  await paymentsUnavailable("/api/dev/payment-frame", "POST", {}, restarted.capability);
  const list = z.object({ demoMode: z.literal(true), items: z.array(z.object({ id: z.string(), orderPublicId: z.string(), paymentStatus: z.string(), isTest: z.literal(true) })) }).parse(await json(`/api/merchants/${store.id}/orders`));
  const order = list.items[0];
  assert(order && order.paymentStatus === "paid", "Historical paid order survives restart and remains readable");
  const overview = z.object({ demoMode: z.literal(true), paidOrders: z.number(), unfulfilledOrders: z.number(), revenue: z.array(z.object({ currency: z.string(), amountMinor: z.number() })) }).parse(await json(`/api/merchants/${store.id}/overview`));
  assert.equal(overview.paidOrders, 1);
  assert.equal(overview.unfulfilledOrders, 1);
  assert.deepEqual(overview.revenue, [{ currency: "TRY", amountMinor: product.priceMinor * 2 }]);
  const sales = z.object({ demoMode: z.literal(true), days: z.array(z.object({ paidOrders: z.number(), revenue: z.array(z.object({ currency: z.string(), amountMinor: z.number() })) })) }).parse(await json(`/api/merchants/${store.id}/overview/sales`));
  assert.equal(sales.days.reduce((sum, day) => sum + day.paidOrders, 0), 1);
  assert.deepEqual(sales.days.flatMap(day => day.revenue), [{ currency: "TRY", amountMinor: product.priceMinor * 2 }]);
  const queueSchema = z.object({ demoMode: z.literal(true), items: z.array(z.object({ id: z.string(), isTest: z.literal(true), paymentStatus: z.literal("paid") })) });
  const queue = queueSchema.parse(await json(`/api/merchants/${store.id}/orders?status=awaiting_fulfillment&mode=live`));
  assert.deepEqual(queue.items.map(value => value.id), [order.id], "Simulated paid order participates in the normal work queue without mode filtering");
  const fulfillmentSchema = z.object({ order: z.object({ id: z.string(), demoMode: z.literal(true), isTest: z.literal(true), fulfillmentStatus: z.literal("fulfilled"), fulfilledAt: z.number() }) });
  const fulfilled = fulfillmentSchema.parse(await json(`/api/merchants/${store.id}/orders/${order.id}/fulfill`, { method: "POST", body: "{}" }));
  assert.equal(fulfilled.order.id, order.id);
  assert.deepEqual(fulfillmentSchema.parse(await json(`/api/merchants/${store.id}/orders/${order.id}/fulfill`, { method: "POST", body: "{}" })), fulfilled, "Duplicate completion preserves its timestamp");
  assert.deepEqual(queueSchema.parse(await json(`/api/merchants/${store.id}/orders?status=awaiting_fulfillment`)).items, []);
  assert.equal(z.object({ demoMode: z.literal(true), unfulfilledOrders: z.number(), paidOrders: z.number() }).parse(await json(`/api/merchants/${store.id}/overview`)).unfulfilledOrders, 0);
  await persistedDatabase(async db => {
    assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM commerce_audit WHERE order_id=? AND action='order_fulfilled'").bind(order.id).first<{ count: number }>())?.count, 1, "Duplicate completion creates only one audit entry");
    assert.equal((await db.prepare("SELECT is_test AS isTest FROM commerce_order WHERE id=?").bind(order.id).first<{ isTest: number }>())?.isTest, 1, "Fulfillment never rewrites provider payment provenance");
  });
  let notifications: { kind: string; status: string }[] = [];
  for (let attempt = 0; attempt < 100; attempt++) {
    const orderDetails = z.object({ notifications: z.array(z.object({ kind: z.string(), status: z.string() })) }).parse(await json(`/api/merchants/${store.id}/orders/${order.id}`));
    notifications = orderDetails.notifications;
    if (notifications.length === 2 && notifications.every(value => value.status === "sent")) break;
    const pause = Promise.withResolvers<void>();
    setTimeout(pause.resolve, 100);
    await pause.promise;
  }
  assert.deepEqual(notifications.map(value => `${value.kind}:${value.status}`).sort(), ["customer_paid:sent", "merchant_paid:sent"], "Real outbox drained through simulated email provider");
  const inbox = await request("/dev/inbox");
  assert.equal(inbox.status, 200);
  assert((await inbox.text()).includes(checkoutBody.customer.email), "Local inbox displays the buyer receipt");
  const production = new Miniflare(convertV4MiniflareOptions({ modules: true, scriptPath: workerPath, compatibilityDate: "2026-09-29", compatibilityFlags: ["nodejs_compat"], port: 0, host: "127.0.0.1", d1Databases: ["DB"], bindings: { APP_ENV: "local", LOCAL_TEST_ACCOUNT: "1", AUTH_ORIGIN: host.origin, BETTER_AUTH_SECRET: "native-negative-local-env-secret-at-least-32" } }));
  try {
    const productionWorker = await production.getWorker();
    assert.equal((await productionWorker.fetch(new URL("/api/embed/read", host.origin).href, { headers: { "Sec-Fetch-Site": "same-origin" } })).status, 403, "Normal Worker never synthesizes installation Origin");
    for (const path of ["/api/dev/runtime", "/api/dev/session", "/api/dev/demo-code", "/api/dev/payment-frame"]) {
      const response = await productionWorker.fetch(new URL(path, host.origin).href, { method: path.endsWith("runtime") ? "GET" : "POST", headers: { Origin: host.origin, "Content-Type": "application/json", "X-Development-Capability": restarted.capability }, ...(path.endsWith("runtime") ? {} : { body: "{}" }) });
      assert.equal(response.status, path === "/api/dev/payment-frame" ? 503 : 404, "Production Worker has no demo authority and rejects payment initiation");
      assert.equal(response.headers.get("Set-Cookie"), null);
    }
  } finally { await production.dispose(); }
  await host.dispose();
  host = await startDevelopmentHost({ port: Number(new URL(host.origin).port), stateDirectory, workerPath, frontend: true });
  assert((await (await request("/")).text()).includes("/@vite/client"), "Interactive demo serves the Vite client");
  for (const privateSource of [
    join(repositoryPaths.repositoryRoot, "apps/api/src/token.ts"),
    join(repositoryPaths.repositoryRoot, "packages/integration/node_modules/@sepetkit/api/src/token.ts"),
    join(repositoryPaths.repositoryRoot, "packages/integration/src/dev.ts"),
    join(repositoryPaths.repositoryRoot, ".dev.vars.example"),
  ]) {
    await stat(privateSource);
    const response = await request(`/@fs/${privateSource.replaceAll("\\", "/")}`);
    assert.equal(response.status, 403, "Vite denies private source and its workspace symlink aliases");
    await response.body?.cancel();
  }
  const neutralSource = await request(`/@fs/${join(repositoryPaths.contractsRoot, "src/cart-appearance.js").replaceAll("\\", "/")}`);
  assert.equal(neutralSource.status, 200, "Vite still serves the neutral runtime consumed by browser source");
  await neutralSource.body?.cancel();
  const socket = new WebSocket(host.origin.replace("http:", "ws:"), "vite-hmr");
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("HMR connection timed out")), 5_000);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("HMR connection failed")); }, { once: true });
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        host.dispose(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Demo shutdown hung with an open HMR connection")), 5_000); }),
      ]);
    } finally { clearTimeout(timer); }
  } finally { socket.close(); }
  await checkActiveDemoOtp();
  await checkSadeCutover();
  console.log("Local development acceptance passed: normal OTP/session, host/origin/capability guards, Sade publication and cart pricing, source cutovers, retained drafts/appearance/historical orders/profile/payment settings, restart idempotence, explicit unavailable payment/frame/retry routes without new orders/provider calls, historical fulfillment and receipts, production demo isolation.");
} finally {
  await host.dispose();
  await rm(stateDirectory, { recursive: true, force: true });
}
