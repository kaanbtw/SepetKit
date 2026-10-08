import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request as rawHttpRequest } from "node:http";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { z } from "zod";
import { startDevelopmentHost } from "./dev.ts";
import { repositoryPaths } from "./repository-paths";

const workerPath = process.argv[2] ?? repositoryPaths.demoWorkerPath;
const stateDirectory = await mkdtemp(join(tmpdir(), "sepet-local-demo-proof-"));
const runtimeSchema = z.object({ kind: z.literal("local-demo"), version: z.literal(1), appOrigin: z.string(), capability: z.string().min(32), autoConfirm: z.literal(true), storeUrl: z.literal("/dev/store"), inboxUrl: z.literal("/dev/inbox") });
const merchantSchema = z.object({ id: z.string().uuid(), siteRevision: z.number().int(), draftRevision: z.number().int(), liveRevision: z.number().int(), status: z.string(), verifiedAt: z.number().nullable() });
const storesSchema = z.object({ merchants: z.array(merchantSchema), onboardingCompletedAt: z.number().nullable() });
const checkoutSchema = z.object({ orderPublicId: z.string(), orderAccessToken: z.string(), statusUrl: z.string(), status: z.string(), amountMinor: z.number(), isTest: z.boolean(), paymentUrl: z.string().nullable(), canRetry: z.boolean() });
type PaymentFrame = Readonly<{ path: string; nonce: string }>;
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
async function frame(paymentUrl: string, capability: string) {
  const response = z.object({ frameUrl: z.string() }).parse(await json("/api/dev/payment-frame", { method: "POST", headers: { "X-Development-Capability": capability }, body: JSON.stringify({ paymentUrl }) }));
  const url = new URL(response.frameUrl);
  assert.equal(url.origin, host.origin);
  assert(/^\/dev\/payment\/[A-Za-z0-9_-]+$/.test(url.pathname));
  const html = await (await request(url.pathname)).text();
  const nonce = /name="nonce"\s+value="([A-Za-z0-9_-]+)"/.exec(html)?.[1];
  assert(nonce, "Simulation presents a protected completion form");
  return { path: url.pathname, nonce };
}
async function settle(paymentFrame: PaymentFrame, outcome: "success" | "failed") {
  return request(paymentFrame.path, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ nonce: paymentFrame.nonce, outcome }) });
}

