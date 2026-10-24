import { convertV4MiniflareOptions, Miniflare, Request as NativeRequest } from "miniflare";
import { mkdir, open, readFile, rename, rm, stat, unlink } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { once } from "node:events";
import { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { bootstrapDevelopment, DEMO_EMAIL, DEMO_USER_ID, issueDevelopmentSession, object, text } from "@sepetkit/api/tooling/development-bootstrap";
import { applyDevelopmentMigrations } from "./development-migrations";
import { DevelopmentProviders } from "@sepetkit/api/tooling/development-providers";
import { signToken } from "@sepetkit/api/tooling/token";
import { escapeHtml } from "@sepetkit/api/tooling/mailer";
import { createServer as createViteServer } from "vite";
import type { ViteDevServer } from "vite";
import { repositoryPaths } from "./repository-paths";
import { SADE_SOURCE_URL } from "@sepetkit/api/tooling/sade-store";
import { paymentInitiationBoundary } from "@sepetkit/api/tooling/payment-policy";
import { printDevelopmentBanner, startDevelopmentSpinner } from "./dev-banner";

const EMBED_ASSET_PATHS = new Set(["/embed.js", "/cart-appearance.js", "/cart-view.js"]);
const LOCAL_EMBED_MARKER = "<!-- SEPET_LOCAL_EMBED -->";

export interface DevelopmentHostOptions { port?: number; stateDirectory?: string; workerPath?: string; frontend?: boolean }
export interface DevelopmentHost { origin: string; storeUrl: string; inboxUrl: string; dispose(): Promise<void> }
interface LocalKeys { appOrigin: string; authSecret: string; encryptionKey: string; resendKey: string; merchantId: string; merchantKey: string; merchantSalt: string }
interface PaymentFrame { providerToken: string; nonce: string; expiresAt: number }
interface BoundaryResponse {
  body: AsyncIterable<Uint8Array> | null;
  status: number;
  statusText: string;
  headers: { forEach(callback: (value: string, key: string) => void): void; get(name: string): string | null; getSetCookie(): string[] };
}

async function loadLocalKeys(directory: string, origin: string): Promise<LocalKeys> {
  const path = join(directory, "keys.json");
  let source: string;
  try { source = await readFile(path, "utf8"); }
  catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    const keys: LocalKeys = { appOrigin: origin, authSecret: randomBytes(48).toString("base64url"), encryptionKey: randomBytes(32).toString("base64"), resendKey: `local_dummy_${randomBytes(24).toString("hex")}`, merchantId: "999999", merchantKey: `local_dummy_${randomBytes(24).toString("hex")}`, merchantSalt: `local_dummy_${randomBytes(24).toString("hex")}` };
    const temporaryPath = join(directory, "keys.pending");
    await rm(temporaryPath, { force: true });
    const file = await open(temporaryPath, "wx", 0o600);
    try {
      try { await file.writeFile(JSON.stringify(keys)); await file.sync(); }
      finally { await file.close(); }
      await rename(temporaryPath, path);
    } finally { await rm(temporaryPath, { force: true }); }
    return keys;
  }
  const value = object(JSON.parse(source));
  const keys: LocalKeys = { appOrigin: text(value.appOrigin), authSecret: text(value.authSecret), encryptionKey: text(value.encryptionKey), resendKey: text(value.resendKey), merchantId: text(value.merchantId), merchantKey: text(value.merchantKey), merchantSalt: text(value.merchantSalt) };
  if (keys.appOrigin !== origin) throw new Error(`Local demo state belongs to ${keys.appOrigin}; restart on the same port or use an explicitly separate state directory`);
  if (!/^[A-Za-z0-9_-]{64}$/.test(keys.authSecret) || !/^[A-Za-z0-9+/]{43}=$/.test(keys.encryptionKey) || keys.merchantId !== "999999" || ![keys.resendKey, keys.merchantKey, keys.merchantSalt].every(key => /^local_dummy_[0-9a-f]{48}$/.test(key))) throw new Error("Invalid local-only key state; existing data was not reset");
  return keys;
}

