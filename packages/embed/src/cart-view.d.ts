import type { CartAppearance } from '@sepetkit/contracts/cart-appearance';
export interface CartItem { productId: string; quantity: number }
export interface CheckoutContext { merchantId: string; installationToken: string; siteRevision: number; publicationRevision: number }
export interface CheckoutHandoff extends CheckoutContext { idempotencyKey: string; items: CartItem[]; returnUrl: string }
export interface CartController { open(opener: HTMLElement): void; close(): void; preview(anchor: HTMLElement): void; leavePreview(anchor: HTMLElement, relatedTarget: EventTarget | null): void; dismissPreview(): void; addProduct(id: string): void; getItems(): CartItem[]; confirmPaid(purchased: readonly CartItem[]): void; dispose(): void }
export function parseStoredCart(raw: unknown, siteRevision?: number): CartItem[];
export function checkoutHandoff(context: CheckoutContext, items: readonly CartItem[], idempotencyKey: string, returnUrl: string): CheckoutHandoff;
export function subtractPurchased(items: readonly CartItem[], purchased: readonly CartItem[]): CartItem[];
export function mountCart(options: {
  container: HTMLElement;
  document: { storeName: string; currency: 'TRY' | 'USD' | 'EUR'; products: readonly { id: string; name: string; priceMinor: number; imageUrl?: string | null }[] };
  appearance: CartAppearance;
  active: () => boolean;
  persistence?: { key: string; siteRevision: number; initialItems?: readonly CartItem[] };
  checkout?: { enabled: boolean; providerReady: boolean; launch(items: readonly CartItem[]): void };
  onEvent?: (type: 'cart-change' | 'cart-open' | 'cart-close' | 'checkout-start' | 'checkout-paid', detail: { itemCount: number; quantity: number }) => void;
}): CartController;