try {
  const development = runtimeSchema.parse(await json("/api/dev/runtime"));
  assert.equal(development.appOrigin, host.origin);
  const denied = await request("/api/dev/session", { method: "POST", body: "{}" });
  assert.equal(denied.status, 403, "Missing capability cannot issue a session");
  assert.equal(denied.headers.get("Set-Cookie"), null);
  const crossSite = await request("/api/dev/session", { method: "POST", headers: { Origin: "https://remote.example", "X-Development-Capability": development.capability }, body: "{}" });
  assert.equal(crossSite.status, 403, "A valid capability does not override Origin");
  const spoofedHost = Promise.withResolvers<number>();
  const wireRequest = rawHttpRequest(new URL("/api/dev/runtime", host.origin), { headers: { Host: "remote.example" } }, response => {
    response.resume();
    if (response.statusCode === undefined) spoofedHost.reject(new Error("Missing HTTP status"));
    else spoofedHost.resolve(response.statusCode);
  });
  wireRequest.on("error", spoofedHost.reject);
  wireRequest.end();
  assert.equal(await spoofedHost.promise, 403, "Host spoofing cannot obtain local authority");
  assert.equal((await request("/api/dev/runtime", { headers: { Origin: "https://remote.example" } })).status, 403);
  const preflight = await request("/api/dev/session", { method: "OPTIONS", headers: { Origin: "https://remote.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "X-Development-Capability" } });
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), null);
  await signIn(development.capability);
  const account = z.object({ user: z.object({ emailVerified: z.boolean(), name: z.string() }) }).parse(await json("/api/account"));
  assert.equal(account.user.emailVerified, true);
  const stores = storesSchema.parse(await json("/api/merchants"));
  const store = stores.merchants[0];
  assert(store && store.status === "live" && store.verifiedAt !== null && store.liveRevision > 0 && stores.onboardingCompletedAt !== null, "Demo is ready through normal merchant APIs");
  assert.equal((await fetch(new URL(`/api/merchants/${store.id}`, host.origin))).status, 401, "Local mode retains authentication");
  const payment = z.object({ mode: z.string(), checkoutEnabled: z.boolean(), livePaymentsAllowed: z.boolean(), readiness: z.boolean() }).parse(await json(`/api/merchants/${store.id}/payments`));
  assert.deepEqual(payment, { mode: "test", checkoutEnabled: true, livePaymentsAllowed: false, readiness: true });
  assert.equal((await request(`/api/merchants/${store.id}/payments`, { method: "PUT", body: JSON.stringify({ mode: "live", checkoutEnabled: true }) })).status, 409, "Demo cannot enable live payments");
  const details = z.object({ embedCode: z.string() }).parse(await json(`/api/merchants/${store.id}`));
  const token = /data-sepet-token="([0-9a-f]{64})"/.exec(details.embedCode)?.[1];
  assert(token);
  const configurationPath = `/api/embed/read?${new URLSearchParams({ merchantId: store.id, token, pathname: "/dev/store", scriptVersion: "2" })}`;
  assert.equal((await fetch(new URL(configurationPath, host.origin), { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403, "Originless cross-site reads are not upgraded");
  const configurationResponse = await fetch(new URL(configurationPath, host.origin), { headers: { "Sec-Fetch-Site": "same-origin" } });
  assert.equal(configurationResponse.status, 200, "Actual same-origin demo SDK can read its public configuration");
  const configuration = z.object({ siteRevision: z.number(), publicationRevision: z.number(), checkoutEnabled: z.boolean(), live: z.object({ document: z.object({ products: z.array(z.object({ id: z.string(), priceMinor: z.number(), status: z.string().optional() })), bindings: z.array(z.object({ productId: z.string(), target: z.object({ pathname: z.string() }) })) }) }) }).parse(await configurationResponse.json());
  const product = configuration.live.document.products.find(value => value.status !== "inactive" && value.status !== "archived" && configuration.live.document.bindings.some(binding => binding.productId === value.id && binding.target.pathname === "/dev/store"));
  assert(product && configuration.checkoutEnabled, "Published mapped product admits a checkout");
  const checkoutBody = { merchantId: store.id, installationToken: token, siteRevision: configuration.siteRevision, publicationRevision: configuration.publicationRevision, idempotencyKey: crypto.randomUUID(), items: [{ productId: product.id, quantity: 2 }], customer: { name: "Deniz Demo", email: "buyer-dev-smoke@sepetkit.example", phone: "+905550000001", address: "Yerel demo adresi 12" }, consent: true };
  const pending = checkoutSchema.parse(await json("/api/public/checkout", { method: "POST", body: JSON.stringify(checkoutBody) }));
  assert(pending.isTest && pending.status === "pending" && pending.paymentUrl);
  assert.equal(pending.amountMinor, product.priceMinor * 2);
  const oldFrame = await frame(pending.paymentUrl, development.capability);
  assert.equal((await settle({ ...oldFrame, nonce: "invalid" }, "success")).status, 403, "Wrong frame nonce cannot settle payment");
  const unpaid = checkoutSchema.omit({ orderAccessToken: true, statusUrl: true }).parse(await json(pending.statusUrl, { headers: { Authorization: `Bearer ${pending.orderAccessToken}` } }));
  assert.equal(unpaid.status, "pending");
  const renamed = "Yerel Demo Korunan Profil";
  await json("/api/account", { method: "PATCH", body: JSON.stringify({ name: renamed }) });
  assert.equal(z.object({ user: z.object({ name: z.string() }) }).parse(await json("/api/account")).user.name, renamed, "Saved profile is visible before restart");
  const origin = host.origin;
  await host.dispose();
  host = await startDevelopmentHost({ port: Number(new URL(origin).port), stateDirectory, workerPath });
  assert.equal(host.origin, origin);
  const restarted = runtimeSchema.parse(await json("/api/dev/runtime"));
  assert.notEqual(restarted.capability, development.capability);
  assert.equal((await request("/api/dev/session", { method: "POST", headers: { "X-Development-Capability": development.capability }, body: "{}" })).status, 403, "Restart revokes runtime capabilities");
  await signIn(restarted.capability);
  assert.equal(z.object({ user: z.object({ name: z.string() }) }).parse(await json("/api/account")).user.name, renamed, "Bootstrap preserves edited profile");
  const retained = storesSchema.parse(await json("/api/merchants"));
  assert.deepEqual(retained.merchants, stores.merchants, "Restart retains merchant identity and revisions without republishing");
  const restoredFrame = await frame(pending.paymentUrl, restarted.capability);
  assert.equal((await settle(restoredFrame, "success")).status, 200, "Persisted pending provider token settles after restart");
  const paid = checkoutSchema.omit({ orderAccessToken: true, statusUrl: true }).parse(await json(pending.statusUrl, { headers: { Authorization: `Bearer ${pending.orderAccessToken}` } }));
  assert.equal(paid.status, "paid");
  assert.equal(paid.paymentUrl, null);
  const list = z.object({ items: z.array(z.object({ id: z.string(), orderPublicId: z.string(), paymentStatus: z.string() })) }).parse(await json(`/api/merchants/${store.id}/orders`));
  const order = list.items.find(value => value.orderPublicId === pending.orderPublicId);
  assert(order && order.paymentStatus === "paid");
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
    for (const path of ["/api/dev/runtime", "/api/dev/session", "/api/dev/payment-frame"]) {
      const response = await productionWorker.fetch(new URL(path, host.origin).href, { method: path.endsWith("runtime") ? "GET" : "POST", headers: { Origin: host.origin, "Content-Type": "application/json", "X-Development-Capability": restarted.capability }, ...(path.endsWith("runtime") ? {} : { body: "{}" }) });
      assert.equal(response.status, 404, "Production Worker contains no demo authority even with local-shaped flags and URL");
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
  console.log("Local development acceptance passed: genuine demo session, strict host/origin/capability guards, real verified publication, test-only checkout, nonce-protected signed settlement, retained pending token/profile/store on restart, simulated paid receipts, and disabled demo endpoints in the normal Worker.");
} finally {
  await host.dispose();
  await rm(stateDirectory, { recursive: true, force: true });
}
