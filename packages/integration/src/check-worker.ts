import assert from "node:assert/strict";
import { convertV4MiniflareOptions, Miniflare, type MiniflareOptions } from "miniflare";
import { mkdir, mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { createHash, createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommerceFixture, runInjectedCommerceAcceptance } from "./commerce-acceptance.ts";
import { repositoryPaths } from "./repository-paths";
import { createCommerceHandlers, type CommerceEnv } from "@sepetkit/api/tooling/commerce";
import { createPaytrPaymentProvider } from "@sepetkit/api/tooling/payment-provider";
import { sendEmail } from "@sepetkit/api/tooling/mailer";

const scriptPath = process.argv[2];
assert(scriptPath, "Pass the compiled Worker path from wrangler deploy --dry-run");
const serve = process.argv.includes("--serve");
const origin = serve ? "http://127.0.0.1:8788" : "https://native-acceptance.sepetkit.example";
const otpMessages = new Map<string, string>();
const fixture = new CommerceFixture(origin, serve);
type DeliveredEmail = Readonly<{ body: string; providerId: string }>;
type OtpCall = Readonly<{ recipient: string; code: string; idempotencyKey: string; providerId: string }>;
const deliveredEmails = new Map<string, DeliveredEmail>();
const otpCalls: OtpCall[] = [];
let emailCalls = 0;
let conflictingEmailBodies = 0;
let unexpectedOutboundCalls = 0;
const d1Directory = await mkdtemp(join(tmpdir(), "sepetkit-native-d1-"));
const firstMasterKey = Buffer.alloc(32, 7).toString("base64");
const emailWebhookKey = Buffer.alloc(24, 11);
let commerceKeyVersion: "1" | "2" = "1";
let commercePolicy: Readonly<{ appEnv: string; allowLivePayments: string | undefined }> = { appEnv: "production", allowLivePayments: "1" };
const injectedCommerce = createCommerceHandlers({ provider: createPaytrPaymentProvider(request => fixture.handle(request)), sendEmail });
async function injectedPaymentRequest(request: Request): Promise<Response> {
  const env: CommerceEnv = {
    DB: await runtime.getD1Database("DB"), AUTH_ORIGIN: origin, APP_ENV: commercePolicy.appEnv,
    ...(commercePolicy.allowLivePayments === undefined ? {} : { ALLOW_LIVE_PAYMENTS: commercePolicy.allowLivePayments }),
    BETTER_AUTH_SECRET: "isolated-worker-smoke-auth-secret-not-production",
    PAYMENT_CREDENTIALS_ENCRYPTION_KEY: commerceKeyVersion === "1" ? firstMasterKey : Buffer.alloc(32, 9).toString("base64"),
    PAYMENT_CREDENTIALS_KEY_VERSION: commerceKeyVersion,
    PAYMENT_CREDENTIALS_PREVIOUS_KEYS: commerceKeyVersion === "1" ? "{}" : JSON.stringify({ "1": firstMasterKey }),
    CHECKOUT_RATE_LIMIT: { limit: async () => ({ success: true }) }, ORDER_STATUS_RATE_LIMIT: { limit: async () => ({ success: true }) },
    RESEND_API_KEY: "isolated-provider-fixture", RESEND_FROM_EMAIL: "signin@sepetkit.example", RESEND_FROM_NAME: "SepetKit Native Acceptance",
    PROVIDER_TRANSPORT: async request => fixture.receipt(request, await request.clone().json()),
  };
  const pending: Promise<unknown>[] = [];
  const response = await injectedCommerce.handleCommerceRequest(request, env, { waitUntil(promise) { pending.push(promise); } });
  await Promise.all(pending);
  assert(response, "Injected payment handler recognizes its low-level test route");
  return response;
}

function runtimeOptions(keyVersion: "1" | "2", paymentPolicy: Readonly<{ appEnv: string; allowLivePayments: string | undefined }> = { appEnv: serve ? "local" : "production", allowLivePayments: serve ? "0" : "1" }): MiniflareOptions {
  return convertV4MiniflareOptions({
    modules: true,
    scriptPath,
    compatibilityDate: "2026-09-29",
    compatibilityFlags: ["nodejs_compat"],
    port: serve ? 8788 : 0,
    host: "127.0.0.1",
    assets: {
      directory: repositoryPaths.assetsRoot,
      binding: "ASSETS",
      run_worker_first: true,
      routerConfig: { has_user_worker: true },
      assetConfig: { not_found_handling: "single-page-application" },
    },
    d1Databases: ["DB"],
    d1Persist: d1Directory,
    bindings: {
      AUTH_ORIGIN: origin,
      APP_ENV: paymentPolicy.appEnv,
      ...(paymentPolicy.allowLivePayments === undefined ? {} : { ALLOW_LIVE_PAYMENTS: paymentPolicy.allowLivePayments }),
      BETTER_AUTH_SECRET: "isolated-worker-smoke-auth-secret-not-production",
      RESEND_API_KEY: "isolated-provider-fixture",
      RESEND_FROM_EMAIL: "signin@sepetkit.example",
      RESEND_FROM_NAME: "SepetKit",
      RESEND_WEBHOOK_SECRET: `whsec_${emailWebhookKey.toString("base64")}`,
      PAYMENT_CREDENTIALS_ENCRYPTION_KEY: keyVersion === "1" ? firstMasterKey : Buffer.alloc(32, 9).toString("base64"),
      PAYMENT_CREDENTIALS_KEY_VERSION: keyVersion,
      PAYMENT_CREDENTIALS_PREVIOUS_KEYS: keyVersion === "1" ? "{}" : JSON.stringify({ "1": firstMasterKey }),
      LOCAL_TEST_ACCOUNT: serve ? "1" : "0",
    },
    ratelimits: {
      EMBED_RATE_LIMIT: { namespace_id: "1", simple: { limit: 300, period: 60 } },
      CHECKOUT_RATE_LIMIT: { namespace_id: "2", simple: { limit: 10, period: 60 } },
      ORDER_STATUS_RATE_LIMIT: { namespace_id: "3", simple: { limit: 60, period: 60 } },
      AUTH_RATE_LIMIT: { namespace_id: "4", simple: { limit: 50, period: 60 } },
    },
    outboundService: async request => {
      const url = new URL(request.url);
      if (url.href === "https://www.paytr.com/odeme/api/get-token") return fixture.handle(request);
      if (url.href !== "https://api.resend.com/emails" || request.method !== "POST") {
        unexpectedOutboundCalls++;
        throw new Error("Unexpected outbound traffic denied by isolated native fixture");
      }
      assert(request.headers.get("Authorization") === "Bearer isolated-provider-fixture", "Resend uses the isolated configured provider credential");
      const body = await request.text();
      const message: unknown = JSON.parse(body);
      assert(message && typeof message === "object" && "to" in message && "text" in message && "subject" in message);
      assert(Array.isArray(message.to) && message.to.length === 1 && typeof message.to[0] === "string");
      assert(typeof message.text === "string" && typeof message.subject === "string");
      const key = request.headers.get("Idempotency-Key");
      assert(key, "Every Resend request supplies a provider idempotency key");
      emailCalls++;
      const previous = deliveredEmails.get(key);
      if (previous && previous.body !== body) {
        conflictingEmailBodies++;
        return Response.json({ message: "Idempotency key was reused with a different body" }, { status: 409 });
      }
      if (key.startsWith("sepetkit-paid-")) {
        const response = await fixture.receipt(request, message);
        const providerId = fixture.acceptedReceipts.get(key);
        if (providerId) deliveredEmails.set(key, { body, providerId });
        return response;
      }
      assert(/^(?:otp|enrollment):[A-Za-z0-9_-]{43}$/.test(key), "OTP/enrollment issuance supplies a bounded stable provider key");
      const code = /\b\d{6}\b/.exec(message.text);
      assert(code, "OTP email contains a six-digit code");
      const providerId = previous?.providerId ?? `acceptance-otp-${deliveredEmails.size + 1}`;
      otpCalls.push({ recipient: message.to[0], code: code[0], idempotencyKey: key, providerId });
      if (!previous) {
        deliveredEmails.set(key, { body, providerId });
        otpMessages.set(message.to[0], code[0]);
        if (serve) await writeFile(repositoryPaths.otpFixtureFile, JSON.stringify({ email: message.to[0], otp: code[0] }));
      }
      return Response.json({ id: providerId });
    },
  });
}

const runtime = new Miniflare(runtimeOptions("1"));

async function jsonRequest(path: string, method: string, body?: unknown, cookie?: string) {
  return runtime.dispatchFetch(new URL(path, origin), {
    method,
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "CF-Connecting-IP": "127.0.0.1",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
}

try {
  const db = await runtime.getD1Database("DB");
  await mkdir(repositoryPaths.smokeRoot, { recursive: true });
  const migrations = (await readdir(repositoryPaths.migrationsRoot)).filter(path => path.endsWith(".sql")).sort();
  for (const path of migrations) {
    const sql = (await readFile(join(repositoryPaths.migrationsRoot, path), "utf8")).replace(/--> statement-breakpoint/g, "").replace(/\r?\n/g, " ");
    await db.exec(sql);
  }
  if (serve) {
    await fixture.writeServeCredentials();
    await runtime.ready;
    console.log(`Isolated Worker UI fixture ready on ${origin}; Resend and official PayTR get-token are simulated, D1 is ephemeral. Ignored fixture files hold OTP, dummy provider credentials and signed callback forms; no secrets are printed.`);
    const shutdown = Promise.withResolvers<void>();
    process.once("SIGINT", shutdown.resolve);
    process.once("SIGTERM", shutdown.resolve);
    await shutdown.promise;
  }

  if (!serve) {
  const publicHome = await runtime.dispatchFetch(origin, { redirect: "manual" });
  assert.equal(publicHome.status, 302, "Visitors without cookies reach the landing page without downloading the dashboard");
  assert.equal(publicHome.headers.get("Location"), "/landing/");
  assert.equal(publicHome.headers.get("Cache-Control"), "no-store", "An anonymous redirect must never be cached for a signed-in visitor");
  const workspaceLink = await runtime.dispatchFetch(new URL("/?panel=orders", origin), { redirect: "manual" });
  assert.equal(workspaceLink.status, 200, "Workspace deep links retain their session-checking application route");
  const email = "merchant-smoke@sepetkit.example";
  const sent = await jsonRequest("/api/account/otp/request", "POST", { email: `  ${email.toUpperCase()}  ` });
  assert.equal(sent.status, 200, "Normalized email OTP request succeeds");
  const otp = otpMessages.get(email);
  assert(otp, "Actual Worker delivered OTP through the isolated Resend boundary");
  const invalid = await jsonRequest("/api/account/otp/verify", "POST", { email, otp: otp === "000000" ? "111111" : "000000", name: "Ada Merchant" });
  assert.equal(invalid.status, 400, "Wrong OTP cannot issue a session");
  const verified = await jsonRequest("/api/account/otp/verify", "POST", { email, otp, name: "Ada Merchant" });
  assert.equal(verified.status, 200, "Correct OTP signs in and completes explicit name onboarding");
  const cookies = verified.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  assert(cookies, "Better Auth issues a session cookie");
  const session = await jsonRequest("/api/auth/get-session", "GET", undefined, cookies);
  assert.equal(session.status, 200);
  const identity: unknown = await session.json();
  assert(identity && typeof identity === "object" && "user" in identity);
  assert(identity.user && typeof identity.user === "object" && "email" in identity.user && "name" in identity.user);
  assert(identity.user.email === email, "Worker authenticates the persisted Better Auth session");
  assert(identity.user.name === "Ada Merchant", "Explicit Unicode-capable name survives session lookup");
  const memberHome = await runtime.dispatchFetch(origin, { headers: { Cookie: cookies }, redirect: "manual" });
  assert.equal(memberHome.status, 200, "A signed-in visitor keeps the dashboard entry instead of the anonymous redirect");
  assert.equal(memberHome.headers.get("Location"), null);
  const replay = await jsonRequest("/api/account/otp/verify", "POST", { email, otp, name: "Ada Merchant" });
  assert.equal(replay.status, 400, "Consumed OTP cannot create another session");
  const csrf = await runtime.dispatchFetch(new URL("/api/account", origin), {
    method: "PATCH",
    headers: { Origin: "https://attacker.example", Cookie: cookies, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Attacker" }),
  });
  assert.equal(csrf.status, 403, "Cross-origin account mutation is rejected");
  const passwordLogin = await jsonRequest("/api/auth/sign-in/username", "POST", { username: "test", password: "test" });
  assert.equal(passwordLogin.status, 404, "Ordinary password login is inaccessible");
  assert.equal(session.headers.get("Cache-Control"), "no-store");
  assert(session.headers.get("X-Request-Id"));
  const initialIssuanceCalls = otpCalls.filter(call => call.recipient === email);
  assert(initialIssuanceCalls.length === 1, "One OTP request results in one provider issuance");
  const cooldownKey = `account-send:${createHash("sha256").update(email).digest("base64url")}`;
  const resetCooldown = async () => {
    const updated = await db.prepare("UPDATE rate_limit SET last_request=? WHERE key=?").bind(Date.now() - 61_000, cooldownKey).run();
    assert(updated.meta.changes === 1, "Isolated fixture advances only this email's persisted resend cooldown");
  };
  await resetCooldown();
  const freshSent = await jsonRequest("/api/account/otp/request", "POST", { email });
  assert(freshSent.status === 200 && conflictingEmailBodies === 0, "A new issuance after consumed OTP is provider-deduplication compatible");
  const unconsumedOtp = otpMessages.get(email);
  assert(unconsumedOtp, "Fresh unconsumed issuance reaches the actual provider boundary");
  const unconsumedIssuance = await db.prepare("SELECT id FROM verification WHERE identifier=?").bind(`sign-in-otp-${email}`).first<{ id: string }>();
  assert(unconsumedIssuance, "Actual SDK persists fresh OTP issuance");
  const unconsumedCall = otpCalls[otpCalls.length - 1];
  assert(unconsumedCall.idempotencyKey === `otp:${createHash("sha256").update(unconsumedIssuance.id).digest("base64url")}`, "OTP provider key is independently derived from the persisted issuance identity");
  let rotatedOtp: string | undefined;
  for (let issuance = 0; issuance < 3; issuance++) {
    await resetCooldown();
    const rotated = await jsonRequest("/api/account/otp/request", "POST", { email });
    assert(rotated.status === 200 && conflictingEmailBodies === 0, "Rotating an unconsumed OTP never reuses a provider key with a different body");
    rotatedOtp = otpMessages.get(email);
    if (rotatedOtp !== unconsumedOtp && rotatedOtp !== otp) break;
  }
  assert(rotatedOtp && rotatedOtp !== unconsumedOtp && rotatedOtp !== otp, "Fresh rotated issuance has a distinct code without resurrecting old/consumed codes");
  const rotatedIssuance = await db.prepare("SELECT id FROM verification WHERE identifier=?").bind(`sign-in-otp-${email}`).first<{ id: string }>();
  assert(rotatedIssuance && rotatedIssuance.id !== unconsumedIssuance.id, "Actual SDK rotates the issuance identity along with its OTP");
  const rotatedCall = otpCalls[otpCalls.length - 1];
  assert(rotatedCall.idempotencyKey !== unconsumedCall.idempotencyKey && rotatedCall.idempotencyKey === `otp:${createHash("sha256").update(rotatedIssuance.id).digest("base64url")}`, "Resend gets a fresh stable key for the independently persisted rotated issuance");
  const replacedCode = await jsonRequest("/api/account/otp/verify", "POST", { email, otp: unconsumedOtp });
  assert(replacedCode.status === 400, "Resend rotation invalidates the replaced unconsumed code");
  const consumedCode = await jsonRequest("/api/account/otp/verify", "POST", { email, otp });
  assert(consumedCode.status === 400, "Previously consumed OTP cannot resurrect after resend rotation");
  const rotatedVerified = await jsonRequest("/api/account/otp/verify", "POST", { email, otp: rotatedOtp });
  assert(rotatedVerified.status === 200, "The current rotated code still establishes an actual owner session after stale-code attempts");
  const rotatedReplay = await jsonRequest("/api/account/otp/verify", "POST", { email, otp: rotatedOtp });
  assert(rotatedReplay.status === 400, "The newly consumed rotated code cannot be replayed");
  console.log("Worker OTP smoke passed: normalization, wrong code, session, name, consumed code, CSRF, removed password login, provider-idempotent resend rotation.");
  await runInjectedCommerceAcceptance({
    runtime, origin, ownerCookie: cookies, ownerEmail: email, fixture, fixtureOtp: otpMessages, injectedPaymentRequest,
    rotateEncryptionKey: async () => { commerceKeyVersion = "2"; await runtime.setOptions(runtimeOptions("2")); },
    setPaymentPolicy: async (appEnv, allowLivePayments) => { commercePolicy = { appEnv, allowLivePayments }; await runtime.setOptions(runtimeOptions("2", commercePolicy)); },
  });
  const deliveryDb = await runtime.getD1Database("DB");
  const notification = await deliveryDb.prepare("SELECT n.provider_message_id AS messageId,n.order_id AS orderId,o.merchant_id AS merchantId FROM notification_outbox n JOIN commerce_order o ON o.id=n.order_id JOIN merchant m ON m.id=o.merchant_id JOIN user u ON u.id=m.owner_user_id WHERE n.status='sent' AND n.kind='customer_paid' AND u.email=? LIMIT 1").bind(email).first<{ messageId: string; orderId: string; merchantId: string }>();
  assert(notification, "Actual paid outbox records a Resend provider message identity");
  const deliveryBody = JSON.stringify({ type: "email.delivered", created_at: new Date().toISOString(), data: { email_id: notification.messageId, to: ["private-customer@sepetkit.example"], subject: "Private receipt" } });
  const deliveryTimestamp = String(Math.floor(Date.now() / 1000));
  const deliveryId = "msg_native_worker_delivery";
  const deliverySignature = createHmac("sha256", emailWebhookKey).update(`${deliveryId}.${deliveryTimestamp}.${deliveryBody}`).digest("base64");
  const postDelivery = (signature: string) => runtime.dispatchFetch(new URL("/api/email/resend/webhook", origin), { method: "POST", body: deliveryBody, headers: { "Content-Type": "application/json", "svix-id": deliveryId, "svix-timestamp": deliveryTimestamp, "svix-signature": `v1,${signature}` } });
  assert.equal((await postDelivery(Buffer.alloc(32).toString("base64"))).status, 400, "Forged delivery webhook cannot change order notification visibility");
  assert.equal((await postDelivery(deliverySignature)).status, 200, "Actual Worker accepts independent Node-signed Svix delivery event");
  assert.equal((await postDelivery(deliverySignature)).status, 200, "Authenticated delivery replay is harmless");
  const visibleDelivery = await jsonRequest(`/api/merchants/${notification.merchantId}/orders/${notification.orderId}`, "GET", undefined, cookies);
  assert.equal(visibleDelivery.status, 200, "Owning merchant can read real notification delivery status");
  const visibleOrder = await visibleDelivery.json() as { paymentStatus: string; notifications: { kind: string; deliveryStatus: string | null }[] };
  assert.equal(visibleOrder.paymentStatus, "paid", "Delivery webhook never changes financial payment state");
  assert(visibleOrder.notifications.some(item => item.kind === "customer_paid" && item.deliveryStatus === "delivered"), "Actual tenant-scoped order DTO exposes verified customer delivery");
  console.log("Worker mail delivery smoke passed: forged signatures, authenticated replay, tenant-scoped visibility, immutable payment state.");
  assert(conflictingEmailBodies === 0, "Real Worker never reuses Resend idempotency keys with conflicting bodies");
  assert(unexpectedOutboundCalls === 0, "Native acceptance attempted no unexpected outbound traffic");
  fixture.assertConsumed();
  console.log(`Isolated Resend captured ${emailCalls} calls and ${deliveredEmails.size} distinct accepted messages; provider keys, OTP, capabilities and customer details are not printed.`);
  }
} finally {
  try { await runtime.dispose(); }
  finally {
    if (serve) await Promise.all([repositoryPaths.otpFixtureFile, repositoryPaths.paymentCredentialsFixtureFile, repositoryPaths.paytrFixtureFile].map(path => rm(path, { force: true })));
    await rm(d1Directory, { recursive: true, force: true });
  }
}
