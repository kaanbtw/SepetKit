import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { D1Database, ExecutionContext } from "@cloudflare/workers-types";
import { hashPassword } from "better-auth/crypto";
import { expireAccountChallenges, handleAccountRequest, type AccountEnv } from "./account";
import { createAuth } from "./auth";

function fixture() {
  const sqlite = new Database(":memory:");
  sqlite.exec(`
    CREATE TABLE user(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,email_verified INTEGER NOT NULL,image TEXT,username TEXT UNIQUE,display_username TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,onboarding_completed_at INTEGER);
    CREATE TABLE account(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,provider_id TEXT NOT NULL,user_id TEXT NOT NULL,password TEXT,access_token TEXT,refresh_token TEXT,id_token TEXT,access_token_expires_at INTEGER,refresh_token_expires_at INTEGER,scope TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE session(id TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE,user_id TEXT NOT NULL,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,ip_address TEXT,user_agent TEXT);
    CREATE TABLE verification(id TEXT PRIMARY KEY,identifier TEXT NOT NULL,value TEXT NOT NULL,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX verification_identifier_idx ON verification(identifier);
    CREATE TABLE rate_limit(id TEXT PRIMARY KEY,key TEXT NOT NULL UNIQUE,count INTEGER NOT NULL,last_request INTEGER NOT NULL);
  `);
  function prepare(sql: string) {
    let values: (string | number | null)[] = [];
    const statement = {
      bind(...bindings: (string | number | null)[]) { values = bindings; return statement; },
      async all() { const results = sqlite.query(sql).all(...values); const changes = sqlite.query<{ n: number }, []>("SELECT changes() n").get()?.n ?? 0; return { success: true, results, meta: { changes } }; },
      async raw() { return sqlite.query(sql).values(...values); },
      async first(column?: string) { const row = sqlite.query(sql).get(...values); return column && row && typeof row === "object" ? Reflect.get(row, column) : row; },
      async run() { const result = sqlite.query(sql).run(...values); return { success: true, results: [], meta: { changes: result.changes, last_row_id: Number(result.lastInsertRowid), duration: 0 } }; },
    };
    return statement;
  }
  const adapter = {
    prepare,
    async batch(statements: { run(): Promise<unknown> }[]) {
      sqlite.exec("BEGIN");
      try { const results = []; for (const statement of statements) results.push(await statement.run()); sqlite.exec("COMMIT"); return results; }
      catch (cause) { sqlite.exec("ROLLBACK"); throw cause; }
    },
  };
  const env: AccountEnv = {
    DB: adapter as unknown as D1Database,
    AUTH_ORIGIN: "http://localhost:8787", BETTER_AUTH_SECRET: "isolated-auth-test-secret-at-least-32-characters",
    APP_ENV: "local", RESEND_API_KEY: "re_test_only", RESEND_FROM_EMAIL: "noreply@example.com", RESEND_FROM_NAME: "SepetKit",
    AUTH_RATE_LIMIT: { limit: async () => ({ success: true }) },
  };
  const originalFetch = globalThis.fetch;
  const delivered: { email: string; code: string }[] = [];
  globalThis.fetch = Object.assign(async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const body = await new Request(_input, init).json();
    delivered.push({ email: body.to[0], code: /\b(\d{6})\b/.exec(body.text)?.[1] ?? "" });
    return Response.json({ id: crypto.randomUUID() });
  }, { preconnect: originalFetch.preconnect });
  const context: Pick<ExecutionContext, "waitUntil"> = { waitUntil() { throw new Error("Auth delivery must be awaited"); } };
  async function post(path: string, body: unknown, cookie = "") {
    const result = await handleAccountRequest(new Request(`${env.AUTH_ORIGIN}/api/account/${path}`, { method: "POST", headers: { Origin: env.AUTH_ORIGIN, "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) }), env, context);
    if (!result) throw new Error("Missing account route");
    return result;
  }
  async function legacy() {
    const now = Date.now();
    sqlite.query("INSERT INTO user(id,name,email,email_verified,username,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run("legacy-owner", "Old Owner", "oldowner@accounts.invalid", 0, "oldowner", now, now);
    sqlite.query("INSERT INTO account(id,account_id,provider_id,user_id,password,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run("legacy-password", "legacy-owner", "credential", "legacy-owner", await hashPassword("legacy-proof"), now, now);
    sqlite.query("INSERT INTO session(id,token,user_id,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?)").run("old-session", "unrelated-old-token", "legacy-owner", now + 60_000, now, now);
  }
  return { sqlite, env, delivered, post, legacy, close() { globalThis.fetch = originalFetch; sqlite.close(); } };
}
function cookie(response: Response) { return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; "); }

describe("guarded OTP and existing-account enrollment", () => {
  test("temporary cleanup preserves usable codes and legacy account access", async () => {
    const f = fixture();
    try {
      await f.legacy();
      await f.post("otp/request", { email: "retained@example.com" });
      const code = f.delivered.at(-1)?.code;
      f.sqlite.query("INSERT INTO verification VALUES(?,?,?,?,?,?)").run("expired-temp", "expired-temp", "hash:0", 0, 0, 0);
      f.sqlite.query("INSERT INTO rate_limit VALUES(?,?,?,?)").run("expired-rate", "expired-rate", 1, 0);
      await expireAccountChallenges(f.env);
      expect((await f.post("otp/verify", { email: "retained@example.com", otp: code, name: "Retained Owner" })).status).toBe(200);
      expect((await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "legacy-retained@example.com", name: "Legacy Owner" })).status).toBe(200);
      expect(f.sqlite.query("SELECT id FROM verification WHERE id='expired-temp'").get()).toBeNull();
      expect(f.sqlite.query("SELECT id FROM rate_limit WHERE id='expired-rate'").get()).toBeNull();
    } finally { f.close(); }
  });
  test("unproved missing-name verification does not expose account membership", async () => {
    const f = fixture();
    try {
      await f.post("otp/request", { email: "existing@example.com" });
      const existing = await f.post("otp/verify", { email: "existing@example.com", otp: f.delivered[0]?.code, name: "Existing Owner" });
      expect(existing.status).toBe(200);
      const known = await f.post("otp/verify", { email: "existing@example.com", otp: "000000" });
      const absent = await f.post("otp/verify", { email: "absent@example.com", otp: "000000" });
      expect(known.status).toBe(absent.status);
      expect(await known.json()).toEqual(await absent.json());
      await f.post("otp/request", { email: "new@example.com" });
      const code = f.delivered.at(-1)?.code;
      expect(await (await f.post("otp/verify", { email: "new@example.com", otp: code })).json()).toEqual({ error: "NAME_REQUIRED" });
      expect((await f.post("otp/verify", { email: "new@example.com", otp: code, name: "New Owner" })).status).toBe(200);
    } finally { f.close(); }
  });
  test("a replaced enrollment cannot admit an identity mutation or revoke sessions", async () => {
    const f = fixture();
    try {
      await f.legacy();
      const first = await (await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "first@example.com", name: "First Owner" })).json();
      const firstCode = f.delivered[0]?.code;
      const originalBatch = f.env.DB.batch.bind(f.env.DB);
      let secondProof = "";
      f.env.DB.batch = async statements => {
        f.env.DB.batch = originalBatch;
        const second = await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "second@example.com", name: "Second Owner" });
        secondProof = (await second.json()).proof;
        return originalBatch(statements);
      };
      expect((await f.post("legacy/verify", { proof: first.proof, otp: firstCode })).status).toBe(409);
      expect(f.sqlite.query("SELECT email FROM user WHERE id='legacy-owner'").get()).toEqual({ email: "oldowner@accounts.invalid" });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM session WHERE user_id='legacy-owner'").get()).toEqual({ count: 1 });
      expect(f.sqlite.query("SELECT COUNT(*) AS count FROM account WHERE user_id='legacy-owner' AND provider_id='credential'").get()).toEqual({ count: 1 });
      expect((await f.post("legacy/verify", { proof: secondProof, otp: f.delivered.at(-1)?.code })).status).toBe(200);
      expect(f.sqlite.query("SELECT email FROM user WHERE id='legacy-owner'").get()).toEqual({ email: "second@example.com" });
    } finally { f.close(); }
  });
  test("generic email requests normalize, cooldown and store only hashes", async () => {
    const f = fixture();
    try {
      const one = await f.post("otp/request", { email: "  NEW@EXAMPLE.COM  " });
      const two = await f.post("otp/request", { email: "new@example.com" });
      expect(await one.json()).toEqual(await two.json());
      expect(f.delivered.length).toBe(1);
      expect(f.delivered[0]?.email).toBe("new@example.com");
      const stored = f.sqlite.query("SELECT value FROM verification WHERE identifier='sign-in-otp-new@example.com'").get();
      expect(JSON.stringify(stored)).not.toContain(f.delivered[0]?.code);
    } finally { f.close(); }
  });
  test("failed delivery is not acknowledged and leaves no usable OTP", async () => {
    const f = fixture();
    globalThis.fetch = Object.assign(async () => new Response("provider throttled", { status: 429 }), { preconnect: globalThis.fetch.preconnect });
    try {
      const response = await f.post("otp/request", { email: "delivery@example.com" });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "DELIVERY_UNAVAILABLE" });
      expect(f.sqlite.query("SELECT value FROM verification WHERE identifier='sign-in-otp-delivery@example.com'").get()).toBeNull();
      expect(f.sqlite.query("SELECT id FROM session").get()).toBeNull();
    } finally { f.close(); }
  });
  test("expired or exhausted ordinary OTP never creates a user or session", async () => {
    const f = fixture();
    try {
      await f.post("otp/request", { email: "attempts@example.com" });
      const wrong = f.delivered[0]?.code === "000000" ? "111111" : "000000";
      for (let attempt = 0; attempt < 3; attempt++) expect((await f.post("otp/verify", { email: "attempts@example.com", otp: wrong, name: "New Owner" })).status).toBe(400);
      expect(await (await f.post("otp/verify", { email: "attempts@example.com", otp: f.delivered[0]?.code, name: "New Owner" })).json()).toEqual({ error: "TOO_MANY_ATTEMPTS" });
      await f.post("otp/request", { email: "expired@example.com" });
      f.sqlite.query("UPDATE verification SET expires_at=0 WHERE identifier='sign-in-otp-expired@example.com'").run();
      expect(await (await f.post("otp/verify", { email: "expired@example.com", otp: f.delivered[1]?.code, name: "New Owner" })).json()).toEqual({ error: "OTP_EXPIRED" });
      expect(f.sqlite.query("SELECT COUNT(*) n FROM user").get()).toEqual({ n: 0 });
      expect(f.sqlite.query("SELECT COUNT(*) n FROM session").get()).toEqual({ n: 0 });
    } finally { f.close(); }
  });
  test("cross-origin mutations and unsupported methods fail before delivery", async () => {
    const f = fixture();
    try {
      const context = { waitUntil() {} };
      const request = new Request(`${f.env.AUTH_ORIGIN}/api/account/otp/request`, { method: "POST", headers: { Origin: "https://attacker.example", "Content-Type": "application/json" }, body: JSON.stringify({ email: "owner@example.com" }) });
      expect((await handleAccountRequest(request, f.env, context))?.status).toBe(403);
      expect((await handleAccountRequest(new Request(`${f.env.AUTH_ORIGIN}/api/account/otp/request`), f.env, context))?.status).toBe(405);
      expect(f.delivered).toEqual([]);
    } finally { f.close(); }
  });
  test("new account requires an explicit name, then creates verified BetterAuth session", async () => {
    const f = fixture();
    try {
      await f.post("otp/request", { email: "new@example.com" });
      const code = f.delivered[0]?.code;
      expect((await f.post("otp/verify", { email: "new@example.com", otp: code })).status).toBe(400);
      const response = await f.post("otp/verify", { email: "new@example.com", otp: code, name: "İpek Yılmaz" });
      expect(response.status).toBe(200);
      const session = await createAuth(f.env.DB, f.env.AUTH_ORIGIN, f.env.BETTER_AUTH_SECRET).api.getSession({ headers: new Headers({ Cookie: cookie(response) }) });
      expect(session?.user.name).toBe("İpek Yılmaz");
      expect(session?.user.emailVerified).toBe(true);
      expect((await f.post("otp/verify", { email: "new@example.com", otp: code, name: "İpek Yılmaz" })).status).toBe(400);
    } finally { f.close(); }
  });
  test("logged-out legacy recovery needs both proofs, preserves identity, revokes sessions and password", async () => {
    const f = fixture();
    try {
      await f.legacy();
      const response = await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "owner@example.com", name: "Existing Owner" });
      const body = await response.json();
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(f.sqlite.query("SELECT email FROM user WHERE id='legacy-owner'").get()).toEqual({ email: "oldowner@accounts.invalid" });
      expect((await f.post("legacy/verify", { proof: body.proof, otp: "not-a-code" })).status).toBe(400);
      const verified = await f.post("legacy/verify", { proof: body.proof, otp: f.delivered[0]?.code });
      expect(verified.status, await verified.clone().text()).toBe(200);
      expect(f.sqlite.query("SELECT id,email,email_verified FROM user").get()).toEqual({ id: "legacy-owner", email: "owner@example.com", email_verified: 1 });
      expect(f.sqlite.query("SELECT id FROM session WHERE id='old-session'").get()).toBeNull();
      expect(f.sqlite.query("SELECT id FROM account WHERE user_id='legacy-owner'").get()).toBeNull();
      const session = await createAuth(f.env.DB, f.env.AUTH_ORIGIN, f.env.BETTER_AUTH_SECRET).api.getSession({ headers: new Headers({ Cookie: cookie(verified) }) });
      expect(session?.user.id).toBe("legacy-owner");
      expect((await f.post("legacy/verify", { proof: body.proof, otp: f.delivered[0]?.code })).status).toBe(400);
    } finally { f.close(); }
  });
  test("wrong legacy password and occupied destination have the same request response and no attachment", async () => {
    const f = fixture();
    try {
      await f.legacy();
      const request = await f.post("legacy/request", { username: "oldowner", password: "wrong", email: "owner@example.com", name: "Existing Owner" });
      expect(request.status).toBe(200);
      expect(f.delivered).toEqual([]);
      expect(f.sqlite.query("SELECT email FROM user WHERE id='legacy-owner'").get()).toEqual({ email: "oldowner@accounts.invalid" });
      const body = await request.json();
      expect((await f.post("legacy/verify", { proof: body.proof, otp: "123456" })).status).toBe(400);
    } finally { f.close(); }
  });
  test("rejects occupied destination and rotates legacy challenges after resend cooldown", async () => {
    const f = fixture();
    try {
      await f.legacy();
      const now = Date.now();
      f.sqlite.query("INSERT INTO user(id,name,email,email_verified,created_at,updated_at) VALUES(?,?,?,?,?,?)").run("other-owner", "Other Owner", "occupied@example.com", 1, now, now);
      expect((await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "occupied@example.com", name: "Existing Owner" })).status).toBe(200);
      expect(f.delivered.length).toBe(0);
      const first = await (await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "owner@example.com", name: "Existing Owner" })).json();
      const oldCode = f.delivered[0]?.code;
      f.sqlite.query("UPDATE rate_limit SET last_request=0 WHERE key LIKE 'account-send:%'").run();
      const second = await (await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "owner@example.com", name: "Existing Owner" })).json();
      expect(f.delivered.length).toBe(2);
      expect((await f.post("legacy/verify", { proof: first.proof, otp: oldCode })).status).toBe(400);
      const verified = await f.post("legacy/verify", { proof: second.proof, otp: f.delivered[1]?.code });
      expect(verified.status, await verified.clone().text()).toBe(200);
    } finally { f.close(); }
  });
  test("email change proves both inboxes and atomically invalidates the prior session", async () => {
    const f = fixture();
    try {
      await f.post("otp/request", { email: "old@example.com" });
      const signedIn = await f.post("otp/verify", { email: "old@example.com", otp: f.delivered[0]?.code, name: "Real Owner" });
      const oldCookie = cookie(signedIn);
      const auth = createAuth(f.env.DB, f.env.AUTH_ORIGIN, f.env.BETTER_AUTH_SECRET);
      const before = await auth.api.getSession({ headers: new Headers({ Cookie: oldCookie }) });
      f.sqlite.query("UPDATE rate_limit SET last_request=0 WHERE key LIKE 'account-send:%'").run();
      expect((await f.post("email/current-code", {}, oldCookie)).status).toBe(200);
      expect((await f.post("email/request", { newEmail: "new@example.com", currentOtp: f.delivered[1]?.code }, oldCookie)).status).toBe(200);
      const changed = await f.post("email/verify", { newEmail: "new@example.com", otp: f.delivered[2]?.code }, oldCookie);
      expect(changed.status, await changed.clone().text()).toBe(200);
      expect(await auth.api.getSession({ headers: new Headers({ Cookie: oldCookie }) })).toBeNull();
      const after = await auth.api.getSession({ headers: new Headers({ Cookie: cookie(changed) }) });
      expect(after?.user.id).toBe(before?.user.id);
      expect(after?.user.email).toBe("new@example.com");
      expect(after?.session.id).not.toBe(before?.session.id);
    } finally { f.close(); }
  });
  test("three wrong migration codes exhaust the budget and expired proof cannot change identity", async () => {
    const f = fixture();
    try {
      await f.legacy();
      const request = await f.post("legacy/request", { username: "oldowner", password: "legacy-proof", email: "owner@example.com", name: "Existing Owner" });
      const body = await request.json();
      const wrong = f.delivered[0]?.code === "000000" ? "111111" : "000000";
      for (let attempt = 0; attempt < 3; attempt++) expect((await f.post("legacy/verify", { proof: body.proof, otp: wrong })).status).toBe(400);
      expect((await f.post("legacy/verify", { proof: body.proof, otp: f.delivered[0]?.code })).status).toBe(400);
      f.sqlite.query("UPDATE verification SET expires_at=0 WHERE identifier LIKE 'account-enrollment-%'").run();
      expect(await (await f.post("legacy/verify", { proof: body.proof, otp: f.delivered[0]?.code })).json()).toEqual({ error: "OTP_EXPIRED" });
      expect(f.sqlite.query("SELECT email FROM user WHERE id='legacy-owner'").get()).toEqual({ email: "oldowner@accounts.invalid" });
    } finally { f.close(); }
  });
});
