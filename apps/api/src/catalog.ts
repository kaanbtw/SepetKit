import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { isUuid, type Binding, type CartBinding, type Product, type StoreDocument, type DraftSummary } from "@sepetkit/contracts/editor-document";
import type { ProductPage, ProductCommandResponse } from "@sepetkit/contracts/catalog";
import { inputJson, json, ownerGuard, operationalGuard, record, revision, sqlNow, type Authority } from "./contracts";
import { gatedActivity } from "./activity";

export type CatalogRow = {
  id: string;
  name: string;
  priceMinor: number;
  imageUrl: string | null;
  status: "active" | "inactive" | "archived";
  metadataJson: string;
  extraJson: string;
  createdAt: number;
};
export const productColumns = "id,name,price_minor AS priceMinor,image_url AS imageUrl,status,metadata_json AS metadataJson,extra_json AS extraJson,created_at AS createdAt";

export function productView(product: CatalogRow): Product {
  return {
    ...JSON.parse(product.extraJson),
    id: product.id,
    name: product.name,
    priceMinor: product.priceMinor,
    imageUrl: product.imageUrl,
    status: product.status,
    metadata: JSON.parse(product.metadataJson),
  };
}

export function parseProduct(input: unknown, allowLocalImages = false): Product {
  const product = record(input);
  if (!isUuid(product.id) || typeof product.name !== "string" || !product.name.trim() ||
      product.name.length > 120 || /[\u0000-\u001f\u007f]/.test(product.name) ||
      typeof product.priceMinor !== "number" || !Number.isSafeInteger(product.priceMinor) ||
      product.priceMinor < 1 || product.priceMinor > 1_000_000_000) {
    throw new TypeError("invalid_product");
  }
  const status = product.status ?? "active";
  if (status !== "active" && status !== "inactive" && status !== "archived") throw new TypeError("invalid_product");
  let imageUrl: string | null = null;
  if (product.imageUrl !== undefined && product.imageUrl !== null && product.imageUrl !== "") {
    if (typeof product.imageUrl !== "string" || product.imageUrl.length > 2048) throw new TypeError("invalid_product");
    if (/^\/demo-store\/images\/[A-Za-z0-9._-]+$/.test(product.imageUrl)) imageUrl = product.imageUrl;
    else {
      const image = new URL(product.imageUrl);
      const local = allowLocalImages && image.protocol === "http:" && ["localhost", "127.0.0.1"].includes(image.hostname);
      if ((image.protocol !== "https:" && !local) || image.username || image.password) throw new TypeError("invalid_product");
      imageUrl = image.href;
    }
  }
  if (product.description !== undefined && (typeof product.description !== "string" || product.description.length > 4000) ||
      product.sku !== undefined && (typeof product.sku !== "string" || product.sku.length > 120)) {
    throw new TypeError("invalid_product");
  }
  const metadata = record(product.metadata ?? {});
  if (Object.keys(metadata).length > 32 || Object.entries(metadata).some(([key, value]) =>
      key.length > 80 || typeof value !== "string" || value.length > 500) || JSON.stringify(metadata).length > 8192) {
    throw new TypeError("invalid_metadata");
  }
  return {
    id: product.id,
    name: product.name.trim(),
    priceMinor: product.priceMinor,
    imageUrl,
    status,
    metadata: metadata as Record<string, string>,
    ...(typeof product.description === "string" ? { description: product.description } : {}),
    ...(typeof product.sku === "string" ? { sku: product.sku } : {}),
  };
}

