import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import type { ActivitiesResponse } from "@sepetkit/contracts/activity";
import { createAuth } from "./auth";
import { handleMerchantRequest } from "./merchants";
import { handleProducts, publishCatalog, saveMapping } from "./catalog";
import { handleActivities, parseActivityQuery } from "./activity";

const merchantId = "11111111-1111-4111-8111-111111111111";
const foreignId = "22222222-2222-4222-8222-222222222222";
const productId = "33333333-3333-4333-8333-333333333333";
async function fixture() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  const root = new URL("../../../drizzle/", import.meta.url);
  for (const file of readdirSync(root).filter(file => file.endsWith(".sql")).sort()) sqlite.exec(readFileSync(new URL(file, root), "utf8"));
  const hooks: { beforeBatch: (() => void) | null } = { beforeBatch: null };
  function prepare(sql: string, bindings: (string | number | null)[] = []) {
    const execute = () => ({ success: true, results: sqlite.query(sql).all(...bindings), meta: { changes: sqlite.query<{ changes: number }, []>("SELECT changes() AS changes").get()?.changes ?? 0 } });
    return { bind: (...values: (string | number | null)[]) => prepare(sql, values), first: async () => sqlite.query(sql).get(...bindings), all: async () => execute(), raw: async () => sqlite.query(sql).values(...bindings), run: async () => execute(), execute };
  }
  const DB = { prepare, batch: async (statements: { execute(): unknown }[]) => { const hook = hooks.beforeBatch; hooks.beforeBatch = null; hook?.(); return sqlite.transaction(() => statements.map(statement => statement.execute()))(); } } as unknown as D1Database;
  const env = { DB, AUTH_ORIGIN: "https://app.example.com", BETTER_AUTH_SECRET: "activities-test-private-secret-at-least-32-characters", EMBED_RATE_LIMIT: { limit: async () => ({ success: true }) }, APP_ENV: "local" };
  sqlite.exec("INSERT INTO user(id,name,email,email_verified,created_at,updated_at) VALUES('owner','Mağaza Sahibi','owner@example.com',1,1,1),('other','Other Owner','other@example.com',1,1,1)");
  for (const [id, owner] of [[merchantId, "owner"], [foreignId, "other"]] satisfies [string, string][]) {
    sqlite.query("INSERT INTO merchant(id,owner_user_id,name,website_url,site_origin,currency,created_at,updated_at,verified_at) VALUES(?,?,'Mağaza','https://shop.example.com/','https://shop.example.com','TRY',1,1,1)").run(id, owner);
    sqlite.query("INSERT INTO merchant_membership VALUES(?,?,'owner',1)").run(id, owner);
    sqlite.query("INSERT INTO catalog_state(merchant_id,channel,store_name,currency) VALUES(?,'draft','Mağaza','TRY'),(?,'live','Mağaza','TRY')").run(id, id);
  }
  const issued = await createAuth(DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.issueAccountSession({ body: { userId: "owner" }, headers: new Headers(), asResponse: true });
  const cookie = issued.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const session = sqlite.query<{ id: string }, []>("SELECT id FROM session WHERE user_id='owner'").get();
  if (!session) throw new Error("Session missing");
  const authority = { merchantId, userId: "owner", sessionId: session.id };
  async function request(action = "activities", method = "GET", body?: unknown, id = merchantId) {
    const response = await handleMerchantRequest(new Request(`${env.AUTH_ORIGIN}/api/merchants/${id}${action ? `/${action}` : ""}`, { method, headers: { Cookie: cookie, Origin: env.AUTH_ORIGIN, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, { waitUntil() {} });
    if (!response) throw new Error("Merchant route missing");
    return response;
  }
  const page = async (query = "") => { const response = await request(`activities${query}`); expect(response.status).toBe(200); return await response.json() as ActivitiesResponse; };
  const rows = () => sqlite.query<{ kind: string; subject: string | null; revision: number | null }, []>("SELECT kind,subject,revision FROM merchant_activity ORDER BY rowid").all();
  return { sqlite, env, authority, hooks, request, page, rows, cookie };
}

describe("persisted merchant activities", () => {
  test("validates finite bounded filters and merchant/filter-bound opaque cursors", () => {
    expect(parseActivityQuery(new URLSearchParams(), merchantId)).toMatchObject({ limit: 25, category: "", cursor: null });
    for (const query of ["limit=0", "limit=101", "limit=Infinity", "limit=1e1", "limit=1.5", "limit=", "category=secret", "cursor=bad", "limit=1&limit=2", "unknown=1"]) expect(() => parseActivityQuery(new URLSearchParams(query), merchantId)).toThrow();
  });

  test("records admitted product/mapping/publication/rollback writes only and preserves publication idempotence", async () => {
    const f = await fixture();
    try {
      const product = { id: productId, name: "Çay", priceMinor: 2500 };
      const created = await handleProducts(new Request(`${f.env.AUTH_ORIGIN}/products`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: 1, product }) }), f.env.DB, f.authority);
      expect(created.status).toBe(201);
      const body = await created.json() as { item: { id: string } };
      const actualId = body.item.id;
      const patch = (expected: number, name: string) => handleProducts(new Request(`${f.env.AUTH_ORIGIN}/products/${actualId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: expected, product: { name } }) }), f.env.DB, f.authority, actualId);
      expect((await patch(1, "Stale name")).status).toBe(409);
      expect((await patch(2, "Yeni çay")).status).toBe(200);
      expect(await saveMapping(f.env.DB, f.authority, 3, "/private-path", [{ kind: "existing", id: productId, productId: actualId, target: { pathname: "/private-path", selector: "#private-selector" } }])).toBe(true);
      expect(await publishCatalog(f.env.DB, f.authority, 4, 1)).toBe(true);
      expect(await publishCatalog(f.env.DB, f.authority, 4, 1)).toBe(false);
      expect((await patch(4, "Son çay")).status).toBe(200);
      expect(await publishCatalog(f.env.DB, f.authority, 5, 1)).toBe(true);
      expect(await publishCatalog(f.env.DB, f.authority, 5, 1, 4)).toBe(true);
      expect(await publishCatalog(f.env.DB, f.authority, 5, 1, 4)).toBe(false);
      expect((await handleProducts(new Request(`${f.env.AUTH_ORIGIN}/products/${actualId}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: 6 }) }), f.env.DB, f.authority, actualId)).status).toBe(200);
      expect(f.rows().map(row => row.kind)).toEqual(["product.created", "product.updated", "bindings.updated", "catalog.published", "product.updated", "catalog.published", "catalog.rolled_back", "product.archived"]);
      const text = JSON.stringify(await f.page());
      expect(text).not.toContain("private-path");
      expect(text).not.toContain("private-selector");
      expect(text).not.toContain("Stale name");
      f.sqlite.exec("DELETE FROM merchant_membership WHERE user_id='owner'");
      expect(await saveMapping(f.env.DB, f.authority, 7, "/", [])).toBe(false);
      expect(await publishCatalog(f.env.DB, f.authority, 7, 1)).toBe(false);
      expect((await handleProducts(new Request(`${f.env.AUTH_ORIGIN}/products/${actualId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: 7, product: { name: "Forbidden" } }) }), f.env.DB, f.authority, actualId)).status).toBe(403);
      expect(f.rows()).toHaveLength(8);
    } finally { f.sqlite.close(); }
  });

  test("activity insert failures roll back the admitted catalog mutation and gate", async () => {
    const f = await fixture();
    try {
      f.sqlite.exec("CREATE TRIGGER reject_activity BEFORE INSERT ON merchant_activity BEGIN SELECT RAISE(ABORT,'activity_unavailable'); END");
      await expect(handleProducts(new Request(`${f.env.AUTH_ORIGIN}/products`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: 1, product: { name: "Uncommitted", priceMinor: 100 } }) }), f.env.DB, f.authority)).rejects.toThrow("activity_unavailable");
      expect(f.rows()).toHaveLength(0);
      expect(f.sqlite.query("SELECT count(*) AS count FROM catalog_product").get()).toEqual({ count: 0 });
      expect(f.sqlite.query("SELECT draft_revision FROM merchant WHERE id=?").get(merchantId)).toEqual({ draft_revision: 1 });
      expect(f.sqlite.query("SELECT count(*) AS count FROM catalog_write_gate").get()).toEqual({ count: 0 });
    } finally { f.sqlite.close(); }
  });

  test("creates a store event atomically and logs details changes without no-op events", async () => {
    const f = await fixture();
    try {
      const response = await handleMerchantRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants`, { method: "POST", headers: { Cookie: f.cookie, Origin: f.env.AUTH_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Yeni mağaza", websiteUrl: "https://new.example.com/", currency: "TRY" }) }), f.env, { waitUntil() {} });
      expect(response?.status).toBe(201);
      expect(f.rows()).toEqual([{ kind: "merchant.created", subject: "Yeni mağaza", revision: null }]);
      expect((await f.request("", "PATCH", { name: "Yeni ad", expectedDraftRevision: 1 })).status).toBe(200);
      expect((await f.request("", "PATCH", { name: "Yeni ad", expectedDraftRevision: 2 })).status).toBe(200);
      expect((await f.request("", "PATCH", { name: "Rejected", expectedDraftRevision: 1 })).status).toBe(409);
      expect(f.rows()).toHaveLength(2);
      expect(f.rows()[1]).toEqual({ kind: "merchant.updated", subject: "Yeni ad", revision: 2 });
      f.hooks.beforeBatch = () => { f.sqlite.exec("DELETE FROM session"); };
      expect((await f.request("", "PATCH", { name: "Revoked", expectedDraftRevision: 3 })).status).toBe(409);
      expect(f.rows()).toHaveLength(2);
    } finally { f.sqlite.close(); }
  });

  test("verification logs each real site transition once and never stale or repeated heartbeats", async () => {
    const f = await fixture();
    try {
      f.sqlite.exec("UPDATE merchant SET verified_at=NULL,last_seen_at=1");
      expect((await (await f.request("verify", "POST")).json()).verified).toBe(false);
      expect(f.rows()).toHaveLength(0);
      f.sqlite.query("UPDATE merchant SET last_seen_at=? WHERE id=?").run(Date.now(), merchantId);
      expect((await (await f.request("verify", "POST")).json()).verified).toBe(true);
      expect((await (await f.request("verify", "POST")).json()).verified).toBe(true);
      expect(f.rows()).toHaveLength(1);
      expect((await f.request("", "PATCH", { websiteUrl: "https://changed.example.com/", expectedDraftRevision: 1 })).status).toBe(200);
      expect((await (await f.request("verify", "POST")).json()).verified).toBe(false);
      f.sqlite.query("UPDATE merchant SET last_seen_at=? WHERE id=?").run(Date.now(), merchantId);
      expect((await (await f.request("verify", "POST")).json()).verified).toBe(true);
      expect(f.rows().filter(row => row.kind === "site.verified")).toHaveLength(2);
    } finally { f.sqlite.close(); }
  });

  test("merges historical commerce safely with stable keyset pages, tied timestamps and scoped filters", async () => {
    const f = await fixture();
    try {
      f.sqlite.query("INSERT INTO commerce_order(id,public_id,merchant_id,idempotency_key,fingerprint,access_key_version,store_name,merchant_email,customer_name,customer_email,customer_phone,customer_address,consent_at,amount_minor,currency,is_test,publication_revision,site_revision,payment_status,active_attempt_id,created_at,expires_at) VALUES('order','PUBLIC-ORDER',?,'key','fingerprint','1','Shop','private-owner@example.com','Private Customer','private-customer@example.com','private-phone','private-address',1,100,'TRY',1,4,1,'paid','attempt',1,9999999999999)").run(merchantId);
      for (const [id, action, orderId, actor] of [["a", "payment_settings_changed", null, "owner"], ["b", "payment_paid", "order", null], ["c", "payment_failed", "order", null], ["d", "order_fulfilled", "order", "owner"], ["ignored", "unknown_internal_action", "order", null]] satisfies [string, string, string | null, string | null][]) f.sqlite.query("INSERT INTO commerce_audit VALUES(?,?,?,?,?,100)").run(id, merchantId, orderId, actor, action);
      f.sqlite.query("INSERT INTO merchant_activity(id,merchant_id,actor_user_id,kind,category,subject,revision,created_at) VALUES('native',?,'owner','product.created','catalog','Çay',2,100),('foreign',?,'other','merchant.created','store','Foreign secret',NULL,101)").run(merchantId, foreignId);
      const first = await f.page("?limit=2");
      expect(first.items.map(item => item.id)).toEqual(["commerce:d", "commerce:c"]);
      expect(first.items[0]).toMatchObject({ kind: "order.fulfilled", category: "orders", subject: "PUBLIC-ORDER", actorName: "Mağaza Sahibi", isTest: true, revision: 4 });
      f.sqlite.query("INSERT INTO merchant_activity(id,merchant_id,kind,category,created_at) VALUES('new',?,'merchant.updated','store',101)").run(merchantId);
      expect(first.nextCursor).toBeTruthy();
      const second = await f.page(`?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`);
      const third = await f.page(`?limit=2&cursor=${encodeURIComponent(second.nextCursor!)}`);
      expect([...first.items, ...second.items, ...third.items].map(item => item.id)).toEqual(["commerce:d", "commerce:c", "commerce:b", "commerce:a", "activity:native"]);
      expect(third.nextCursor).toBeNull();
      const payments = await f.page("?category=payments");
      expect(payments.items.map(item => item.kind)).toEqual(["payment.failed", "payment.paid", "payment.settings_updated"]);
      expect(payments.items.find(item => item.kind === "payment.paid")?.actorName).toBeNull();
      expect((await f.request(`activities?category=payments&cursor=${encodeURIComponent(first.nextCursor!)}`)).status).toBe(400);
      expect(() => parseActivityQuery(new URLSearchParams({ cursor: first.nextCursor! }), foreignId)).toThrow();
      const serialized = JSON.stringify([...first.items, ...second.items, ...third.items]);
      for (const secret of ["private-owner", "private-customer", "Private Customer", "private-phone", "private-address", "Foreign secret", "fingerprint"]) expect(serialized).not.toContain(secret);
    } finally { f.sqlite.close(); }
  });

  test("requires fresh owner authority in the read batch and returns private no-store", async () => {
    const f = await fixture();
    try {
      expect((await f.request()).headers.get("cache-control")).toBe("private, no-store");
      expect((await f.request("activities", "GET", undefined, foreignId)).status).toBe(403);
      for (const revoke of ["DELETE FROM merchant_membership WHERE user_id='owner'", "UPDATE session SET expires_at=1"]) {
        f.sqlite.query("INSERT OR IGNORE INTO merchant_membership VALUES(?,'owner','owner',1)").run(merchantId);
        f.sqlite.exec("UPDATE session SET expires_at=9999999999999");
        f.hooks.beforeBatch = () => { f.sqlite.exec(revoke); };
        expect((await handleActivities(f.env.DB, f.authority, new URLSearchParams())).status).toBe(403);
      }
    } finally { f.sqlite.close(); }
  });
});