function safeResponse(response: BoundaryResponse, preserveCors = false): Response {
  const headers = new Headers();
  response.headers.forEach((value, key) => { if (key.toLowerCase() !== "set-cookie") headers.append(key, value); });
  if (!preserveCors) for (const name of [...headers.keys()]) if (name.toLowerCase().startsWith("access-control-")) headers.delete(name);
  headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", preserveCors ? "no-referrer" : response.headers.get("Referrer-Policy") ?? "no-referrer");
  if (!preserveCors) headers.set("Cross-Origin-Resource-Policy", "same-origin");
  const cookies = response.headers.getSetCookie();
  headers.delete("Set-Cookie");
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  let body: ReadableStream<Uint8Array> | null = null;
  if (response.body instanceof ReadableStream) body = response.body;
  else if (response.body) {
    const iterator = response.body[Symbol.asyncIterator]();
    body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel() { await iterator.return?.(); },
    });
  }
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}
function sameSecret(actual: string | null, expected: string): boolean {
  if (actual === null) return false;
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}
function developmentOrigin(request: NativeRequest): string {
  const host = request.headers.get("X-Forwarded-Host");
  const protocol = request.headers.get("X-Forwarded-Proto") ?? "https";
  const source = host ? `${protocol}://${host}` :
    request.headers.get("Origin") ?? request.headers.get("Referer") ?? request.url;
  const url = new URL(source);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new TypeError("Invalid development origin");
  return url.origin;
}
function html(body: string): Response {
  return new Response(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SepetKit yerel demo</title><style>body{margin:0;padding:2rem;font:16px system-ui;background:#f2f0ea;color:#17221c}main{max-width:900px;margin:auto}article{padding:1rem 0;border-top:1px solid #ccc}pre{white-space:pre-wrap;overflow-wrap:anywhere}button,a{margin-right:1rem}button{padding:.7rem 1rem}small{display:block;color:#576057}</style></head><body><main>${body}</main></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "same-origin", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'" } });
}

export async function startDevelopmentHost(options: DevelopmentHostOptions = {}): Promise<DevelopmentHost> {
  const port = options.port ?? Number(process.env.LOCAL_DEMO_PORT ?? "8787");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("LOCAL_DEMO_PORT must be a valid local TCP port");
  let serveRequest: (request: NativeRequest) => Promise<Response> = async () => safeResponse(new Response("Local demo is starting", { status: 503 }));
  let frontend: ViteDevServer | undefined;
  let landingFrontend: ViteDevServer | undefined;
  const server = createServer(async (incoming, outgoing) => {
    const pathname = new URL(incoming.url ?? "/", "http://127.0.0.1").pathname;
    if ((incoming.method === "GET" || incoming.method === "HEAD") &&
      incoming.headers.host === localAliasHost &&
      incoming.headers["x-forwarded-host"] === undefined &&
      (incoming.headers["sec-fetch-dest"] === "document" || incoming.headers.accept?.includes("text/html"))) {
      outgoing.writeHead(302, { Location: `${origin}${incoming.url ?? "/"}`, "Cache-Control": "no-store" }).end();
      return;
    }
    if (landingFrontend && (pathname === "/landing" || pathname.startsWith("/landing/"))) {
      if (pathname === "/landing") incoming.url = `/landing/${incoming.url?.slice("/landing".length) ?? ""}`;
      landingFrontend.middlewares(incoming, outgoing, () => outgoing.writeHead(404).end("Not found"));
      return;
    }
    if (frontend && pathname !== "/api" && !pathname.startsWith("/api/") && pathname !== "/dev" && !pathname.startsWith("/dev/") && !EMBED_ASSET_PATHS.has(pathname)) {
      frontend.middlewares(incoming, outgoing, () => outgoing.writeHead(404).end("Not found"));
      return;
    }
    const controller = new AbortController();
    incoming.on("aborted", () => controller.abort());
    outgoing.on("close", () => { if (!outgoing.writableEnded) controller.abort(); });
    try {
      const headers = Object.fromEntries(Object.entries(incoming.headers).flatMap(([key, value]) => value === undefined ? [] : [[key, Array.isArray(value) ? value.join(", ") : value]]));
      const method = incoming.method ?? "GET";
      const request = new NativeRequest(new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? ""}`).href, { method, headers, ...(!["GET", "HEAD"].includes(method) ? { body: Readable.toWeb(incoming), duplex: "half" } : {}), signal: controller.signal });
      const response = await serveRequest(request);
      outgoing.statusCode = response.status;
      response.headers.forEach((value, key) => { if (key.toLowerCase() !== "set-cookie") outgoing.setHeader(key, value); });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) outgoing.setHeader("Set-Cookie", cookies);
      if (response.body && method !== "HEAD") for await (const chunk of response.body) {
        if (controller.signal.aborted) break;
        if (!outgoing.write(chunk)) await once(outgoing, "drain", { signal: controller.signal });
      }
      outgoing.end();
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(500, { "Cache-Control": "no-store" }).end("Local demo transport failed");
      else outgoing.destroy();
    }
  });
  const listening = Promise.withResolvers<void>();
  server.once("error", listening.reject);
  server.listen(port, "127.0.0.1", () => { server.off("error", listening.reject); listening.resolve(); });
  await listening.promise;
  const address = server.address();
  if (!address || typeof address === "string") { server.close(); throw new Error("Local demo did not bind a TCP listener"); }
  const origin = `http://127.0.0.1:${address.port}`;
  const localAliasHost = `localhost:${address.port}`;
  const stateDirectory = resolve(options.stateDirectory ?? repositoryPaths.demoStateDirectory);
  const lockPath = join(stateDirectory, "host.lock");
  let ownsLock = false;
  let runtime: Miniflare | undefined;
  let timer: NodeJS.Timeout | undefined;
  let scheduled: Promise<void> | undefined;
  let disposal: Promise<void> | undefined;
  const dispose = (): Promise<void> => {
    disposal ??= (async () => {
      serveRequest = async () => safeResponse(new Response("Local demo has stopped", { status: 503 }));
      clearInterval(timer);
      try {
        await Promise.all([frontend?.close(), landingFrontend?.close()]);
        const closing = Promise.withResolvers<void>();
        server.close(error => error ? closing.reject(error) : closing.resolve());
        server.closeAllConnections();
        await closing.promise;
        await scheduled?.catch(() => {});
      }
      finally {
        try { await runtime?.dispose(); }
        finally { if (ownsLock) { ownsLock = false; await unlink(lockPath); } }
      }
    })();
    return disposal;
  };
  try {
    if (options.frontend) {
      frontend = await createViteServer({
        root: repositoryPaths.webRoot,
        configFile: repositoryPaths.webConfigFile,
        logLevel: "warn",
        server: {
          middlewareMode: true,
          hmr: { server },
          allowedHosts: true,
          fs: {
            allow: [repositoryPaths.webRoot, repositoryPaths.contractsRoot, repositoryPaths.nodeModulesRoot],
            deny: [
              ".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**",
              "**/.dev.vars", "**/.dev.vars.*", "**/.wrangler/**", "**/.alchemy/**",
              "**/apps/api/**", "**/packages/integration/**", "**/@sepetkit/api/**", "**/@sepetkit/integration/**",
            ],
          },
        },
      });
      landingFrontend = await createViteServer({
        root: repositoryPaths.landingRoot,
        configFile: repositoryPaths.landingConfigFile,
        logLevel: "warn",
        server: {
          middlewareMode: true,
          hmr: { server, path: "__hmr" },
          allowedHosts: true,
          fs: {
            allow: [repositoryPaths.landingRoot, repositoryPaths.nodeModulesRoot],
            deny: [
              ".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**",
              "**/.dev.vars", "**/.dev.vars.*", "**/.wrangler/**", "**/.alchemy/**",
              "**/apps/api/**", "**/packages/integration/**", "**/@sepetkit/api/**", "**/@sepetkit/integration/**",
            ],
          },
        },
      });
    }
    await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
    try {
      const existing = Number((await readFile(lockPath, "utf8")).trim());
      if (!Number.isInteger(existing) || existing < 1) throw new Error("Invalid local demo state lock");
      let active = true;
      try { process.kill(existing, 0); }
      catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ESRCH") active = false;
        else throw error;
      }
      if (active) throw new Error("Local demo state is already owned by another host");
      await unlink(lockPath);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    }
    const lock = await open(lockPath, "wx", 0o600);
    ownsLock = true;
    try { await lock.writeFile(String(process.pid)); } finally { await lock.close(); }
    const keys = await loadLocalKeys(stateDirectory, origin);
    const capability = randomBytes(32).toString("base64url");
    let providers: DevelopmentProviders | undefined;
    runtime = new Miniflare({ ...convertV4MiniflareOptions({
      modules: true, scriptPath: resolve(options.workerPath ?? repositoryPaths.demoWorkerPath), compatibilityDate: "2026-09-29", compatibilityFlags: ["nodejs_compat"], port: 0, host: "127.0.0.1",
      assets: { directory: repositoryPaths.assetsRoot, binding: "ASSETS", run_worker_first: true, routerConfig: { has_user_worker: true }, assetConfig: { not_found_handling: "single-page-application" } },
      d1Databases: ["DB"],
      bindings: { AUTH_ORIGIN: origin, APP_ENV: "local", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: DEMO_USER_ID, LOCAL_TEST_ACCOUNT: "1", BETTER_AUTH_SECRET: keys.authSecret, RESEND_API_KEY: keys.resendKey, RESEND_FROM_EMAIL: "demo@sepetkit.example", RESEND_FROM_NAME: "SepetKit Local Demo", PAYMENT_CREDENTIALS_ENCRYPTION_KEY: keys.encryptionKey, PAYMENT_CREDENTIALS_KEY_VERSION: "local-demo-1", PAYMENT_CREDENTIALS_PREVIOUS_KEYS: "{}" },
      ratelimits: { EMBED_RATE_LIMIT: { namespace_id: "1", simple: { limit: 300, period: 60 } }, CHECKOUT_RATE_LIMIT: { namespace_id: "2", simple: { limit: 10, period: 60 } }, ORDER_STATUS_RATE_LIMIT: { namespace_id: "3", simple: { limit: 60, period: 60 } }, AUTH_RATE_LIMIT: { namespace_id: "4", simple: { limit: 50, period: 60 } } },
      outboundService: async request => {
        if (!providers) throw new Error("Local provider boundary is not initialized");
        return providers.handle(request);
      },
    }), resourcePersistencePath: join(stateDirectory, "resources") });
    const workerRuntime = runtime;
    const db = await workerRuntime.getD1Database("DB");
    await applyDevelopmentMigrations(db, repositoryPaths.migrationsRoot);
    providers = new DevelopmentProviders(db, origin, { merchantId: keys.merchantId, merchantKey: keys.merchantKey, merchantSalt: keys.merchantSalt }, keys.resendKey);
    const localProviders = providers;
    await localProviders.initialize();
    const worker = await workerRuntime.getWorker();
    const merchantId = await bootstrapDevelopment({ db, runtime: worker, origin, secret: keys.authSecret });
    const storeTemplate = await readFile(new URL(import.meta.resolve("@sepetkit/api/tooling/sade-store.html")), "utf8");
    const storePolicy = `default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline' ${new URL("styles.css", SADE_SOURCE_URL).href} https://fonts.googleapis.com; img-src 'self' ${new URL("images/", SADE_SOURCE_URL).href} data:; font-src 'self' https://fonts.gstatic.com; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'`;
    const maintenance = (): Promise<void> => {
      scheduled ??= (async () => {
        const result = await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: new Date() });
        if (result.outcome !== "ok") throw new Error("Local scheduled maintenance did not complete");
      })().finally(() => { scheduled = undefined; });
      return scheduled;
    };
    await maintenance();
    timer = setInterval(() => { void maintenance().catch(() => console.error("Local demo scheduled maintenance failed")); }, 5_000);
    const frames = new Map<string, PaymentFrame>();
    const runtimeContract = Object.freeze({ kind: "local-demo", version: 1, appOrigin: origin, capability, demoEmail: DEMO_EMAIL, storeUrl: "/dev/store", inboxUrl: "/dev/inbox", autoConfirm: true });
    serveRequest = async request => {
      try {
        const url = new URL(request.url);
        const publicOrigin = developmentOrigin(request);
        if (url.username || url.password) return safeResponse(new Response("Invalid local authority", { status: 403 }));
        const unavailable = paymentInitiationBoundary(request);
        if (unavailable) return safeResponse(unavailable);
        if (frontend && EMBED_ASSET_PATHS.has(url.pathname) && (request.method === "GET" || request.method === "HEAD")) {
          const assetPath = join(repositoryPaths.assetsRoot, url.pathname.slice(1));
          if (request.method === "HEAD") await stat(assetPath);
          return safeResponse(new Response(request.method === "HEAD" ? null : await readFile(assetPath), {
            headers: { "Content-Type": "text/javascript; charset=utf-8", "Access-Control-Allow-Origin": "*" },
          }), true);
        }
        const developmentRoute = url.pathname.startsWith("/api/dev/") || url.pathname === "/dev" || url.pathname.startsWith("/dev/");
        if (developmentRoute) {
          const incomingOrigin = request.headers.get("Origin");
          const site = request.headers.get("Sec-Fetch-Site");
          const referer = request.headers.get("Referer");
          if (incomingOrigin !== null && incomingOrigin !== publicOrigin || site !== null && !["same-origin", "none"].includes(site) || referer !== null && new URL(referer).origin !== publicOrigin) return safeResponse(new Response("Cross-site development request denied", { status: 403 }));
          if (url.pathname !== "/dev/store" && url.search) return safeResponse(new Response("Development queries are not accepted", { status: 400 }));
          if (url.pathname.startsWith("/api/dev/") && request.method === "POST") {
            if (incomingOrigin !== publicOrigin || !sameSecret(request.headers.get("X-Development-Capability"), capability) || request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return safeResponse(new Response("Development mutation denied", { status: 403 }));
            const content = await request.text();
            if (content.length > 4096) return safeResponse(new Response("Development input too large", { status: 413 }));
            const body = object(JSON.parse(content));
            if (url.pathname === "/api/dev/demo-code") {
              if (Object.keys(body).length) return safeResponse(new Response("Demo code does not accept identity input", { status: 400 }));
              const otp = await localProviders.activeDemoOtp();
              return safeResponse(otp === null ? new Response("No active demo code", { status: 404 }) : Response.json({ otp }));
            }
            if (url.pathname === "/api/dev/session") {
              if (Object.keys(body).length) return safeResponse(new Response("Session does not accept identity input", { status: 400 }));
              const headers = new Headers(Object.fromEntries(request.headers));
              headers.set("Origin", origin);
              headers.delete("Referer");
              const response = await issueDevelopmentSession(db, origin, keys.authSecret, headers);
              if (!response.ok) return safeResponse(response);
              const cookie = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
              const session = await worker.fetch(new URL("/api/auth/get-session", origin).href, { headers: { Cookie: cookie, Origin: origin } });
              if (!session.ok || object(object(await session.json()).user).id !== DEMO_USER_ID) throw new Error("Worker could not authenticate demo session");
              return safeResponse(response);
            }
            if (url.pathname === "/api/dev/payment-frame") {
              if (Object.keys(body).length !== 1 || typeof body.paymentUrl !== "string") return safeResponse(new Response("Invalid payment frame request", { status: 400 }));
              const paymentUrl = new URL(body.paymentUrl);
              const match = /^\/odeme\/guvenli\/([A-Za-z0-9_-]{16,128})$/.exec(paymentUrl.pathname);
              if (paymentUrl.origin !== "https://www.paytr.com" || paymentUrl.username || paymentUrl.password || paymentUrl.search || paymentUrl.hash || !match || paymentUrl.href !== body.paymentUrl) return safeResponse(new Response("Untrusted payment URL", { status: 400 }));
              if (!await localProviders.activePayment(match[1])) return safeResponse(new Response("Unknown or stale local payment", { status: 404 }));
              for (const [id, frame] of frames) if (frame.expiresAt <= Date.now()) frames.delete(id);
              const id = randomBytes(32).toString("base64url");
              frames.set(id, { providerToken: match[1], nonce: randomBytes(32).toString("base64url"), expiresAt: Date.now() + 30 * 60_000 });
              return safeResponse(Response.json({ frameUrl: `${publicOrigin}/dev/payment/${id}` }));
            }
            return safeResponse(new Response("Not found", { status: 404 }));
          }
          if (url.pathname === "/api/dev/runtime" && request.method === "GET") return safeResponse(Response.json({ ...runtimeContract, appOrigin: publicOrigin }));
          const frameMatch = /^\/dev\/payment\/([A-Za-z0-9_-]{16,128})$/.exec(url.pathname);
          if (frameMatch) {
            const frame = frames.get(frameMatch[1]);
            if (!frame || frame.expiresAt <= Date.now()) return safeResponse(new Response("Unknown or expired local payment frame", { status: 404 }));
            const payment = await localProviders.activePayment(frame.providerToken);
            if (!payment) return safeResponse(new Response("Local payment is no longer pending", { status: 409 }));
            if (request.method === "GET") return safeResponse(html(`<h1>Simulated test payment</h1><p>Yalnızca yerel demo. Kart bilgisi alınmaz; PayTR ile bağlantı kurulmaz.</p><form method="post" action="${url.pathname}"><input type="hidden" name="nonce" value="${frame.nonce}"><button name="outcome" value="success">Ödemeyi başarılı tamamla</button><button name="outcome" value="failed">Ödemeyi reddet</button></form>`));
            if (request.method !== "POST" || incomingOrigin !== publicOrigin || request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") return safeResponse(new Response("Local payment mutation denied", { status: 403 }));
            const encoded = await request.text();
            if (encoded.length > 2048) return safeResponse(new Response("Invalid payment form", { status: 400 }));
            const form = new URLSearchParams(encoded);
            const outcome = form.get("outcome");
            if ([...form.keys()].sort().join(",") !== "nonce,outcome" || !sameSecret(form.get("nonce"), frame.nonce) || outcome !== "success" && outcome !== "failed") return safeResponse(new Response("Invalid payment form", { status: 403 }));
            const callback = await worker.fetch(new URL("/api/payments/paytr/callback", origin).href, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: (await localProviders.callback(payment, outcome)).toString() });
            if (callback.status !== 200 || await callback.text() !== "OK") throw new Error("Normal Worker rejected simulated signed callback");
            frames.delete(frameMatch[1]);
            await maintenance();
            const returnUrl = new URL(text(new URLSearchParams(payment.form).get("merchant_ok_url")));
            return safeResponse(html(`<h1>${outcome === "success" ? "Test ödeme tamamlandı" : "Test ödeme reddedildi"}</h1><p>Sonuç normal imzalı ödeme bildirimi üzerinden kaydedildi. Üstteki ödeme sayfası sonucu sunucudan doğrulamaya devam eder.</p><a target="_top" href="${escapeHtml(returnUrl.href)}">Sipariş sonucunu aç</a>`));
          }
          if (url.pathname === "/dev/store" && request.method === "GET") {
            const store = await db.prepare("SELECT id,name,site_origin AS siteOrigin,site_revision AS siteRevision,live_revision AS liveRevision FROM merchant WHERE id=?").bind(merchantId).first<{ id: string; name: string; siteOrigin: string; siteRevision: number; liveRevision: number }>();
            if (!store) return safeResponse(new Response("Demo merchant was removed", { status: 404 }));
            const token = await signToken(`sepet-embed-v1:${store.id}:${store.siteOrigin}`, keys.authSecret);
            const embed = `<script src="/embed.js?v=2" data-sepet-merchant="${escapeHtml(store.id)}" data-sepet-token="${escapeHtml(token)}" defer></script>`;
            const body = storeTemplate.replace(LOCAL_EMBED_MARKER, `<small class="wrap" style="display:block;padding-block:12px">Yerel site revizyonu ${store.siteRevision}, yayın ${store.liveRevision}</small>${embed}`);
            return safeResponse(new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "same-origin", "Content-Security-Policy": storePolicy } }));
          }
          if (url.pathname === "/dev/inbox" && request.method === "GET") {
            const messages = await localProviders.inbox();
            return safeResponse(html(`<h1>Yerel demo e-posta kutusu</h1><p>Resend simülasyonu: hiçbir ileti gerçek bir alıcıya gönderilmez. OTP ve ödeme makbuzlarının metin ve HTML kaynakları aşağıdadır.</p><a href="/">Kontrol paneli</a><a href="/dev/store">Demo mağaza</a>${messages.map(message => `<article data-message-id="${escapeHtml(message.id)}"><h2>${escapeHtml(message.subject)}</h2><small>${escapeHtml(message.recipient)} · ${escapeHtml(new Date(message.createdAt).toISOString())} · ${escapeHtml(message.id)}</small><pre>${escapeHtml(message.text)}</pre><details><summary>Güvenli HTML kaynağı</summary><pre>${escapeHtml(message.html)}</pre></details></article>`).join("") || "<p>Henüz simüle ileti yok.</p>"}`));
          }
          return safeResponse(new Response("Not found", { status: 404 }));
        }
        const headers = Object.fromEntries(request.headers);
        headers["cf-connecting-ip"] = "127.0.0.1";
        delete headers["x-development-capability"];
        if (/^\/api\/(?:account|merchants|auth|workspace)(?:\/|$)/.test(url.pathname)) {
          const site = request.headers.get("Sec-Fetch-Site");
          if (site !== null && !["same-origin", "none"].includes(site) ||
            headers.origin !== undefined && headers.origin !== publicOrigin ||
            headers.referer !== undefined && new URL(headers.referer).origin !== publicOrigin) {
            return safeResponse(new Response("Cross-site development request denied", { status: 403 }));
          }
          if (headers.origin !== undefined) headers.origin = origin;
          if (headers.referer !== undefined) headers.referer = `${origin}/`;
        }
        if (url.pathname === "/api/embed/read" && request.method === "GET" && !headers.origin && request.headers.get("Sec-Fetch-Site") === "same-origin") headers.origin = origin;
        return safeResponse(await worker.fetch(new URL(`${url.pathname}${url.search}`, origin).href, { method: request.method, headers, body: request.body, duplex: "half", redirect: "manual" }), true);
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof TypeError) return safeResponse(new Response("Invalid local request", { status: 400 }));
        console.error("Local demo request failed");
        return safeResponse(new Response("Local demo request failed", { status: 500 }));
      }
    };
    return { origin, storeUrl: `${origin}/dev/store`, inboxUrl: `${origin}/dev/inbox`, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const stopLoading = startDevelopmentSpinner();
  let host: DevelopmentHost;
  try {
    const bundle = Promise.withResolvers<void>();
    execFile("bun", ["run", "--silent", "dev:bundle"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        stopLoading();
        process.stderr.write(stdout);
        process.stderr.write(stderr);
        bundle.reject(error);
      } else bundle.resolve();
    });
    await bundle.promise;
    host = await startDevelopmentHost({ frontend: true });
  } finally {
    stopLoading();
  }
  printDevelopmentBanner(host.origin);
  const shutdown = Promise.withResolvers<void>();
  process.once("SIGINT", shutdown.resolve);
  process.once("SIGTERM", shutdown.resolve);
  await shutdown.promise;
  await host.dispose();
}
