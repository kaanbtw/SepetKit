import type { CheckoutCustomer, CommerceCurrency } from "@sepetkit/contracts/commerce";
import { paytrBasket, type PaymentBasketItem, type PaytrCredentials } from "./paytr";
import type { ProviderTransport } from "./mailer";

export type PaymentInitiation = Readonly<{
  credentials: PaytrCredentials; merchantOid: string; customer: CheckoutCustomer;
  items: readonly PaymentBasketItem[]; amountMinor: number; currency: CommerceCurrency;
  isTest: boolean; allowLivePayments: boolean; userIp: string; returnUrl: string;
}>;
export type PaymentInitiationResult =
  | Readonly<{ kind: "ready"; token: string }>
  | Readonly<{ kind: "blocked"; code: "live_payments_disabled" }>
  | Readonly<{ kind: "failed"; code: "provider_rejected" }>
  | Readonly<{ kind: "ambiguous"; code: "provider_unavailable" }>;
export interface PaymentProvider { initiate(input: PaymentInitiation): Promise<PaymentInitiationResult> }

export async function buildPaytrForm(input: PaymentInitiation): Promise<URLSearchParams> {
  const basket = paytrBasket(input.items);
  const currency = input.currency === "TRY" ? "TL" : input.currency;
  const testMode = input.isTest ? "1" : "0";
  const message = input.credentials.merchantId + input.userIp + input.merchantOid + input.customer.email +
    input.amountMinor + basket + "1" + "0" + currency + testMode + input.credentials.merchantSalt;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(input.credentials.merchantKey),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  const form = new URLSearchParams({
    merchant_id: input.credentials.merchantId, user_ip: input.userIp, merchant_oid: input.merchantOid,
    email: input.customer.email, payment_amount: String(input.amountMinor), user_basket: basket,
    paytr_token: btoa(String.fromCharCode(...signature)), no_installment: "1", max_installment: "0",
    currency, test_mode: testMode, user_name: input.customer.name, user_address: input.customer.address,
    user_phone: input.customer.phone, merchant_ok_url: input.returnUrl, merchant_fail_url: input.returnUrl,
    timeout_limit: "30", debug_on: "0", lang: "tr",
  });
  return form;
}

export function createPaytrPaymentProvider(transport: ProviderTransport = request => fetch(request)): PaymentProvider {
  return {
  async initiate(input) {
    if (!input.isTest && !input.allowLivePayments) return { kind: "blocked", code: "live_payments_disabled" };
    try {
      const response = await transport(new Request("https://www.paytr.com/odeme/api/get-token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: await buildPaytrForm(input), signal: AbortSignal.timeout(20_000), redirect: "manual",
      }));
      if (!response.ok || Number(response.headers.get("Content-Length") ?? 0) > 8192) {
        return { kind: "ambiguous", code: "provider_unavailable" };
      }
      const reader = response.body?.getReader();
      if (!reader) return { kind: "ambiguous", code: "provider_unavailable" };
      const buffer = new Uint8Array(8192); let size = 0;
      try {
        while (true) {
          const chunk = await reader.read(); if (chunk.done) break;
          if (size + chunk.value.length > buffer.length) { await reader.cancel(); return { kind: "ambiguous", code: "provider_unavailable" }; }
          buffer.set(chunk.value, size); size += chunk.value.length;
        }
      } finally { reader.releaseLock(); }
      const result: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
      if (result && typeof result === "object" && "status" in result) {
        if (result.status === "success" && "token" in result && typeof result.token === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(result.token)) {
          return { kind: "ready", token: result.token };
        }
        if (result.status === "failed") return { kind: "failed", code: "provider_rejected" };
      }
      return { kind: "ambiguous", code: "provider_unavailable" };
    } catch { return { kind: "ambiguous", code: "provider_unavailable" }; }
  },
  };
}

export const paytrPaymentProvider = createPaytrPaymentProvider();
