import type { D1Database, ExecutionContext, RateLimit } from "@cloudflare/workers-types";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { createAuth, hashOtp, normalizeEmail, normalizeName, OTP_POLICY, type AccountAuth } from "./auth";
import { sendEmail, escapeHtml, type MailEnv } from "./mailer";
import type { WorkspaceAccount } from "@sepetkit/contracts/workspace";

export interface AccountEnv extends MailEnv {
  DB: D1Database;
  AUTH_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  AUTH_RATE_LIMIT: RateLimit;
  APP_ENV: "local" | "staging" | "production";
}
type Enrollment = { userId: string; oldEmail: string; email: string; name: string; sessionId: string | null };
const routes: Record<string, string> = {
  "/api/account": "GET,PATCH", "/api/account/otp/request": "POST", "/api/account/otp/verify": "POST",
  "/api/account/email/current-code": "POST", "/api/account/email/request": "POST", "/api/account/email/verify": "POST",
  "/api/account/legacy/request": "POST", "/api/account/legacy/verify": "POST",
};
export function accountRouteMethod(path: string): string | null { return routes[path] ?? null; }
export function accountProfile(user: Pick<WorkspaceAccount["user"], "id" | "name" | "email" | "emailVerified">): WorkspaceAccount {
  return { user: { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified, requiresEmailAttachment: !normalizeEmail(user.email) || !user.emailVerified } };
}

export function validateLegacyEnrollment(value: unknown): { username: string; password: string; email: string; name: string } | null {
  if (!value || typeof value !== "object" || !("username" in value) || !("password" in value) || !("email" in value) || !("name" in value) ||
    typeof value.username !== "string" || !/^[a-z0-9_]{3,30}$/u.test(value.username) || typeof value.password !== "string" || !value.password || value.password.length > 128) return null;
  const email = normalizeEmail(value.email);
  const name = normalizeName(value.name);
  return email && name ? { username: value.username, password: value.password, email, name } : null;
}
function reply(value: unknown, status = 200): Response { return Response.json(value, { status, headers: { "Cache-Control": "no-store" } }); }
function requested(extra: Record<string, unknown> = {}): Response { return reply({ success: true, retryAfter: 60, expiresIn: 300, ...extra }); }
function error(code: string, status = 400): Response { return reply({ error: code }, status); }
function enrollment(value: unknown): Enrollment | null {
  if (!value || typeof value !== "object" || !("userId" in value) || !("oldEmail" in value) || !("email" in value) || !("name" in value) || !("sessionId" in value) ||
    typeof value.userId !== "string" || typeof value.oldEmail !== "string" || !normalizeEmail(value.email) || !normalizeName(value.name) || (value.sessionId !== null && typeof value.sessionId !== "string")) return null;
  return { userId: value.userId, oldEmail: value.oldEmail, email: String(value.email), name: String(value.name), sessionId: value.sessionId };
}
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(4096);
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (length + chunk.value.byteLength > bytes.length) { await reader.cancel(); return null; }
      bytes.set(chunk.value, length); length += chunk.value.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
    return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
  } catch { return null; } finally { reader.releaseLock(); }
}

async function throttle(request: Request, env: AccountEnv, email: string, send: boolean): Promise<boolean> {
  const ip = env.APP_ENV === "local" ? "local" : request.headers.get("cf-connecting-ip") ?? "unknown";
  const [ipLimit, emailLimit] = await Promise.all([
    env.AUTH_RATE_LIMIT.limit({ key: `auth:ip:${await hashOtp(ip)}` }),
    env.AUTH_RATE_LIMIT.limit({ key: `auth:email:${await hashOtp(email)}` }),
  ]);
  if (!ipLimit.success || !emailLimit.success) return false;
  if (!send) return true;
  const key = `account-send:${await hashOtp(email)}`;
  const now = Date.now();
  const row = await env.DB.prepare("INSERT INTO rate_limit(id,key,count,last_request) VALUES(?,?,1,?) ON CONFLICT(key) DO UPDATE SET count=1,last_request=excluded.last_request WHERE rate_limit.last_request<=? RETURNING id")
    .bind(key, key, now, now - 60_000).first<{ id: string }>();
  return row !== null;
}

