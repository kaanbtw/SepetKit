import type { D1Database, RateLimit } from "@cloudflare/workers-types";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { createAuth } from "./auth";
import type { Currency, MerchantResponse, MerchantView } from "./merchant";
import { handleEditorRequest, livePublication } from "./editor";
import type { LiveDocumentRow } from "./editor";
import { canonicalDocument, documentByteLimit, emptyStoreDocument, parseStoreDocument, summarizeDraft } from "./editor-document";
import { signToken, verifyToken } from "./token";

interface Env {
  DB: D1Database;
  EMBED_RATE_LIMIT: RateLimit;
  ASSETS: { fetch(request: Request): Promise<Response> };
  AUTH_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  LOCAL_TEST_ACCOUNT: string;
}

const usernamePattern = /^[a-z0-9_]{3,30}$/;
const authPaths: Record<string, string> = {
  "/api/auth/sign-in/username": "POST",
  "/api/auth/get-session": "GET",
  "/api/auth/sign-out": "POST",
};

async function register(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response("Invalid request", { status: 415 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 4096) {
    return new Response("Invalid request", { status: 413 });
  }
  const input = request.body?.getReader();
  if (!input) return new Response("Invalid request", { status: 400 });
  const bytes = new Uint8Array(4096);
  let length = 0;
  let body: unknown;
  try {
    while (true) {
      const { done, value } = await input.read();
      if (done) break;
      if (length + value.byteLength > bytes.length) {
        await input.cancel();
        return new Response("Invalid request", { status: 413 });
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
  } catch {
    return new Response("Invalid request", { status: 400 });
  } finally {
    input.releaseLock();
  }
  if (!body || typeof body !== "object" || !("username" in body) || !("password" in body) ||
    typeof body.username !== "string" || typeof body.password !== "string" ||
    !usernamePattern.test(body.username) || body.password.length < 8 || body.password.length > 128) {
    return new Response("Invalid username or password", { status: 400 });
  }

  const auth = createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET);
  const url = new URL("/api/auth/sign-up/email", env.AUTH_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return auth.handler(new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      username: body.username,
      name: body.username,
      email: `${body.username}@accounts.invalid`,
      password: body.password,
    }),
  }));
}

async function seedTestAccount(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (env.LOCAL_TEST_ACCOUNT !== "1" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    request.headers.get("origin") !== url.origin ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response("Not found", { status: 404 });
  }
  const existing = await env.DB.prepare(
    "SELECT u.email AS email, a.password AS password FROM user u LEFT JOIN account a ON a.user_id = u.id AND a.provider_id = 'credential' WHERE u.username = ?",
  ).bind("test").first<{ email: string; password: string | null }>();
  if (existing) {
    const seeded = existing.email === "test@accounts.invalid" && existing.password !== null &&
      await verifyPassword({ hash: existing.password, password: "test" });
    return new Response(seeded ? "Already present" : "Username taken", {
      status: seeded ? 200 : 409,
    });
  }
  const userId = crypto.randomUUID();
  const password = await hashPassword("test");
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO user (id, name, email, email_verified, username, display_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(userId, "test", "test@accounts.invalid", 0, "test", "test", now, now),
    env.DB.prepare("INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), userId, "credential", userId, password, now, now),
  ]);
  return new Response("Test account created", { status: 201 });
}

type MerchantRow = MerchantView & { siteOrigin: string; draftDocument: string; draftRevision: number };

const merchantColumns = "id, name, website_url AS websiteUrl, site_origin AS siteOrigin, currency, last_seen_at AS lastSeenAt, verified_at AS verifiedAt, status, published_at AS publishedAt, site_revision AS siteRevision, draft_document AS draftDocument, draft_revision AS draftRevision";
const merchantIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const previewLifetimeMs = 30 * 60 * 1000;

function embedToken(id: string, siteOrigin: string, secret: string): Promise<string> {
  return signToken(`sepet-embed-v1:${id}:${siteOrigin}`, secret);
}

