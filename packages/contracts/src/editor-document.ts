import type { AppearanceSnapshot } from "./cart-appearance.js";

export type Product = Readonly<{
  id: string;
  name: string;
  priceMinor: number;
  imageUrl?: string | null;
  description?: string;
  sku?: string;
  status?: "active" | "inactive" | "archived";
  metadata?: Readonly<Record<string, string>>;
}>;
export type Target = Readonly<{ pathname: string; selector: string }>;
export type ProductBinding = Readonly<{ kind: "existing"; id: string; productId: string; target: Target }>;
export type CartBinding = Readonly<{ kind: "cart"; id: string; target: Target }>;
export type Binding = ProductBinding | CartBinding;
export type StoreDocument = Readonly<{
  version: 1;
  storeName: string;
  currency: "TRY" | "USD" | "EUR";
  products: readonly Product[];
  bindings: readonly Binding[];
}>;
export type Draft = Readonly<{ siteRevision: number; revision: number; document: StoreDocument }>;
export type DraftSummary = Readonly<{
  draftRevision: number;
  productCount: number;
  bindingCount: number;
  hasSavedMapping: boolean;
}>;
export type LivePublication = Readonly<{
  siteRevision: number;
  revision: number;
  publishedAt: number | null;
  document: StoreDocument;
}>;
export type EditorReadResponse = Readonly<{
  draft: Draft;
  live: LivePublication;
  cartAppearance: AppearanceSnapshot;
  expiresAt: number;
}>;
export type EditorSessionResponse = Readonly<{
  token: string;
  merchantId: string;
  siteOrigin: string;
  websiteUrl: string;
  issuedAt: number;
  expiresAt: number;
}>;
export type EditorPublishResponse = EditorReadResponse & Readonly<{ outcome: "published" | "already-published" }>;

export function isUuid(input: unknown): input is string {
  return typeof input === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input);
}

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("invalid_input");
  return input as Record<string, unknown>;
}

export function parseStoreDocument(input: unknown): StoreDocument {
  const value = object(input);
  if (value.version !== 1 || typeof value.storeName !== "string" || !value.storeName.trim() ||
      value.storeName.length > 120 || (value.currency !== "TRY" && value.currency !== "USD" && value.currency !== "EUR") ||
      !Array.isArray(value.products) || !Array.isArray(value.bindings)) {
    throw new TypeError("invalid_input");
  }
  const products: Product[] = value.products.map(item => {
    const product = object(item);
    if (!isUuid(product.id) || typeof product.name !== "string" || !product.name.trim() ||
        product.name.length > 120 || typeof product.priceMinor !== "number" ||
        !Number.isSafeInteger(product.priceMinor) || product.priceMinor < 1) {
      throw new TypeError("invalid_input");
    }
    if (product.status !== undefined && product.status !== "active" && product.status !== "inactive" && product.status !== "archived") {
      throw new TypeError("invalid_input");
    }
    if (product.imageUrl !== undefined && product.imageUrl !== null && typeof product.imageUrl !== "string") {
      throw new TypeError("invalid_input");
    }
    if (product.imageUrl) {
      const image = new URL(String(product.imageUrl));
      const local = (image.hostname === "localhost" || image.hostname === "127.0.0.1") && image.protocol === "http:";
      if ((image.protocol !== "https:" && !local) || image.username || image.password) throw new TypeError("invalid_input");
    }
    if (product.description !== undefined && (typeof product.description !== "string" || product.description.length > 4000) ||
        product.sku !== undefined && (typeof product.sku !== "string" || product.sku.length > 120)) {
      throw new TypeError("invalid_input");
    }
    const metadata = product.metadata === undefined ? undefined : object(product.metadata);
    if (metadata && (Object.keys(metadata).length > 32 || Object.entries(metadata).some(([key, entry]) =>
        key.length > 80 || typeof entry !== "string" || entry.length > 500) || JSON.stringify(metadata).length > 8192)) {
      throw new TypeError("invalid_input");
    }
    return {
      id: product.id,
      name: product.name,
      priceMinor: product.priceMinor,
      ...(product.imageUrl !== undefined ? { imageUrl: product.imageUrl as string | null } : {}),
      ...(product.description !== undefined ? { description: product.description as string } : {}),
      ...(product.sku !== undefined ? { sku: product.sku as string } : {}),
      ...(product.status !== undefined ? { status: product.status } : {}),
      ...(metadata ? { metadata: metadata as Record<string, string> } : {}),
    };
  });
  const productIds = new Set(products.map(product => product.id));
  if (productIds.size !== products.length) throw new TypeError("invalid_input");
  const positions = new Set<string>();
  const bindingIds = new Set<string>();
  const bindings: Binding[] = value.bindings.map(item => {
    const binding = object(item);
    const target = object(binding.target);
    const keys = binding.kind === "existing" ? ["kind", "id", "productId", "target"] : ["kind", "id", "target"];
    if ((binding.kind !== "existing" && binding.kind !== "cart") ||
        Object.keys(binding).some(key => !keys.includes(key)) ||
        Object.keys(target).some(key => !["pathname", "selector"].includes(key)) ||
        !isUuid(binding.id) ||
        binding.kind === "existing" && (!isUuid(binding.productId) || !productIds.has(binding.productId)) ||
        typeof target.pathname !== "string" || !target.pathname.startsWith("/") ||
        target.pathname.length > 2048 || /[?#\s\u0000-\u001f\u007f]/.test(target.pathname) ||
        typeof target.selector !== "string" || !target.selector.trim() || target.selector.length > 512 ||
        /[\u0000-\u001f\u007f]/.test(target.selector)) {
      throw new TypeError("invalid_input");
    }
    const position = JSON.stringify([target.pathname, target.selector]);
    if (positions.has(position) || bindingIds.has(binding.id.toLowerCase())) throw new TypeError("invalid_input");
    positions.add(position);
    bindingIds.add(binding.id.toLowerCase());
    const parsedTarget = { pathname: target.pathname, selector: target.selector };
    if (binding.kind === "cart") return { kind: "cart", id: binding.id, target: parsedTarget };
    if (!isUuid(binding.productId)) throw new TypeError("invalid_input");
    return { kind: "existing", id: binding.id, productId: binding.productId, target: parsedTarget };
  });
  return { version: 1, storeName: value.storeName, currency: value.currency, products, bindings };
}