async function sendEnrollmentCode(auth: AccountAuth, env: AccountEnv, proofHash: string, email: string): Promise<void> {
  const code = await auth.api.createVerificationOTP({ body: { email: `${proofHash}@enrollment.invalid`, type: "change-email" } });
  const result = await sendEmail(env, {
    to: email, subject: "SepetKit e-posta doğrulama kodunuz",
    html: `<p>E-posta adresinizi doğrulama kodunuz: <strong>${escapeHtml(code)}</strong></p><p>Kod 5 dakika geçerlidir. Siz başlatmadıysanız bu işlemi yok sayın.</p>`,
    text: `E-posta adresinizi doğrulama kodunuz: ${code}\nKod 5 dakika geçerlidir. Siz başlatmadıysanız bu işlemi yok sayın.`,
    idempotencyKey: `enrollment:${proofHash}`,
  });
  if (!result.ok) {
    const ctx = await auth.$context;
    await ctx.internalAdapter.deleteVerificationByIdentifier(`change-email-otp-${proofHash.toLowerCase()}@enrollment.invalid`);
    await ctx.internalAdapter.deleteVerificationByIdentifier(`account-enrollment-${proofHash}`);
    throw new Error("delivery_failed");
  }
}

async function consumeEnrollmentCode(auth: AccountAuth, identifier: string, otp: string, consume = true): Promise<string | null> {
  const ctx = await auth.$context;
  const row = await ctx.internalAdapter.consumeVerificationValue(identifier);
  if (!row) return "INVALID_OTP";
  if (row.expiresAt.getTime() <= Date.now()) return "OTP_EXPIRED";
  const delimiter = row.value.lastIndexOf(":");
  const stored = row.value.slice(0, delimiter);
  const attempts = Number(row.value.slice(delimiter + 1));
  if (!Number.isInteger(attempts) || attempts >= OTP_POLICY.allowedAttempts) return "TOO_MANY_ATTEMPTS";
  const supplied = await hashOtp(otp);
  let difference = stored.length ^ supplied.length;
  for (let index = 0; index < stored.length; index++) difference |= stored.charCodeAt(index) ^ (supplied.charCodeAt(index) || 0);
  if (difference !== 0 && attempts + 1 >= OTP_POLICY.allowedAttempts) return "TOO_MANY_ATTEMPTS";
  if (difference !== 0 || !consume) {
    try {
      await ctx.internalAdapter.createVerificationValue({ id: row.id, identifier, value: difference !== 0 ? `${stored}:${attempts + 1}` : row.value, expiresAt: row.expiresAt });
    } catch {
      return "INVALID_OTP";
    }
  }
  if (difference !== 0) return "INVALID_OTP";
  return null;
}

