import { expect, test } from "bun:test";
import { parseCheckoutHandoff, parseMoneyInput, trustedPaymentUrl, verifiedPaidMessage } from "./checkout-handoff";

const handoff = { merchantId: "store-1", installationToken: "token", siteRevision: 1, publicationRevision: 2, idempotencyKey: "nonce-123", items: [{ productId: "product-1", quantity: 2 }], returnUrl: "https://shop.example" };
test("checkout handoff drops untrusted prices and rejects duplicate quantities", () => {
  expect(parseCheckoutHandoff({ ...handoff, items: [{ ...handoff.items[0], priceMinor: 1 }] }).items).toEqual(handoff.items);
  expect(() => parseCheckoutHandoff({ ...handoff, items: [...handoff.items, ...handoff.items] })).toThrow();
  expect(() => parseCheckoutHandoff({ ...handoff, items: [{ productId: "p", quantity: 100 }] })).toThrow();
});
test("checkout refuses token exfiltration return URLs", () => {
  expect(() => parseCheckoutHandoff({ ...handoff, returnUrl: "https://user:password@shop.example" })).toThrow();
  expect(() => parseCheckoutHandoff({ ...handoff, returnUrl: "javascript:alert(1)" })).toThrow();
});
test("only authenticated paid status permits cart clear message", () => {
  const checkout = { orderPublicId: "order", orderAccessToken: "capability", statusUrl: "/api/public/orders/order/status" };
  expect(verifiedPaidMessage(handoff, checkout, "pending")).toBeNull();
  expect(verifiedPaidMessage(handoff, checkout, "failed")).toBeNull();
  expect(verifiedPaidMessage(handoff, checkout, "paid")?.action).toBe("paid");
});
test("provider iframe and exact decimal prices reject dangerous inputs", () => {
  expect(trustedPaymentUrl("https://www.paytr.com/odeme/guvenli/token")).toContain("paytr.com");
  expect(() => trustedPaymentUrl("https://paytr.com.attacker.test/odeme/guvenli/token")).toThrow();
  expect(parseMoneyInput("12,34")).toBe(1234);
  expect(() => parseMoneyInput("1.001")).toThrow();
});