export function pathname(input: unknown): string {
  if (typeof input !== "string" || input.length > 2048 || !input.startsWith("/") || /[?#\s\u0000-\u001f\u007f]/.test(input)) {
    throw new TypeError("invalid_pathname");
  }
  const url = new URL(input, "https://sepet.invalid");
  if (url.origin !== "https://sepet.invalid" || url.pathname !== input) throw new TypeError("invalid_pathname");
  return input;
}

function parseBinding(input: unknown, path: string): Binding {
  const binding = record(input);
  const target = record(binding.target);
  const keys = binding.kind === "existing" ? ["kind", "id", "productId", "target"] : ["kind", "id", "target"];
  if ((binding.kind !== "existing" && binding.kind !== "cart") ||
      Object.keys(binding).some(key => !keys.includes(key)) ||
      Object.keys(target).some(key => !["pathname", "selector"].includes(key)) ||
      !isUuid(binding.id) || pathname(target.pathname) !== path ||
      typeof target.selector !== "string" || !target.selector.trim() ||
      target.selector.length > 512 || /[\u0000-\u001f\u007f]/.test(target.selector)) {
    throw new TypeError("invalid_bindings");
  }
  const parsedTarget = { pathname: path, selector: target.selector };
  if (binding.kind === "cart") return { kind: "cart", id: binding.id, target: parsedTarget };
  if (!isUuid(binding.productId)) throw new TypeError("invalid_bindings");
  return { kind: "existing", id: binding.id, productId: binding.productId, target: parsedTarget };
}

export function parseBindings(input: unknown, path: string): Binding[] {
  if (!Array.isArray(input) || input.length > 500) throw new TypeError("invalid_bindings");
  const ids = new Set<string>();
  const positions = new Set<string>();
  return input.map(value => {
    const binding = parseBinding(value, path);
    const id = binding.id.toLowerCase();
    if (ids.has(id) || positions.has(binding.target.selector)) throw new TypeError("invalid_bindings");
    ids.add(id);
    positions.add(binding.target.selector);
    return binding;
  });
}

function parseStoredCartBindings(input: string): CartBinding[] {
  const metadata = record(JSON.parse(input));
  if (!Object.hasOwn(metadata, "cartBindings")) return [];
  if (!Array.isArray(metadata.cartBindings) || metadata.cartBindings.length > 10000) throw new TypeError("invalid_bindings");
  const ids = new Set<string>();
  const positions = new Set<string>();
  const pathCounts = new Map<string, number>();
  return metadata.cartBindings.map(value => {
    const target = record(record(value).target);
    const binding = parseBinding(value, pathname(target.pathname));
    if (binding.kind !== "cart") throw new TypeError("invalid_bindings");
    const id = binding.id.toLowerCase();
    const position = JSON.stringify([binding.target.pathname, binding.target.selector]);
    const count = (pathCounts.get(binding.target.pathname) ?? 0) + 1;
    if (ids.has(id) || positions.has(position) || count > 500) throw new TypeError("invalid_bindings");
    ids.add(id);
    positions.add(position);
    pathCounts.set(binding.target.pathname, count);
    return binding;
  });
}

export function clearDraftMappings(db: D1Database, merchantId: string, gate: string): D1PreparedStatement[] {
  return [
    db.prepare(`DELETE FROM catalog_binding WHERE merchant_id=? AND channel='draft'
      AND EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)`).bind(merchantId, gate),
    db.prepare(`UPDATE catalog_state SET metadata_json=json_remove(metadata_json,'$.cartBindings')
      WHERE merchant_id=? AND channel='draft' AND EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)`).bind(merchantId, gate),
  ];
}

export type ProductQuery = { channel: "draft" | "live"; sort: string; limit: number; q: string; cursor: string | null };
export function parseProductQuery(params: URLSearchParams): ProductQuery {
  const channel = params.get("channel") ?? "draft";
  const sort = params.get("sort") ?? "name";
  const limit = Number(params.get("limit") ?? 25);
  const q = params.get("q") ?? "";
  if ((channel !== "draft" && channel !== "live") || !["name", "price", "created"].includes(sort) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || q.length > 120) {
    throw new TypeError("invalid_query");
  }
  return { channel, sort, limit, q, cursor: params.get("cursor") };
}

export function draftSummary(db: D1Database, merchantId: string): Promise<DraftSummary>;
export function draftSummary(db: D1Database, merchantId: string, authority: Authority): Promise<DraftSummary | null>;
export async function draftSummary(db: D1Database, merchantId: string, authority?: Authority): Promise<DraftSummary | null> {
  const row = await db.prepare(`SELECT draft_revision AS draftRevision,
    (SELECT count(*) FROM catalog_product WHERE merchant_id=merchant.id AND channel='draft' AND status!='archived') AS productCount,
    (SELECT count(*) FROM catalog_binding WHERE merchant_id=merchant.id AND channel='draft') AS bindingCount,
    (SELECT metadata_json FROM catalog_state WHERE merchant_id=merchant.id AND channel='draft') AS metadataJson
    FROM merchant WHERE id=? ${authority ? `AND ${operationalGuard}` : ""}`).bind(merchantId, ...(authority ? [authority.userId, authority.sessionId] : [])).first<{ draftRevision: number; productCount: number; bindingCount: number; metadataJson: string | null }>();
  if (!row) { if (authority) return null; throw new Error("merchant_not_found"); }
  if (row.metadataJson === null) throw new Error("catalog_missing");
  const { metadataJson, ...summary } = row;
  const bindingCount = row.bindingCount + parseStoredCartBindings(metadataJson).length;
  return { ...summary, bindingCount, hasSavedMapping: bindingCount > 0 };
}

export async function guardedBatch(
  db: D1Database,
  authority: Authority,
  operation: "owner" | "products",
  expected: number,
  writes: (gate: string) => D1PreparedStatement[],
  extra = "",
  extraValues: (string | number)[] = [],
): Promise<boolean> {
  const gate = crypto.randomUUID();
  const admitted = db.prepare(`INSERT INTO catalog_write_gate(id,merchant_id,admitted_revision,created_at)
    SELECT ?,id,draft_revision,${sqlNow} FROM merchant
    WHERE id=? AND draft_revision=? AND ${operation === "owner" ? ownerGuard : operationalGuard} ${extra}`)
    .bind(gate, authority.merchantId, expected, authority.userId, authority.sessionId, ...extraValues);
  const results = await db.batch([
    admitted,
    ...writes(gate),
    db.prepare(`UPDATE merchant SET draft_revision=draft_revision+1,updated_at=${sqlNow}
      WHERE id=? AND EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)`).bind(authority.merchantId, gate),
    db.prepare("DELETE FROM catalog_write_gate WHERE id=?").bind(gate),
  ]);
  return results[0].meta.changes === 1;
}

export async function catalogDocument(
  db: D1Database,
  merchantId: string,
  channel: "draft" | "live",
  path: string,
  cartIds: readonly string[] = [],
): Promise<StoreDocument> {
  if (cartIds.length > 50) throw new RangeError("cart_product_limit");
  const [state, bindingRows, productRows] = await db.batch([
    db.prepare("SELECT store_name AS storeName,currency,metadata_json AS metadataJson FROM catalog_state WHERE merchant_id=? AND channel=?").bind(merchantId, channel),
    db.prepare(`SELECT id,product_id AS productId,pathname,selector FROM catalog_binding
      WHERE merchant_id=? AND channel=? AND pathname=? ORDER BY id LIMIT 501`).bind(merchantId, channel, path),
    db.prepare(`WITH candidates AS (
      SELECT product_id AS productId FROM (
        SELECT product_id FROM catalog_binding WHERE merchant_id=? AND channel=? AND pathname=? ORDER BY id LIMIT 501
      ) UNION SELECT value FROM json_each(?)
    ) SELECT ${productColumns} FROM candidates c CROSS JOIN catalog_product p
      WHERE p.merchant_id=? AND p.channel=? AND p.id=c.productId
      AND p.status ${channel === "live" ? "='active'" : "!='archived'"}
      ORDER BY p.id LIMIT 551`).bind(merchantId, channel, path, JSON.stringify(cartIds), merchantId, channel),
  ]);
  const stateRow = state.results[0] as { storeName: string; currency: StoreDocument["currency"]; metadataJson: string } | undefined;
  if (!stateRow) throw new Error("catalog_missing");
  const cartBindings = parseStoredCartBindings(stateRow.metadataJson).filter(binding => binding.target.pathname === path);
  const bindings = bindingRows.results as { id: string; productId: string; pathname: string; selector: string }[];
  const rows = productRows.results as CatalogRow[];
  if (bindings.length + cartBindings.length > 500 || rows.length > 550) throw new RangeError("path_binding_limit");
  const products = rows.map(productView);
  const available = new Set(products.map(product => product.id));
  return {
    version: 1,
    storeName: stateRow.storeName,
    currency: stateRow.currency,
    products,
    bindings: [...bindings.filter(binding => available.has(binding.productId)).map(binding => ({
      kind: "existing" as const, id: binding.id, productId: binding.productId,
      target: { pathname: binding.pathname, selector: binding.selector },
    })), ...cartBindings],
  };
}

export async function handleProducts(
  request: Request,
  db: D1Database,
  authority: Authority,
  productId?: string,
  allowLocalImages = false,
): Promise<Response> {
  try {
  if (request.method === "GET") {
    let query: ProductQuery;
    let cursor: { revision: number; value: string | number; id: string } | null = null;
    try {
      query = parseProductQuery(new URL(request.url).searchParams);
      if (query.cursor) {
        try {
          const value = record(JSON.parse(decodeURIComponent(query.cursor)));
          if (typeof value.revision !== "number" || typeof value.id !== "string" ||
              (typeof value.value !== "string" && typeof value.value !== "number") ||
              value.merchantId !== authority.merchantId || value.channel !== query.channel ||
              value.sort !== query.sort || value.q !== query.q) throw new Error("invalid_cursor");
          cursor = { revision: value.revision, value: value.value, id: value.id };
        } catch {
          throw new TypeError("invalid_cursor");
        }
      }
    } catch (error) {
      const allowed = await db.prepare(`SELECT id FROM merchant WHERE id=? AND ${operationalGuard}`)
        .bind(authority.merchantId, authority.userId, authority.sessionId).first();
      if (!allowed) return json({ error: "merchant_forbidden" }, 403);
      throw error;
    }
    const order = query.sort === "price" ? "price_minor" : query.sort === "created" ? "created_at" : "name COLLATE NOCASE";
    const escapedSearch = query.q.replace(/[\\%_]/g, "\\$&");
    const [state, page] = await db.batch([
      db.prepare(`SELECT draft_revision AS draftRevision,live_revision AS liveRevision,site_revision AS siteRevision
        FROM merchant WHERE id=? AND ${operationalGuard}`).bind(authority.merchantId, authority.userId, authority.sessionId),
      db.prepare(`SELECT ${productColumns} FROM catalog_product
        WHERE merchant_id=(SELECT merchant.id FROM merchant WHERE merchant.id=? AND ${operationalGuard}) AND channel=? AND status!='archived' AND name LIKE ? ESCAPE '\\'
        ${productId ? "AND id=?" : ""} ${cursor ? `AND (${order}>? OR (${order}=? AND id>?))` : ""}
        ORDER BY ${order},id LIMIT ?`).bind(authority.merchantId, authority.userId, authority.sessionId, query.channel, `%${escapedSearch}%`,
          ...(productId ? [productId] : []), ...(cursor ? [cursor.value, cursor.value, cursor.id] : []), query.limit + 1),
    ]);
    const row = state.results[0] as { draftRevision: number; liveRevision: number; siteRevision: number } | undefined;
    if (!row) return json({ error: "merchant_forbidden" }, 403);
    const currentRevision = query.channel === "draft" ? row.draftRevision : row.liveRevision;
    if (cursor && cursor.revision !== currentRevision) return json({ error: "stale_catalog", revision: currentRevision }, 409);
    const rows = page.results as CatalogRow[];
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    const nextCursor = rows.length > query.limit && last ? encodeURIComponent(JSON.stringify({
      merchantId: authority.merchantId,
      revision: currentRevision,
      value: query.sort === "price" ? last.priceMinor : query.sort === "created" ? last.createdAt : last.name,
      id: last.id, channel: query.channel, sort: query.sort, q: query.q,
    })) : null;
    return json({ items: items.map(productView), nextCursor, revision: currentRevision, siteRevision: row.siteRevision } satisfies ProductPage);
  }
  if (!["POST", "PATCH", "DELETE"].includes(request.method) || request.method === "POST" && productId) {
    return json({ error: "not_found" }, 404);
  }
  const body = await inputJson(request, 16384);
  if (Object.keys(body).some(key => !["expectedDraftRevision", "product"].includes(key)) ||
      request.method === "DELETE" && Object.hasOwn(body, "product")) throw new TypeError("invalid_input");
  const expected = revision(body.expectedDraftRevision);
  const id = productId ?? crypto.randomUUID();
  if (!isUuid(id)) throw new TypeError("invalid_product");
  let current: CatalogRow | null = null;
  if (productId) {
    const [admission, rows] = await db.batch([
      db.prepare(`SELECT id FROM merchant WHERE id=? AND ${operationalGuard}`).bind(authority.merchantId, authority.userId, authority.sessionId),
      db.prepare(`SELECT ${productColumns} FROM catalog_product WHERE merchant_id=(SELECT merchant.id FROM merchant WHERE merchant.id=? AND ${operationalGuard}) AND channel='draft' AND id=?`).bind(authority.merchantId, authority.userId, authority.sessionId, id),
    ]);
    if (!admission.results.length) return json({ error: "merchant_forbidden" }, 403);
    current = rows.results[0] ? rows.results[0] as CatalogRow : null;
  }
  if (productId && !current) return json({ error: "product_not_found" }, 404);
  const supplied = request.method === "DELETE" ? {} : record(body.product);
  if (Object.keys(supplied).some(key => !["id", "name", "priceMinor", "imageUrl", "status", "metadata", "description", "sku"].includes(key))) {
    throw new TypeError("invalid_product");
  }
  const product = parseProduct({ ...(current ? productView(current) : {}), ...supplied, id,
    ...(request.method === "DELETE" ? { status: "archived" } : {}) }, allowLocalImages);
  const extra = { ...JSON.parse(current?.extraJson ?? "{}"),
    ...(product.description !== undefined ? { description: product.description } : {}),
    ...(product.sku !== undefined ? { sku: product.sku } : {}) };
  const saved = await guardedBatch(db, authority, "products", expected, gate => [
    db.prepare(`INSERT INTO catalog_product(merchant_id,channel,id,name,price_minor,image_url,status,metadata_json,extra_json,created_at,updated_at)
      SELECT ?,'draft',?,?,?,?,?,?,?,?,${sqlNow} WHERE EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)
      ON CONFLICT(merchant_id,channel,id) DO UPDATE SET name=excluded.name,price_minor=excluded.price_minor,
        image_url=excluded.image_url,status=excluded.status,metadata_json=excluded.metadata_json,
        extra_json=excluded.extra_json,updated_at=excluded.updated_at`)
      .bind(authority.merchantId, id, product.name, product.priceMinor, product.imageUrl ?? null,
        product.status ?? "active", JSON.stringify(product.metadata ?? {}), JSON.stringify(extra), current?.createdAt ?? Date.now(), gate),
    ...(request.method === "DELETE" && current?.status === "archived" ? [] : [
      gatedActivity(db, authority, gate, !current ? "product.created" : product.status === "archived" && current.status !== "archived" ? "product.archived" : "product.updated", product.name, expected + 1),
    ]),
  ]);
  const summary = await draftSummary(db, authority.merchantId, authority);
  if (!summary) return json({ error: "merchant_forbidden" }, 403);
  if (!saved) return json({ error: "stale_draft", draftSummary: summary }, 409);
  return json({ item: product, revision: summary.draftRevision, draftSummary: summary } satisfies ProductCommandResponse, request.method === "POST" ? 201 : 200);
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error instanceof RangeError) {
      const allowed = await db.prepare(`SELECT id FROM merchant WHERE id=? AND ${operationalGuard}`).bind(authority.merchantId, authority.userId, authority.sessionId).first();
      if (!allowed) return json({ error: "merchant_forbidden" }, 403);
    }
    throw error;
  }
}

