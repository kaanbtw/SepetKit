import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import type { TeamResponse, InvitationCommandResponse } from "@sepetkit/contracts/team";
import { createAuth } from "./auth";
import { handleTeamRequest, type TeamEnv } from "./team";
import { handleWorkspaceRequest } from "./workspace";
import { handleMerchantRequest } from "./merchants";
import { handleCommerceRequest, type CommerceEnv } from "./commerce";
import { handleActivities } from "./activity";
import { guardedBatch, handleProducts, publishCatalog, saveMapping } from "./catalog";

const store = "11111111-1111-4111-8111-111111111111", otherStore = "22222222-2222-4222-8222-222222222222";
async function fixture() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  const migrations = new URL("../../../drizzle/", import.meta.url);
  for (const file of readdirSync(migrations).filter(file => file.endsWith(".sql")).sort()) sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  const hooks: { beforeBatch: (() => void) | null; beforeRead: ((sql: string) => void) | null; delivery: ((request: Request) => Promise<Response>) | null } = { beforeBatch: null, beforeRead: null, delivery: null };
  function prepare(sql: string, values: (string | number | null)[] = []) {
    function execute() { hooks.beforeRead?.(sql); const results = sqlite.query(sql).all(...values); return { success: true, results, meta: { changes: sqlite.query<{ n: number }, []>("SELECT changes() AS n").get()?.n ?? 0 } }; }
    return { bind: (...bindings: (string | number | null)[]) => prepare(sql, bindings), execute, first: async () => { hooks.beforeRead?.(sql); return sqlite.query(sql).get(...values); }, all: async () => execute(), run: async () => execute(), raw: async () => sqlite.query(sql).values(...values) };
  }
  const db = { prepare, batch: async (statements: { execute(): unknown }[]) => { const before = hooks.beforeBatch; hooks.beforeBatch = null; before?.(); return sqlite.transaction(() => statements.map(statement => statement.execute()))(); } } as unknown as D1Database;
  const messages: Request[] = [];
  const env: TeamEnv & CommerceEnv & { EMBED_RATE_LIMIT: CommerceEnv["CHECKOUT_RATE_LIMIT"] } = {
    DB: db, AUTH_ORIGIN: "https://app.example", BETTER_AUTH_SECRET: "team-private-real-session-test-secret-at-least-32", APP_ENV: "local", ALLOW_LIVE_PAYMENTS: "0", DEMO_ACCOUNT_ID: "owner",
    RESEND_API_KEY: "test-team-key", RESEND_FROM_EMAIL: "team@example.com", RESEND_FROM_NAME: "SepetKit", PAYMENT_CREDENTIALS_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    AUTH_RATE_LIMIT: { limit: async () => ({ success: true }) }, EMBED_RATE_LIMIT: { limit: async () => ({ success: true }) }, CHECKOUT_RATE_LIMIT: { limit: async () => ({ success: true }) }, ORDER_STATUS_RATE_LIMIT: { limit: async () => ({ success: true }) },
    PROVIDER_TRANSPORT: async request => { messages.push(request.clone()); return hooks.delivery ? hooks.delivery(request) : Response.json({ id: "test-accepted" }); },
  };
  sqlite.exec("INSERT INTO user(id,name,email,email_verified,created_at,updated_at,onboarding_completed_at) VALUES('owner','Owner','owner@example.com',1,1,1,1),('staff','Staff','staff@example.com',1,1,1,NULL),('wrong','Wrong','wrong@example.com',1,1,1,NULL)");
  for (const id of [store, otherStore]) {
    sqlite.query("INSERT INTO merchant(id,owner_user_id,name,website_url,site_origin,currency,created_at,updated_at,verified_at) VALUES(?,'owner','Store <script>','https://shop.example.com/','https://shop.example.com','TRY',1,1,1)").run(id);
    sqlite.query("INSERT INTO merchant_membership VALUES(?,'owner','owner',1)").run(id);
    sqlite.query("INSERT INTO catalog_state(merchant_id,channel,store_name,currency) VALUES(?,'draft','Store','TRY'),(?,'live','Store','TRY')").run(id, id);
  }
  const cookies = new Map<string, string>();
  for (const userId of ["owner", "staff", "wrong"]) { const response = await createAuth(db, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.issueAccountSession({ body: { userId }, headers: new Headers(), asResponse: true }); cookies.set(userId, response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ")); }
  async function request(user: string, path: string, method = "GET", body?: unknown) {
    const response = await handleTeamRequest(new Request(`${env.AUTH_ORIGIN}${path}`, { method, headers: { Origin: env.AUTH_ORIGIN, Cookie: cookies.get(user) ?? "", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
    if (!response) throw new Error("Team handler did not match route");
    return response;
  }
  async function invite(email = "staff@example.com", merchantId = store) {
    const response = await request("owner", `/api/merchants/${merchantId}/team/invitations`, "POST", { email });
    expect(response.status).toBe(201);
    const body: InvitationCommandResponse = await response.json();
    return body.invitation;
  }
  function authority(userId = "staff", merchantId = store) {
    const row = sqlite.query<{ id: string }, [string]>("SELECT id FROM session WHERE user_id=?").get(userId);
    if (!row) throw new Error("Fixture session missing");
    return { merchantId, userId, sessionId: row.id };
  }
  return { sqlite, env, hooks, messages, cookies, request, invite, authority };
}
const inbox = "/api/account/invitations", base = `/api/merchants/${store}/team`;
function acceptPath(id: string) { return `${inbox}/${id}/accept`; }

describe("verified identity staff invitations", () => {
  test("creates normalized pending invitation, bounded notification and explicit acceptance without owner onboarding", async () => {
    const f = await fixture();
    try {
      const invite = await f.invite("  STAFF@EXAMPLE.COM ");
      expect(invite.email).toBe("staff@example.com"); expect(invite.expiresAt - invite.createdAt).toBe(7 * 86400000); expect(invite.delivery.kind).toBe("sent");
      expect(f.sqlite.query("SELECT * FROM merchant_staff_access").all()).toEqual([]);
      const email = await f.messages[0].json();
      expect(email.html).toContain("Store &lt;script&gt;"); expect(email.html).not.toContain("Store <script>"); expect(email.html).toContain('href="https://app.example/login"'); expect(email.text).not.toContain(invite.id);
      expect(f.messages[0].headers.get("idempotency-key")).toMatch(/^team-invite:[0-9a-f-]{36}:[0-9a-f-]{36}$/);
      const pending = await f.request("staff", inbox); expect(pending.headers.get("cache-control")).toBe("no-store"); expect((await pending.json()).invitations).toHaveLength(1);
      const response = await f.request("staff", acceptPath(invite.id), "POST", {}); expect(response.status).toBe(200); expect(await response.json()).toEqual({ merchantId: store, role: "staff" });
      expect(f.sqlite.query("SELECT onboarding_completed_at FROM user WHERE id='staff'").get()).toEqual({ onboarding_completed_at: null });
      const workspace = await handleWorkspaceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/workspace`, { headers: { Cookie: f.cookies.get("staff") ?? "" } }), f.env);
      const body = await workspace?.json(); expect(body.initial.role).toBe("staff"); expect(body.initial).not.toHaveProperty("payments"); expect(body.stores.merchants).toHaveLength(1); expect(body.stores.merchants[0].role).toBe("staff");
      for (const forbidden of ["credentialVersion", "merchantKey", "merchantSalt", "embedCode"]) expect(JSON.stringify(body)).not.toContain(forbidden);
    } finally { f.sqlite.close(); }
  });

  test("rejects wrong identity, unverified or legacy email, expired sessions and stale DB email at admission", async () => {
    const f = await fixture();
    try {
      const invite = await f.invite();
      expect((await f.request("wrong", acceptPath(invite.id), "POST", {})).status).toBe(409);
      expect((await f.request("wrong", inbox)).status).toBe(200); expect((await (await f.request("wrong", inbox)).json()).invitations).toEqual([]);
      f.sqlite.exec("UPDATE user SET email_verified=0 WHERE id='staff'"); expect((await f.request("staff", acceptPath(invite.id), "POST", {})).status).toBe(403);
      f.sqlite.exec("UPDATE user SET email_verified=1,email='legacy@accounts.invalid' WHERE id='staff'"); expect((await f.request("staff", acceptPath(invite.id), "POST", {})).status).toBe(403);
      f.sqlite.exec("UPDATE user SET email='staff@example.com' WHERE id='staff'");
      f.hooks.beforeBatch = () => { f.sqlite.exec("UPDATE user SET email='changed@example.com' WHERE id='staff'"); };
      expect((await f.request("staff", acceptPath(invite.id), "POST", {})).status).toBe(409);
      f.sqlite.exec("UPDATE user SET email='staff@example.com' WHERE id='staff';UPDATE session SET expires_at=1 WHERE user_id='staff'"); expect((await f.request("staff", acceptPath(invite.id), "POST", {})).status).toBe(401);
      expect(f.sqlite.query("SELECT * FROM merchant_staff_access").all()).toEqual([]);
    } finally { f.sqlite.close(); }
  });

  test("strict command bodies, cross-origin isolation, duplicate/create races and owner protections", async () => {
    const f = await fixture();
    try {
      expect((await f.request("owner", `${base}/invitations`, "POST", { email: "staff@example.com", role: "owner" })).status).toBe(400);
      expect((await f.request("owner", `${base}/invitations`, "POST", { email: "owner@example.com" })).status).toBe(409);
      expect((await f.request("owner", `${base}/members/owner`, "DELETE")).status).toBe(409);
      const attempts = await Promise.all([f.request("owner", `${base}/invitations`, "POST", { email: "staff@example.com" }), f.request("owner", `${base}/invitations`, "POST", { email: "staff@example.com" })]);
      expect(attempts.map(response => response.status).sort()).toEqual([201, 409]); expect(f.messages).toHaveLength(1);
      const row = f.sqlite.query<{ id: string }, []>("SELECT id FROM merchant_staff_invitation").get(); if (!row) throw new Error("Missing invite");
      expect((await f.request("staff", acceptPath(row.id), "POST", { merchantId: otherStore })).status).toBe(400);
      const crossOrigin = await handleTeamRequest(new Request(`${f.env.AUTH_ORIGIN}${inbox}`, { headers: { Cookie: f.cookies.get("staff") ?? "", Origin: "https://evil.example" } }), f.env); expect(crossOrigin?.status).toBe(403);
      expect((await f.request("staff", base)).status).toBe(403);
      expect((await f.request("staff", `${base}/invitations`, "POST", { email: "wrong@example.com" })).status).toBe(403);
      expect((await f.request("staff", `${base}/members/owner`, "DELETE")).status).toBe(403);
      expect((await f.request("owner", `/api/merchants/${otherStore}/team/invitations/${row.id}/resend`, "POST", {})).status).toBe(409);
    } finally { f.sqlite.close(); }
  });

  test("terminal lifecycle, concurrent consent and fresh re-invite after removal cannot replay historical acceptance", async () => {
    const f = await fixture();
    try {
      const cancelled = await f.invite(); expect((await f.request("owner", `${base}/invitations/${cancelled.id}`, "DELETE")).status).toBe(204); expect((await f.request("staff", acceptPath(cancelled.id), "POST", {})).status).toBe(409);
      const declined = await f.invite(); expect((await f.request("staff", `${inbox}/${declined.id}/decline`, "POST", {})).status).toBe(204); expect((await f.request("staff", acceptPath(declined.id), "POST", {})).status).toBe(409);
      const expired = await f.invite(); f.sqlite.query("UPDATE merchant_staff_invitation SET created_at=1,expires_at=2 WHERE id=?").run(expired.id); expect((await f.request("staff", acceptPath(expired.id), "POST", {})).status).toBe(409);
      const fresh = await f.invite();
      const accepts = await Promise.all([f.request("staff", acceptPath(fresh.id), "POST", {}), f.request("staff", acceptPath(fresh.id), "POST", {})]); expect(accepts.map(response => response.status).sort()).toEqual([200, 409]);
      expect((await f.request("owner", `${base}/members/staff`, "DELETE")).status).toBe(204); expect((await f.request("staff", acceptPath(fresh.id), "POST", {})).status).toBe(409); expect(f.sqlite.query("SELECT * FROM merchant_staff_access").all()).toEqual([]);
      const reissued = await f.invite(); expect(reissued.id).not.toBe(fresh.id); expect((await f.request("staff", acceptPath(reissued.id), "POST", {})).status).toBe(200);
      const team: TeamResponse = await (await f.request("owner", base)).json(); expect(team.members.map(member => member.role)).toEqual(["owner", "staff"]); expect(team.invitations.every(invitation => invitation.state === "expired")).toBe(true);
    } finally { f.sqlite.close(); }
  });

  test("failure leaves inbox, unknown crashed claim, cooldown and concurrent resend have one provider claimant", async () => {
    const f = await fixture();
    try {
      f.hooks.delivery = async () => new Response("private-provider-detail", { status: 503 });
      const failed = await f.invite(); expect(failed.delivery.kind).toBe("failed"); expect(JSON.stringify(failed)).not.toContain("private-provider-detail"); expect((await (await f.request("staff", inbox)).json()).invitations).toHaveLength(1);
      expect((await f.request("owner", `${base}/invitations/${failed.id}/resend`, "POST", {})).status).toBe(429);
      f.sqlite.query("UPDATE merchant_staff_invitation SET delivery_state='sending',sent_at=NULL,delivery_attempted_at=? WHERE id=?").run(Date.now() - 31_000, failed.id);
      const team: TeamResponse = await (await f.request("owner", base)).json(); expect(team.invitations[0].delivery.kind).toBe("unknown");
      f.sqlite.query("UPDATE merchant_staff_invitation SET delivery_attempted_at=? WHERE id=?").run(Date.now() - 61_000, failed.id); f.hooks.delivery = null;
      const results = await Promise.all([f.request("owner", `${base}/invitations/${failed.id}/resend`, "POST", {}), f.request("owner", `${base}/invitations/${failed.id}/resend`, "POST", {})]); expect(results.map(response => response.status).sort()).toEqual([200, 429]); expect(f.messages).toHaveLength(2);
      expect((await f.request("staff", acceptPath(failed.id), "POST", {})).status).toBe(200);
    } finally { f.sqlite.close(); }
  });

  test("late delivery completion cannot reopen cancelled consent or overwrite a newer attempt", async () => {
    const f = await fixture();
    try {
      const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<Response>();
      f.hooks.delivery = async () => { started.resolve(); return finish.promise; };
      const pending = f.request("owner", `${base}/invitations`, "POST", { email: "staff@example.com" }); await started.promise;
      const row = f.sqlite.query<{ id: string }, []>("SELECT id FROM merchant_staff_invitation").get(); if (!row) throw new Error("Missing claimed invite");
      expect((await f.request("owner", `${base}/invitations/${row.id}`, "DELETE")).status).toBe(204);
      f.sqlite.query("UPDATE merchant_staff_invitation SET delivery_attempt_id='new-attempt',delivery_state='failed',sent_at=NULL WHERE id=?").run(row.id);
      finish.resolve(Response.json({ id: "late-provider-id" })); expect((await pending).status).toBe(409);
      expect(f.sqlite.query("SELECT state,delivery_state FROM merchant_staff_invitation WHERE id=?").get(row.id)).toEqual({ state: "cancelled", delivery_state: "failed" });
      expect((await f.request("staff", acceptPath(row.id), "POST", {})).status).toBe(409);
    } finally { f.sqlite.close(); }
  });

  test("SQL-time removal blocks product admission, owner shared gates and response summary followups", async () => {
    const f = await fixture();
    try {
      const invite = await f.invite(); await f.request("staff", acceptPath(invite.id), "POST", {});
      const auth = f.authority();
      expect(await guardedBatch(f.env.DB, auth, "owner", 1, () => [])).toBe(false);
      expect(await publishCatalog(f.env.DB, auth, 1, 1)).toBe(false);
      expect(await saveMapping(f.env.DB, auth, 1, "/", [])).toBe(false);
      const productRequest = () => new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${store}/products`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDraftRevision: 1, product: { name: "Staff product", priceMinor: 100 } }) });
      f.hooks.beforeBatch = () => f.sqlite.exec("DELETE FROM merchant_staff_access");
      expect((await handleProducts(productRequest(), f.env.DB, auth)).status).toBe(403); expect(f.sqlite.query("SELECT * FROM catalog_product").all()).toEqual([]); expect(f.sqlite.query("SELECT * FROM merchant_activity").all()).toEqual([]);
      f.sqlite.query("INSERT INTO merchant_staff_access VALUES(?, 'staff',1)").run(store);
      f.hooks.beforeRead = sql => { if (sql.includes("metadata_json FROM catalog_state WHERE merchant_id=merchant.id")) { f.hooks.beforeRead = null; f.sqlite.exec("DELETE FROM merchant_staff_access"); } };
      const result = await handleProducts(productRequest(), f.env.DB, auth); expect(result.status).toBe(403); expect(await result.json()).toEqual({ error: "merchant_forbidden" });
    } finally { f.sqlite.close(); }
  });

  test("operational activity SQL filters owner events before pagination and revoked customer-data reads disclose nothing", async () => {
    const f = await fixture();
    try {
      const invite = await f.invite(); await f.request("staff", acceptPath(invite.id), "POST", {});
      const auth = f.authority();
      for (const [id, kind, category] of [["owner-event", "catalog.published", "catalog"], ["staff-event", "product.updated", "catalog"]]) f.sqlite.query("INSERT INTO merchant_activity(id,merchant_id,kind,category,created_at) VALUES(?,?,?,?,1)").run(id, store, kind, category);
      f.sqlite.query("INSERT INTO commerce_audit(id,merchant_id,action,created_at) VALUES('private-payment',?,'payment_settings_changed',2)").run(store);
      const feed = await handleActivities(f.env.DB, auth, new URLSearchParams("limit=1")); const body = await feed.json(); expect(body.items.map((entry: { kind: string }) => entry.kind)).toEqual(["product.updated"]); expect(body.nextCursor).toBeNull();
      f.sqlite.query("INSERT INTO commerce_order(id,public_id,merchant_id,idempotency_key,fingerprint,access_key_version,store_name,merchant_email,customer_name,customer_email,customer_phone,customer_address,consent_at,amount_minor,currency,is_test,publication_revision,site_revision,active_attempt_id,created_at,expires_at,payment_status) VALUES('private-order','private-public',?,'key','fp','1','Store','owner@example.com','Private Buyer','private-buyer@example.com','123456789','Private address',1,100,'TRY',0,1,1,'attempt',1,9999999999999,'paid')").run(store);
      const headers = { Origin: f.env.AUTH_ORIGIN, Cookie: f.cookies.get("staff") ?? "" };
      f.hooks.beforeBatch = () => f.sqlite.exec("DELETE FROM merchant_staff_access");
      const result = await handleCommerceRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${store}/orders/private-order`, { headers }), f.env, { waitUntil() {} });
      expect(result?.status).toBe(404); expect(await result?.text()).not.toContain("Private Buyer");
      expect((await handleMerchantRequest(new Request(`${f.env.AUTH_ORIGIN}/api/merchants/${store}`, { headers }), f.env, { waitUntil() {} }))?.status).toBe(403);
    } finally { f.sqlite.close(); }
  });
});
