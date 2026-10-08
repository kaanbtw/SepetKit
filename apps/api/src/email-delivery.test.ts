import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHmac } from "node:crypto";
import type { D1Database } from "@cloudflare/workers-types";
import { expireEmailDelivery, handleEmailDeliveryRequest, verifyResendWebhook } from "./email-delivery";

const key = Buffer.alloc(24, 5);
const secret = `whsec_${key.toString("base64")}`;
function signed(body: string, timestamp = Math.floor(Date.now() / 1000), id = "msg_native_delivery") {
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return new Request("https://shop.example/api/email/resend/webhook", {
    method: "POST", body,
    headers: { "Content-Type": "application/json", "svix-id": id, "svix-timestamp": String(timestamp), "svix-signature": `v1,${signature}` },
  });
}
function event(type: string, occurredAt: number, messageId = "provider-email-1") {
  return JSON.stringify({ type, created_at: new Date(occurredAt).toISOString(), data: { email_id: messageId, to: ["private@example.com"], subject: "Private customer receipt" } });
}
async function fixture() {
  const sqlite = new Database(":memory:");
  sqlite.exec(await Bun.file(new URL("../../../drizzle/0010_email_delivery.sql", import.meta.url)).text());
  const DB = {
    prepare(sql: string) {
      let values: (string | number | null)[] = [];
      return {
        bind(...bindings: (string | number | null)[]) { values = bindings; return this; },
        async run() { return sqlite.query(sql).run(...values); },
      };
    },
  } as unknown as D1Database;
  return { sqlite, env: { DB, RESEND_WEBHOOK_SECRET: secret } };
}

describe("authenticated Resend delivery events", () => {
  test("matches the published Svix vector, including exact raw body bytes", async () => {
    const body = '{"event_type":"ping","data":{"success":true}}';
    const request = new Request("https://example.com", { headers: {
      "svix-id": "msg_loFOjxBNrRLzqYUf", "svix-timestamp": "1731705121",
      "svix-signature": "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
    } });
    expect(await verifyResendWebhook(request, "whsec_plJ3nmyCDGBKInavdOK15jsl", new TextEncoder().encode(body), 1731705121000)).toBe(true);
    expect(await verifyResendWebhook(request, "whsec_plJ3nmyCDGBKInavdOK15jsl", new TextEncoder().encode(body + " "), 1731705121000)).toBe(false);
  });
  test("rejects expired signatures and permits a valid v1 key during provider rotation", async () => {
    const now = Date.now();
    const body = event("email.delivered", now);
    expect(await verifyResendWebhook(signed(body, Math.floor(now / 1000) - 301), secret, new TextEncoder().encode(body), now)).toBe(false);
    const request = signed(body);
    request.headers.set("svix-signature", `v2,unsupported v1,${Buffer.alloc(32).toString("base64")} ${request.headers.get("svix-signature")}`);
    expect(await verifyResendWebhook(request, secret, new TextEncoder().encode(body), now)).toBe(true);
  });
  test("forged events cannot mutate delivery state; duplicate/out-of-order events cannot resurrect a suppressed receipt", async () => {
    const { sqlite, env } = await fixture();
    try {
      const now = Date.now() - 5000;
      const rejected = signed(event("email.delivered", now));
      rejected.headers.set("svix-signature", `v1,${Buffer.alloc(32).toString("base64")}`);
      expect((await handleEmailDeliveryRequest(rejected, env))?.status).toBe(400);
      expect(sqlite.query("SELECT COUNT(*) AS count FROM email_delivery").get()).toEqual({ count: 0 });
      const deliver = (type: string, time: number) => handleEmailDeliveryRequest(signed(event(type, time)), env);
      expect((await deliver("email.delivered", now))?.status).toBe(200);
      await deliver("email.delivery_delayed", now + 1000);
      expect(sqlite.query("SELECT status FROM email_delivery").get()).toEqual({ status: "delivered" });
      await deliver("email.suppressed", now + 2000);
      await deliver("email.suppressed", now + 2000);
      await deliver("email.sent", now + 3000);
      await deliver("email.delivered", now + 4000);
      expect(sqlite.query("SELECT * FROM email_delivery").all()).toEqual([
        { provider_message_id: "provider-email-1", status: "suppressed", occurred_at: now + 2000, received_at: expect.any(Number) },
      ]);
    } finally { sqlite.close(); }
  });
  test("bounds signed payloads and expires delivery metadata without accepting stale event resurrection", async () => {
    const { sqlite, env } = await fixture();
    try {
      const old = Date.now() - 31 * 24 * 60 * 60 * 1000;
      sqlite.query("INSERT INTO email_delivery VALUES(?,?,?,?)").run("old-message", "bounced", old, old);
      const tooLarge = JSON.stringify({ padding: "x".repeat(33000) });
      expect((await handleEmailDeliveryRequest(signed(tooLarge), env))?.status).toBe(413);
      await expireEmailDelivery(env);
      expect((await handleEmailDeliveryRequest(signed(event("email.sent", old, "old-message")), env))?.status).toBe(200);
      expect(sqlite.query("SELECT COUNT(*) AS count FROM email_delivery").get()).toEqual({ count: 0 });
    } finally { sqlite.close(); }
  });
});
