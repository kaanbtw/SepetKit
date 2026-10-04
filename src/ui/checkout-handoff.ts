export type CheckoutHandoff = Readonly<{ merchantId: string; installationToken: string; siteRevision: number; publicationRevision: number; idempotencyKey: string; items: readonly { productId: string; quantity: number }[]; returnUrl: string }>;
export type BuyerCapability = Readonly<{ orderPublicId: string; orderAccessToken: string; statusUrl: string }>;
export function parseCheckoutHandoff(input: unknown): CheckoutHandoff {
  if (!input || typeof input !== "object" || !("merchantId" in input) || typeof input.merchantId !== "string" || !input.merchantId || !("installationToken" in input) || typeof input.installationToken !== "string" || !input.installationToken || !("idempotencyKey" in input) || typeof input.idempotencyKey !== "string" || !input.idempotencyKey || !("siteRevision" in input) || typeof input.siteRevision !== "number" || !Number.isSafeInteger(input.siteRevision) || input.siteRevision < 1 || !("publicationRevision" in input) || typeof input.publicationRevision !== "number" || !Number.isSafeInteger(input.publicationRevision) || input.publicationRevision < 1 || !("returnUrl" in input) || typeof input.returnUrl !== "string" || !("items" in input) || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 50) throw new Error("Geçersiz sepet bağlantısı.");
  const url = new URL(input.returnUrl);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.origin !== input.returnUrl) throw new Error("Geçersiz mağaza adresi.");
  const ids = new Set<string>();
  const items = input.items.map((item: unknown) => {
    if (!item || typeof item !== "object" || !("productId" in item) || typeof item.productId !== "string" || !item.productId || !("quantity" in item) || typeof item.quantity !== "number" || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 || ids.has(item.productId)) throw new Error("Geçersiz sepet ürünleri.");
    ids.add(item.productId); return { productId: item.productId, quantity: item.quantity };
  });
  return { merchantId: input.merchantId, installationToken: input.installationToken, siteRevision: input.siteRevision, publicationRevision: input.publicationRevision, idempotencyKey: input.idempotencyKey, returnUrl: input.returnUrl, items };
}
export function trustedPaymentUrl(input: string): string {
  const url = new URL(input);
  if (url.protocol !== "https:" || url.hostname !== "www.paytr.com" || url.port || url.username || url.password || !url.pathname.startsWith("/odeme/guvenli/")) throw new Error("Güvenli ödeme adresi doğrulanamadı.");
  return url.href;
}
export function verifiedPaidMessage(handoff: CheckoutHandoff, checkout: BuyerCapability, status: string) {
  return status === "paid" ? { type: "sepet-checkout", version: 1, action: "paid", merchantId: handoff.merchantId, idempotencyKey: handoff.idempotencyKey, orderPublicId: checkout.orderPublicId, orderAccessToken: checkout.orderAccessToken, statusUrl: checkout.statusUrl } : null;
}
export function parseMoneyInput(input: string): number {
  if (!/^\d{1,8}([.,]\d{1,2})?$/.test(input.trim())) throw new Error("En fazla iki ondalık basamaklı pozitif fiyat girin.");
  const [whole = "", fraction = ""] = input.trim().replace(',', '.').split('.');
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(value) || value < 1 || value > 1_000_000_000) throw new Error("Geçersiz fiyat.");
  return value;
}
