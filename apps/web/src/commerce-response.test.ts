import { expect, test } from "bun:test";
import type { OrderDetail, OrdersResponse, OverviewResponse, SalesOverviewResponse } from "@sepetkit/contracts/commerce";
import { parseOrderDetail, parseOrdersResponse, parseOverviewResponse, parseSalesOverviewResponse } from "./commerce-response";

const order = {
  id: "order", orderPublicId: "public-order", customerName: "Buyer", customerEmail: "buyer@example.test",
  amountMinor: 100, currency: "TRY", isTest: true, paymentStatus: "paid", fulfillmentStatus: "unfulfilled", createdAt: 1, paidAt: 1, fulfilledAt: null,
} satisfies OrdersResponse["items"][number];
const overview = {
  demoMode: true, revenue: [{ currency: "TRY", amountMinor: 100 }], paidOrders: 1, pendingOrders: 0, failedOrders: 0, unfulfilledOrders: 1,
  products: 1, liveProducts: 1, bindings: 1, recentOrders: [order], checklist: [{ id: "payment", label: "Payment", complete: true }],
} satisfies OverviewResponse;
const sales = {
  demoMode: true, timeZone: "Europe/Istanbul", from: "2026-10-19", through: "2026-10-19",
  days: [{ date: "2026-10-19", revenue: [{ currency: "TRY", amountMinor: 100 }], paidOrders: 1 }],
} satisfies SalesOverviewResponse;
const orders = { demoMode: true, items: [order], nextCursor: null } satisfies OrdersResponse;
const detail = {
  ...order, demoMode: true, storeName: "Store", customer: { name: "Buyer", email: "buyer@example.test", phone: "5551234567", address: "Buyer address" },
  consentAt: 1, publicationRevision: 1, siteRevision: 1,
  items: [{ productId: "product", name: "Product", unitPriceMinor: 100, quantity: 1, imageUrl: "" }],
  attempts: [{ attemptNumber: 1, merchantOid: "provider-order", status: "paid", createdAt: 1, releasedAt: null, settledAt: 1 }],
  notifications: [{ kind: "customer_paid", status: "pending", deliveryStatus: null, attempts: 0, errorCode: null, sentAt: null }],
} satisfies OrderDetail;

const boundaries: readonly { fixture: { demoMode: boolean }; parse: (input: unknown) => { demoMode: boolean } }[] = [
  { fixture: overview, parse: parseOverviewResponse },
  { fixture: sales, parse: parseSalesOverviewResponse },
  { fixture: orders, parse: parseOrdersResponse },
  { fixture: detail, parse: parseOrderDetail },
];

test("commerce boundaries preserve the server-owned demo mode for every dashboard response", () => {
  for (const { fixture, parse } of boundaries) {
    for (const demoMode of [false, true]) {
      const input = { ...fixture, demoMode };
      expect(parse(input)).toEqual(input);
    }
  }
  expect(parseOrdersResponse(orders).items[0]?.isTest).toBe(true);
  expect(parseOrderDetail(detail).isTest).toBe(true);
  expect(parseOverviewResponse(overview).recentOrders[0]?.isTest).toBe(true);
});

test("commerce boundaries reject absent or nonboolean demo mode without coercion", () => {
  for (const { fixture, parse } of boundaries) {
    const { demoMode: _demoMode, ...missing } = fixture;
    expect(() => parse(missing)).toThrow();
    for (const demoMode of [undefined, null, "true", "false", 0, 1]) {
      expect(() => parse({ ...fixture, demoMode })).toThrow();
    }
  }
});

test("commerce boundaries still reject malformed totals and order state", () => {
  expect(() => parseOverviewResponse({ ...overview, paidOrders: Infinity })).toThrow();
  expect(() => parseSalesOverviewResponse({ ...sales, days: [{ ...sales.days[0], paidOrders: "1" }] })).toThrow();
  expect(() => parseOrdersResponse({ ...orders, items: [{ ...order, isTest: "true" }] })).toThrow();
  expect(() => parseOrderDetail({ ...detail, fulfillmentStatus: "complete" })).toThrow();
});
