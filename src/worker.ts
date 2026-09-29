import type { D1Database } from "@cloudflare/workers-types";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { createAuth } from "./auth";

interface Env {
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  AUTH_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  LOCAL_TEST_ACCOUNT: string;
}

const usernamePattern = /^[a-z0-9_]{3,30}$/;
const authPaths: Record<string, string> = {
  "/api/auth/sign-in/username": "POST",
  "/api/auth/get-session": "GET",
  "/api/auth/sign-out": "POST",
};

async function register(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response("Invalid request", { status: 415 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 4096) {
    return new Response("Invalid request", { status: 413 });
  }
  const input = request.body?.getReader();
  if (!input) return new Response("Invalid request", { status: 400 });
  const bytes = new Uint8Array(4096);
  let length = 0;
  let body: unknown;
  try {
    while (true) {
      const { done, value } = await input.read();
      if (done) break;
      if (length + value.byteLength > bytes.length) {
        await input.cancel();
        return new Response("Invalid request", { status: 413 });
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
  } catch {
    return new Response("Invalid request", { status: 400 });
  } finally {
    input.releaseLock();
  }
  if (!body || typeof body !== "object" || !("username" in body) || !("password" in body) ||
    typeof body.username !== "string" || typeof body.password !== "string" ||
    !usernamePattern.test(body.username) || body.password.length < 8 || body.password.length > 128) {
    return new Response("Invalid username or password", { status: 400 });
  }

  const auth = createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET);
  const url = new URL("/api/auth/sign-up/email", env.AUTH_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return auth.handler(new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      username: body.username,
      name: body.username,
      email: `${body.username}@accounts.invalid`,
      password: body.password,
    }),
  }));
}

async function seedTestAccount(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (env.LOCAL_TEST_ACCOUNT !== "1" ||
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
    return new Response(seeded ? "Already present" : "Username taken", {
      status: seeded ? 200 : 409,
    });
  }
  const userId = crypto.randomUUID();
  const password = await hashPassword("test");
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO user (id, name, email, email_verified, username, display_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(userId, "test", "test@accounts.invalid", 0, "test", "test", now, now),
    env.DB.prepare("INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), userId, "credential", userId, password, now, now),
  ]);
  return new Response("Test account created", { status: 201 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/dev/seed" && request.method === "POST") {
      return seedTestAccount(request, env);
    }
    if (url.pathname === "/api/register" && request.method === "POST") {
      if (url.origin !== env.AUTH_ORIGIN || request.headers.get("origin") !== env.AUTH_ORIGIN) {
        return new Response("Forbidden", { status: 403 });
      }
      return register(request, env);
    }
    if (url.pathname.startsWith("/api/auth/")) {
      if (url.origin !== env.AUTH_ORIGIN || authPaths[url.pathname] !== request.method) {
        return new Response("Not found", { status: 404 });
      }
      return createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).handler(request);
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
