import { base64url, digest, hmac, randomCapability, sameSecret } from "./crypto";
import type { PaytrCredentials } from "../paytr";
import { OTP_POLICY } from "../auth";
import { DEMO_EMAIL, DEMO_USER_ID, object, text, type DevelopmentDatabase } from "./bootstrap";

type BoundaryRequest = Readonly<{ url: string; method: string; headers: { get(name: string): string | null }; text(): Promise<string> }>;
export interface DevelopmentPayment { token: string; merchantOid: string; form: string }
export interface DevelopmentMessage { id: string; recipient: string; subject: string; text: string; html: string; createdAt: number }
function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export class DevelopmentProviders {
  constructor(readonly db: DevelopmentDatabase, readonly origin: string, readonly credentials: PaytrCredentials, readonly resendKey: string) {}

  async initialize(): Promise<void> {
    await this.db.exec("CREATE TABLE IF NOT EXISTS development_payment (token TEXT PRIMARY KEY, merchant_oid TEXT NOT NULL UNIQUE, form TEXT NOT NULL, created_at INTEGER NOT NULL)");
    await this.db.exec("CREATE TABLE IF NOT EXISTS development_message (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, body TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, html TEXT NOT NULL, created_at INTEGER NOT NULL)");
  }

  async handle(request: BoundaryRequest): Promise<Response> {
    if (request.url === "https://www.paytr.com/odeme/api/get-token") return this.payment(request);
    if (request.url === "https://api.resend.com/emails") return this.email(request);
    throw new Error("Local demo denied an unexpected outbound request");
  }

  private async payment(request: BoundaryRequest): Promise<Response> {
    requireCondition(request.method === "POST" && request.headers.get("Content-Type")?.split(";")[0] === "application/x-www-form-urlencoded", "Invalid PayTR boundary");
    const encoded = await request.text();
    requireCondition(encoded.length <= 100_000, "PayTR form exceeds local boundary");
    const form = new URLSearchParams(encoded);
    const fields = ["merchant_id", "user_ip", "merchant_oid", "email", "payment_amount", "user_basket", "paytr_token", "no_installment", "max_installment", "currency", "test_mode", "user_name", "user_address", "user_phone", "merchant_ok_url", "merchant_fail_url", "timeout_limit", "debug_on", "lang"];
    requireCondition([...form.keys()].sort().join(",") === fields.sort().join(","), "Unexpected PayTR form fields");
    const { credentials } = this;
    requireCondition(form.get("merchant_id") === credentials.merchantId && form.get("test_mode") === "1", "Only persisted dummy credentials and test payments are simulated");
    requireCondition([form.get("no_installment"), form.get("max_installment"), form.get("timeout_limit"), form.get("debug_on"), form.get("lang")].join(",") === "1,0,30,0,tr", "Unexpected PayTR options");
    const merchantOid = text(form.get("merchant_oid"));
    const amount = text(form.get("payment_amount"));
    requireCondition(/^[A-Za-z0-9]{1,64}$/.test(merchantOid) && /^[1-9]\d*$/.test(amount) && Number.isSafeInteger(Number(amount)), "Invalid PayTR order or amount");
    requireCondition(["TL", "USD", "EUR"].includes(text(form.get("currency"))), "Invalid PayTR currency");
    const basket = text(form.get("user_basket"));
    const items: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(basket), character => character.charCodeAt(0))));
    requireCondition(Array.isArray(items) && items.length > 0 && items.length <= 50, "Invalid PayTR basket");
    let total = 0;
    for (const item of items) {
      requireCondition(Array.isArray(item) && item.length === 3 && typeof item[0] === "string" && typeof item[1] === "string" && /^\d+\.\d{2}$/.test(item[1]) && typeof item[2] === "number" && Number.isInteger(item[2]) && item[2] >= 1 && item[2] <= 99, "Invalid PayTR basket item");
      const [whole, minor] = item[1].split(".");
      total += (Number(whole) * 100 + Number(minor)) * item[2];
    }
    requireCondition(total === Number(amount), "PayTR basket amount differs from order");
    const signed = credentials.merchantId + form.get("user_ip") + merchantOid + form.get("email") + amount + basket + "1" + "0" + form.get("currency") + "1" + credentials.merchantSalt;
    const expected = await hmac(signed, credentials.merchantKey);
    requireCondition(sameSecret(form.get("paytr_token"), expected), "Invalid PayTR form signature");
    const returnUrl = new URL(text(form.get("merchant_ok_url")));
    requireCondition(returnUrl.origin === this.origin && returnUrl.pathname === "/checkout/result" && !returnUrl.search && returnUrl.hash.length > 1 && returnUrl.href === form.get("merchant_fail_url"), "Invalid PayTR return capability");
    const attempt = await this.db.prepare("SELECT pa.id FROM payment_attempt pa JOIN commerce_order co ON co.id=pa.order_id WHERE pa.merchant_oid=? AND co.is_test=1 AND co.amount_minor=? AND co.active_attempt_id=pa.id AND pa.status='preparing'").bind(merchantOid, Number(amount)).first();
    requireCondition(attempt, "PayTR form does not correspond to an admitted test attempt");
    const previous = await this.db.prepare("SELECT token,form FROM development_payment WHERE merchant_oid=?").bind(merchantOid).first<{ token: string; form: string }>();
    if (previous) {
      requireCondition(previous.form === encoded, "Local provider order was reused with another form");
      return Response.json({ status: "success", token: previous.token });
    }
    const token = `local_${randomCapability()}`;
    await this.db.prepare("INSERT OR IGNORE INTO development_payment(token,merchant_oid,form,created_at) VALUES(?,?,?,?)").bind(token, merchantOid, encoded, Date.now()).run();
    const accepted = await this.db.prepare("SELECT token,form FROM development_payment WHERE merchant_oid=?").bind(merchantOid).first<{ token: string; form: string }>();
    requireCondition(accepted?.form === encoded, "Conflicting concurrent payment form");
    return Response.json({ status: "success", token: accepted.token });
  }

  private async email(request: BoundaryRequest): Promise<Response> {
    requireCondition(request.method === "POST" && request.headers.get("Authorization") === `Bearer ${this.resendKey}`, "Invalid simulated email boundary");
    const body = await request.text();
    requireCondition(body.length <= 250_000, "Email exceeds local boundary");
    const message = object(JSON.parse(body));
    requireCondition(Array.isArray(message.to) && message.to.length === 1 && typeof message.to[0] === "string", "Invalid email recipients");
    const recipient = message.to[0];
    const subject = text(message.subject);
    const plain = text(message.text);
    const html = text(message.html);
    const key = text(request.headers.get("Idempotency-Key"));
    requireCondition(/^(?:(?:otp|enrollment):[A-Za-z0-9_-]{43}|sepetkit-paid-[0-9a-f-]+-(?:customer_paid|merchant_paid)|team-invite:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(key), "Invalid email idempotency key");
    const previous = await this.db.prepare("SELECT id,body FROM development_message WHERE idempotency_key=?").bind(key).first<{ id: string; body: string }>();
    if (previous) return previous.body === body ? Response.json({ id: previous.id }) : Response.json({ message: "Conflicting local email idempotency key" }, { status: 409 });
    const id = `local-email-${Array.from(await digest(key), byte => byte.toString(16).padStart(2, "0")).join("")}`;
    await this.db.prepare("INSERT OR IGNORE INTO development_message(id,idempotency_key,body,recipient,subject,text,html,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id, key, body, recipient, subject, plain, html, Date.now()).run();
    const accepted = await this.db.prepare("SELECT body FROM development_message WHERE id=?").bind(id).first<{ body: string }>();
    requireCondition(accepted?.body === body, "Conflicting concurrent email idempotency key");
    return Response.json({ id });
  }

  async activePayment(token: string): Promise<DevelopmentPayment | null> {
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
    return this.db.prepare("SELECT dp.token,dp.merchant_oid AS merchantOid,dp.form FROM development_payment dp JOIN payment_attempt pa ON pa.merchant_oid=dp.merchant_oid JOIN commerce_order co ON co.id=pa.order_id WHERE dp.token=? AND pa.provider_token=dp.token AND pa.id=co.active_attempt_id AND pa.status='released' AND co.payment_status='pending' AND co.is_test=1").bind(token).first<DevelopmentPayment>();
  }

  async callback(payment: DevelopmentPayment, status: "success" | "failed"): Promise<URLSearchParams> {
    const form = new URLSearchParams(payment.form);
    const amount = status === "success" ? text(form.get("payment_amount")) : "0";
    return new URLSearchParams({ merchant_oid: payment.merchantOid, status, total_amount: amount, hash: await hmac(payment.merchantOid + this.credentials.merchantSalt + status + amount, this.credentials.merchantKey), test_mode: "1", payment_type: "card", ...(status === "success" ? { payment_amount: amount, currency: text(form.get("currency")) } : { failed_reason_code: "local_demo_declined", failed_reason_msg: "Simulated payment declined" }) });
  }

  async activeDemoOtp(): Promise<string | null> {
    const identifier = `sign-in-otp-${DEMO_EMAIL}`;
    const issuance = await this.db.prepare("SELECT id,value FROM verification WHERE identifier=? AND expires_at>?").bind(identifier, Date.now()).first<{ id: string; value: string }>();
    if (!issuance) return null;
    const stored = /^([A-Za-z0-9_-]{43}):(0|[1-9]\d*)$/u.exec(issuance.value);
    if (!stored || Number(stored[2]) >= OTP_POLICY.allowedAttempts) return null;
    const key = `otp:${base64url(await digest(issuance.id))}`;
    const message = await this.db.prepare("SELECT dm.text FROM development_message dm JOIN verification v ON v.id=? AND v.identifier=? AND v.value=? AND v.expires_at>? JOIN user u ON u.id=? AND u.email=? AND u.email_verified=1 WHERE dm.idempotency_key=? AND dm.recipient=?").bind(issuance.id, identifier, issuance.value, Date.now(), DEMO_USER_ID, DEMO_EMAIL, key, DEMO_EMAIL).first<{ text: string }>();
    if (!message) return null;
    const otp = /^SepetKit doğrulama kodunuz: (\d{6})\n/u.exec(message.text)?.[1];
    if (!otp || base64url(await digest(otp)) !== stored[1]) return null;
    return otp;
  }

  async inbox(recipient: string | null = null): Promise<DevelopmentMessage[]> {
    return (await this.db.prepare("SELECT id,recipient,subject,text,html,created_at AS createdAt FROM development_message WHERE (? IS NULL OR recipient=?) ORDER BY created_at DESC,id LIMIT 200").bind(recipient, recipient).all<DevelopmentMessage>()).results;
  }
}