function previewMessage(merchant: Pick<MerchantRow, "id" | "siteOrigin" | "siteRevision">, expiresAt: number): string {
  return `sepet-preview-v1:${merchant.id}:${merchant.siteOrigin}:${merchant.siteRevision}:${expiresAt}`;
}

async function verifyPreview(
  token: string,
  merchant: Pick<MerchantRow, "id" | "siteOrigin" | "siteRevision">,
  secret: string,
): Promise<number | null> {
  const match = /^sp1\.([1-9]\d*)\.([1-9]\d*)\.([0-9a-f]{64})$/.exec(token);
  if (!match || match[0] !== token) return null;
  const revision = Number(match[1]);
  const expiresAt = Number(match[2]);
  const now = Date.now();
  if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(expiresAt) ||
    revision !== merchant.siteRevision || expiresAt <= now || expiresAt > now + previewLifetimeMs) return null;
  const valid = await verifyToken(previewMessage(merchant, expiresAt), match[3], secret);
  return valid && expiresAt > Date.now() ? expiresAt : null;
}

async function readBoundedText(request: Request, limit: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) throw new RangeError();
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > limit) throw new RangeError();
      bytes.set(value, length);
      length += value.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  } finally {
    reader.releaseLock();
  }
}

function parseMerchant(input: unknown, env: Env): {
  name: string;
  websiteUrl: string;
  siteOrigin: string;
  currency: Currency;
} | null {
  if (!input || typeof input !== "object" ||
    !("name" in input) || typeof input.name !== "string" ||
    !("websiteUrl" in input) || typeof input.websiteUrl !== "string" ||
    !("currency" in input) ||
    (input.currency !== "TRY" && input.currency !== "USD" && input.currency !== "EUR")) return null;
  const name = input.name.trim();
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name) ||
    input.websiteUrl.length > 2048) return null;
  let site: URL;
  try {
    site = new URL(input.websiteUrl);
  } catch {
    return null;
  }
  const local = env.LOCAL_TEST_ACCOUNT === "1" &&
    (site.hostname === "localhost" || site.hostname === "127.0.0.1");
  if ((site.protocol !== "https:" && !(local && site.protocol === "http:")) ||
    site.username || site.password || site.hash || !site.hostname ||
    (!local && !isPublicHost(site.hostname))) return null;
  site.searchParams.delete("commerce_preview");
  return { name, websiteUrl: site.href, siteOrigin: site.origin, currency: input.currency };
}

function isPublicHost(host: string): boolean {
  if (host.startsWith("[") || !host.includes(".")) return false;
  const labels = host.split(".");
  if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return false;
  const suffix = labels[labels.length - 1];
  if (["local", "localhost", "internal", "test", "invalid", "example"].includes(suffix)) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b, c] = labels.map(Number);
    return a > 0 && a < 224 && a !== 10 && a !== 127 &&
      !(a === 100 && b >= 64 && b <= 127) &&
      !(a === 169 && b === 254) &&
      !(a === 172 && b >= 16 && b <= 31) &&
      !(a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2))) &&
      !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
      !(a === 203 && b === 0 && c === 113);
  }
  return /^[a-z]{2,63}$/.test(suffix) || suffix.startsWith("xn--");
}

function merchantView(row: MerchantRow): MerchantView {
  const { id, name, websiteUrl, currency, lastSeenAt, verifiedAt, status, publishedAt, siteRevision } = row;
  return { id, name, websiteUrl, currency, lastSeenAt, verifiedAt, status, publishedAt, siteRevision };
}

function merchantDraftSummary(row: MerchantRow) {
  return summarizeDraft({ revision: row.draftRevision, document: parseStoreDocument(JSON.parse(row.draftDocument)) });
}

async function merchantResponse(row: MerchantRow | null, env: Env): Promise<Response> {
  const merchant = row ? merchantView(row) : null;
  const embedCode = row
    ? `<script src="${new URL("/embed.js", env.AUTH_ORIGIN).href}" data-sepet-merchant="${row.id}" data-sepet-token="${await embedToken(row.id, row.siteOrigin, env.BETTER_AUTH_SECRET)}" defer></script>`
    : null;
  return Response.json({ merchant, embedCode, draftSummary: row ? merchantDraftSummary(row) : null } satisfies MerchantResponse, { headers: { "Cache-Control": "no-store" } });
}

