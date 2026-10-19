import type { OrderDetail, OrderSummary, OrdersResponse, OverviewResponse, SalesOverviewResponse } from "@sepetkit/contracts/commerce";

function invalid(): never { throw new Error("Mağaza yanıtı doğrulanamadı. Lütfen tekrar deneyin."); }
function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown): string { return typeof value === "string" ? value : invalid(); }
function numeric(value: unknown): number { return typeof value === "number" && Number.isFinite(value) ? value : invalid(); }
function flag(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
function nullable<T>(value: unknown, parse: (value: unknown) => T): T | null { return value === null ? null : parse(value); }
function list<T>(value: unknown, parse: (value: unknown) => T): T[] { return Array.isArray(value) ? value.map(parse) : invalid(); }
function choice<const T extends string>(value: unknown, choices: readonly T[]): T {
  const match = choices.find(item => item === value);
  return match === undefined ? invalid() : match;
}
function currency(value: unknown) { return choice(value, ["TRY", "USD", "EUR"]); }
function revenue(input: unknown): OverviewResponse["revenue"][number] {
  const value = record(input);
  return { currency: currency(value.currency), amountMinor: numeric(value.amountMinor) };
}
function order(input: unknown): OrderSummary {
  const value = record(input);
  return {
    id: text(value.id), orderPublicId: text(value.orderPublicId), customerName: text(value.customerName), customerEmail: text(value.customerEmail),
    amountMinor: numeric(value.amountMinor), currency: currency(value.currency), isTest: flag(value.isTest),
    paymentStatus: choice(value.paymentStatus, ["pending", "paid", "failed", "expired"]), fulfillmentStatus: choice(value.fulfillmentStatus, ["unfulfilled", "fulfilled"]),
    createdAt: numeric(value.createdAt), paidAt: nullable(value.paidAt, numeric), fulfilledAt: nullable(value.fulfilledAt, numeric),
  };
}

export function parseOverviewResponse(input: unknown): OverviewResponse {
  const value = record(input);
  return {
    demoMode: flag(value.demoMode),
    revenue: list(value.revenue, revenue),
    paidOrders: numeric(value.paidOrders), pendingOrders: numeric(value.pendingOrders), failedOrders: numeric(value.failedOrders), unfulfilledOrders: numeric(value.unfulfilledOrders),
    products: numeric(value.products), liveProducts: numeric(value.liveProducts), bindings: numeric(value.bindings), recentOrders: list(value.recentOrders, order),
    checklist: list(value.checklist, input => { const item = record(input); return { id: text(item.id), label: text(item.label), complete: flag(item.complete) }; }),
  };
}

export function parseSalesOverviewResponse(input: unknown): SalesOverviewResponse {
  const value = record(input);
  return {
    demoMode: flag(value.demoMode), timeZone: text(value.timeZone), from: text(value.from), through: text(value.through),
    days: list(value.days, input => {
      const day = record(input);
      return { date: text(day.date), revenue: list(day.revenue, revenue), paidOrders: numeric(day.paidOrders) };
    }),
  };
}

export function parseOrdersResponse(input: unknown): OrdersResponse {
  const value = record(input);
  return { demoMode: flag(value.demoMode), items: list(value.items, order), nextCursor: nullable(value.nextCursor, text) };
}

export function parseOrderDetail(input: unknown): OrderDetail {
  const value = record(input);
  const customer = record(value.customer);
  return {
    ...order(value), demoMode: flag(value.demoMode), storeName: text(value.storeName),
    customer: { name: text(customer.name), email: text(customer.email), phone: text(customer.phone), address: text(customer.address) },
    consentAt: numeric(value.consentAt), publicationRevision: numeric(value.publicationRevision), siteRevision: numeric(value.siteRevision),
    items: list(value.items, input => {
      const item = record(input);
      return { productId: text(item.productId), name: text(item.name), unitPriceMinor: numeric(item.unitPriceMinor), quantity: numeric(item.quantity), imageUrl: text(item.imageUrl) };
    }),
    attempts: list(value.attempts, input => {
      const attempt = record(input);
      return { attemptNumber: numeric(attempt.attemptNumber), merchantOid: text(attempt.merchantOid), status: text(attempt.status), createdAt: numeric(attempt.createdAt), releasedAt: nullable(attempt.releasedAt, numeric), settledAt: nullable(attempt.settledAt, numeric) };
    }),
    notifications: list(value.notifications, input => {
      const notification = record(input);
      return {
        kind: choice(notification.kind, ["customer_paid", "merchant_paid"]), status: choice(notification.status, ["pending", "leased", "sent", "held"]),
        deliveryStatus: nullable(notification.deliveryStatus, value => choice(value, ["sent", "delivered", "delayed", "bounced", "complained", "failed", "suppressed"])),
        attempts: numeric(notification.attempts), errorCode: nullable(notification.errorCode, text), sentAt: nullable(notification.sentAt, numeric),
      };
    }),
  };
}
