import type { D1Database, ExecutionContext } from "@cloudflare/workers-types";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import type { AuthContext, Session, User } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { emailOTP } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/d1";
import { z } from "zod";
import * as schema from "./db/schema";
import { sendEmail, escapeHtml, type MailEnv } from "./mailer";

export const OTP_POLICY = {
  otpLength: 6,
  expiresIn: 300,
  allowedAttempts: 3,
  storeOTP: "hashed",
  resendStrategy: "rotate",
} as const;

export interface AuthOptions {
  email?: MailEnv;
  executionContext?: Pick<ExecutionContext, "waitUntil">;
  onDeliveryFailure?: () => void;
}

export interface AccountAuth {
  handler(request: Request): Promise<Response>;
  $context: Promise<Pick<AuthContext, "internalAdapter">>;
  api: {
    getSession(input: { headers: Headers; query?: { disableCookieCache?: boolean } }): Promise<{ user: User; session: Session } | null>;
    createVerificationOTP(input: { body: { email: string; type: "change-email" } }): Promise<string>;
    sendVerificationOTP(input: { body: { email: string; type: "sign-in" | "email-verification" }; headers: Headers }): Promise<{ success: boolean }>;
    verifyEmailOTP(input: { body: { email: string; otp: string }; headers: Headers }): Promise<unknown>;
    signInEmailOTP(input: { body: { email: string; otp: string; name?: string }; headers: Headers; asResponse: true }): Promise<Response>;
    issueAccountSession(input: { body: { userId: string }; headers: Headers; asResponse: true }): Promise<Response>;
  };
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string" || /[\r\n\u0000]/u.test(value)) return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !z.email().safeParse(email).success || email.endsWith(".invalid")) return null;
  return email;
}

export function normalizeName(value: unknown): string | null {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) return null;
  const name = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  const length = Array.from(name).length;
  return length >= 2 && length <= 80 ? name : null;
}

export async function hashOtp(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

export function createAuth(db: D1Database, origin: string, secret: string, options: AuthOptions = {}): AccountAuth {
  if (secret.length < 32) throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters");
  return betterAuth({
    baseURL: origin,
    secret,
    database: drizzleAdapter(drizzle(db, { schema }), { provider: "sqlite", schema }),
    emailAndPassword: { enabled: false },
    session: { expiresIn: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60, freshAge: 10 * 60, cookieCache: { enabled: false } },
    user: {
      changeEmail: { enabled: false },
      additionalFields: { username: { type: "string", required: false, input: false }, displayUsername: { type: "string", required: false, input: false } },
      validateUserInfo: ({ user }) => normalizeName(user.name) && normalizeEmail(user.email) ? undefined : { error: "INVALID_PROFILE" },
    },
    databaseHooks: {
      user: {
        create: { before: async (user) => {
          const name = normalizeName(user.name);
          const email = normalizeEmail(user.email);
          if (!name || !email) throw APIError.fromStatus("BAD_REQUEST", { code: "INVALID_PROFILE", message: "Ad ve e-posta gerekli." });
          return { data: { ...user, name, email } };
        } },
        update: { before: async (user) => {
          if (user.name === undefined) return { data: user };
          const name = normalizeName(user.name);
          if (!name) throw APIError.fromStatus("BAD_REQUEST", { code: "INVALID_PROFILE", message: "Geçerli bir ad gerekli." });
          return { data: { ...user, name } };
        } },
      },
    },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 20 },
    plugins: [
      emailOTP({
        ...OTP_POLICY,
        changeEmail: { enabled: true, verifyCurrentEmail: true },
        rateLimit: { window: 60, max: 5 },
        async sendVerificationOTP({ email, otp, type }, ctx) {
          try {
            if (!options.email || !normalizeEmail(email)) throw APIError.fromStatus("SERVICE_UNAVAILABLE", { message: "E-posta gönderilemedi." });
            const identifier = `${type}-otp-${email}`;
            const issuance = await ctx?.context.internalAdapter.findVerificationValue(identifier);
            if (!issuance) throw APIError.fromStatus("SERVICE_UNAVAILABLE", { message: "E-posta gönderilemedi." });
            const idempotencyKey = `otp:${await hashOtp(issuance.id)}`;
            const result = await sendEmail(options.email, {
              to: email,
              subject: "SepetKit doğrulama kodunuz",
              html: `<p>SepetKit doğrulama kodunuz: <strong>${escapeHtml(otp)}</strong></p><p>Kod 5 dakika geçerlidir. Bu işlemi siz başlatmadıysanız bu e-postayı yok sayın.</p>`,
              text: `SepetKit doğrulama kodunuz: ${otp}\nKod 5 dakika geçerlidir. Bu işlemi siz başlatmadıysanız bu e-postayı yok sayın.`,
              idempotencyKey,
            });
            if (!result.ok) {
              await ctx?.context.internalAdapter.deleteVerificationByIdentifier(identifier);
              throw APIError.fromStatus("SERVICE_UNAVAILABLE", { message: "E-posta gönderilemedi." });
            }
          } catch (cause) {
            options.onDeliveryFailure?.();
            throw cause;
          }
        },
      }),
      {
        id: "account-enrollment",
        endpoints: {
          issueAccountSession: createAuthEndpoint.serverOnly({ method: "POST", body: z.object({ userId: z.string() }) }, async (ctx) => {
            const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
            if (!user?.emailVerified || !normalizeEmail(user.email)) throw APIError.fromStatus("UNAUTHORIZED", { message: "Verification required" });
            const session = await ctx.context.internalAdapter.createSession(user.id);
            await setSessionCookie(ctx, { session, user });
            return ctx.json({ success: true });
          }),
        },
      },
    ],
    advanced: {
      useSecureCookies: new URL(origin).protocol === "https:",
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    logger: { disabled: true },
  });
}
