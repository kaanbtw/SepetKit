import type { D1Database } from "@cloudflare/workers-types";
import { escapeHtml, sendEmail, type EmailDeliveryResult, type MailEnv } from "./mailer";
import type { CommerceCurrency, OrderItem } from "@sepetkit/contracts/commerce";

type OutboxEnv = MailEnv & { DB: D1Database };
type Delivery = typeof sendEmail;
type Lease = { id: string; orderId: string; kind: "customer_paid" | "merchant_paid"; recipient: string; idempotencyKey: string; attempts: number; firstAttemptAt: number };
type Receipt = { publicId: string; storeName: string; amountMinor: number; currency: CommerceCurrency; isTest: number; customerName: string; customerEmail: string; customerPhone: string; customerAddress: string };
const deduplicationWindow = 24 * 60 * 60 * 1000;

export async function consumeOutbox(env: OutboxEnv, deliver: Delivery = sendEmail): Promise<void> {
  const now = Date.now();
  await env.DB.prepare("UPDATE notification_outbox SET status='held',lease_token=NULL,lease_until=NULL,last_error='deduplication_window_elapsed' WHERE status IN('pending','leased') AND first_attempt_at IS NOT NULL AND first_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?)").bind(now - deduplicationWindow, now).run();
  const due = (await env.DB.prepare("SELECT id FROM notification_outbox WHERE (status='pending' AND available_at<=?) OR (status='leased' AND lease_until<=?) ORDER BY available_at,id LIMIT 20").bind(now, now).all<{ id: string }>()).results;
  for (const candidate of due) {
    const token = crypto.randomUUID(), attemptAt = Date.now();
    const claimed = await env.DB.prepare("UPDATE notification_outbox SET status='leased',lease_token=?,lease_until=?,attempts=attempts+1,first_attempt_at=COALESCE(first_attempt_at,?) WHERE id=? AND ((status='pending' AND available_at<=?) OR (status='leased' AND lease_until<=?)) AND (first_attempt_at IS NULL OR first_attempt_at>?)").bind(token, attemptAt + 120_000, attemptAt, candidate.id, attemptAt, attemptAt, attemptAt - deduplicationWindow).run();
    if (!claimed.meta.changes) continue;
    const lease = await env.DB.prepare("SELECT id,order_id AS orderId,kind,recipient,idempotency_key AS idempotencyKey,attempts,first_attempt_at AS firstAttemptAt FROM notification_outbox WHERE id=? AND status='leased' AND lease_token=?").bind(candidate.id, token).first<Lease>();
    if (!lease) continue;
    const order = await env.DB.prepare("SELECT public_id AS publicId,store_name AS storeName,amount_minor AS amountMinor,currency,is_test AS isTest,customer_name AS customerName,customer_email AS customerEmail,customer_phone AS customerPhone,customer_address AS customerAddress FROM commerce_order WHERE id=? AND payment_status='paid' AND paid_event_id IS NOT NULL").bind(lease.orderId).first<Receipt>();
    if (!order) { await env.DB.prepare("UPDATE notification_outbox SET status='held',last_error='order_not_paid',lease_token=NULL,lease_until=NULL WHERE id=? AND lease_token=?").bind(lease.id, token).run(); continue; }
    const items = (await env.DB.prepare("SELECT product_id AS productId,name,unit_price_minor AS unitPriceMinor,quantity,image_url AS imageUrl FROM commerce_order_item WHERE order_id=? ORDER BY product_id").bind(lease.orderId).all<OrderItem>()).results;
    const money = `${(order.amountMinor / 100).toFixed(2)} ${order.currency}`;
    const prefix = order.isTest ? "[TEST ÖDEMESİ] " : "";
    const subject = `${prefix}${lease.kind === "customer_paid" ? "Ödemeniz doğrulandı" : "Yeni ödenmiş sipariş"} — ${order.storeName}`;
    const lines = items.map(item => `${item.name} × ${item.quantity} — ${(item.unitPriceMinor * item.quantity / 100).toFixed(2)} ${order.currency}`);
    const merchantDetail = lease.kind === "merchant_paid" ? `\nMüşteri: ${order.customerName}\nE-posta: ${order.customerEmail}\nTelefon: ${order.customerPhone}\nAdres: ${order.customerAddress}` : "";
    const text = `${prefix}${order.storeName}\nSipariş: ${order.publicId}\nÖdeme doğrulandı.\n${lines.join("\n")}\nToplam: ${money}${merchantDetail}`;
    const html = `<h1>${escapeHtml(prefix + order.storeName)}</h1><p>Sipariş: ${escapeHtml(order.publicId)}</p><p>Ödeme doğrulandı.</p><ul>${lines.map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul><p>Toplam: ${escapeHtml(money)}</p>${merchantDetail ? `<p>${escapeHtml(merchantDetail).replaceAll("\n", "<br>")}</p>` : ""}`;
    let result: EmailDeliveryResult;
    try { result = await deliver(env, { to: lease.recipient, subject, html, text, idempotencyKey: lease.idempotencyKey }); }
    catch { result = { ok: false, retryable: true, code: "unavailable" }; }
    const completedAt = Date.now();
    if (result.ok) {
      await env.DB.prepare("UPDATE notification_outbox SET status='sent',sent_at=?,provider_message_id=?,last_error=NULL,lease_token=NULL,lease_until=NULL WHERE id=? AND status='leased' AND lease_token=?").bind(completedAt, result.providerId, lease.id, token).run();
    } else {
      const hold = !result.retryable || completedAt - lease.firstAttemptAt >= deduplicationWindow;
      const delay = Math.min(3_600_000, 60_000 * 2 ** Math.min(lease.attempts - 1, 6));
      await env.DB.prepare("UPDATE notification_outbox SET status=?,available_at=?,last_error=?,lease_token=NULL,lease_until=NULL WHERE id=? AND status='leased' AND lease_token=?").bind(hold ? "held" : "pending", completedAt + delay, result.code, lease.id, token).run();
    }
  }
}