async function finishEnrollment(auth: AccountAuth, env: AccountEnv, request: Request, proof: string, otp: string, alreadyHashed = false): Promise<Response> {
  if (!(alreadyHashed ? /^[a-zA-Z0-9_-]{43}$/u : /^[a-f0-9]{64}$/u).test(proof) || !/^\d{6}$/u.test(otp)) return error("INVALID_OTP");
  const ctx = await auth.$context;
  const proofHash = alreadyHashed ? proof : await hashOtp(proof);
  const record = await ctx.internalAdapter.findVerificationValue(`account-enrollment-${proofHash}`);
  if (!record || record.expiresAt.getTime() <= Date.now()) return error("OTP_EXPIRED");
  const pending = enrollment(JSON.parse(record.value));
  if (!pending || !await throttle(request, env, pending.email, false)) return error("RATE_LIMITED", 429);
  const active = await ctx.internalAdapter.findVerificationValue(`account-active-enrollment-${pending.userId}`);
  if (active?.value !== proofHash) return error("INVALID_OTP");
  if (pending.sessionId) {
    const current = await auth.api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
    if (!current || current.user.id !== pending.userId || current.session.id !== pending.sessionId) return error("UNAUTHORIZED", 401);
  }
  const invalid = await consumeEnrollmentCode(auth, `change-email-otp-${proofHash.toLowerCase()}@enrollment.invalid`, otp);
  if (invalid) return error(invalid);
  if (!await ctx.internalAdapter.consumeVerificationValue(`account-enrollment-${proofHash}`)) return error("INVALID_OTP");
  const now = Date.now();
  const activeIdentifier = `account-active-enrollment-${pending.userId}`;
  const admittedValue = `committing:${proofHash}`;
  const sessionCheck = pending.sessionId
    ? " AND EXISTS(SELECT 1 FROM session s WHERE s.id=? AND s.user_id=u.id AND s.expires_at>?)"
    : "";
  const admissionParams: (string | number)[] = [admittedValue, activeIdentifier, proofHash, now, pending.userId, pending.oldEmail, pending.email];
  if (pending.sessionId) admissionParams.push(pending.sessionId, now);
  const admitted = "EXISTS(SELECT 1 FROM verification v WHERE v.identifier=? AND v.value=?)";
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE verification SET value=? WHERE identifier=? AND value=? AND expires_at>? AND EXISTS(SELECT 1 FROM user u WHERE u.id=? AND u.email=? AND NOT EXISTS(SELECT 1 FROM user destination WHERE destination.email=? AND destination.id<>u.id)${sessionCheck})`).bind(...admissionParams),
    env.DB.prepare(`UPDATE user SET email=?,email_verified=1,name=?,updated_at=? WHERE id=? AND ${admitted}`).bind(pending.email, pending.name, now, pending.userId, activeIdentifier, admittedValue),
    env.DB.prepare(`DELETE FROM session WHERE user_id=? AND ${admitted}`).bind(pending.userId, activeIdentifier, admittedValue),
    env.DB.prepare(`DELETE FROM account WHERE user_id=? AND provider_id='credential' AND ${admitted}`).bind(pending.userId, activeIdentifier, admittedValue),
    env.DB.prepare("DELETE FROM verification WHERE identifier=? AND value=?").bind(activeIdentifier, admittedValue),
  ]);
  if (results[1]?.meta.changes !== 1) return error("EMAIL_UNAVAILABLE", 409);
  return auth.api.issueAccountSession({ body: { userId: pending.userId }, headers: request.headers, asResponse: true });
}

export async function handleAccountRequest(request: Request, env: AccountEnv, executionContext: Pick<ExecutionContext, "waitUntil">): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const method = accountRouteMethod(path);
  if (!method) return null;
  if (!method.split(",").includes(request.method)) return error("METHOD_NOT_ALLOWED", 405);
  if (request.method !== "GET" && request.headers.get("origin") !== new URL(env.AUTH_ORIGIN).origin) return error("INVALID_ORIGIN", 403);
  let deliveryFailed = false;
  const auth = createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET, {
    email: env,
    executionContext,
    onDeliveryFailure: () => { deliveryFailed = true; },
  });
  const session = await auth.api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
  const profile = () => session ? accountProfile(session.user) : null;
  if (request.method === "GET") return session ? reply(profile()) : error("UNAUTHORIZED", 401);
  const body = await readBody(request);
  if (!body) return error("INVALID_REQUEST");
  try {
    if (path === "/api/account") {
      if (!session) return error("UNAUTHORIZED", 401);
      const name = normalizeName(body.name);
      if (!name) return error("INVALID_NAME");
      const result = await env.DB.prepare("UPDATE user SET name=?,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM session WHERE id=? AND user_id=user.id AND expires_at>?) RETURNING id")
        .bind(name, Date.now(), session.user.id, session.session.id, Date.now()).first();
      return result ? reply({ user: { ...profile()!.user, name } }) : error("UNAUTHORIZED", 401);
    }
    if (path === "/api/account/otp/request") {
      const email = normalizeEmail(body.email);
      if (!email) return error("INVALID_EMAIL");
      if (!await throttle(request, env, email, true)) return requested();
      await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" }, headers: request.headers });
      if (deliveryFailed) return error("DELIVERY_UNAVAILABLE", 503);
      return requested();
    }
    if (path === "/api/account/otp/verify") {
      const email = normalizeEmail(body.email);
      const name = normalizeName(body.name);
      if (!email || typeof body.otp !== "string" || !/^\d{6}$/u.test(body.otp)) return error("INVALID_OTP");
      if (!await throttle(request, env, email, false)) return error("RATE_LIMITED", 429);
      if (!name) {
        const invalid = await consumeEnrollmentCode(auth, `sign-in-otp-${email}`, body.otp, false);
        if (invalid) return error(invalid);
        const exists = await env.DB.prepare("SELECT id FROM user WHERE email=?").bind(email).first();
        if (!exists) return error("NAME_REQUIRED");
      }
      const result = await auth.api.signInEmailOTP({ body: { email, otp: body.otp, ...(name ? { name } : {}) }, headers: request.headers, asResponse: true });
      if (!result.ok) {
        const failure: unknown = await result.json();
        const code = failure && typeof failure === "object" && "code" in failure && typeof failure.code === "string"
          && ["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS"].includes(failure.code) ? failure.code : "REQUEST_FAILED";
        return error(code, result.status);
      }
      const headers = new Headers(result.headers);
      headers.set("Cache-Control", "no-store");
      return new Response(JSON.stringify({ success: true }), { status: 200, headers });
    }
    if (path === "/api/account/legacy/verify") return typeof body.proof === "string" && typeof body.otp === "string" ? finishEnrollment(auth, env, request, body.proof, body.otp) : error("INVALID_OTP");
    if (path === "/api/account/email/verify") {
      const email = normalizeEmail(body.newEmail);
      if (!session || !email || typeof body.otp !== "string") return error("INVALID_OTP");
      const ctx = await auth.$context;
      const row = await ctx.internalAdapter.findVerificationValue(`account-email-proof-${session.session.id}:${await hashOtp(email)}`);
      return row ? finishEnrollment(auth, env, request, row.value, body.otp, true) : error("OTP_EXPIRED");
    }
    if (path === "/api/account/legacy/request") {
      const input = validateLegacyEnrollment(body);
      if (!input) return error("INVALID_REQUEST");
      const proof = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (!await throttle(request, env, input.email, true)) return requested({ proof });
      const owner = await env.DB.prepare("SELECT u.id,u.email,a.password FROM user u JOIN account a ON a.user_id=u.id AND a.provider_id='credential' WHERE u.username=? AND u.email LIKE '%@accounts.invalid'").bind(input.username).first<{ id: string; email: string; password: string | null }>();
      const passwordValid = owner?.password ? await verifyPassword({ hash: owner.password, password: input.password }) : (await hashPassword(input.password), false);
      const occupied = await env.DB.prepare("SELECT id FROM user WHERE email=?").bind(input.email).first();
      if (!owner || !passwordValid || occupied || (session && session.user.id !== owner.id)) return requested({ proof });
      const proofHash = await hashOtp(proof);
      const ctx = await auth.$context;
      const previous = await ctx.internalAdapter.findVerificationValue(`account-active-enrollment-${owner.id}`);
      if (previous) {
        await ctx.internalAdapter.deleteVerificationByIdentifier(`account-enrollment-${previous.value}`);
        await ctx.internalAdapter.deleteVerificationByIdentifier(`change-email-otp-${previous.value.toLowerCase()}@enrollment.invalid`);
      }
      await ctx.internalAdapter.deleteVerificationByIdentifier(`account-active-enrollment-${owner.id}`);
      await ctx.internalAdapter.createVerificationValue({ identifier: `account-active-enrollment-${owner.id}`, value: proofHash, expiresAt: new Date(Date.now() + 300_000) });
      await ctx.internalAdapter.createVerificationValue({ identifier: `account-enrollment-${proofHash}`, value: JSON.stringify({ userId: owner.id, oldEmail: owner.email, email: input.email, name: input.name, sessionId: session?.session.id ?? null } satisfies Enrollment), expiresAt: new Date(Date.now() + 300_000) });
      await sendEnrollmentCode(auth, env, proofHash, input.email);
      return requested({ proof });
    }
    if (!session) return error("UNAUTHORIZED", 401);
    if (!normalizeEmail(session.user.email) || !session.user.emailVerified) return error("LEGACY_ENROLLMENT_REQUIRED", 409);
    if (path === "/api/account/email/current-code") {
      if (!await throttle(request, env, session.user.email, true)) return requested();
      await auth.api.sendVerificationOTP({ body: { email: session.user.email, type: "email-verification" }, headers: request.headers });
      if (deliveryFailed) return error("DELIVERY_UNAVAILABLE", 503);
      return requested();
    }
    if (path === "/api/account/email/request") {
      const email = normalizeEmail(body.newEmail);
      if (!email || email === session.user.email || typeof body.currentOtp !== "string") return error("INVALID_REQUEST");
      if (!await throttle(request, env, email, true)) return requested();
      await auth.api.verifyEmailOTP({ body: { email: session.user.email, otp: body.currentOtp }, headers: request.headers });
      const occupied = await env.DB.prepare("SELECT id FROM user WHERE email=?").bind(email).first();
      if (occupied) return requested();
      const proof = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const proofHash = await hashOtp(proof);
      const ctx = await auth.$context;
      const expiresAt = new Date(Date.now() + 300_000);
      const previous = await ctx.internalAdapter.findVerificationValue(`account-active-enrollment-${session.user.id}`);
      if (previous) {
        await ctx.internalAdapter.deleteVerificationByIdentifier(`account-enrollment-${previous.value}`);
        await ctx.internalAdapter.deleteVerificationByIdentifier(`change-email-otp-${previous.value.toLowerCase()}@enrollment.invalid`);
      }
      await ctx.internalAdapter.deleteVerificationByIdentifier(`account-active-enrollment-${session.user.id}`);
      await ctx.internalAdapter.createVerificationValue({ identifier: `account-active-enrollment-${session.user.id}`, value: proofHash, expiresAt });
      await ctx.internalAdapter.createVerificationValue({ identifier: `account-enrollment-${proofHash}`, value: JSON.stringify({ userId: session.user.id, oldEmail: session.user.email, email, name: session.user.name, sessionId: session.session.id } satisfies Enrollment), expiresAt });
      await ctx.internalAdapter.deleteVerificationByIdentifier(`account-email-proof-${session.session.id}:${await hashOtp(email)}`);
      await ctx.internalAdapter.createVerificationValue({ identifier: `account-email-proof-${session.session.id}:${await hashOtp(email)}`, value: proofHash, expiresAt });
      await sendEnrollmentCode(auth, env, proofHash, email);
      return requested();
    }
    return error("NOT_FOUND", 404);
  } catch (cause) {
    if (cause && typeof cause === "object" && "body" in cause && cause.body && typeof cause.body === "object" && "code" in cause.body && typeof cause.body.code === "string") {
      const code = ["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS"].includes(cause.body.code) ? cause.body.code : "REQUEST_FAILED";
      return error(code);
    }
    return error("DELIVERY_UNAVAILABLE", 503);
  }
}

export async function expireAccountChallenges(env: Pick<AccountEnv, "DB">): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM verification WHERE id IN(SELECT id FROM verification WHERE expires_at<=? ORDER BY expires_at LIMIT 500)").bind(now),
    env.DB.prepare("DELETE FROM rate_limit WHERE id IN(SELECT id FROM rate_limit WHERE last_request<? ORDER BY last_request LIMIT 500)").bind(now - 24 * 60 * 60 * 1000),
  ]);
}