export async function saveMapping(
  db: D1Database, authority: Authority, expected: number, path: string, bindings: Binding[],
  extra = "", extraValues: (string | number)[] = [],
): Promise<boolean> {
  const [existing, state] = await db.batch([
    db.prepare(`SELECT id,metadata_json AS metadataJson FROM catalog_binding
      WHERE merchant_id=? AND channel='draft' AND pathname=?`).bind(authority.merchantId, path),
    db.prepare("SELECT metadata_json AS metadataJson FROM catalog_state WHERE merchant_id=? AND channel='draft'").bind(authority.merchantId),
  ]);
  const stateRow = state.results[0] as { metadataJson: string } | undefined;
  if (!stateRow) throw new Error("catalog_missing");
  const stored = parseStoredCartBindings(stateRow.metadataJson);
  const carts = [...stored.filter(binding => binding.target.pathname !== path),
    ...bindings.filter(binding => binding.kind === "cart")];
  const metadata = new Map((existing.results as { id: string; metadataJson: string }[]).map(binding => [binding.id, binding.metadataJson]));
  const products = JSON.stringify(bindings.filter(binding => binding.kind === "existing")
    .map(binding => ({ ...binding, metadataJson: metadata.get(binding.id) ?? "{}" })));
  const encodedCarts = JSON.stringify(carts);
  return guardedBatch(db, authority, "owner", expected, gate => [
    db.prepare(`DELETE FROM catalog_binding WHERE merchant_id=? AND channel='draft' AND pathname=?
      AND EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)`).bind(authority.merchantId, path, gate),
    db.prepare(`INSERT INTO catalog_binding(merchant_id,channel,id,product_id,pathname,selector,metadata_json)
      SELECT ?,'draft',json_extract(value,'$.id'),json_extract(value,'$.productId'),
        json_extract(value,'$.target.pathname'),json_extract(value,'$.target.selector'),json_extract(value,'$.metadataJson')
      FROM json_each(?) WHERE EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)`).bind(authority.merchantId, products, gate),
    db.prepare(`UPDATE catalog_state SET metadata_json=json_set(metadata_json,'$.cartBindings',json(?)) WHERE merchant_id=? AND channel='draft'
      AND EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)`).bind(encodedCarts, authority.merchantId, gate),
    gatedActivity(db, authority, gate, "bindings.updated", null, expected + 1),
  ], `${extra} AND NOT EXISTS(SELECT 1 FROM json_each(?) b WHERE NOT EXISTS(
      SELECT 1 FROM catalog_product p WHERE p.merchant_id=merchant.id AND p.channel='draft'
        AND p.status!='archived' AND p.id=json_extract(b.value,'$.productId')))
    AND NOT EXISTS(SELECT 1 FROM (
      SELECT lower(id) AS id FROM catalog_binding WHERE merchant_id=merchant.id AND channel='draft' AND pathname<>?
      UNION ALL SELECT lower(json_extract(value,'$.id')) FROM json_each(?)
      UNION ALL SELECT lower(json_extract(value,'$.id')) FROM json_each(?)
    ) GROUP BY id HAVING count(*)>1)
    AND (SELECT count(*) FROM catalog_binding WHERE merchant_id=merchant.id AND channel='draft' AND pathname<>?)
      +json_array_length(?)+json_array_length(?)<=10000`,
  [...extraValues, products, path, products, encodedCarts, path, products, encodedCarts]);
}

