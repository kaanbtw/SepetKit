export type Product = Readonly<{ id: string; name: string; priceMinor: number }>;
export type Target = Readonly<{ pathname: string; selector: string }>;
export type Binding =
  | Readonly<{ kind: "existing"; id: string; productId: string; target: Target }>
  | Readonly<{ kind: "inserted"; id: string; productId: string; anchor: Target & { readonly placement: "before" | "after" | "append" }; label: string }>;
export type StoreDocument = Readonly<{
  version: 1;
  storeName: string;
  currency: "TRY" | "USD" | "EUR";
  products: readonly Product[];
  bindings: readonly Binding[];
}>;
export type Draft = Readonly<{ siteRevision: number; revision: number; document: StoreDocument }>;
export type DraftSummary = Readonly<{ draftRevision: number; productCount: number; bindingCount: number; hasSavedMapping: boolean }>;
export type LivePublication = Readonly<{ siteRevision: number; revision: number; publishedAt: number | null; document: StoreDocument }>;
export type EditorReadResponse = Readonly<{ draft: Draft; live: LivePublication; expiresAt: number }>;
export type EditorSessionResponse = Readonly<{ token: string; merchantId: string; siteOrigin: string; websiteUrl: string; expiresAt: number }>;
export type EditorPublishResponse = EditorReadResponse & Readonly<{ outcome: "published" | "already-published" }>;

export function summarizeDraft({ revision, document }: Pick<Draft, "revision" | "document">): DraftSummary {
  return {
    draftRevision: revision,
    productCount: document.products.length,
    bindingCount: document.bindings.length,
    hasSavedMapping: document.bindings.some((binding) => document.products.some((product) => product.id === binding.productId)),
  };
}

export const documentByteLimit = 128 * 1024;
const encoder = new TextEncoder();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(input: unknown): input is string {
  return typeof input === "string" && input.length === 36 && uuidPattern.test(input);
}

function object(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).length !== keys.length || keys.some((key) => !Object.hasOwn(input, key))) {
    throw new TypeError("invalid_input");
  }
  return input as Record<string, unknown>;
}

function plainText(input: unknown, limit: number): string {
  if (typeof input !== "string" || !input.trim() || input.length > limit || /[\u0000-\u001f\u007f]/.test(input)) {
    throw new TypeError("invalid_input");
  }
  return input;
}

function id(input: unknown): string {
  if (!isUuid(input)) throw new TypeError("invalid_input");
  return input.toLowerCase();
}

function target(input: Record<string, unknown>): Target {
  if (typeof input.pathname !== "string" || !input.pathname.startsWith("/") || input.pathname.length > 2048 ||
    /[?#\s\u0000-\u001f\u007f]/.test(input.pathname)) throw new TypeError("invalid_input");
  const parsed = new URL(input.pathname, "https://sepet.invalid");
  if (parsed.origin !== "https://sepet.invalid" || parsed.pathname !== input.pathname) throw new TypeError("invalid_input");
  if (typeof input.selector !== "string" || !input.selector.trim() || input.selector.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(input.selector)) throw new TypeError("invalid_input");
  return { pathname: input.pathname, selector: input.selector };
}

export function parseStoreDocument(input: unknown): StoreDocument {
  const value = object(input, ["version", "storeName", "currency", "products", "bindings"]);
  if (value.version !== 1 || (value.currency !== "TRY" && value.currency !== "USD" && value.currency !== "EUR") ||
    !Array.isArray(value.products) || value.products.length > 200 || !Array.isArray(value.bindings) || value.bindings.length > 500) {
    throw new TypeError("invalid_input");
  }
  const products: Product[] = [];
  const productIds = new Set<string>();
  for (const item of value.products) {
    const product = object(item, ["id", "name", "priceMinor"]);
    const productId = id(product.id);
    if (productIds.has(productId) || typeof product.priceMinor !== "number" || !Number.isSafeInteger(product.priceMinor) ||
      product.priceMinor <= 0 || product.priceMinor > 1_000_000_000) throw new TypeError("invalid_input");
    productIds.add(productId);
    products.push({ id: productId, name: plainText(product.name, 120), priceMinor: product.priceMinor });
  }
  const bindings: Binding[] = [];
  const bindingIds = new Set<string>();
  const positions = new Set<string>();
  for (const item of value.bindings) {
    if (!item || typeof item !== "object" || !("kind" in item)) throw new TypeError("invalid_input");
    const binding = object(item, item.kind === "existing"
      ? ["kind", "id", "productId", "target"] : ["kind", "id", "productId", "anchor", "label"]);
    const bindingId = id(binding.id);
    const productId = id(binding.productId);
    if (bindingIds.has(bindingId) || !productIds.has(productId)) throw new TypeError("invalid_input");
    bindingIds.add(bindingId);
    let parsed: Binding;
    let position: string;
    if (binding.kind === "existing") {
      const destination = target(object(binding.target, ["pathname", "selector"]));
      parsed = { kind: "existing", id: bindingId, productId, target: destination };
      position = JSON.stringify(["existing", destination.pathname, destination.selector]);
    } else if (binding.kind === "inserted") {
      const anchor = object(binding.anchor, ["pathname", "selector", "placement"]);
      if (anchor.placement !== "before" && anchor.placement !== "after" && anchor.placement !== "append") throw new TypeError("invalid_input");
      const destination = target(anchor);
      parsed = { kind: "inserted", id: bindingId, productId, anchor: { ...destination, placement: anchor.placement }, label: plainText(binding.label, 80) };
      position = JSON.stringify(["inserted", destination.pathname, destination.selector, anchor.placement]);
    } else {
      throw new TypeError("invalid_input");
    }
    if (positions.has(position)) throw new TypeError("invalid_input");
    positions.add(position);
    bindings.push(parsed);
  }
  const document: StoreDocument = { version: 1, storeName: plainText(value.storeName, 120), currency: value.currency, products, bindings };
  if (encoder.encode(canonicalDocument(document)).byteLength > documentByteLimit) throw new TypeError("invalid_input");
  return document;
}

export function canonicalDocument(document: StoreDocument): string {
  return JSON.stringify({
    version: 1,
    storeName: document.storeName,
    currency: document.currency,
    products: [...document.products].sort((left, right) => left.id.localeCompare(right.id)).map((product) => ({ id: product.id, name: product.name, priceMinor: product.priceMinor })),
    bindings: [...document.bindings].sort((left, right) => left.id.localeCompare(right.id)).map((binding) => binding.kind === "existing"
      ? { kind: binding.kind, id: binding.id, productId: binding.productId, target: { pathname: binding.target.pathname, selector: binding.target.selector } }
      : { kind: binding.kind, id: binding.id, productId: binding.productId, anchor: { pathname: binding.anchor.pathname, selector: binding.anchor.selector, placement: binding.anchor.placement }, label: binding.label }),
  });
}

export function emptyStoreDocument(storeName: string, currency: StoreDocument["currency"]): StoreDocument {
  return { version: 1, storeName, currency, products: [], bindings: [] };
}