async function merchantForOwner(env: Env, ownerId: string): Promise<MerchantRow | null> {
  return env.DB.prepare(`SELECT ${merchantColumns} FROM merchant WHERE owner_user_id = ?`)
    .bind(ownerId).first<MerchantRow>();
}

async function handleMerchant(request: Request, env: Env, url: URL): Promise<Response> {
  if (url.origin !== env.AUTH_ORIGIN) return new Response("Not found", { status: 404 });
  const isMerchant = url.pathname === "/api/merchant";
  if ((!isMerchant && !["/api/merchant/verify", "/api/merchant/preview", "/api/merchant/publish"].includes(url.pathname)) ||
    (isMerchant ? request.method !== "GET" && request.method !== "POST" : request.method !== "POST")) {
    return new Response("Not found", { status: 404 });
  }
  if (request.method === "POST" && request.headers.get("origin") !== env.AUTH_ORIGIN) {
    return new Response("Forbidden", { status: 403 });
  }
  const session = await createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET)
    .api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (request.method === "GET") return merchantResponse(await merchantForOwner(env, session.user.id), env);
  if (url.pathname === "/api/merchant/verify") {
    const existing = await merchantForOwner(env, session.user.id);
    if (!existing) return new Response("Merchant not found", { status: 404 });
    const now = Date.now();
    const verified = existing.lastSeenAt !== null &&
      existing.lastSeenAt <= now && now - existing.lastSeenAt <= 120_000;
    if (verified) {
      await env.DB.prepare("UPDATE merchant SET verified_at = ?, updated_at = ? WHERE owner_user_id = ? AND site_origin = ? AND site_revision = ? AND last_seen_at = ?")
        .bind(now, now, session.user.id, existing.siteOrigin, existing.siteRevision, existing.lastSeenAt).run();
    }
    const row = await merchantForOwner(env, session.user.id);
    if (!row) return new Response("Merchant not found", { status: 404 });
    return Response.json({
      merchant: merchantView(row),
      draftSummary: merchantDraftSummary(row),
      verified: verified && row.siteRevision === existing.siteRevision && row.verifiedAt === now,
    }, { headers: { "Cache-Control": "no-store" } });
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return new Response("Expected JSON", { status: 415 });
  }
  let raw: string | null;
  try {
    raw = await readBoundedText(request, 4096);
  } catch (error) {
    return new Response("Invalid request", { status: error instanceof RangeError ? 413 : 400 });
  }
  let input: unknown;
  try {
    input = JSON.parse(raw ?? "");
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  if (!isMerchant) {
    if (!input || typeof input !== "object" || !("siteRevision" in input) ||
      typeof input.siteRevision !== "number" || !Number.isSafeInteger(input.siteRevision) ||
      input.siteRevision < 1) return new Response("Invalid revision", { status: 400 });
    const revision = input.siteRevision;
    if (url.pathname === "/api/merchant/publish") {
      const now = Date.now();
      const published = await env.DB.prepare(
        `UPDATE merchant SET status = 'live', published_at = ?, updated_at = ?
         WHERE owner_user_id = ? AND site_revision = ? AND verified_at IS NOT NULL AND status = 'draft'
         RETURNING ${merchantColumns}`,
      ).bind(now, now, session.user.id, revision).first<MerchantRow>();
      if (published) return merchantResponse(published, env);
      const existing = await merchantForOwner(env, session.user.id);
      if (!existing) return new Response("Merchant not found", { status: 404 });
      if (existing.siteRevision !== revision) return Response.json({ error: "stale_revision" }, { status: 409 });
      if (existing.status === "live") return merchantResponse(existing, env);
      return Response.json({ error: "setup_not_verified" }, { status: 409 });
    }
    const existing = await merchantForOwner(env, session.user.id);
    if (!existing) return new Response("Merchant not found", { status: 404 });
    if (existing.siteRevision !== revision) return Response.json({ error: "stale_revision" }, { status: 409 });
    const expiresAt = Date.now() + previewLifetimeMs;
    const signature = await signToken(previewMessage(existing, expiresAt), env.BETTER_AUTH_SECRET);
    const previewUrl = new URL(existing.websiteUrl);
    previewUrl.searchParams.set("commerce_preview", `sp1.${revision}.${expiresAt}.${signature}`);
    return Response.json({ previewUrl: previewUrl.href, expiresAt });
  }
  const details = parseMerchant(input, env);
  if (!details) return new Response("Invalid merchant", { status: 400 });
  const now = Date.now();
  const baseline = canonicalDocument(emptyStoreDocument(details.name, details.currency));
  const draftDocumentSql = `CASE
    WHEN merchant.site_origin != excluded.site_origin THEN json_set(merchant.draft_document,
      '$.storeName', CASE WHEN merchant.name != excluded.name THEN excluded.name ELSE json_extract(merchant.draft_document, '$.storeName') END,
      '$.currency', CASE WHEN merchant.currency != excluded.currency THEN excluded.currency ELSE json_extract(merchant.draft_document, '$.currency') END,
      '$.bindings', json('[]'))
    WHEN merchant.name != excluded.name OR merchant.currency != excluded.currency THEN json_set(merchant.draft_document,
      '$.storeName', CASE WHEN merchant.name != excluded.name THEN excluded.name ELSE json_extract(merchant.draft_document, '$.storeName') END,
      '$.currency', CASE WHEN merchant.currency != excluded.currency THEN excluded.currency ELSE json_extract(merchant.draft_document, '$.currency') END)
    ELSE merchant.draft_document END`;
  const saved = await env.DB.prepare(
    `INSERT INTO merchant (id, owner_user_id, name, website_url, site_origin, currency, last_seen_at, verified_at, status, published_at,
       site_revision, draft_document, live_document, live_site_revision, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, NULL, NULL, 'draft', NULL, 1, ?, ?, 1, ?, ?
     WHERE EXISTS (SELECT 1 FROM session WHERE id = ? AND user_id = ? AND expires_at > CAST(unixepoch('subsecond') * 1000 AS INTEGER))
     ON CONFLICT(owner_user_id) DO UPDATE SET
       name = excluded.name, website_url = excluded.website_url,
       last_seen_at = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.last_seen_at ELSE NULL END,
       verified_at = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.verified_at ELSE NULL END,
       status = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.status ELSE 'draft' END,
       published_at = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.published_at ELSE NULL END,
       draft_document = ${draftDocumentSql},
       draft_revision = merchant.draft_revision + CASE WHEN merchant.site_origin != excluded.site_origin OR merchant.name != excluded.name OR merchant.currency != excluded.currency THEN 1 ELSE 0 END,
       live_document = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.live_document ELSE excluded.live_document END,
       live_revision = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.live_revision ELSE 0 END,
       live_site_revision = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.live_site_revision ELSE merchant.site_revision + 1 END,
       live_config_published_at = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.live_config_published_at ELSE NULL END,
       site_revision = CASE WHEN merchant.site_origin = excluded.site_origin THEN merchant.site_revision ELSE merchant.site_revision + 1 END,
       site_origin = excluded.site_origin, currency = excluded.currency, updated_at = excluded.updated_at
     WHERE EXISTS (SELECT 1 FROM session WHERE id = ? AND user_id = ? AND expires_at > CAST(unixepoch('subsecond') * 1000 AS INTEGER))
       AND length(CAST((${draftDocumentSql}) AS BLOB)) <= ${documentByteLimit}
     RETURNING ${merchantColumns}`,
  ).bind(crypto.randomUUID(), session.user.id, details.name, details.websiteUrl,
    details.siteOrigin, details.currency, baseline, baseline, now, now,
    session.session.id, session.user.id, session.session.id, session.user.id).first<MerchantRow>();
  if (!saved) {
    const active = await env.DB.prepare("SELECT id FROM session WHERE id = ? AND user_id = ? AND expires_at > CAST(unixepoch('subsecond') * 1000 AS INTEGER)")
      .bind(session.session.id, session.user.id).first<{ id: string }>();
    return new Response(active ? "Invalid merchant document" : "Unauthorized", { status: active ? 400 : 401 });
  }
  return merchantResponse(saved, env);
}

