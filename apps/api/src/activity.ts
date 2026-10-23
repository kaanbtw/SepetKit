import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { activityCategories, type ActivitiesResponse, type ActivityCategory, type ActivityEntry, type ActivityKind } from "@sepetkit/contracts/activity";
import { json, operationalGuard, operationalMerchantQuery, record, sqlNow, type Authority } from "./contracts";

type StoredActivityKind = Exclude<ActivityKind, "payment.settings_updated" | "payment.paid" | "payment.failed" | "order.fulfilled">;
const categories = {
  "merchant.created": "store", "merchant.updated": "store", "site.verified": "site",
  "product.created": "catalog", "product.updated": "catalog", "product.archived": "catalog",
  "bindings.updated": "catalog", "catalog.published": "catalog", "catalog.rolled_back": "catalog",
} satisfies Record<StoredActivityKind, ActivityCategory>;

export function gatedActivity(
  db: D1Database, authority: Authority, gate: string,
  kind: StoredActivityKind, subject: string | null, eventRevision: number | null,
): D1PreparedStatement {
  return db.prepare(`INSERT INTO merchant_activity(id,merchant_id,actor_user_id,kind,category,subject,revision,created_at)
    SELECT ?,merchant_id,?,?,?,?,?,${sqlNow} FROM catalog_write_gate WHERE id=? AND merchant_id=?`)
    .bind(crypto.randomUUID(), authority.userId, kind, categories[kind], subject, eventRevision, gate, authority.merchantId);
}

type ActivityCursor = { createdAt: number; id: string };
export type ActivityQuery = { limit: number; category: ActivityCategory | ""; cursor: ActivityCursor | null };
export function parseActivityQuery(params: URLSearchParams, merchantId: string): ActivityQuery {
  if (params.toString().length > 2048) throw new TypeError("invalid_activity_query");
  for (const key of params.keys()) if (!["limit", "category", "cursor"].includes(key) || params.getAll(key).length !== 1) throw new TypeError("invalid_activity_query");
  const rawLimit = params.get("limit") ?? "25", category = params.get("category") ?? "";
  const limit = Number(rawLimit);
  if (!/^[1-9]\d{0,2}$/.test(rawLimit) || limit > 100 || category !== "" && !activityCategories.some(value => value === category)) throw new TypeError("invalid_activity_query");
  const parsedCategory = activityCategories.find(value => value === category) ?? "";
  let cursor: ActivityCursor | null = null;
  if (params.has("cursor")) {
    const encoded = params.get("cursor") ?? "";
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(encoded)) throw new TypeError("invalid_activity_cursor");
    try {
      const value = record(JSON.parse(atob(encoded.replace(/-/g, "+").replace(/_/g, "/"))));
      if (value.version !== 1 || value.merchantId !== merchantId || value.category !== category ||
          typeof value.createdAt !== "number" || !Number.isSafeInteger(value.createdAt) || value.createdAt < 0 ||
          typeof value.id !== "string" || !/^(activity|commerce):[A-Za-z0-9:_-]{1,160}$/.test(value.id)) throw new TypeError("invalid_activity_cursor");
      cursor = { createdAt: value.createdAt, id: value.id };
    } catch { throw new TypeError("invalid_activity_cursor"); }
  }
  return { limit, category: parsedCategory, cursor };
}

export async function handleActivities(db: D1Database, authority: Authority, params: URLSearchParams): Promise<Response> {
  let query: ActivityQuery;
  try { query = parseActivityQuery(params, authority.merchantId); }
  catch (error) {
    const allowed = await db.prepare(`SELECT id FROM merchant WHERE id=? AND ${operationalGuard}`).bind(authority.merchantId, authority.userId, authority.sessionId).first();
    if (!allowed) return json({ error: "merchant_forbidden" }, 403);
    throw error;
  }
  const selected = operationalMerchantQuery(authority), { cursor, category, limit } = query;
  const [authorityResult, page] = await db.batch([
    db.prepare(selected.sql).bind(...selected.bindings),
    db.prepare(`WITH selected AS (${selected.sql}), activities AS (
      SELECT 'activity:'||a.id AS id,a.kind,a.category,a.created_at AS createdAt,u.name AS actorName,a.subject,a.revision,0 AS isTest
      FROM merchant_activity a LEFT JOIN user u ON u.id=a.actor_user_id WHERE a.merchant_id=(SELECT id FROM selected)
      UNION ALL
      SELECT 'commerce:'||a.id AS id,
        CASE a.action WHEN 'payment_settings_changed' THEN 'payment.settings_updated' WHEN 'payment_paid' THEN 'payment.paid'
          WHEN 'payment_failed' THEN 'payment.failed' WHEN 'order_fulfilled' THEN 'order.fulfilled' END AS kind,
        CASE WHEN a.action='order_fulfilled' THEN 'orders' ELSE 'payments' END AS category,
        a.created_at AS createdAt,u.name AS actorName,o.public_id AS subject,o.publication_revision AS revision,coalesce(o.is_test,0) AS isTest
      FROM commerce_audit a LEFT JOIN user u ON u.id=a.actor_user_id
        LEFT JOIN commerce_order o ON o.id=a.order_id AND o.merchant_id=a.merchant_id
      WHERE a.merchant_id=(SELECT id FROM selected) AND a.action IN('payment_settings_changed','payment_paid','payment_failed','order_fulfilled')
    ) SELECT * FROM activities WHERE (?='' OR category=?)
      AND (kind IN ('product.created','product.updated','product.archived','payment.paid','payment.failed','order.fulfilled')
        OR EXISTS(SELECT 1 FROM merchant_membership mm JOIN session s ON s.user_id=mm.user_id WHERE mm.merchant_id=? AND mm.user_id=? AND mm.role='owner' AND s.id=? AND s.expires_at>${sqlNow}))
      ${cursor ? "AND (createdAt<? OR (createdAt=? AND id<?))" : ""}
      ORDER BY createdAt DESC,id DESC LIMIT ?`)
      .bind(...selected.bindings, category, category, authority.merchantId, authority.userId, authority.sessionId, ...(cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : []), limit + 1),
  ]);
  if (!authorityResult.results.length) return json({ error: "merchant_forbidden" }, 403);
  // Both projections select only this contract's columns; D1 represents SQLite booleans as numbers.
  const rows = page.results as (Omit<ActivityEntry, "isTest"> & { isTest: number })[];
  const items = rows.slice(0, limit).map(row => ({ ...row, isTest: Boolean(row.isTest) }));
  const last = items.at(-1);
  const nextCursor = rows.length > limit && last ? btoa(JSON.stringify({ version: 1, merchantId: authority.merchantId, category, createdAt: last.createdAt, id: last.id })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : null;
  const response = json({ items, nextCursor } satisfies ActivitiesResponse);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
