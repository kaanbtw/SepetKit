import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { z } from "zod";
import { signToken } from "@sepetkit/api/tooling/token";
import { activityCategories, activityKinds } from "@sepetkit/contracts/activity";
import { DEMO_EMAIL, DEMO_USER_ID } from "@sepetkit/api/tooling/development-bootstrap";
import { applyDevelopmentMigrations } from "./development-migrations";
import { repositoryPaths } from "./repository-paths";
import { seedHistoricalPaidOrder } from "./historical-commerce-fixture";

const hostedPath = resolve(process.argv[2] ?? join(repositoryPaths.repositoryRoot, ".wrangler/hosted-dev-bundle/development-worker.js"));
const productionPath = resolve(process.argv[3] ?? repositoryPaths.demoWorkerPath);
const assetsPath = resolve(process.argv[4] ?? join(repositoryPaths.repositoryRoot, "dist-dev"));
const origin = "https://hosted-demo.example.com";
const secret = "native-hosted-demo-acceptance-secret-at-least-32";
const stateDirectory = await mkdtemp(join(tmpdir(), "sepet-hosted-demo-proof-"));
const bindings = { HOSTED_DEMO: "1", AUTH_ORIGIN: origin, APP_ENV: "staging", ALLOW_LIVE_PAYMENTS: "0", BETTER_AUTH_SECRET: secret, RESEND_API_KEY: "local_dummy_hosted_demo", RESEND_FROM_EMAIL: "demo@sepetkit.example", RESEND_FROM_NAME: "SepetKit Hosted Demo", PAYMENT_CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 37).toString("base64"), PAYMENT_CREDENTIALS_KEY_VERSION: "hosted-demo-1", PAYMENT_CREDENTIALS_PREVIOUS_KEYS: "{}" };
const runtimeSchema = z.strictObject({ kind: z.literal("local-demo"), version: z.literal(1), appOrigin: z.literal(origin), capability: z.string().regex(/^[0-9a-f]{64}$/), demoEmail: z.literal(DEMO_EMAIL), storeUrl: z.literal("/dev/store"), inboxUrl: z.literal("/dev/inbox"), autoConfirm: z.literal(true) });
const activitiesSchema = z.strictObject({
  items: z.array(z.strictObject({
    id: z.string(), kind: z.enum(activityKinds), category: z.enum(activityCategories),
    createdAt: z.number().int().nonnegative(), actorName: z.string().nullable(),
    subject: z.string().nullable(), revision: z.number().int().nonnegative().nullable(), isTest: z.boolean(),
  })),
  nextCursor: z.string().nullable(),
});
let outboundRequests = 0;
function createRuntime(scriptPath = hostedPath, overrides: Record<string, string> = {}, persistent = true) {
  return new Miniflare({ ...convertV4MiniflareOptions({
    modules: [{ type: "ESModule", path: scriptPath }, ...readdirSync(dirname(scriptPath)).filter(name => name.endsWith(".html")).map(name => ({ type: "Text" as const, path: join(dirname(scriptPath), name) }))],
    modulesRoot: dirname(scriptPath),
    routes: ["*.example.com/*", "*.example/*"],
    compatibilityDate: "2026-09-29", compatibilityFlags: ["nodejs_compat"], port: 0, host: "127.0.0.1", d1Databases: ["DB"],
    assets: { directory: assetsPath, binding: "ASSETS", run_worker_first: true, routerConfig: { has_user_worker: true }, assetConfig: { not_found_handling: "single-page-application" } },
    bindings: { ...bindings, ...overrides },
    ratelimits: { EMBED_RATE_LIMIT: { namespace_id: "1", simple: { limit: 300, period: 60 } }, CHECKOUT_RATE_LIMIT: { namespace_id: "2", simple: { limit: 10, period: 60 } }, ORDER_STATUS_RATE_LIMIT: { namespace_id: "3", simple: { limit: 60, period: 60 } }, AUTH_RATE_LIMIT: { namespace_id: "4", simple: { limit: 50, period: 60 } } },
    outboundService: async () => { outboundRequests++; throw new Error("Hosted acceptance denies every outbound network request"); },
  }), ...(persistent ? { resourcePersistencePath: join(stateDirectory, "resources") } : {}) });
}
let runtime = createRuntime();
let worker = await runtime.getWorker();
let cookie = "";
async function request(path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return worker.fetch(new URL(path, origin).href, { ...options, headers: { Origin: origin, Referer: `${origin}/login`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json", "CF-Connecting-IP": "127.0.0.1", ...(cookie ? { Cookie: cookie } : {}), ...options.headers } });
}
async function json(path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const response = await request(path, options);
  assert.equal(response.status, 200, `${options.method ?? "GET"} ${path}: ${await response.clone().text()}`);
  return response.json();
}
const bootstrapAuthorization = await signToken(`sepet-hosted-demo-bootstrap-v1:${origin}`, secret);
async function bootstrap() {
  return z.strictObject({ merchantId: z.string().uuid() }).parse(await json("/api/dev/bootstrap", { method: "POST", headers: { Authorization: `Bearer ${bootstrapAuthorization}` }, body: "{}" }));
}
async function paymentsUnavailable(path: string, method = "POST", body: unknown = {}) {
  const response = await request(path, { method, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
  assert.equal(response.status, 503, `${method} ${path} is intentionally unavailable`);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  z.object({ code: z.literal("payments_unavailable"), error: z.literal("payments_unavailable") }).parse(await response.json());
}
try {
  const db = await runtime.getD1Database("DB");
  await applyDevelopmentMigrations(db, repositoryPaths.migrationsRoot);
  assert.equal((await request("/api/dev/bootstrap", { method: "POST", body: "{}" })).status, 403);
  assert.equal(await db.prepare("SELECT id FROM user WHERE id=?").bind(DEMO_USER_ID).first(), null, "Ordinary requests and unauthorized bootstrap never seed identity");
  const development = runtimeSchema.parse(await json("/api/dev/runtime"));
  assert.equal((await request("/api/account")).status, 401, "Runtime metadata does not issue a session");
  assert.deepEqual(await json("/api/workspace"), { kind: "anonymous" });
  assert.equal((await request("/api/workspace", { headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await request("/api/dev/bootstrap", { method: "POST", headers: { Authorization: `Bearer ${development.capability}` }, body: "{}" })).status, 403, "Public capability never authorizes seeding");
  assert.equal((await request("/api/dev/bootstrap", { method: "POST", headers: { Authorization: `Bearer ${bootstrapAuthorization}` }, body: JSON.stringify({ merchantId: "chosen" }) })).status, 400);
  const seeded = await bootstrap();
  const identityCounts = await db.prepare("SELECT (SELECT COUNT(*) FROM user) AS users,(SELECT COUNT(*) FROM merchant) AS merchants,(SELECT COUNT(*) FROM catalog_product) AS products").first();
  await db.prepare("INSERT INTO development_bootstrap_lease(id,token,expires_at) VALUES(1,'occupied',0)").run();
  assert.equal((await request("/api/dev/bootstrap", { method: "POST", headers: { Authorization: `Bearer ${bootstrapAuthorization}` }, body: "{}" })).status, 409, "An expired diagnostic lease does not let a stale holder mutate after takeover");
  await db.prepare("DELETE FROM development_bootstrap_lease WHERE token='occupied'").run();
  assert.deepEqual(await bootstrap(), seeded);
  assert.deepEqual(await db.prepare("SELECT (SELECT COUNT(*) FROM user) AS users,(SELECT COUNT(*) FROM merchant) AS merchants,(SELECT COUNT(*) FROM catalog_product) AS products").first(), identityCounts, "Repeated deployment preserves identity/store/catalog");
  const capHeaders = { "X-Development-Capability": development.capability };
  assert.equal((await request("/api/dev/demo-code", { method: "POST", headers: capHeaders, body: "{}" })).status, 404);
  const deniedHeaders: Record<string, string>[] = [{ "X-Development-Capability": "wrong" }, { ...capHeaders, Origin: "https://evil.example" }, { ...capHeaders, "Sec-Fetch-Site": "cross-site" }, { ...capHeaders, Referer: "https://evil.example/login" }, { ...capHeaders, "Content-Type": "text/plain" }];
  for (const headers of deniedHeaders) {
    const denied = await request("/api/dev/demo-code", { method: "POST", headers, body: "{}" });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
    assert.equal(denied.headers.get("Set-Cookie"), null);
  }
  assert.equal((await worker.fetch(`${origin}/api/dev/demo-code`, { method: "POST", headers: { ...capHeaders, "Content-Type": "application/json" }, body: "{}" })).status, 403, "Capability without Origin fails");
  assert.equal((await worker.fetch("https://wrong.example/api/dev/runtime", { headers: { "X-Forwarded-Host": new URL(origin).host, "X-Forwarded-Proto": "https" } })).status, 403, "Forwarded headers cannot replace authority");
  assert.equal((await request("/api/dev/runtime", { headers: { "X-Forwarded-Host": "wrong.example" } })).status, 200, "Forwarded headers are ignored");
  assert.equal((await request("/api/dev/demo-code?email=chosen", { method: "POST", headers: capHeaders, body: "{}" })).status, 400);
  for (const body of [{ email: DEMO_EMAIL }, { email: "other@example.com" }, { userId: DEMO_USER_ID }, [], null]) assert.equal((await request("/api/dev/demo-code", { method: "POST", headers: capHeaders, body: JSON.stringify(body) })).status, 400);
  assert.equal((await request("/api/dev/session", { method: "POST", headers: capHeaders, body: "{}" })).status, 404, "Hosted visitors use normal OTP, not session bypass");
  await json("/api/account/otp/request", { method: "POST", body: JSON.stringify({ email: DEMO_EMAIL }) });
  const { otp } = z.strictObject({ otp: z.string().regex(/^\d{6}$/) }).parse(await json("/api/dev/demo-code", { method: "POST", headers: capHeaders, body: "{}" }));
  assert((await (await request("/dev/inbox")).text()).includes(DEMO_EMAIL));
  const verified = await request("/api/account/otp/verify", { method: "POST", body: JSON.stringify({ email: DEMO_EMAIL, otp }) });
  assert.equal(verified.status, 200);
  cookie = verified.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  assert(cookie.includes("better-auth.session_token="));
  z.object({ user: z.object({ id: z.literal(DEMO_USER_ID), email: z.literal(DEMO_EMAIL), emailVerified: z.literal(true) }) }).parse(await json("/api/account"));
  z.object({ user: z.object({ id: z.literal(DEMO_USER_ID) }) }).parse(await json("/api/auth/get-session"));
  assert.equal((await request("/api/dev/demo-code", { method: "POST", headers: capHeaders, body: "{}" })).status, 404);
  assert.equal((await request("/api/account/otp/verify", { method: "POST", body: JSON.stringify({ email: DEMO_EMAIL, otp }) })).status, 400);
  const privateEmail = "private-hosted@sepetkit.example";
  await json("/api/account/otp/request", { method: "POST", body: JSON.stringify({ email: privateEmail }) });
  const privateMessage = await db.prepare("SELECT id FROM development_message WHERE recipient=?").bind(privateEmail).first<{ id: string }>();
  assert(privateMessage, "Non-demo OTP is simulated without real delivery");
  const publicInbox = await (await request("/dev/inbox")).text();
  assert(!publicInbox.includes(privateEmail) && !publicInbox.includes(`data-message-id="${privateMessage.id}"`), "Public inbox never publishes non-demo authentication messages");
  const stores = z.object({ merchants: z.array(z.object({ id: z.string(), status: z.literal("live"), siteRevision: z.number(), liveRevision: z.number(), verifiedAt: z.number() })), onboardingCompletedAt: z.number() }).parse(await json("/api/merchants"));
  assert.equal(stores.merchants.length, 1);
  assert.equal(stores.merchants[0]?.id, seeded.merchantId);
  z.object({ mode: z.literal("test"), checkoutEnabled: z.literal(false), livePaymentsAllowed: z.literal(false), readiness: z.literal(false) }).parse(await json(`/api/merchants/${seeded.merchantId}/payments`));
  const workspace = z.object({
    kind: z.literal("authenticated"),
    session: z.object({ user: z.object({ id: z.literal(DEMO_USER_ID) }), session: z.object({ id: z.string() }) }),
    account: z.object({ user: z.object({ emailVerified: z.literal(true), requiresEmailAttachment: z.literal(false) }) }),
    stores: z.object({ merchants: z.array(z.object({ id: z.string() })), onboardingCompletedAt: z.number() }),
    initial: z.object({ merchantId: z.string(), overview: z.object({ demoMode: z.literal(true), products: z.literal(4), liveProducts: z.literal(4) }), payments: z.object({ mode: z.literal("test"), livePaymentsAllowed: z.literal(false) }) }),
  }).parse(await json(`/api/workspace?merchant=${seeded.merchantId}`));
  assert.equal(workspace.initial.merchantId, seeded.merchantId);
  assert.deepEqual(workspace.stores.merchants.map(store => store.id), [seeded.merchantId]);
  assert.equal((await request(`/api/workspace?merchant=${seeded.merchantId}&merchant=${seeded.merchantId}`)).status, 400);
  await paymentsUnavailable(`/api/merchants/${seeded.merchantId}/payments`, "PUT", { mode: "live", checkoutEnabled: true });
  const storePage = await request("/dev/store");
  assert.equal(storePage.status, 200);
  const template = await storePage.text();
  assert.equal((template.match(/class="add-button"/g) ?? []).length, 4, "Sade's original four buttons remain");
  assert(template.includes("Yalın sandalye") && template.includes("data-sepet-merchant="));
  const details = z.object({ embedCode: z.string() }).parse(await json(`/api/merchants/${seeded.merchantId}`));
  const installationToken = /data-sepet-token="([0-9a-f]{64})"/.exec(details.embedCode)?.[1];
  assert(installationToken);
  const configurationPath = `/api/embed/read?${new URLSearchParams({ merchantId: seeded.merchantId, token: installationToken, pathname: "/dev/store", scriptVersion: "2" })}`;
  const configurationResponse = await worker.fetch(new URL(configurationPath, origin).href, { headers: { "Sec-Fetch-Site": "same-origin", Referer: `${origin}/dev/store` } });
  assert.equal(configurationResponse.status, 200, "Native same-origin SDK GET admits missing Origin");
  assert.equal((await worker.fetch(new URL(configurationPath, origin).href, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  const configuration = z.object({ siteRevision: z.number(), publicationRevision: z.number(), checkoutEnabled: z.literal(false), live: z.object({ document: z.object({ products: z.array(z.object({ id: z.string(), priceMinor: z.number() })) }) }) }).parse(await configurationResponse.json());
  const product = configuration.live.document.products[0]; assert(product);
  const checkoutBody = { merchantId: seeded.merchantId, installationToken, siteRevision: configuration.siteRevision, publicationRevision: configuration.publicationRevision, idempotencyKey: crypto.randomUUID(), items: [{ productId: product.id, quantity: 2 }], customer: { name: "Hosted Demo", email: "hosted-buyer@sepetkit.example", phone: "+905550000001", address: "Demo adresi 12" }, consent: true };
  const before = await db.prepare("SELECT COUNT(*) AS count FROM commerce_order").first();
  await paymentsUnavailable("/api/public/checkout", "POST", checkoutBody);
  await paymentsUnavailable("/api/public/checkout/context", "POST", checkoutBody);
  await paymentsUnavailable(`/api/merchants/${seeded.merchantId}/payments/test`);
  await paymentsUnavailable("/api/public/orders/historical-order/retry");
  await paymentsUnavailable("/api/dev/payment-frame", "POST", { paymentUrl: "https://www.paytr.com/odeme/guvenli/historical" });
  await paymentsUnavailable("/dev/payment/historical", "GET");
  await paymentsUnavailable("/dev/payment/historical");
  assert.deepEqual(await db.prepare("SELECT COUNT(*) AS count FROM commerce_order").first(), before, "Blocked runtime payments create no new orders");
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM development_payment").first<{ count: number }>())?.count, 0, "Blocked runtime payments never invoke the simulated provider");
  const historical = await seedHistoricalPaidOrder(db, { merchantId: seeded.merchantId, productId: product.id, quantity: 2, customerEmail: checkoutBody.customer.email, origin, keyVersion: bindings.PAYMENT_CREDENTIALS_KEY_VERSION, masterKey: bindings.PAYMENT_CREDENTIALS_ENCRYPTION_KEY });
  assert.equal(historical.amountMinor, product.priceMinor * 2);
  assert.equal((await request("/api/payments/paytr/callback", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ merchant_oid: "wrong", status: "success", total_amount: "1", hash: "wrong" }).toString() })).status, 400);
  assert.equal((await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: new Date() })).outcome, "ok", "Historical paid notification outbox remains deliverable");
  await json("/api/account", { method: "PATCH", body: JSON.stringify({ name: "Preserved Hosted Demo" }) });
  await runtime.dispose();
  runtime = createRuntime(); worker = await runtime.getWorker();
  assert.deepEqual(runtimeSchema.parse(await json("/api/dev/runtime")), development, "Browser capability is stable after isolate replacement");
  await paymentsUnavailable("/api/dev/payment-frame");
  await paymentsUnavailable("/dev/payment/historical", "GET");
  assert.deepEqual(await bootstrap(), seeded);
  z.object({ user: z.object({ name: z.literal("Preserved Hosted Demo") }) }).parse(await json("/api/account"));
  assert.deepEqual(z.object({ merchants: z.array(z.object({ id: z.string(), status: z.literal("live"), siteRevision: z.number(), liveRevision: z.number(), verifiedAt: z.number() })), onboardingCompletedAt: z.number() }).parse(await json("/api/merchants")), stores);
  assert(historical.orderAccessToken);
  z.object({ status: z.literal("paid"), isTest: z.literal(true) }).parse(await json(historical.statusUrl, { headers: { Authorization: `Bearer ${historical.orderAccessToken}` } }));
  await paymentsUnavailable(`/api/public/orders/${historical.orderPublicId}/retry`);
  const inbox = await (await request("/dev/inbox")).text();
  assert(inbox.includes(checkoutBody.customer.email) && inbox.includes(DEMO_EMAIL));
  let persistedDb = await runtime.getD1Database("DB");
  const queue = z.object({ demoMode: z.literal(true), items: z.array(z.object({ id: z.string(), orderPublicId: z.string(), isTest: z.literal(true) })) }).parse(await json(`/api/merchants/${seeded.merchantId}/orders?status=awaiting_fulfillment`));
  assert.equal(queue.items.length, 1);
  const paidOrder = queue.items[0]; assert(paidOrder);
  assert.equal(paidOrder.orderPublicId, historical.orderPublicId);
  z.object({ demoMode: z.literal(true), paidOrders: z.literal(1), unfulfilledOrders: z.literal(1), revenue: z.array(z.object({ currency: z.literal("TRY"), amountMinor: z.literal(historical.amountMinor) })).length(1) }).parse(await json(`/api/merchants/${seeded.merchantId}/overview`));
  const fulfilledSchema = z.object({ order: z.object({ demoMode: z.literal(true), isTest: z.literal(true), fulfillmentStatus: z.literal("fulfilled"), fulfilledAt: z.number() }) });
  const fulfilled = fulfilledSchema.parse(await json(`/api/merchants/${seeded.merchantId}/orders/${paidOrder.id}/fulfill`, { method: "POST", body: "{}" }));
  assert.deepEqual(fulfilledSchema.parse(await json(`/api/merchants/${seeded.merchantId}/orders/${paidOrder.id}/fulfill`, { method: "POST", body: "{}" })), fulfilled);
  assert.equal((await persistedDb.prepare("SELECT COUNT(*) AS count FROM commerce_audit WHERE order_id=? AND action='order_fulfilled'").bind(paidOrder.id).first<{ count: number }>())?.count, 1);
  const activityPath = `/api/merchants/${seeded.merchantId}/activities`;
  const orderHistory = activitiesSchema.parse(await json(`${activityPath}?category=orders`));
  assert.equal(orderHistory.items.filter(item => item.kind === "order.fulfilled" && item.subject === historical.orderPublicId).length, 1, "Repeated fulfillment produces one real activity");
  assert(!JSON.stringify(orderHistory).includes(checkoutBody.customer.email), "Activity responses exclude customer email");
  const productPage = z.object({ revision: z.number() }).parse(await json(`/api/merchants/${seeded.merchantId}/products`));
  const activityProductName = "Native activity proof";
  const addedResponse = await request(`/api/merchants/${seeded.merchantId}/products`, { method: "POST", body: JSON.stringify({ expectedDraftRevision: productPage.revision, product: { name: activityProductName, priceMinor: 1234, status: "active" } }) });
  assert.equal(addedResponse.status, 201);
  const activityProduct = z.object({ item: z.object({ id: z.string() }), revision: z.number() }).parse(await addedResponse.json());
  const productCommandPath = `/api/merchants/${seeded.merchantId}/products/${activityProduct.item.id}`;
  const updatedProduct = z.object({ revision: z.number() }).parse(await json(productCommandPath, { method: "PATCH", body: JSON.stringify({ expectedDraftRevision: activityProduct.revision, product: { priceMinor: 2345 } }) }));
  assert.equal((await request(productCommandPath, { method: "DELETE", body: JSON.stringify({ expectedDraftRevision: activityProduct.revision }) })).status, 409);
  const beforeArchive = activitiesSchema.parse(await json(`${activityPath}?category=catalog`));
  assert.equal(beforeArchive.items.filter(item => item.kind === "product.archived" && item.subject === activityProductName).length, 0, "Rejected stale archive has no success activity");
  await json(productCommandPath, { method: "DELETE", body: JSON.stringify({ expectedDraftRevision: updatedProduct.revision }) });
  const catalogHistory = activitiesSchema.parse(await json(`${activityPath}?category=catalog`));
  assert.deepEqual(catalogHistory.items.filter(item => item.subject === activityProductName).map(item => item.kind).sort(), ["product.archived", "product.created", "product.updated"], "Compiled Worker records the three committed catalog transitions");
  const firstActivities = activitiesSchema.parse(await json(`${activityPath}?category=catalog&limit=1`));
  assert(firstActivities.nextCursor);
  const secondActivities = activitiesSchema.parse(await json(`${activityPath}?category=catalog&limit=1&cursor=${encodeURIComponent(firstActivities.nextCursor)}`));
  assert.notEqual(firstActivities.items[0]?.id, secondActivities.items[0]?.id, "Keyset pages do not repeat boundary events");
  assert.equal((await request(`${activityPath}?category=invalid`)).status, 400);
  const savedCookie = cookie;
  cookie = "";
  assert.equal((await request(activityPath)).status, 401, "Activities require a current session");
  cookie = savedCookie;
  await runtime.dispose();
  runtime = createRuntime(); worker = await runtime.getWorker();
  const durableHistory = activitiesSchema.parse(await json(`${activityPath}?category=catalog`));
  assert.deepEqual(durableHistory, catalogHistory, "Activity history survives isolate replacement");
  persistedDb = await runtime.getD1Database("DB");
  const notifications = (await persistedDb.prepare("SELECT kind,status FROM notification_outbox ORDER BY kind").all<{ kind: string; status: string }>()).results;
  assert.deepEqual(notifications.map(item => `${item.kind}:${item.status}`), ["customer_paid:sent", "merchant_paid:sent"], "Real outbox receipts use injected mail transport");
  await paymentsUnavailable("/api/public/checkout", "POST", { ...checkoutBody, idempotencyKey: crypto.randomUUID() });
  assert.equal((await persistedDb.prepare("SELECT COUNT(*) AS count FROM commerce_order").first<{ count: number }>())?.count, 1, "Only the explicit historical fixture exists after restart and blocked retries");
  assert.equal((await persistedDb.prepare("SELECT COUNT(*) AS count FROM development_payment").first<{ count: number }>())?.count, 0);
  await persistedDb.prepare("UPDATE rate_limit SET last_request=? WHERE key=?").bind(Date.now() - 61_000, `account-send:${Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(DEMO_EMAIL))).toString("base64url")}`).run();
  await json("/api/account/email/current-code", { method: "POST", body: "{}" });
  const currentCodeMail = await persistedDb.prepare("SELECT text FROM development_message WHERE recipient=? AND subject='SepetKit doğrulama kodunuz' ORDER BY created_at DESC LIMIT 1").bind(DEMO_EMAIL).first<{ text: string }>();
  const currentOtp = /^SepetKit doğrulama kodunuz: (\d{6})\n/u.exec(currentCodeMail?.text ?? "")?.[1];
  assert(currentOtp);
  await json("/api/account/email/request", { method: "POST", body: JSON.stringify({ newEmail: "hosted-enrollment@sepetkit.example", currentOtp }) });
  const enrollmentMail = await persistedDb.prepare("SELECT text FROM development_message WHERE recipient=? AND idempotency_key LIKE 'enrollment:%'").bind("hosted-enrollment@sepetkit.example").first<{ text: string }>();
  assert(enrollmentMail?.text.includes("doğrulama kodunuz"), "Direct enrollment delivery uses the injected provider transport");
  const scheduled = await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: new Date() });
  assert.equal(scheduled.outcome, "ok");
  const invalidBindings: Record<string, string>[] = [{ HOSTED_DEMO: "0" }, { APP_ENV: "production" }, { ALLOW_LIVE_PAYMENTS: "1" }, { AUTH_ORIGIN: "http://hosted-demo.example" }, { AUTH_ORIGIN: `${origin}/` }, { RESEND_API_KEY: "real-provider-key" }];
  for (const overrides of invalidBindings) {
    const deniedRuntime = createRuntime(hostedPath, overrides, false);
    try { assert.equal((await (await deniedRuntime.getWorker()).fetch(`${origin}/api/dev/runtime`)).status, 503); }
    finally { await deniedRuntime.dispose(); }
  }
  const production = createRuntime(productionPath, {}, false);
  try {
    const productionWorker = await production.getWorker();
    for (const path of ["/api/dev/runtime", "/api/dev/bootstrap", "/api/dev/demo-code", "/api/dev/payment-frame"]) {
      const result = await productionWorker.fetch(`${origin}${path}`, { method: path === "/api/dev/runtime" ? "GET" : "POST", headers: { Origin: origin, "Content-Type": "application/json", Authorization: `Bearer ${bootstrapAuthorization}`, ...capHeaders }, body: path === "/api/dev/runtime" ? undefined : "{}" });
      assert.equal(result.status, path === "/api/dev/payment-frame" ? 503 : 404, `Production does not expose demo authority for ${path}`);
    }
  } finally { await production.dispose(); }
  assert.equal(outboundRequests, 0, "Native hosted unavailable payments, OTP, enrollment and historical receipts never use real provider fetch");
  console.log("Hosted demo native acceptance passed: OTP/session, enrollment, seed serialization/idempotence, unavailable checkout/context/settings/test/frame/retry routes without new orders or provider calls, historical status/fulfillment/receipts across isolate restart, browser fences, production isolation and zero outbound requests.");
} finally {
  await runtime.dispose();
  await rm(stateDirectory, { recursive: true, force: true });
}
