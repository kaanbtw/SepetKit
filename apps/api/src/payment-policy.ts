export const PAYMENTS_ENABLED = false;
export const PAYMENTS_UNAVAILABLE_MESSAGE = "Ödemeler şu anda kullanım dışı. Yeni ödeme işlemi başlatılamaz.";

export function paymentInitiationBoundary(request: Pick<Request, "url" | "method">): Response | null {
  const path = new URL(request.url).pathname;
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  const paymentMutation = mutation && (
    path === "/api/public/checkout" ||
    path === "/api/public/checkout/context" ||
    /^\/api\/public\/orders\/[^/]+\/retry$/.test(path) ||
    /^\/api\/merchants\/[^/]+\/payments(?:\/test)?$/.test(path) ||
    path === "/api/dev/payment-frame"
  );
  const simulatedPayment = /^\/dev\/payment\/[^/]+$/.test(path);
  if (PAYMENTS_ENABLED || !paymentMutation && !simulatedPayment) return null;
  return Response.json({
    code: "payments_unavailable",
    error: "payments_unavailable",
    message: PAYMENTS_UNAVAILABLE_MESSAGE,
  }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export function livePaymentsAllowed(env: Readonly<{ APP_ENV?: string; ALLOW_LIVE_PAYMENTS?: string }>): boolean {
  return env.APP_ENV === "production" && env.ALLOW_LIVE_PAYMENTS === "1";
}
