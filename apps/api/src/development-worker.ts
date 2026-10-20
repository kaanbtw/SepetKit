import type { ExecutionContext, ScheduledController } from "@cloudflare/workers-types";
import applicationWorker, { createWorker, type WorkerEnv } from "./worker";
import { createCommerceHandlers } from "./commerce";
import { createPaytrPaymentProvider } from "./payment-provider";
import { escapeHtml, sendEmail } from "./mailer";
import { signToken, verifyToken } from "./token";
import { bootstrapDevelopment, DEMO_EMAIL, DEMO_USER_ID, initializeDevelopmentBootstrap, object, text } from "./development/bootstrap";
import { DevelopmentProviders } from "./development/providers";
import { randomCapability, sameSecret } from "./development/crypto";
import { SADE_SOURCE_URL } from "./development/sade-store";
import storeTemplate from "./development/sade-store.html";
import { paymentInitiationBoundary } from "./payment-policy";

export interface HostedDevelopmentEnv extends WorkerEnv { HOSTED_DEMO: string }
type PaymentFrame = { providerToken: string; nonce: string; expiresAt: number };

function response(body: BodyInit | null, status = 200, contentType = "text/plain; charset=utf-8"): Response {
  return new Response(body, { status, headers: { "Content-Type": contentType, "Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin", "Permissions-Policy": "camera=(), microphone=(), geolocation=()", "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } });
}
function json(value: unknown): Response {
  return response(JSON.stringify(value), 200, "application/json; charset=utf-8");
}
function html(body: string): Response {
  const result = response(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SepetKit demo</title><style>body{margin:0;padding:2rem;font:16px system-ui;background:#f2f0ea;color:#17221c}main{max-width:900px;margin:auto}article{padding:1rem 0;border-top:1px solid #ccc}pre{white-space:pre-wrap;overflow-wrap:anywhere}button,a{margin-right:1rem}button{padding:.7rem 1rem}small{display:block;color:#576057}</style></head><body><main>${body}</main></body></html>`, 200, "text/html; charset=utf-8");
  result.headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'");
  result.headers.set("Referrer-Policy", "same-origin");
  return result;
}
function validConfiguration(env: HostedDevelopmentEnv): boolean {
  try {
    const origin = new URL(env.AUTH_ORIGIN);
    return env.HOSTED_DEMO === "1" && env.APP_ENV === "staging" && env.ALLOW_LIVE_PAYMENTS === "0" &&
      origin.protocol === "https:" && origin.origin === env.AUTH_ORIGIN && !origin.username && !origin.password &&
      env.BETTER_AUTH_SECRET.length >= 32 && /^[A-Za-z0-9+/]{43}=$/.test(env.PAYMENT_CREDENTIALS_ENCRYPTION_KEY) &&
      /^[A-Za-z0-9_-]{1,32}$/.test(env.PAYMENT_CREDENTIALS_KEY_VERSION) &&
      env.RESEND_API_KEY === "local_dummy_hosted_demo" && env.RESEND_FROM_EMAIL === "demo@sepetkit.example" && Boolean(env.RESEND_FROM_NAME?.trim());
  } catch { return false; }
}
async function boundedText(request: Request, maximum: number): Promise<string | null> {
  if (Number(request.headers.get("Content-Length") ?? 0) > maximum) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const bytes = new Uint8Array(maximum); let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.length > maximum) { await reader.cancel(); return null; }
      bytes.set(chunk.value, size); size += chunk.value.length;
    }
  } finally { reader.releaseLock(); }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
}
async function createProviders(env: HostedDevelopmentEnv): Promise<DevelopmentProviders> {
  const credentials = { merchantId: "999999", merchantKey: `local_dummy_${await signToken("sepet-hosted-demo-paytr-key-v1", env.BETTER_AUTH_SECRET)}`, merchantSalt: `local_dummy_${await signToken("sepet-hosted-demo-paytr-salt-v1", env.BETTER_AUTH_SECRET)}` };
  return new DevelopmentProviders(env.DB, env.AUTH_ORIGIN, credentials, env.RESEND_API_KEY);
}
function compose(env: HostedDevelopmentEnv) {
  let providers: Promise<DevelopmentProviders> | undefined;
  const getProviders = () => providers ??= createProviders(env);
  const transport = async (request: Request) => (await getProviders()).handle(request);
  const injectedEnv: WorkerEnv = { ...env, DEMO_ACCOUNT_ID: DEMO_USER_ID, PROVIDER_TRANSPORT: transport };
  const commerce = createCommerceHandlers({ provider: createPaytrPaymentProvider(transport), sendEmail });
  return { getProviders, injectedEnv, commerce, worker: createWorker(commerce) };
}

export default {
  async fetch(request: Request, env: HostedDevelopmentEnv, ctx: ExecutionContext): Promise<Response> {
    if (!validConfiguration(env)) return response("Hosted demo configuration denied", 503);
    const url = new URL(request.url);
    if (url.origin !== env.AUTH_ORIGIN || url.username || url.password) return response("Hosted demo authority denied", 403);
    const unavailable = paymentInitiationBoundary(request);
    if (unavailable) return unavailable;
    const developmentRoute = url.pathname.startsWith("/api/dev/") || url.pathname === "/dev" || url.pathname.startsWith("/dev/");
    const privateRoute = /^\/api\/(?:account|auth|merchants|workspace)(?:\/|$)/.test(url.pathname);
    try {
      if (developmentRoute || privateRoute) {
        const origin = request.headers.get("Origin");
        const site = request.headers.get("Sec-Fetch-Site");
        const referer = request.headers.get("Referer");
        if (origin !== null && origin !== env.AUTH_ORIGIN || site !== null && !["same-origin", "none"].includes(site) || referer !== null && new URL(referer).origin !== env.AUTH_ORIGIN) return response("Cross-site development request denied", 403);
      }
      if (!developmentRoute && (!url.pathname.startsWith("/api/") || url.pathname === "/api/auth/get-session" && request.method === "GET")) {
        return applicationWorker.fetch(request, env, ctx);
      }
      const { getProviders, injectedEnv, worker, commerce } = compose(env);
      if (!developmentRoute) {
        if (url.pathname === "/api/embed/read" && request.method === "GET" && !request.headers.has("Origin") && request.headers.get("Sec-Fetch-Site") === "same-origin") {
          const referer = request.headers.get("Referer");
          if (referer !== null && new URL(referer).origin !== env.AUTH_ORIGIN) return response("Cross-site embed request denied", 403);
          const headers = new Headers(request.headers);
          headers.set("Origin", env.AUTH_ORIGIN);
          return worker.fetch(new Request(request, { headers }), injectedEnv, ctx);
        }
        return worker.fetch(request, injectedEnv, ctx);
      }
      if (url.pathname !== "/dev/store" && url.search) return response("Development queries are not accepted", 400);
      if (url.pathname === "/api/dev/bootstrap") {
        if (request.method !== "POST") return response("Not found", 404);
        const authorization = request.headers.get("Authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
        if (!authorization || !await verifyToken(`sepet-hosted-demo-bootstrap-v1:${env.AUTH_ORIGIN}`, authorization, env.BETTER_AUTH_SECRET)) return response("Bootstrap authorization denied", 403);
        if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return response("Invalid bootstrap body", 400);
        const content = await boundedText(request, 4096);
        if (content === null) return response("Bootstrap input too large", 413);
        if (Object.keys(object(JSON.parse(content))).length) return response("Bootstrap does not accept input", 400);
        await initializeDevelopmentBootstrap(env.DB);
        await env.DB.exec("CREATE TABLE IF NOT EXISTS development_bootstrap_lease (id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,expires_at INTEGER NOT NULL)");
        const lease = randomCapability(); const now = Date.now();
        const admitted = await env.DB.prepare("INSERT OR IGNORE INTO development_bootstrap_lease(id,token,expires_at) VALUES(1,?,?)").bind(lease, now + 15 * 60_000).run();
        if (admitted.meta.changes !== 1) return response("Bootstrap lease occupied", 409);
        try {
          const providers = await getProviders();
          await providers.initialize();
          await env.DB.exec("CREATE TABLE IF NOT EXISTS development_frame (id TEXT PRIMARY KEY,provider_token TEXT NOT NULL,nonce TEXT NOT NULL,expires_at INTEGER NOT NULL,claim TEXT)");
          const runtime = { fetch: (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => worker.fetch(new Request(input, init), injectedEnv, ctx) };
          const merchantId = await bootstrapDevelopment({ db: env.DB, runtime, origin: env.AUTH_ORIGIN, secret: env.BETTER_AUTH_SECRET });
          return json({ merchantId });
        } finally { await env.DB.prepare("DELETE FROM development_bootstrap_lease WHERE id=1 AND token=?").bind(lease).run(); }
      }
      const capability = await signToken(`sepet-hosted-demo-browser-v1:${env.AUTH_ORIGIN}`, env.BETTER_AUTH_SECRET);
      if (url.pathname === "/api/dev/runtime" && request.method === "GET") return json({ kind: "local-demo", version: 1, appOrigin: env.AUTH_ORIGIN, capability, demoEmail: DEMO_EMAIL, storeUrl: "/dev/store", inboxUrl: "/dev/inbox", autoConfirm: true });
      const providers = await getProviders();
      if (url.pathname.startsWith("/api/dev/") && request.method === "POST") {
        if (request.headers.get("Origin") !== env.AUTH_ORIGIN || !sameSecret(request.headers.get("X-Development-Capability"), capability) || request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return response("Development mutation denied", 403);
        const content = await boundedText(request, 4096);
        if (content === null) return response("Development input too large", 413);
        const body = object(JSON.parse(content));
        if (url.pathname === "/api/dev/demo-code") {
          if (Object.keys(body).length) return response("Demo code does not accept identity input", 400);
          const otp = await providers.activeDemoOtp();
          return otp === null ? response("No active demo code", 404) : json({ otp });
        }
        if (url.pathname === "/api/dev/payment-frame") {
          if (Object.keys(body).length !== 1 || typeof body.paymentUrl !== "string") return response("Invalid payment frame request", 400);
          const paymentUrl = new URL(body.paymentUrl);
          const match = /^\/odeme\/guvenli\/([A-Za-z0-9_-]{16,128})$/.exec(paymentUrl.pathname);
          if (paymentUrl.origin !== "https://www.paytr.com" || paymentUrl.username || paymentUrl.password || paymentUrl.search || paymentUrl.hash || !match || paymentUrl.href !== body.paymentUrl) return response("Untrusted payment URL", 400);
          if (!await providers.activePayment(match[1])) return response("Unknown or stale demo payment", 404);
          await env.DB.prepare("DELETE FROM development_frame WHERE expires_at<=?").bind(Date.now()).run();
          const id = randomCapability();
          await env.DB.prepare("INSERT INTO development_frame(id,provider_token,nonce,expires_at) VALUES(?,?,?,?)").bind(id, match[1], randomCapability(), Date.now() + 30 * 60_000).run();
          return json({ frameUrl: `${env.AUTH_ORIGIN}/dev/payment/${id}` });
        }
        return response("Not found", 404);
      }
      const frameMatch = /^\/dev\/payment\/([A-Za-z0-9_-]{16,128})$/.exec(url.pathname);
      if (frameMatch) {
        const frame = await env.DB.prepare("SELECT provider_token AS providerToken,nonce,expires_at AS expiresAt FROM development_frame WHERE id=?").bind(frameMatch[1]).first<PaymentFrame>();
        if (!frame || frame.expiresAt <= Date.now()) return response("Unknown or expired demo payment frame", 404);
        const payment = await providers.activePayment(frame.providerToken);
        if (!payment) return response("Demo payment is no longer pending", 409);
        if (request.method === "GET") return html(`<h1>Simulated test payment</h1><p>Yalnızca demo. Kart bilgisi alınmaz; PayTR ile bağlantı kurulmaz.</p><form method="post" action="${url.pathname}"><input type="hidden" name="nonce" value="${frame.nonce}"><button name="outcome" value="success">Ödemeyi başarılı tamamla</button><button name="outcome" value="failed">Ödemeyi reddet</button></form>`);
        if (request.method !== "POST" || request.headers.get("Origin") !== env.AUTH_ORIGIN || request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") return response("Payment mutation denied", 403);
        const encoded = await boundedText(request, 2048);
        if (encoded === null) return response("Invalid payment form", 413);
        const form = new URLSearchParams(encoded); const outcome = form.get("outcome");
        if ([...form.keys()].sort().join(",") !== "nonce,outcome" || !sameSecret(form.get("nonce"), frame.nonce) || outcome !== "success" && outcome !== "failed") return response("Invalid payment form", 403);
        const claim = randomCapability(); const now = Date.now();
        const admitted = await env.DB.prepare("UPDATE development_frame SET claim=? WHERE id=? AND expires_at>? AND claim IS NULL").bind(claim, frameMatch[1], now).run();
        if (admitted.meta.changes !== 1) return response("Payment completion occupied", 409);
        try {
          const callback = await worker.fetch(new Request(new URL("/api/payments/paytr/callback", env.AUTH_ORIGIN), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: await providers.callback(payment, outcome) }), injectedEnv, ctx);
          if (callback.status !== 200 || await callback.text() !== "OK") throw new Error("Normal Worker rejected simulated signed callback");
          await env.DB.prepare("DELETE FROM development_frame WHERE id=? AND claim=?").bind(frameMatch[1], claim).run();
          await commerce.runCommerceMaintenance(injectedEnv, ctx);
          const returnUrl = text(new URLSearchParams(payment.form).get("merchant_ok_url"));
          return html(`<h1>${outcome === "success" ? "Test ödeme tamamlandı" : "Test ödeme reddedildi"}</h1><p>Sonuç normal imzalı ödeme bildirimi üzerinden kaydedildi.</p><a target="_top" href="${escapeHtml(returnUrl)}">Sipariş sonucunu aç</a>`);
        } finally { await env.DB.prepare("UPDATE development_frame SET claim=NULL WHERE id=? AND claim=?").bind(frameMatch[1], claim).run(); }
      }
      if (url.pathname === "/dev/store" && request.method === "GET") {
        const store = await env.DB.prepare("SELECT m.id,m.site_origin AS siteOrigin,m.site_revision AS siteRevision,m.live_revision AS liveRevision FROM merchant m JOIN development_bootstrap b ON b.merchant_id=m.id WHERE b.id=1").first<{ id: string; siteOrigin: string; siteRevision: number; liveRevision: number }>();
        if (!store) return response("Demo merchant was removed", 404);
        const token = await signToken(`sepet-embed-v1:${store.id}:${store.siteOrigin}`, env.BETTER_AUTH_SECRET);
        const embed = `<script src="/embed.js?v=2" data-sepet-merchant="${escapeHtml(store.id)}" data-sepet-token="${token}" defer></script>`;
        const result = response(storeTemplate.replace("<!-- SEPET_LOCAL_EMBED -->", `<small class="wrap" style="display:block;padding-block:12px">Demo site revizyonu ${store.siteRevision}, yayın ${store.liveRevision}</small>${embed}`), 200, "text/html; charset=utf-8");
        result.headers.set("Referrer-Policy", "same-origin");
        result.headers.set("Content-Security-Policy", `default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline' ${new URL("styles.css", SADE_SOURCE_URL).href} https://fonts.googleapis.com; img-src 'self' ${new URL("images/", SADE_SOURCE_URL).href} data:; font-src 'self' https://fonts.gstatic.com; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'`);
        return result;
      }
      if (url.pathname === "/dev/inbox" && request.method === "GET") {
        const messages = await providers.inbox(DEMO_EMAIL);
        return html(`<h1>Demo e-posta kutusu</h1><p>Resend simülasyonu: hiçbir ileti gerçek bir alıcıya gönderilmez. OTP ve ödeme makbuzlarının metin ve HTML kaynakları aşağıdadır.</p><a href="/">Kontrol paneli</a><a href="/dev/store">Demo mağaza</a>${messages.map(message => `<article data-message-id="${escapeHtml(message.id)}"><h2>${escapeHtml(message.subject)}</h2><small>${escapeHtml(message.recipient)} · ${escapeHtml(new Date(message.createdAt).toISOString())} · ${escapeHtml(message.id)}</small><pre>${escapeHtml(message.text)}</pre><details><summary>Güvenli HTML kaynağı</summary><pre>${escapeHtml(message.html)}</pre></details></article>`).join("") || "<p>Henüz simüle ileti yok.</p>"}`);
      }
      return response("Not found", 404);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof TypeError) return response("Invalid development request", 400);
      console.error(JSON.stringify({ level: "error", event: "hosted_demo_request_failed" }));
      return response("Demo request failed", 500);
    }
  },
  async scheduled(controller: ScheduledController, env: HostedDevelopmentEnv, ctx: ExecutionContext): Promise<void> {
    if (!validConfiguration(env)) return;
    const { worker, injectedEnv } = compose(env);
    await worker.scheduled(controller, injectedEnv, ctx);
    ctx.waitUntil(env.DB.prepare("DELETE FROM development_frame WHERE expires_at<=?").bind(Date.now()).run());
  },
};
