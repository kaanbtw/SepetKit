import type { D1Database, ExecutionContext, RateLimit, ScheduledController } from "@cloudflare/workers-types";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { createAuth } from "./auth";
import { expireAccountChallenges, handleAccountRequest } from "./account";
import { handleMerchantRequest } from "./merchants";
import { handleCommerceRequest, runCommerceMaintenance, type CommerceHandlers } from "./commerce";
import type { MailEnv } from "./mailer";
import { expireEmailDelivery, handleEmailDeliveryRequest } from "./email-delivery";
import { handleWorkspaceRequest } from "./workspace";
import { handleTeamRequest } from "./team";
import { paymentInitiationBoundary } from "./payment-policy";

export interface WorkerEnv extends MailEnv {
  DB: D1Database;
  EMBED_RATE_LIMIT: RateLimit;
  CHECKOUT_RATE_LIMIT: RateLimit;
  ORDER_STATUS_RATE_LIMIT: RateLimit;
  AUTH_RATE_LIMIT: RateLimit;
  ASSETS: { fetch(request: Request): Promise<Response> };
  AUTH_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  APP_ENV: "local" | "staging" | "production";
  ALLOW_LIVE_PAYMENTS?: string;
  DEMO_ACCOUNT_ID?: string;
  RESEND_API_KEY: string;
  RESEND_FROM_EMAIL: string;
  RESEND_FROM_NAME: string;
  RESEND_WEBHOOK_SECRET?: string;
  PAYMENT_CREDENTIALS_ENCRYPTION_KEY: string;
  PAYMENT_CREDENTIALS_KEY_VERSION: string;
  PAYMENT_CREDENTIALS_PREVIOUS_KEYS?: string;
  LOCAL_TEST_ACCOUNT?: string;
}

async function seedTestAccount(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  if (env.APP_ENV !== "local" || env.LOCAL_TEST_ACCOUNT !== "1" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    request.headers.get("origin") !== url.origin ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response("Not found", { status: 404 });
  }
  const existing = await env.DB.prepare(
    "SELECT u.email AS email, a.password AS password FROM user u LEFT JOIN account a ON a.user_id = u.id AND a.provider_id = 'credential' WHERE u.username = ?",
  ).bind("test").first<{ email: string; password: string | null }>();
  if (existing) {
    const seeded = existing.email === "test@accounts.invalid" && existing.password !== null &&
      await verifyPassword({ hash: existing.password, password: "test" });
    return new Response(seeded ? "Already present" : "Username taken", { status: seeded ? 200 : 409 });
  }
  const userId = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO user (id, name, email, email_verified, username, display_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(userId, "test", "test@accounts.invalid", 0, "test", "test", now, now),
    env.DB.prepare("INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), userId, "credential", userId, await hashPassword("test"), now, now),
  ]);
  return new Response("Test account created", { status: 201 });
}

async function route(request: Request, env: WorkerEnv, ctx: ExecutionContext, commerceHandlers: CommerceHandlers): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/" && !url.search && (request.method === "GET" || request.method === "HEAD") && !request.headers.has("Cookie")) {
    return new Response(null, { status: 302, headers: { Location: "/landing/", "Cache-Control": "no-store" } });
  }
  if (url.pathname.startsWith("/api/")) {
    const unavailable = paymentInitiationBoundary(request);
    if (unavailable) return await handleCommerceRequest(request, env, ctx) ?? unavailable;
    if (!env.AUTH_ORIGIN || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32 ||
      !["local", "staging", "production"].includes(env.APP_ENV) ||
      (env.APP_ENV !== "local" && (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL ||
        !/^[A-Za-z0-9+/]{43}=$/.test(env.PAYMENT_CREDENTIALS_ENCRYPTION_KEY ?? "") ||
        !/^[A-Za-z0-9_-]{1,32}$/.test(env.PAYMENT_CREDENTIALS_KEY_VERSION ?? "") ||
        !/^https:\/\/[^/]+$/.test(env.AUTH_ORIGIN)))) {
      return Response.json({ code: "configuration_error", message: "Hizmet yapılandırması tamamlanmadı." }, { status: 503 });
    }
    const privatePath = /^\/api\/(?:account|merchants|auth|workspace)(?:\/|$)/.test(url.pathname);
    if (privatePath && url.origin !== env.AUTH_ORIGIN) {
      return Response.json({ code: "forbidden", message: "Bu işlem için erişim izniniz yok." }, { status: 403 });
    }
    if (privatePath && !["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.get("origin") !== env.AUTH_ORIGIN) {
      return Response.json({ code: "forbidden", message: "Bu işlem için erişim izniniz yok." }, { status: 403 });
    }
    if (url.pathname.startsWith("/api/auth/")) {
      if (!(url.pathname === "/api/auth/get-session" && request.method === "GET") &&
        !(url.pathname === "/api/auth/sign-out" && request.method === "POST")) {
        return Response.json({ code: "not_found", message: "Bu işlem bulunamadı." }, { status: 404 });
      }
      return createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET, { email: env, executionContext: ctx }).handler(request);
    }
    if (url.pathname === "/api/dev/seed" && request.method === "POST") return seedTestAccount(request, env);
    const workspace = await handleWorkspaceRequest(request, env);
    if (workspace) return workspace;
    const emailDelivery = await handleEmailDeliveryRequest(request, env);
    if (emailDelivery) return emailDelivery;
    const team = await handleTeamRequest(request, env);
    if (team) return team;
    const account = await handleAccountRequest(request, env, ctx);
    if (account) return account;
    const commerce = await commerceHandlers.handleCommerceRequest(request, env, ctx);
    if (commerce) return commerce;
    const merchant = await handleMerchantRequest(request, env, ctx);
    if (merchant) return merchant;
    return Response.json({ code: "not_found", message: "Bu işlem bulunamadı." }, { status: 404 });
  }
  const asset = await env.ASSETS.fetch(request);
  const headers = new Headers(asset.headers);
  if (["/embed.js", "/cart-appearance.js", "/cart-view.js"].includes(url.pathname)) {
    headers.set("Cache-Control", "no-cache, must-revalidate");
    headers.set("Content-Type", "text/javascript; charset=utf-8");
    headers.set("Access-Control-Allow-Origin", "*");
  }
  if (headers.get("Content-Type")?.includes("text/html")) {
    headers.set("Cache-Control", "no-cache");
    headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' https://www.paytr.com; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; connect-src 'self'; frame-src https: http:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");
    headers.set("X-Frame-Options", "DENY");
  }
  return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
}

export function createWorker(commerceHandlers: CommerceHandlers = { handleCommerceRequest, runCommerceMaintenance }) {
  return {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const requestId = crypto.randomUUID();
    let response: Response;
    try {
      response = await route(request, env, ctx, commerceHandlers);
    } catch {
      console.error(JSON.stringify({ level: "error", event: "request_failed", requestId }));
      response = Response.json({ code: "internal_error", message: "İşlem tamamlanamadı. Lütfen tekrar deneyin.", requestId }, { status: 500 });
    }
    const headers = new Headers(response.headers);
    headers.set("X-Request-Id", requestId);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (env.APP_ENV !== "local" && new URL(request.url).protocol === "https:") {
      headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    if (new URL(request.url).pathname.startsWith("/api/") && !headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
  async scheduled(_controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(commerceHandlers.runCommerceMaintenance(env, ctx));
    ctx.waitUntil(expireEmailDelivery(env));
    ctx.waitUntil(expireAccountChallenges(env));
  },
  };
}

export default createWorker();
