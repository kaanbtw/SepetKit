import assert from "node:assert/strict";
import { mkdtemp, mkdir, open, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { createServer as createViteServer } from "vite";
import type { ViteDevServer } from "vite";
import { DevelopmentProviders } from "@sepetkit/api/tooling/development-providers";
import { object, text, DEMO_USER_ID, DEMO_EMAIL } from "@sepetkit/api/tooling/development-bootstrap";
import { applyDevelopmentMigrations } from "./development-migrations";
import { repositoryPaths } from "./repository-paths";
import { seedHistoricalPaidOrder } from "./historical-commerce-fixture";

const serve = process.argv.includes("--serve");
const workerPath = process.argv.find((argument, index) => index > 1 && !argument.startsWith("--")) ?? repositoryPaths.demoWorkerPath;
const directory = await mkdtemp(join(tmpdir(), "sepet-team-proof-"));
const fixturePath = join(repositoryPaths.repositoryRoot, ".wrangler/team-browser-proof.json");
const staffEmail = "staff-team-proof@example.com";
const originReady = Promise.withResolvers<void>();
let origin = "", providers: DevelopmentProviders | undefined, runtime: Miniflare | undefined, frontend: ViteDevServer | undefined;
let ownsProof = false;
const removePrivateFilesOnExit = () => {
  if (ownsProof) rmSync(fixturePath, { force: true });
  rmSync(directory, { recursive: true, force: true });
};
process.once("exit", removePrivateFilesOnExit);
let forward: ((path: string, options: { method: string; headers: Record<string, string>; body?: string }) => Promise<Response>) | undefined;
let saveProof: (() => Promise<void>) | undefined;
let mailFailure = false;
const server = createServer(async (incoming, outgoing) => {
  try {
    if (!origin || incoming.headers.host !== new URL(origin).host) { outgoing.writeHead(403).end(); return; }
    const path = incoming.url ?? "/";
    if (frontend && !path.startsWith("/api/") && !path.startsWith("/dev/")) { frontend.middlewares(incoming, outgoing, () => outgoing.writeHead(404).end()); return; }
    if (!forward) { outgoing.writeHead(503).end(); return; }
    const headers = Object.fromEntries(Object.entries(incoming.headers).flatMap(([name, value]) => value === undefined ? [] : [[name, Array.isArray(value) ? value.join(", ") : value]]));
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const method = incoming.method ?? "GET";
    const response = await forward(path, { method, headers, ...(!["GET", "HEAD"].includes(method) ? { body: Buffer.concat(chunks).toString("utf8") } : {}) });
    await saveProof?.();
    outgoing.statusCode = response.status;
    response.headers.forEach((value, name) => { if (name.toLowerCase() !== "set-cookie") outgoing.setHeader(name, value); });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) outgoing.setHeader("Set-Cookie", cookies);
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch { if (!outgoing.headersSent) outgoing.writeHead(500); outgoing.end("Isolated team fixture request failed"); }
});
server.once("error", originReady.reject);
server.listen(serve ? 8796 : 0, "127.0.0.1", () => originReady.resolve());
try { await originReady.promise; }
catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
const address = server.address();
assert(address && typeof address !== "string");
origin = `http://127.0.0.1:${address.port}`;
let ownerCookie = "";
try {
  const secret = randomBytes(48).toString("base64url"), resendKey = `local_dummy_${randomBytes(24).toString("hex")}`;
  runtime = new Miniflare({ ...convertV4MiniflareOptions({
    modules: true, scriptPath: workerPath, compatibilityDate: "2026-09-29", compatibilityFlags: ["nodejs_compat"], port: 0, host: "127.0.0.1", d1Databases: ["DB"],
    bindings: { AUTH_ORIGIN: origin, APP_ENV: "local", LOCAL_TEST_ACCOUNT: "1", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: DEMO_USER_ID, BETTER_AUTH_SECRET: secret, RESEND_API_KEY: resendKey, RESEND_FROM_EMAIL: "team-proof@sepetkit.example", RESEND_FROM_NAME: "SepetKit isolated team proof", PAYMENT_CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString("base64"), PAYMENT_CREDENTIALS_KEY_VERSION: "team-proof" },
    ratelimits: { AUTH_RATE_LIMIT: { namespace_id: "4", simple: { limit: 300, period: 60 } }, EMBED_RATE_LIMIT: { namespace_id: "1", simple: { limit: 300, period: 60 } }, CHECKOUT_RATE_LIMIT: { namespace_id: "2", simple: { limit: 300, period: 60 } }, ORDER_STATUS_RATE_LIMIT: { namespace_id: "3", simple: { limit: 300, period: 60 } } },
    outboundService: async request => { assert(providers); return mailFailure ? new Response("Simulated provider unavailable", { status: 503 }) : providers.handle(request); },
  }), resourcePersistencePath: directory });
  const db = await runtime.getD1Database("DB");
  await applyDevelopmentMigrations(db, repositoryPaths.migrationsRoot);
  providers = new DevelopmentProviders(db, origin, { merchantId: "999999", merchantKey: "local_dummy_team_key", merchantSalt: "local_dummy_team_salt" }, resendKey);
  await providers.initialize();
  const worker = await runtime.getWorker();
  forward = async (path, options) => {
    const response = await worker.fetch(new URL(path, origin).href, options);
    const headers = new Headers();
    response.headers.forEach((value, key) => { if (key.toLowerCase() !== "set-cookie") headers.append(key, value); });
    for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
    const body = await response.arrayBuffer();
    return new Response(response.status === 204 || response.status === 304 ? null : body, { status: response.status, headers });
  };
  const request = async (cookie: string, path: string, method = "GET", body?: unknown) => fetch(new URL(path, origin), { method, headers: { Origin: origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(25_000) });
  async function json(cookie: string, path: string, method = "GET", body?: unknown, status = 200) {
    const response = await request(cookie, path, method, body);
    assert.equal(response.status, status, `${method} ${path}`);
    return object(await response.json());
  }
  async function otp(email: string, name?: string): Promise<string> {
    await json("", "/api/account/otp/request", "POST", { email });
    assert(providers);
    const code = (await providers.inbox(email)).map(message => /^SepetKit doğrulama kodunuz: (\d{6})\n/u.exec(message.text)?.[1]).find(Boolean);
    assert(code, "Isolated provider captured the actual OTP");
    const response = await request("", "/api/account/otp/verify", "POST", { email, otp: code, ...(name ? { name } : {}) });
    assert.equal(response.status, 200, "Normal OTP and name flow issues signed session");
    const cookie = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    assert(cookie.includes("better-auth.session_token="));
    return cookie;
  }
  const now = Date.now();
  await db.prepare("INSERT INTO user(id,name,email,email_verified,created_at,updated_at,onboarding_completed_at) VALUES(?,?,?,1,?,?,?)").bind(DEMO_USER_ID, "Team proof owner", DEMO_EMAIL, now, now, now).run();
  ownerCookie = await otp(DEMO_EMAIL);
  const created = await json(ownerCookie, "/api/merchants", "POST", { name: "Ekip kanıt mağazası", websiteUrl: "https://team-proof.example.com/", currency: "TRY" }, 201);
  const merchantId = text(object(created.merchant).id), base = `/api/merchants/${merchantId}`;
  const productId = crypto.randomUUID();
  await db.prepare("INSERT INTO catalog_product(merchant_id,channel,id,name,price_minor,status,created_at,updated_at) VALUES(?,'draft',?,'Proof product',12500,'active',?,?),(?,'live',?,'Proof product',12500,'active',?,?)").bind(merchantId, productId, now, now, merchantId, productId, now, now).run();
  await db.prepare("UPDATE merchant SET verified_at=?,status='live',live_revision=1 WHERE id=?").bind(now, merchantId).run();
  const order = await seedHistoricalPaidOrder(db, { merchantId, productId, quantity: 1, customerEmail: "buyer-team-proof@example.com", origin });
  if (serve) {
    await mkdir(join(repositoryPaths.repositoryRoot, ".wrangler"), { recursive: true });
    const file = await open(fixturePath, "wx", 0o600);
    ownsProof = true;
    await file.close();
    let proofWrite = Promise.resolve();
    saveProof = () => {
      proofWrite = proofWrite.then(async () => {
        assert(providers);
        const [ownerInbox, staffInbox] = await Promise.all([providers.inbox(DEMO_EMAIL), providers.inbox(staffEmail)]);
        const file = await open(fixturePath, "r+", 0o600);
        try { await file.truncate(0); await file.writeFile(JSON.stringify({ origin, merchantId, ownerEmail: DEMO_EMAIL, staffEmail, staffName: "Team proof staff", ownerCookie, ownerInbox, staffInbox }, null, 2)); }
        finally { await file.close(); }
      });
      return proofWrite;
    };
    frontend = await createViteServer({ root: repositoryPaths.webRoot, configFile: repositoryPaths.webConfigFile, server: { middlewareMode: true, hmr: { server }, fs: { allow: [repositoryPaths.webRoot, repositoryPaths.contractsRoot, repositoryPaths.nodeModulesRoot] } } });
    await saveProof();
    console.info(`Team browser fixture ready at ${origin}; private data: .wrangler/team-browser-proof.json. Separate owner/staff browser contexts; owner Ekip -> invite staffEmail; staff generic /login -> OTP/name from private fixture -> explicit inbox accept; owner remove -> staff refresh. Ctrl-C cleans isolated state.`);
    await new Promise<void>(resolve => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
  } else {
    const invitation = object((await json(ownerCookie, `${base}/team/invitations`, "POST", { email: ` ${staffEmail.toUpperCase()} ` }, 201)).invitation);
    const id = text(invitation.id), accept = `/api/account/invitations/${id}/accept`;
    assert.equal(invitation.email, staffEmail);
    assert.equal(object(invitation.delivery).kind, "sent");
    const notification = (await providers.inbox(staffEmail)).find(message => message.subject.includes("ekibi"));
    assert(notification);
    assert.deepEqual([...notification.html.matchAll(/href="([^"]+)"/g)].map(match => match[1]), [`${origin}/login`]);
    assert(!notification.text.includes(id), "Mail is a notification, not a bearer invitation URL");
    await json(ownerCookie, `${base}/team/invitations`, "POST", { email: staffEmail }, 409);
    await json(ownerCookie, `${base}/team/invitations/${id}/resend`, "POST", {}, 429);
    await json(ownerCookie, accept, "POST", {}, 409);
    const staffCookie = await otp(staffEmail, "Team proof staff");
    const pending = await json(staffCookie, "/api/workspace");
    assert.deepEqual(object(pending.stores).merchants, []);
    assert.equal(object(pending.stores).onboardingCompletedAt, null);
    assert.equal(pending.initial, null);
    assert(Array.isArray(pending.invitations) && pending.invitations.length === 1);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM merchant_staff_access").first<{ n: number }>())?.n, 0);
    const accepted = await json(staffCookie, accept, "POST", {});
    assert.deepEqual(accepted, { merchantId, role: "staff" });
    const workspace = await json(staffCookie, `/api/workspace?merchant=${merchantId}`);
    assert.equal(object(workspace.initial).role, "staff");
    assert(!("payments" in object(workspace.initial)));
    assert.equal(object(workspace.stores).onboardingCompletedAt, null);
    for (const forbidden of ["credentialVersion", "merchantKey", "merchantSalt", "embedCode", "ciphertext"]) assert(!JSON.stringify(workspace).includes(forbidden));
    await json(staffCookie, `${base}/products`);
    const product = await json(staffCookie, `${base}/products`, "POST", { expectedDraftRevision: 1, product: { name: "Staff draft", priceMinor: 1900 } }, 201);
    const staffProductId = text(object(product.item).id);
    await json(staffCookie, `${base}/products/${staffProductId}`, "PATCH", { expectedDraftRevision: 2, product: { name: "Staff edited draft" } });
    await json(staffCookie, `${base}/products/${staffProductId}`, "DELETE", { expectedDraftRevision: 3 });
    await json(staffCookie, `${base}/orders`);
    await json(staffCookie, `${base}/overview`);
    await json(staffCookie, `${base}/overview/sales`);
    await json(staffCookie, `${base}/activities`);
    const detail = await json(staffCookie, `${base}/orders/${order.id}`);
    assert.equal(object(detail.customer).email, "buyer-team-proof@example.com");
    await json(staffCookie, `${base}/orders/${order.id}/fulfill`, "POST", {});
    const audit = await db.prepare("SELECT actor_user_id AS actor FROM commerce_audit WHERE action='order_fulfilled'").first<{ actor: string }>();
    assert(audit && audit.actor !== DEMO_USER_ID);
    for (const [suffix, method, body] of [["/team", "GET", undefined], ["/team/invitations", "POST", { email: "unauthorized@example.com" }], ["", "GET", undefined], ["", "PATCH", { name: "Spoof" }], ["/editor-session", "POST", {}], ["/editor/save", "POST", {}], ["/mapping", "POST", {}], ["/verify", "POST", {}], ["/publish", "POST", {}], ["/preview", "POST", {}], ["/publications", "GET", undefined], ["/onboarding/finish", "POST", {}]] satisfies [string, string, unknown][]) assert.equal((await request(staffCookie, `${base}${suffix}`, method, body)).status, 403, `Staff denied ${suffix}`);
    assert.equal((await request(staffCookie, `${base}/payments`)).status, 404, "Staff cannot read owner payment configuration");
    assert.equal((await request(staffCookie, `${base}/payments`, "PUT", {})).status, 503, "Existing global payment kill switch is unchanged");
    const staff = await db.prepare("SELECT id,onboarding_completed_at AS onboarding FROM user WHERE email=?").bind(staffEmail).first<{ id: string; onboarding: number | null }>();
    assert(staff && staff.onboarding === null);
    assert.equal((await request(ownerCookie, `${base}/team/members/${DEMO_USER_ID}`, "DELETE")).status, 409);
    assert.equal((await request(ownerCookie, `${base}/team/members/${staff.id}`, "DELETE")).status, 204);
    for (const suffix of ["/products", "/orders", `/orders/${order.id}`, "/overview", "/activities"]) assert.equal((await request(staffCookie, `${base}${suffix}`)).status, suffix === "/products" || suffix === "/activities" ? 403 : 404, `Removal revokes ${suffix}`);
    assert.equal((await request(staffCookie, `${base}/products`, "POST", { expectedDraftRevision: 4, product: { name: "Denied", priceMinor: 1 } })).status, 403);
    assert.equal((await request(staffCookie, `${base}/orders/${order.id}/fulfill`, "POST", {})).status, 404);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM commerce_audit WHERE action='order_fulfilled'").first<{ n: number }>())?.n, 1);
    await json(staffCookie, accept, "POST", {}, 409);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM merchant_staff_access").first<{ n: number }>())?.n, 0);
    const fresh = object((await json(ownerCookie, `${base}/team/invitations`, "POST", { email: staffEmail }, 201)).invitation);
    assert.notEqual(fresh.id, id);
    assert.equal((await request(staffCookie, `/api/account/invitations/${text(fresh.id)}/decline`, "POST", {})).status, 204);
    await json(staffCookie, `/api/account/invitations/${text(fresh.id)}/accept`, "POST", {}, 409);
    mailFailure = true;
    const failed = object((await json(ownerCookie, `${base}/team/invitations`, "POST", { email: "delivery-failure@example.com" }, 201)).invitation);
    assert.equal(object(failed.delivery).kind, "failed");
    mailFailure = false;
    await db.prepare("UPDATE merchant_staff_invitation SET delivery_attempted_at=? WHERE id=?").bind(Date.now() - 61_000, text(failed.id)).run();
    const resent = await Promise.all([request(ownerCookie, `${base}/team/invitations/${text(failed.id)}/resend`, "POST", {}), request(ownerCookie, `${base}/team/invitations/${text(failed.id)}/resend`, "POST", {})]);
    assert.deepEqual(resent.map(response => response.status).sort(), [200, 429]);
    const cancelled = object((await json(ownerCookie, `${base}/team/invitations`, "POST", { email: staffEmail }, 201)).invitation);
    assert.equal((await request(ownerCookie, `${base}/team/invitations/${text(cancelled.id)}`, "DELETE")).status, 204);
    assert.equal((await request(ownerCookie, `${base}/team/invitations/${text(cancelled.id)}`, "DELETE")).status, 204);
    await json(staffCookie, `/api/account/invitations/${text(cancelled.id)}/accept`, "POST", {}, 409);
    const expired = object((await json(ownerCookie, `${base}/team/invitations`, "POST", { email: staffEmail }, 201)).invitation);
    await db.prepare("UPDATE merchant_staff_invitation SET created_at=1,expires_at=2 WHERE id=?").bind(text(expired.id)).run();
    await json(staffCookie, `/api/account/invitations/${text(expired.id)}/accept`, "POST", {}, 409);
    await json(ownerCookie, `${base}/team/invitations/${text(expired.id)}/resend`, "POST", {}, 409);
    const replacement = object((await json(ownerCookie, `${base}/team/invitations`, "POST", { email: staffEmail }, 201)).invitation);
    assert.notEqual(replacement.id, expired.id);
    console.info("PASS native team acceptance: OTP/name, identity inbox, explicit consent, operational drafts/orders, owner-only routes, delivery/cooldown/resend, terminal invitations and same-session revocation.");
  }
} finally {
  saveProof = undefined;
  try {
    await frontend?.close();
    const closing = Promise.withResolvers<void>();
    server.close(error => error ? closing.reject(error) : closing.resolve());
    server.closeAllConnections();
    await closing.promise;
  } finally {
    try { await runtime?.dispose(); }
    finally {
      if (ownsProof) await rm(fixturePath, { force: true });
      await rm(directory, { recursive: true, force: true });
      process.removeListener("exit", removePrivateFilesOnExit);
    }
  }
}
