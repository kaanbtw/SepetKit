import type { D1Database } from "@cloudflare/workers-types/experimental";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { unstable_splitSqlQuery } from "wrangler";
import { createAuth } from "@sepetkit/api/tooling/auth";
import type { PaytrCredentials } from "@sepetkit/api/tooling/paytr";

export type DevelopmentDatabase = D1Database;
export interface DevelopmentWorkerResponse {
  ok: boolean;
  status: number;
  headers: { getSetCookie(): string[] };
  json(): Promise<unknown>;
}
export interface DevelopmentWorker {
  fetch(input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<DevelopmentWorkerResponse>;
}
export const DEMO_USER_ID = "a11ce000-0000-4000-8000-000000000001";
export const DEMO_EMAIL = "melike@sepetkit.com";

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected an object");
  return Object.fromEntries(Object.entries(value));
}
export function text(value: unknown): string {
  if (typeof value !== "string" || !value) throw new TypeError("Expected a nonempty string");
  return value;
}
function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error("Expected a revision");
  return value;
}

export async function applyDevelopmentMigrations(db: DevelopmentDatabase, directory: string): Promise<void> {
  await db.exec("CREATE TABLE IF NOT EXISTS development_migration (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)");
  for (const name of (await readdir(directory)).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
    const sql = await readFile(join(directory, name), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const previous = await db.prepare("SELECT checksum FROM development_migration WHERE name=?").bind(name).first<{ checksum: string }>();
    if (previous) {
      if (previous.checksum !== checksum) throw new Error(`Applied local migration changed: ${name}`);
      continue;
    }
    const statements = unstable_splitSqlQuery(sql.replace(/--> statement-breakpoint/g, ""));
    await db.batch([
      ...statements.map(statement => db.prepare(statement)),
      db.prepare("INSERT INTO development_migration(name,checksum,applied_at) VALUES(?,?,?)").bind(name, checksum, Date.now()),
    ]);
  }
  await db.exec("CREATE TABLE IF NOT EXISTS development_bootstrap (id INTEGER PRIMARY KEY CHECK(id=1), merchant_id TEXT, complete INTEGER NOT NULL DEFAULT 0)");
  await db.prepare("INSERT OR IGNORE INTO development_bootstrap(id) VALUES(1)").run();
}

export async function issueDevelopmentSession(db: DevelopmentDatabase, origin: string, secret: string, headers = new Headers()): Promise<Response> {
  return createAuth(db, origin, secret).api.issueAccountSession({ body: { userId: DEMO_USER_ID }, headers, asResponse: true });
}

export async function bootstrapDevelopment(options: { db: DevelopmentDatabase; runtime: DevelopmentWorker; origin: string; secret: string; credentials: PaytrCredentials }): Promise<string> {
  const { db, runtime, origin, secret, credentials } = options;
  const state = await db.prepare("SELECT merchant_id AS merchantId,complete FROM development_bootstrap WHERE id=1").first<{ merchantId: string | null; complete: number }>();
  if (!state) throw new Error("Missing local bootstrap state");
  await db.prepare("UPDATE user SET email=?,email_verified=1,updated_at=? WHERE id=? AND (email<>? OR email_verified<>1)").bind(DEMO_EMAIL, Date.now(), DEMO_USER_ID, DEMO_EMAIL).run();
  if (state.complete) {
    if (!state.merchantId || !await db.prepare("SELECT id FROM user WHERE id=?").bind(DEMO_USER_ID).first()) throw new Error("Local demo identity is missing; existing data was not reseeded");
    return state.merchantId;
  }
  const now = Date.now();
  await db.prepare("INSERT OR IGNORE INTO user(id,name,email,email_verified,created_at,updated_at) VALUES(?,?,?,1,?,?)").bind(DEMO_USER_ID, "Demo Merchant", DEMO_EMAIL, now, now).run();
  const issued = await issueDevelopmentSession(db, origin, secret);
  if (!issued.ok) throw new Error("Could not issue local bootstrap session");
  const cookie = issued.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const request = async (path: string, method: string, body?: unknown) => {
    const response = await runtime.fetch(new URL(path, origin).href, {
      method, headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json", "CF-Connecting-IP": "127.0.0.1" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`Local bootstrap ${method} ${path}: HTTP ${response.status}`);
    return object(await response.json());
  };
  try {
    const session = await request("/api/auth/get-session", "GET");
    if (object(session.user).id !== DEMO_USER_ID) throw new Error("Worker did not authenticate the real demo session");
    let merchantId = state.merchantId;
    if (!merchantId) {
      const partial = await db.prepare("SELECT id FROM merchant WHERE owner_user_id=? AND website_url=? ORDER BY created_at LIMIT 1").bind(DEMO_USER_ID, `${origin}/dev/store`).first<{ id: string }>();
      merchantId = partial?.id ?? text(object((await request("/api/merchants", "POST", { name: "Demo mağaza", websiteUrl: `${origin}/dev/store`, currency: "TRY" })).merchant).id);
      await db.prepare("UPDATE development_bootstrap SET merchant_id=? WHERE id=1").bind(merchantId).run();
    }
    const base = `/api/merchants/${merchantId}`;
    const read = () => request(base, "GET");
    let current = await read();
    let merchant = object(current.merchant);
    const products: string[] = [];
    for (const product of [{ name: "Demo çay", priceMinor: 12500 }, { name: "Demo kahve", priceMinor: 18500 }]) {
      const previous = await db.prepare("SELECT id FROM catalog_product WHERE merchant_id=? AND channel='draft' AND name=? LIMIT 1").bind(merchantId, product.name).first<{ id: string }>();
      if (previous) { products.push(previous.id); continue; }
      const created = await request(`${base}/products`, "POST", { expectedDraftRevision: integer(merchant.draftRevision), product });
      products.push(text(object(created.item).id));
      current = await read(); merchant = object(current.merchant);
    }
    const mapping = await db.prepare("SELECT id FROM catalog_binding WHERE merchant_id=? AND channel='draft' AND pathname='/dev/store' LIMIT 1").bind(merchantId).first();
    if (!mapping) {
      const editor = await request(`${base}/editor-session`, "POST", { siteRevision: integer(merchant.siteRevision), channelId: crypto.randomUUID() });
      await request(`${base}/editor/save`, "POST", { token: text(editor.token), pathname: "/dev/store", expectedDraftRevision: integer(merchant.draftRevision), bindings: products.map((productId, index) => ({ kind: "existing", id: crypto.randomUUID(), productId, target: { pathname: "/dev/store", selector: index === 0 ? "#buy-button" : "#add-point" } })) });
      current = await read(); merchant = object(current.merchant);
    }
    const token = /data-sepet-token="([0-9a-f]{64})"/.exec(text(current.embedCode))?.[1];
    if (!token) throw new Error("Missing real installation token");
    if (!merchant.verifiedAt) {
      const seen = await runtime.fetch(new URL("/api/embed/seen?pathname=%2Fdev%2Fstore&scriptVersion=2", origin).href, { method: "POST", headers: { Origin: origin, "Content-Type": "text/plain", "CF-Connecting-IP": "127.0.0.1" }, body: `${merchantId}:${token}` });
      if (!seen.ok) throw new Error("Local installation observation failed");
      const verified = await request(`${base}/verify`, "POST", {});
      if (verified.verified !== true) throw new Error("Local installation verification failed");
    }
    if (merchant.liveRevision === 0) await request(`${base}/publish`, "POST", { expectedDraftRevision: integer(merchant.draftRevision), siteRevision: integer(merchant.siteRevision) });
    if (!await db.prepare("SELECT merchant_id FROM payment_setting WHERE merchant_id=?").bind(merchantId).first()) await request(`${base}/payments`, "PUT", { ...credentials, mode: "test", checkoutEnabled: true });
    await request(`${base}/onboarding/finish`, "POST", { siteRevision: integer(merchant.siteRevision) });
    const settings = await request(`${base}/payments`, "GET");
    if (settings.readiness !== true) throw new Error("Demo merchant was not ready after bootstrap");
    await db.prepare("UPDATE development_bootstrap SET complete=1 WHERE id=1").run();
    return merchantId;
  } finally {
    await runtime.fetch(new URL("/api/auth/sign-out", origin).href, { method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: "{}" });
  }
}
