import type { D1Database } from "@cloudflare/workers-types";
import { createAuth } from "./auth";
import { canonicalDocument, documentByteLimit, emptyStoreDocument, isUuid, parseStoreDocument } from "./editor-document";
import type { EditorPublishResponse, EditorReadResponse, EditorSessionResponse, LivePublication, StoreDocument } from "./editor-document";
import { signToken, verifyToken } from "./token";

interface EditorEnv {
  DB: D1Database;
  AUTH_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
}

type EditorClaims = Readonly<{
  merchantId: string;
  ownerUserId: string;
  sessionId: string;
  siteOrigin: string;
  siteRevision: number;
  channelId: string;
  issuedAt: number;
  expiresAt: number;
}>;

type EditorRow = {
  id: string;
  name: string;
  currency: StoreDocument["currency"];
  websiteUrl: string;
  siteOrigin: string;
  siteRevision: number;
  verifiedAt: number | null;
  draftDocument: string;
  draftRevision: number;
  liveDocument: string;
  liveRevision: number;
  liveSiteRevision: number;
  liveConfigPublishedAt: number | null;
};

export type LiveDocumentRow = Pick<EditorRow, "name" | "currency" | "siteRevision" | "liveDocument" | "liveRevision" | "liveSiteRevision" | "liveConfigPublishedAt">;
const editorColumns = "id, name, currency, website_url AS websiteUrl, site_origin AS siteOrigin, site_revision AS siteRevision, verified_at AS verifiedAt, draft_document AS draftDocument, draft_revision AS draftRevision, live_document AS liveDocument, live_revision AS liveRevision, live_site_revision AS liveSiteRevision, live_config_published_at AS liveConfigPublishedAt";
const statementNow = "CAST(unixepoch('subsecond') * 1000 AS INTEGER)";
const sessionPredicate = `EXISTS (SELECT 1 FROM session WHERE session.id = ? AND session.user_id = ? AND session.expires_at > ${statementNow})`;
const authorityPredicate = `id = ? AND owner_user_id = ? AND site_origin = ? AND site_revision = ? AND ? > ${statementNow} AND ${sessionPredicate}`;
const lifetimeMs = 15 * 60 * 1000;
const encoder = new TextEncoder();

function errorResponse(error: string, status: number, data?: Pick<EditorReadResponse, "draft">): Response {
  return Response.json({ error, ...data }, { status, headers: { "Cache-Control": "no-store" } });
}

function exactObject(input: unknown, keys: readonly string[]): input is Record<string, unknown> {
  return input !== null && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).length === keys.length && keys.every((key) => Object.hasOwn(input, key));
}

function positiveRevision(input: unknown): input is number {
  return typeof input === "number" && Number.isSafeInteger(input) && input >= 1;
}

async function readInput(request: Request, limit: number): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json" ||
    Number(request.headers.get("content-length") ?? 0) > limit) throw new TypeError("invalid_input");
  const reader = request.body?.getReader();
  if (!reader) throw new TypeError("invalid_input");
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > limit) throw new TypeError("invalid_input");
      bytes.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
  } finally {
    reader.releaseLock();
  }
}

async function parseToken(token: unknown, secret: string): Promise<EditorClaims | null> {
  if (typeof token !== "string" || token.length > 4096) return null;
  const match = /^se1\.([A-Za-z0-9_-]+)\.([0-9a-f]{64})$/.exec(token);
  if (!match || match[0] !== token || !await verifyToken(`sepet-editor-v1:${match[1]}`, match[2], secret)) return null;
  let input: unknown;
  try {
    const base64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64);
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))));
  } catch {
    return null;
  }
  if (!exactObject(input, ["merchantId", "ownerUserId", "sessionId", "siteOrigin", "siteRevision", "channelId", "issuedAt", "expiresAt"]) ||
    !isUuid(input.merchantId) || !isUuid(input.channelId) ||
    typeof input.ownerUserId !== "string" || !input.ownerUserId || input.ownerUserId.length > 256 ||
    typeof input.sessionId !== "string" || !input.sessionId || input.sessionId.length > 256 ||
    typeof input.siteOrigin !== "string" || input.siteOrigin.length > 2048 || !positiveRevision(input.siteRevision) ||
    !positiveRevision(input.issuedAt) || !positiveRevision(input.expiresAt) ||
    input.expiresAt <= input.issuedAt || input.expiresAt - input.issuedAt > lifetimeMs ||
    input.issuedAt > Date.now() || input.expiresAt <= Date.now()) return null;
  try {
    const origin = new URL(input.siteOrigin);
    if (origin.origin !== input.siteOrigin || (origin.protocol !== "https:" && origin.protocol !== "http:")) return null;
  } catch {
    return null;
  }
  return { merchantId: input.merchantId, ownerUserId: input.ownerUserId, sessionId: input.sessionId, siteOrigin: input.siteOrigin,
    siteRevision: input.siteRevision, channelId: input.channelId, issuedAt: input.issuedAt, expiresAt: input.expiresAt };
}

