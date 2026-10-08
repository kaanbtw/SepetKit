import { expect, test } from "bun:test";
import { buildPaytrForm, paytrPaymentProvider } from "./payment-provider";
const input = { credentials: { merchantId: "12345", merchantKey: "private-key", merchantSalt: "private-salt" }, merchantOid: "sk0123456789", customer: { name: "Ürün Müşteri", email: "buyer@example.com", phone: "+905551234567", address: "Address 123" }, items: [{ name: "Ürün", unitPriceMinor: 12345, quantity: 2 }], amountMinor: 24690, currency: "TRY" as const, isTest: true, allowLivePayments: false, userIp: "192.0.2.4", returnUrl: "https://app.example/checkout/result#capability" };
test("PayTR initiation signs exact server-side basket and disables installments", async () => { const form = await buildPaytrForm(input); expect(form.get("payment_amount")).toBe("24690"); expect(form.get("no_installment")).toBe("1"); expect(form.get("max_installment")).toBe("0"); expect(form.get("currency")).toBe("TL"); expect(form.get("test_mode")).toBe("1"); const key = await crypto.subtle.importKey("raw",new TextEncoder().encode(input.credentials.merchantKey),{name:"HMAC",hash:"SHA-256"},false,["sign"]); const message = input.credentials.merchantId+input.userIp+input.merchantOid+input.customer.email+"24690"+form.get("user_basket")+"1"+"0"+"TL"+"1"+input.credentials.merchantSalt; const signature = new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(message))); expect(form.get("paytr_token")).toBe(btoa(String.fromCharCode(...signature))); });
test("PayTR adapter blocks restricted live payments before network access", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = Object.assign(async () => {
    requests++;
    return Response.json({ status: "success", token: "intercepted-token" });
  }, { preconnect: originalFetch.preconnect });
  try {
    expect(await paytrPaymentProvider.initiate({ ...input, isTest: false })).toEqual({ kind: "blocked", code: "live_payments_disabled" });
    expect(requests).toBe(0);
    expect(await paytrPaymentProvider.initiate(input)).toEqual({ kind: "ready", token: "intercepted-token" });
    expect(requests).toBe(1);
    expect(await paytrPaymentProvider.initiate({ ...input, isTest: false, allowLivePayments: true })).toEqual({ kind: "ready", token: "intercepted-token" });
    expect(requests).toBe(2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test("PayTR form preserves admitted official customer limits without truncating snapshots", async () => {
  const customer = { name: "İ".repeat(60), email: `${"a".repeat(88)}@example.com`, phone: `+${"5".repeat(19)}`, address: "ş".repeat(400) };
  const form = await buildPaytrForm({ ...input, customer, isTest: false });
  expect(form.get("user_name")).toBe(customer.name);
  expect(form.get("email")).toBe(customer.email);
  expect(form.get("user_phone")).toBe(customer.phone);
  expect(form.get("user_address")).toBe(customer.address);
  expect(form.get("test_mode")).toBe("0");
});