async function embedSeen(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "text/plain") {
    return new Response("Forbidden", { status: 403 });
  }
  let payload: string | null;
  try {
    payload = await readBoundedText(request, 512);
  } catch (error) {
    return new Response("Invalid request", { status: error instanceof RangeError ? 413 : 400 });
  }
  const match = /^([0-9a-f-]{36}):([0-9a-f]{64})(?::([\s\S]*))?$/.exec(payload ?? "");
  if (!match || !merchantIdPattern.test(match[1])) return new Response("Invalid merchant", { status: 400 });
  const [, id, token] = match;
  if (token !== await embedToken(id, origin, env.BETTER_AUTH_SECRET)) return new Response("Not found", { status: 404 });
  const { success } = await env.EMBED_RATE_LIMIT.limit({ key: id });
  if (!success) return new Response("Rate limited", { status: 429 });
  const seen = await env.DB.prepare(
    `UPDATE merchant SET last_seen_at = ? WHERE id = ? AND site_origin = ?
     RETURNING id, site_origin AS siteOrigin, name, currency, status, site_revision AS siteRevision,
       live_document AS liveDocument, live_revision AS liveRevision, live_site_revision AS liveSiteRevision,
       live_config_published_at AS liveConfigPublishedAt`,
  ).bind(Date.now(), id, origin).first<Pick<MerchantRow, "id" | "siteOrigin" | "name" | "currency" | "status" | "siteRevision"> & LiveDocumentRow>();
  if (!seen) return new Response("Not found", { status: 404 });
  const preview = match[3];
  const expiresAt = preview === undefined ? null : await verifyPreview(preview, seen, env.BETTER_AUTH_SECRET);
  const previewTtlMs = expiresAt === null ? 0 : expiresAt - Date.now();
  const live = livePublication(seen);
  const visibility = preview !== undefined
    ? expiresAt !== null && previewTtlMs > 0
      ? { mode: "preview", name: live.document.storeName, currency: live.document.currency, live, previewExpiresAt: expiresAt, previewTtlMs }
      : { mode: "hidden" }
    : seen.status === "live"
      ? { mode: "live", name: live.document.storeName, currency: live.document.currency, live }
      : { mode: "hidden" };
  return Response.json(visibility, {
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/embed.js" && request.method === "GET") {
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      headers.set("Cache-Control", "no-cache, must-revalidate");
      return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
    }
    if (url.pathname === "/api/embed/seen" && request.method === "POST") {
      const response = await embedSeen(request, env);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (url.pathname === "/api/merchant/editor-session" || url.pathname.startsWith("/api/merchant/editor/")) {
      return handleEditorRequest(request, env);
    }
    if (["/api/merchant", "/api/merchant/verify", "/api/merchant/preview", "/api/merchant/publish"].includes(url.pathname)) {
      const response = await handleMerchant(request, env, url);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (url.pathname === "/api/dev/seed" && request.method === "POST") {
      return seedTestAccount(request, env);
    }
    if (url.pathname === "/api/register" && request.method === "POST") {
      if (url.origin !== env.AUTH_ORIGIN || request.headers.get("origin") !== env.AUTH_ORIGIN) {
        return new Response("Forbidden", { status: 403 });
      }
      return register(request, env);
    }
    if (url.pathname.startsWith("/api/auth/")) {
      if (url.origin !== env.AUTH_ORIGIN || authPaths[url.pathname] !== request.method) {
        return new Response("Not found", { status: 404 });
      }
      return createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).handler(request);
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