export function livePublication(row: LiveDocumentRow): LivePublication {
  if (row.liveSiteRevision !== row.siteRevision) {
    return { siteRevision: row.siteRevision, revision: 0, publishedAt: null, document: emptyStoreDocument(row.name, row.currency) };
  }
  return { siteRevision: row.siteRevision, revision: row.liveRevision, publishedAt: row.liveConfigPublishedAt,
    document: parseStoreDocument(JSON.parse(row.liveDocument)) };
}

function readResponse(row: EditorRow, expiresAt: number): EditorReadResponse {
  return { draft: { siteRevision: row.siteRevision, revision: row.draftRevision, document: parseStoreDocument(JSON.parse(row.draftDocument)) },
    live: livePublication(row), expiresAt };
}

async function denied(env: EditorEnv, claims: EditorClaims): Promise<Response> {
  const active = await env.DB.prepare(`SELECT id FROM session WHERE id = ? AND user_id = ? AND expires_at > ${statementNow}`)
    .bind(claims.sessionId, claims.ownerUserId).first<{ id: string }>();
  if (!active) return errorResponse("unauthenticated", 401);
  if (claims.expiresAt <= Date.now()) return errorResponse("editor_forbidden", 403);
  const row = await env.DB.prepare(`SELECT site_origin AS siteOrigin, site_revision AS siteRevision FROM merchant
    WHERE id = ? AND owner_user_id = ? AND ? > ${statementNow} AND ${sessionPredicate}`)
    .bind(claims.merchantId, claims.ownerUserId, claims.expiresAt, claims.sessionId, claims.ownerUserId)
    .first<{ siteOrigin: string; siteRevision: number }>();
  if (row && (row.siteOrigin !== claims.siteOrigin || row.siteRevision !== claims.siteRevision)) return errorResponse("stale_site", 409);
  return errorResponse("editor_forbidden", 403);
}