export async function publishCatalog(
  db: D1Database, authority: Authority, expected: number, siteRevision: number,
  rollbackRevision?: number, extra = "", extraValues: (string | number)[] = [],
): Promise<boolean> {
  const gate = crypto.randomUUID();
  const admittedGate = "EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)";
  const admit = db.prepare(`INSERT INTO catalog_write_gate SELECT ?,id,draft_revision,${sqlNow} FROM merchant
    WHERE id=? AND draft_revision=? AND site_revision=? AND verified_at IS NOT NULL AND ${ownerGuard} ${extra}
    ${rollbackRevision === undefined ? "AND (live_revision!=draft_revision OR live_site_revision!=site_revision)" :
      "AND EXISTS(SELECT 1 FROM catalog_publication WHERE merchant_id=merchant.id AND revision=? AND site_revision=merchant.site_revision)"}`)
    .bind(gate, authority.merchantId, expected, siteRevision, authority.userId, authority.sessionId,
      ...extraValues, ...(rollbackRevision === undefined ? [] : [rollbackRevision]));
  const writes: D1PreparedStatement[] = [];
  if (rollbackRevision !== undefined) {
    writes.push(
      db.prepare(`DELETE FROM catalog_binding WHERE merchant_id=? AND channel='draft' AND ${admittedGate}`).bind(authority.merchantId, gate),
      db.prepare(`DELETE FROM catalog_product WHERE merchant_id=? AND channel='draft' AND ${admittedGate}`).bind(authority.merchantId, gate),
      db.prepare(`INSERT INTO catalog_product SELECT merchant_id,'draft',id,name,price_minor,image_url,status,metadata_json,extra_json,created_at,updated_at
        FROM catalog_publication_product WHERE merchant_id=? AND revision=? AND ${admittedGate}`).bind(authority.merchantId, rollbackRevision, gate),
      db.prepare(`INSERT INTO catalog_binding SELECT merchant_id,'draft',id,product_id,pathname,selector,metadata_json
        FROM catalog_publication_binding WHERE merchant_id=? AND revision=? AND ${admittedGate}`).bind(authority.merchantId, rollbackRevision, gate),
      db.prepare(`UPDATE catalog_state SET (store_name,currency,metadata_json)=(
        SELECT store_name,currency,metadata_json FROM catalog_publication WHERE merchant_id=? AND revision=?)
        WHERE merchant_id=? AND channel='draft' AND ${admittedGate}`).bind(authority.merchantId, rollbackRevision, authority.merchantId, gate),
      db.prepare(`UPDATE merchant SET draft_revision=draft_revision+1,(name,currency)=(
        SELECT store_name,currency FROM catalog_publication WHERE merchant_id=? AND revision=?)
        WHERE id=? AND ${admittedGate}`).bind(authority.merchantId, rollbackRevision, authority.merchantId, gate),
    );
  }
  writes.push(
    db.prepare(`DELETE FROM catalog_binding WHERE merchant_id=? AND channel='live' AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`DELETE FROM catalog_product WHERE merchant_id=? AND channel='live' AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`INSERT INTO catalog_product SELECT merchant_id,'live',id,name,price_minor,image_url,status,metadata_json,extra_json,created_at,updated_at
      FROM catalog_product WHERE merchant_id=? AND channel='draft' AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`INSERT INTO catalog_binding SELECT merchant_id,'live',id,product_id,pathname,selector,metadata_json
      FROM catalog_binding WHERE merchant_id=? AND channel='draft' AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`UPDATE catalog_state SET (store_name,currency,metadata_json)=(
      SELECT store_name,currency,metadata_json FROM catalog_state WHERE merchant_id=? AND channel='draft')
      WHERE merchant_id=? AND channel='live' AND ${admittedGate}`).bind(authority.merchantId, authority.merchantId, gate),
    db.prepare(`UPDATE merchant SET live_revision=draft_revision,live_site_revision=site_revision,
      live_config_published_at=${sqlNow},status='live',published_at=coalesce(published_at,${sqlNow}),updated_at=${sqlNow}
      WHERE id=? AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`INSERT INTO catalog_publication SELECT m.id,m.live_revision,m.site_revision,m.live_config_published_at,
      s.store_name,s.currency,s.metadata_json FROM merchant m JOIN catalog_state s ON s.merchant_id=m.id AND s.channel='live'
      WHERE m.id=? AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`INSERT INTO catalog_publication_product SELECT p.merchant_id,m.live_revision,p.id,p.name,p.price_minor,p.image_url,p.status,
      p.metadata_json,p.extra_json,p.created_at,p.updated_at FROM catalog_product p JOIN merchant m ON m.id=p.merchant_id
      WHERE p.merchant_id=? AND p.channel='live' AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`INSERT INTO catalog_publication_binding SELECT b.merchant_id,m.live_revision,b.id,b.product_id,b.pathname,b.selector,b.metadata_json
      FROM catalog_binding b JOIN merchant m ON m.id=b.merchant_id WHERE b.merchant_id=? AND b.channel='live' AND ${admittedGate}`).bind(authority.merchantId, gate),
    db.prepare(`DELETE FROM catalog_publication WHERE merchant_id=? AND revision NOT IN(
      SELECT revision FROM catalog_publication WHERE merchant_id=? ORDER BY published_at DESC,revision DESC LIMIT 3)
      AND ${admittedGate}`).bind(authority.merchantId, authority.merchantId, gate),
    gatedActivity(db, authority, gate, rollbackRevision === undefined ? "catalog.published" : "catalog.rolled_back", null, rollbackRevision === undefined ? expected : expected + 1),
    db.prepare("DELETE FROM catalog_write_gate WHERE id=?").bind(gate),
  );
  const result = await db.batch([admit, ...writes]);
  return result[0].meta.changes === 1;
}
