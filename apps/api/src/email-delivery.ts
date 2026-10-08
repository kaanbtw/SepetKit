import type { D1Database } from "@cloudflare/workers-types";
import type { EmailDeliveryStatus } from "@sepetkit/contracts/commerce";
import { inputBytes, json, record } from "./contracts";

export interface EmailDeliveryEnv {
  DB: D1Database;
  RESEND_WEBHOOK_SECRET?: string;
}

const events: Readonly<Record<string, EmailDeliveryStatus>> = {
  "email.sent": "sent",
  "email.delivered": "delivered",
  "email.delivery_delayed": "delayed",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.failed": "failed",
  "email.suppressed": "suppressed",
};
const retention = 30 * 24 * 60 * 60 * 1000;
const rank = "CASE status WHEN 'sent' THEN 0 WHEN 'delayed' THEN 1 WHEN 'delivered' THEN 2 WHEN 'failed' THEN 3 WHEN 'bounced' THEN 4 WHEN 'suppressed' THEN 5 WHEN 'complained' THEN 6 END";
const incomingRank = rank.replaceAll("status", "excluded.status");

function base64(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 === 1) return null;
  try {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function verifyResendWebhook(request: Request, secret: string, payload: Uint8Array, now = Date.now()): Promise<boolean> {
  const id = request.headers.get("svix-id") ?? "";
  const timestamp = request.headers.get("svix-timestamp") ?? "";
  const signatures = request.headers.get("svix-signature") ?? "";
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !/^\d{1,12}$/.test(timestamp) ||
    Math.abs(Number(timestamp) * 1000 - now) > 300_000 || signatures.length > 1024 ||
    !secret.startsWith("whsec_") || secret.length > 94) return false;
  const keyBytes = base64(secret.slice(6));
  if (!keyBytes || keyBytes.byteLength < 16 || keyBytes.byteLength > 64) return false;
  const entries = signatures.split(" ");
  if (entries.length > 16) return false;
  const prefix = new TextEncoder().encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(prefix.byteLength + payload.byteLength);
  signed.set(prefix);
  signed.set(payload, prefix.byteLength);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  let verified = false;
  for (const entry of entries) {
    if (!entry.startsWith("v1,")) continue;
    const signature = base64(entry.slice(3));
    if (signature?.byteLength === 32 && await crypto.subtle.verify("HMAC", key, signature, signed)) verified = true;
  }
  return verified;
}

export async function handleEmailDeliveryRequest(request: Request, env: EmailDeliveryEnv): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/api/email/resend/webhook") return null;
  if (request.method !== "POST") return json({ code: "method_not_allowed" }, 405);
  if (!env.RESEND_WEBHOOK_SECRET) return json({ code: "email_delivery_configuration" }, 503);
  let messageId: string;
  let status: EmailDeliveryStatus;
  let occurredAt: number;
  const now = Date.now();
  try {
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new TypeError();
    const payload = await inputBytes(request, 32_768);
    if (!await verifyResendWebhook(request, env.RESEND_WEBHOOK_SECRET, payload, now)) return json({ code: "invalid_signature" }, 400);
    const event = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload)));
    if (typeof event.type !== "string" || !Object.hasOwn(events, event.type)) return json({ ok: true });
    status = events[event.type]!;
    const data = record(event.data);
    if (typeof data.email_id !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(data.email_id) || typeof event.created_at !== "string") throw new TypeError();
    messageId = data.email_id;
    occurredAt = Date.parse(event.created_at);
    if (!Number.isFinite(occurredAt) || occurredAt > now + 300_000) throw new TypeError();
    if (occurredAt < now - retention) return json({ ok: true });
  } catch (error) {
    return json({ code: error instanceof RangeError ? "input_too_large" : "invalid_webhook" }, error instanceof RangeError ? 413 : 400);
  }
  await env.DB.prepare(`INSERT INTO email_delivery(provider_message_id,status,occurred_at,received_at) VALUES(?,?,?,?) ON CONFLICT(provider_message_id) DO UPDATE SET status=excluded.status,occurred_at=excluded.occurred_at,received_at=excluded.received_at WHERE (${incomingRank})>(${rank}) OR ((${incomingRank})=(${rank}) AND excluded.occurred_at>email_delivery.occurred_at)`).bind(messageId, status, occurredAt, now).run();
  return json({ ok: true });
}

export async function expireEmailDelivery(env: EmailDeliveryEnv): Promise<void> {
  await env.DB.prepare("DELETE FROM email_delivery WHERE provider_message_id IN (SELECT provider_message_id FROM email_delivery WHERE received_at<? ORDER BY received_at LIMIT 500)").bind(Date.now() - retention).run();
}
