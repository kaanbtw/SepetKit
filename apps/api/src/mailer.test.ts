import { describe, expect, test } from "bun:test";
import { escapeHtml, sendEmail } from "./mailer";

const env = { RESEND_API_KEY: "re_test_only", RESEND_FROM_EMAIL: "noreply@example.com", RESEND_FROM_NAME: "SepetKit" };
const message = { to: "owner@example.com", subject: "Kodunuz", html: "<p>123456</p>", text: "123456", idempotencyKey: "otp:proof-1" };

describe("platform mail delivery", () => {
  test("escapes buyer supplied HTML", () => {
    expect(escapeHtml('<img src="x" onerror=\'x\'>&')).toBe("&lt;img src=&quot;x&quot; onerror=&#39;x&#39;&gt;&amp;");
  });
  test("fails closed before fetch for missing configuration and header injection", async () => {
    expect(await sendEmail({ ...env, RESEND_API_KEY: "" }, message)).toEqual({ ok: false, retryable: false, code: "configuration" });
    expect(await sendEmail(env, { ...message, to: "victim@example.com\nBcc:x@example.com" })).toEqual({ ok: false, retryable: false, code: "invalid_message" });
  });
  test("does not expose provider errors or falsely acknowledge failed delivery", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(async () => new Response("private provider error", { status: 429 }), { preconnect: original.preconnect });
    try { expect(await sendEmail(env, message)).toEqual({ ok: false, retryable: true, code: "unavailable" }); }
    finally { globalThis.fetch = original; }
  });
});
