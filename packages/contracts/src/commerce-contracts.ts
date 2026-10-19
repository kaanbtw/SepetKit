export type PaymentMode = "test" | "live";
export type PaymentStatus = "pending" | "paid" | "failed" | "expired";
export type FulfillmentStatus = "unfulfilled" | "fulfilled";
export type CommerceCurrency = "TRY" | "USD" | "EUR";
export type CheckoutCustomer = Readonly<{ name: string; email: string; phone: string; address: string }>;
export type CheckoutRequest = Readonly<{
  merchantId: string; installationToken: string; siteRevision: number; publicationRevision: number;
  idempotencyKey: string; items: readonly { productId: string; quantity: number }[];
  customer: CheckoutCustomer; consent: true;
}>;
export type CheckoutContext = Readonly<{ storeName: string; privacyUrl: string | null; termsUrl: string | null; refundPolicyUrl: string | null }>;
export type OrderItem = Readonly<{ productId: string; name: string; unitPriceMinor: number; quantity: number; imageUrl: string }>;
export type BuyerOrderStatus = Readonly<{
  orderPublicId: string; status: PaymentStatus; fulfillmentStatus: FulfillmentStatus;
  paymentUrl: string | null; amountMinor: number; currency: CommerceCurrency; isTest: boolean;
  expiresAt: number; canRetry: boolean; paymentRestriction: "live_payments_disabled" | null;
}>;
export type CheckoutResponse = BuyerOrderStatus & Readonly<{
  orderAccessToken: string; statusUrl: string; items: readonly OrderItem[];
}>;
export type PaymentReadinessReason = "payment_credentials" | "checkout_disabled" | "site_unverified" | "owner_email_unverified" | "publication_required" | "live_payments_disabled";
export type PaymentSettingsResponse = Readonly<{
  configured: boolean; merchantId: string | null; merchantKey: string | null; merchantSalt: string | null;
  currency: CommerceCurrency;
  mode: PaymentMode; checkoutEnabled: boolean; livePaymentsAllowed: boolean; readiness: boolean;
  readinessReasons: readonly PaymentReadinessReason[]; callbackUrl: string; credentialVersion: string | null;
}>;
export type PaymentSettingsRequest = Readonly<{
  merchantId?: string; merchantKey?: string; merchantSalt?: string; mode: PaymentMode; checkoutEnabled: boolean;
}>;
export type OrderSummary = Readonly<{
  id: string; orderPublicId: string; customerName: string; customerEmail: string;
  amountMinor: number; currency: CommerceCurrency; isTest: boolean; paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus; createdAt: number; paidAt: number | null; fulfilledAt: number | null;
}>;
export type EmailDeliveryStatus = "sent" | "delivered" | "delayed" | "bounced" | "complained" | "failed" | "suppressed";
export type OrderNotification = Readonly<{
  kind: "customer_paid" | "merchant_paid";
  status: "pending" | "leased" | "sent" | "held";
  deliveryStatus: EmailDeliveryStatus | null;
  attempts: number;
  errorCode: string | null;
  sentAt: number | null;
}>;
export type OrderDetail = OrderSummary & Readonly<{
  demoMode: boolean;
  storeName: string; customer: CheckoutCustomer; consentAt: number; publicationRevision: number; siteRevision: number;
  items: readonly OrderItem[]; attempts: readonly {
    attemptNumber: number; merchantOid: string; status: string; createdAt: number; releasedAt: number | null; settledAt: number | null;
  }[];
  notifications: readonly OrderNotification[];
}>;
export type OrdersResponse = Readonly<{ demoMode: boolean; items: readonly OrderSummary[]; nextCursor: string | null }>;
export type OverviewResponse = Readonly<{
  demoMode: boolean;
  revenue: readonly { currency: CommerceCurrency; amountMinor: number }[];
  paidOrders: number; pendingOrders: number; failedOrders: number; unfulfilledOrders: number;
  products: number; liveProducts: number; bindings: number; recentOrders: readonly OrderSummary[];
  checklist: readonly { id: string; label: string; complete: boolean }[];
}>;
export type SalesOverviewResponse = Readonly<{
  demoMode: boolean;
  timeZone: string;
  from: string;
  through: string;
  days: readonly {
    date: string;
    revenue: readonly { currency: CommerceCurrency; amountMinor: number }[];
    paidOrders: number;
  }[];
}>;