export async function handleEditorRequest(request: Request, env: EditorEnv): Promise<Response> {
  const url = new URL(request.url);
  const action = url.pathname === "/api/merchant/editor-session" ? "session" : url.pathname.slice("/api/merchant/editor/".length);
  if (request.method !== "POST" || url.origin !== env.AUTH_ORIGIN || !["session", "read", "check", "save", "publish"].includes(action)) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (request.headers.get("origin") !== env.AUTH_ORIGIN) return errorResponse("editor_forbidden", 403);
  const session = await createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.getSession({ headers: request.headers });
  if (!session) return errorResponse("unauthenticated", 401);
  let input: unknown;
  try {
    input = await readInput(request, action === "save" ? documentByteLimit + 8192 : 8192);
  } catch {
    return errorResponse("invalid_input", 400);
  }
  if (action === "session") {
    if (!exactObject(input, ["siteRevision", "channelId"]) || !positiveRevision(input.siteRevision) || !isUuid(input.channelId)) {
      return errorResponse("invalid_input", 400);
    }
    const row = await env.DB.prepare(`SELECT id, site_origin AS siteOrigin, website_url AS websiteUrl, site_revision AS siteRevision,
      ${statementNow} AS issuedAt, MIN(${statementNow} + ?, (SELECT expires_at FROM session WHERE id = ?)) AS expiresAt
      FROM merchant WHERE owner_user_id = ? AND ${sessionPredicate}`)
      .bind(lifetimeMs, session.session.id, session.user.id, session.session.id, session.user.id)
      .first<{ id: string; siteOrigin: string; websiteUrl: string; siteRevision: number; issuedAt: number; expiresAt: number }>();
    if (!row) {
      const active = await env.DB.prepare(`SELECT id FROM session WHERE id = ? AND user_id = ? AND expires_at > ${statementNow}`)
        .bind(session.session.id, session.user.id).first<{ id: string }>();
      return errorResponse(active ? "editor_forbidden" : "unauthenticated", active ? 403 : 401);
    }
    if (row.siteRevision !== input.siteRevision) return errorResponse("stale_site", 409);
    const claims: EditorClaims = { merchantId: row.id, ownerUserId: session.user.id, sessionId: session.session.id,
      siteOrigin: row.siteOrigin, siteRevision: row.siteRevision, channelId: input.channelId, issuedAt: row.issuedAt, expiresAt: row.expiresAt };
    let binary = "";
    for (const byte of encoder.encode(JSON.stringify(claims))) binary += String.fromCharCode(byte);
    const payload = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const token = `se1.${payload}.${await signToken(`sepet-editor-v1:${payload}`, env.BETTER_AUTH_SECRET)}`;
    return Response.json({ token, merchantId: row.id, siteOrigin: row.siteOrigin, websiteUrl: row.websiteUrl, expiresAt: row.expiresAt } satisfies EditorSessionResponse,
      { headers: { "Cache-Control": "no-store" } });
  }
  if (!input || typeof input !== "object" || Array.isArray(input) || !("token" in input)) return errorResponse("invalid_input", 400);
  const claims = await parseToken(input.token, env.BETTER_AUTH_SECRET);
  if (!claims || claims.ownerUserId !== session.user.id || claims.sessionId !== session.session.id) return errorResponse("editor_forbidden", 403);
  const body: Record<string, unknown> = input;
  const keys = action === "save" ? ["token", "expectedDraftRevision", "document"]
    : action === "publish" ? ["token", "expectedDraftRevision"] : ["token"];
  if (!exactObject(body, keys) || ((action === "save" || action === "publish") && !positiveRevision(body.expectedDraftRevision))) {
    return errorResponse("invalid_input", 400);
  }
  const authority = [claims.merchantId, claims.ownerUserId, claims.siteOrigin, claims.siteRevision, claims.expiresAt, claims.sessionId, claims.ownerUserId];
  if (action === "save") {
    let document: string;
    try {
      document = canonicalDocument(parseStoreDocument(body.document));
    } catch {
      return errorResponse("invalid_input", 400);
    }
    const saved = await env.DB.prepare(`UPDATE merchant SET
      draft_revision = draft_revision + CASE WHEN draft_document = ? THEN 0 ELSE 1 END,
      updated_at = CASE WHEN draft_document = ? THEN updated_at ELSE ${statementNow} END, draft_document = ?
      WHERE ${authorityPredicate} AND draft_revision = ? RETURNING ${editorColumns}`)
      .bind(document, document, document, ...authority, body.expectedDraftRevision).first<EditorRow>();
    if (saved) return Response.json(readResponse(saved, claims.expiresAt), { headers: { "Cache-Control": "no-store" } });
  }
  if (action === "publish") {
    const published = await env.DB.prepare(`UPDATE merchant SET
      live_config_published_at = CASE WHEN live_config_published_at IS NULL OR live_document != draft_document OR live_site_revision != site_revision
        THEN ${statementNow} ELSE live_config_published_at END,
      live_document = draft_document, live_revision = draft_revision, live_site_revision = site_revision,
      published_at = CASE WHEN status = 'draft' THEN ${statementNow} ELSE published_at END,
      status = 'live', updated_at = ${statementNow}
      WHERE ${authorityPredicate} AND verified_at IS NOT NULL AND draft_revision = ?
        AND NOT (live_revision = ? AND live_site_revision = site_revision)
      RETURNING ${editorColumns}`)
      .bind(...authority, body.expectedDraftRevision, body.expectedDraftRevision).first<EditorRow>();
    if (published) return Response.json({ ...readResponse(published, claims.expiresAt), outcome: "published" } satisfies EditorPublishResponse,
      { headers: { "Cache-Control": "no-store" } });
  }
  const current = await env.DB.prepare(`SELECT ${editorColumns} FROM merchant WHERE ${authorityPredicate}`)
    .bind(...authority).first<EditorRow>();
  if (!current) return denied(env, claims);
  if (action === "check") return Response.json({ expiresAt: claims.expiresAt }, { headers: { "Cache-Control": "no-store" } });
  if (action === "read") return Response.json(readResponse(current, claims.expiresAt), { headers: { "Cache-Control": "no-store" } });
  const state = readResponse(current, claims.expiresAt);
  if (action === "publish" && current.liveRevision === body.expectedDraftRevision && current.liveSiteRevision === current.siteRevision) {
    return Response.json({ ...state, outcome: "already-published" } satisfies EditorPublishResponse, { headers: { "Cache-Control": "no-store" } });
  }
  if (current.draftRevision !== body.expectedDraftRevision) return errorResponse("stale_draft", 409, { draft: state.draft });
  return errorResponse("installation_not_verified", 409);
}
