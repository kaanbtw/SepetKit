import type { D1Database, D1Result, RateLimit } from "@cloudflare/workers-types";
import type { PendingStaffInvitation, TeamInvitation, TeamMember, TeamResponse } from "@sepetkit/contracts/team";
import { isUuid } from "@sepetkit/contracts/editor-document";
import { createAuth, normalizeEmail } from "./auth";
import { inputJson, json, ownerGuard, sqlNow, type Authority, type SessionAuthority } from "./contracts";
import { escapeHtml, sendEmail, type MailEnv } from "./mailer";

export interface TeamEnv extends MailEnv { DB: D1Database; AUTH_ORIGIN: string; BETTER_AUTH_SECRET: string; AUTH_RATE_LIMIT: RateLimit }
const lifetime = 7 * 24 * 60 * 60 * 1000;
const invitationColumns = `i.id,i.email,i.created_at AS createdAt,i.expires_at AS expiresAt,i.delivery_state AS deliveryState,i.delivery_attempted_at AS attemptedAt,i.sent_at AS sentAt,${sqlNow} AS now`;
type InvitationRow = { id: string; email: string; createdAt: number; expiresAt: number; deliveryState: "sending" | "sent" | "failed"; attemptedAt: number; sentAt: number | null; now: number };
function invitation(row: InvitationRow): TeamInvitation {
  const retryAt = row.attemptedAt + 60_000;
  const delivery = row.deliveryState === "sent" && row.sentAt !== null
    ? { kind: "sent" as const, sentAt: row.sentAt, retryAt }
    : { kind: row.deliveryState === "sending" ? row.attemptedAt + 30_000 <= row.now ? "unknown" as const : "sending" as const : "failed" as const, retryAt };
  return { id: row.id, email: row.email, createdAt: row.createdAt, expiresAt: row.expiresAt, state: row.expiresAt <= row.now ? "expired" : "pending", delivery };
}
const verifiedGuard = `EXISTS(SELECT 1 FROM user u JOIN session s ON s.user_id=u.id WHERE u.id=? AND s.id=? AND s.expires_at>${sqlNow} AND u.email_verified=1 AND lower(trim(u.email))=? AND u.email NOT LIKE '%.invalid')`;
const recipientAbsent = `NOT EXISTS(SELECT 1 FROM user recipient WHERE lower(trim(recipient.email))=? AND (recipient.id=merchant.owner_user_id OR EXISTS(SELECT 1 FROM merchant_membership mm WHERE mm.merchant_id=merchant.id AND mm.user_id=recipient.id) OR EXISTS(SELECT 1 FROM merchant_staff_access sa WHERE sa.merchant_id=merchant.id AND sa.user_id=recipient.id)))`;
export function invitationInboxStatement(db: D1Database, auth: SessionAuthority) {
  return db.prepare(`SELECT i.id,i.merchant_id AS merchantId,m.name AS merchantName,m.website_url AS websiteUrl,i.email,i.expires_at AS expiresAt FROM merchant_staff_invitation i JOIN merchant m ON m.id=i.merchant_id JOIN user u ON lower(trim(u.email))=i.email JOIN session s ON s.user_id=u.id WHERE u.id=? AND s.id=? AND s.expires_at>${sqlNow} AND u.email_verified=1 AND u.email NOT LIKE '%.invalid' AND i.state='pending' AND i.expires_at>${sqlNow} ORDER BY i.created_at,i.id`).bind(auth.userId, auth.sessionId);
}
function empty(): Response { return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }); }
function unavailable(): Response { return json({ error: "invite_unavailable" }, 409); }
async function ownerExists(env: TeamEnv, a: Authority): Promise<boolean> {
  return Boolean(await env.DB.prepare(`SELECT id FROM merchant WHERE id=? AND ${ownerGuard}`).bind(a.merchantId, a.userId, a.sessionId).first());
}
async function commandResult(env: TeamEnv, a: Authority, id: string, status = 200): Promise<Response> {
  const row = await env.DB.prepare(`SELECT ${invitationColumns} FROM merchant_staff_invitation i JOIN merchant ON merchant.id=i.merchant_id WHERE i.id=? AND merchant.id=? AND i.state IN ('pending','expired') AND ${ownerGuard}`).bind(id, a.merchantId, a.userId, a.sessionId).first<InvitationRow>();
  if (row) return json({ invitation: invitation(row) }, status);
  return await ownerExists(env, a) ? unavailable() : json({ error: "merchant_forbidden" }, 403);
}
async function deliver(env: TeamEnv, id: string, attempt: string): Promise<void> {
  const row = await env.DB.prepare(`SELECT i.email,m.name,m.website_url AS websiteUrl,i.expires_at AS expiresAt FROM merchant_staff_invitation i JOIN merchant m ON m.id=i.merchant_id WHERE i.id=? AND i.delivery_attempt_id=?`).bind(id, attempt).first<{ email: string; name: string; websiteUrl: string; expiresAt: number }>();
  if (!row) return;
  const login = new URL("/login", env.AUTH_ORIGIN).href;
  const expires = new Date(row.expiresAt).toISOString();
  const result = await sendEmail(env, {
    to: row.email, subject: "SepetKit mağaza ekibi daveti",
    html: `<p>${escapeHtml(row.name)} mağazası sizi personel olarak davet ediyor.</p><p>${escapeHtml(row.websiteUrl)}</p><p>Günlük operasyonları görüntüleyebilir, taslak ürünleri düzenleyebilir ve uygun siparişleri tamamlayabilirsiniz. Ekip, ayarlar, yayın ve ödeme yönetimi mağaza sahibine aittir.</p><p><a href="${escapeHtml(login)}">SepetKit'e giriş yap</a></p><p>${escapeHtml(row.email)} adresiyle giriş yapıp Davetler bölümünde açıkça kabul edin veya reddedin. Giriş yapmak erişim vermez. Son tarih: ${expires}</p>`,
    text: `${row.name} mağazası sizi personel olarak davet ediyor.\n${row.websiteUrl}\nGünlük operasyonları görüntüleyebilir, taslak ürünleri düzenleyebilir ve uygun siparişleri tamamlayabilirsiniz. Ekip, ayarlar, yayın ve ödeme yönetimi mağaza sahibine aittir.\n${login}\n${row.email} adresiyle giriş yapıp Davetler bölümünde kabul edin veya reddedin. Giriş yapmak erişim vermez. Son tarih: ${expires}`,
    idempotencyKey: `team-invite:${id}:${attempt}`,
  });
  await env.DB.prepare(`UPDATE merchant_staff_invitation SET delivery_state=?,sent_at=CASE WHEN ? THEN ${sqlNow} ELSE NULL END WHERE id=? AND delivery_attempt_id=?`).bind(result.ok ? "sent" : "failed", result.ok ? 1 : 0, id, attempt).run();
}
async function throttle(env: TeamEnv, a: Authority): Promise<boolean> {
  const results = await Promise.all([env.AUTH_RATE_LIMIT.limit({ key: `team:actor:${a.userId}` }), env.AUTH_RATE_LIMIT.limit({ key: `team:merchant:${a.merchantId}` })]);
  return results.every(result => result.success);
}
export async function handleTeamRequest(request: Request, env: TeamEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const owner = /^\/api\/merchants\/([^/]+)\/team(?:\/(invitations|members)(?:\/([^/]+)(?:\/(resend))?)?)?$/.exec(url.pathname);
  const inbox = /^\/api\/account\/invitations(?:\/([^/]+)\/(accept|decline))?$/.exec(url.pathname);
  if (!owner && !inbox) return null;
  if (url.origin !== env.AUTH_ORIGIN) return json({ error: "not_found" }, 404);
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || origin !== null && origin !== env.AUTH_ORIGIN || request.method !== "GET" && origin !== env.AUTH_ORIGIN) return json({ error: "forbidden" }, 403);
  const session = await createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
  if (!session) return json({ error: "unauthenticated" }, 401);
  const auth = { userId: session.user.id, sessionId: session.session.id };
  const email = normalizeEmail(session.user.email);
  try {
    if (inbox) {
      if (!email || !session.user.emailVerified) return json({ error: "verified_email_required" }, 403);
      if (!inbox[1] && request.method === "GET") {
        const rows = await env.DB.batch([env.DB.prepare(`SELECT 1 WHERE ${verifiedGuard}`).bind(auth.userId, auth.sessionId, email), invitationInboxStatement(env.DB, auth)]) as [D1Result, D1Result<PendingStaffInvitation>];
        return rows[0].results.length ? json({ invitations: rows[1].results }) : json({ error: "verified_email_required" }, 403);
      }
      if (!inbox[1] || !isUuid(inbox[1]) || request.method !== "POST") return json({ error: "not_found" }, 404);
      if (Object.keys(await inputJson(request, 1024)).length) throw new TypeError("invalid_input");
      const accepting = inbox[2] === "accept";
      const statements = [env.DB.prepare(`UPDATE merchant_staff_invitation SET state=?,decided_by_user_id=?,decided_at=${sqlNow} WHERE id=? AND state='pending' AND expires_at>${sqlNow} AND email=? AND ${verifiedGuard} AND EXISTS(SELECT 1 FROM merchant WHERE merchant.id=merchant_staff_invitation.merchant_id AND merchant.owner_user_id!=? AND NOT EXISTS(SELECT 1 FROM merchant_membership mm WHERE mm.merchant_id=merchant.id AND mm.user_id=?) AND NOT EXISTS(SELECT 1 FROM merchant_staff_access sa WHERE sa.merchant_id=merchant.id AND sa.user_id=?))`).bind(accepting ? "accepted" : "declined", auth.userId, inbox[1], email, auth.userId, auth.sessionId, email, auth.userId, auth.userId, auth.userId)];
      if (accepting) statements.push(env.DB.prepare(`INSERT INTO merchant_staff_access(merchant_id,user_id,created_at) SELECT merchant_id,decided_by_user_id,${sqlNow} FROM merchant_staff_invitation WHERE id=? AND state='accepted' AND decided_by_user_id=? AND changes()=1`).bind(inbox[1], auth.userId));
      statements.push(env.DB.prepare(`SELECT merchant_id AS merchantId FROM merchant_staff_invitation WHERE id=? AND decided_by_user_id=?`).bind(inbox[1], auth.userId));
      const results = await env.DB.batch<{ merchantId: string }>(statements);
      if (results[0].meta.changes !== 1 || accepting && results[1].meta.changes !== 1) return unavailable();
      const row = results.at(-1)?.results[0];
      return accepting && row && typeof row.merchantId === "string" ? json({ merchantId: row.merchantId, role: "staff" }) : empty();
    }
    if (!owner || !isUuid(owner[1])) return json({ error: "not_found" }, 404);
    const a = { ...auth, merchantId: owner[1] };
    if (!await ownerExists(env, a)) return json({ error: "merchant_forbidden" }, 403);
    const kind = owner[2], id = owner[3];
    if (!kind && request.method === "GET") {
      const selected = `SELECT merchant.id FROM merchant WHERE merchant.id=? AND ${ownerGuard}`;
      const args = [a.merchantId, a.userId, a.sessionId];
      const results = await env.DB.batch([
        env.DB.prepare(selected).bind(...args),
        env.DB.prepare(`SELECT u.id AS userId,u.name,u.email,'owner' AS role,mm.created_at AS joinedAt FROM merchant_membership mm JOIN user u ON u.id=mm.user_id WHERE mm.merchant_id=(${selected}) UNION ALL SELECT u.id,u.name,u.email,'staff',sa.created_at FROM merchant_staff_access sa JOIN user u ON u.id=sa.user_id WHERE sa.merchant_id=(${selected}) AND NOT EXISTS(SELECT 1 FROM merchant_membership mm WHERE mm.merchant_id=sa.merchant_id AND mm.user_id=sa.user_id) ORDER BY role,joinedAt,userId`).bind(...args, ...args),
        env.DB.prepare(`SELECT ${invitationColumns} FROM merchant_staff_invitation i WHERE i.merchant_id=(${selected}) AND i.state IN ('pending','expired') ORDER BY i.created_at DESC,i.id`).bind(...args),
      ]) as [D1Result, D1Result<TeamMember>, D1Result<InvitationRow>];
      return results[0].results.length ? json({ members: results[1].results, invitations: results[2].results.map(invitation) } satisfies TeamResponse) : json({ error: "merchant_forbidden" }, 403);
    }
    if (kind === "members" && id && !owner[4] && request.method === "DELETE") {
      const targetOwner = await env.DB.prepare("SELECT 1 FROM merchant WHERE id=? AND (owner_user_id=? OR EXISTS(SELECT 1 FROM merchant_membership WHERE merchant_id=merchant.id AND user_id=?))").bind(a.merchantId, id, id).first();
      if (targetOwner) return json({ error: "owner_not_removable" }, 409);
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM merchant_staff_access WHERE merchant_id=? AND user_id=? AND EXISTS(SELECT 1 FROM merchant WHERE id=merchant_staff_access.merchant_id AND owner_user_id!=? AND ${ownerGuard})`).bind(a.merchantId, id, id, a.userId, a.sessionId),
        env.DB.prepare(`UPDATE merchant_staff_invitation SET state='cancelled',decided_by_user_id=?,decided_at=${sqlNow} WHERE merchant_id=? AND state='pending' AND email=(SELECT lower(trim(email)) FROM user WHERE id=?) AND EXISTS(SELECT 1 FROM merchant WHERE id=merchant_staff_invitation.merchant_id AND ${ownerGuard})`).bind(a.userId, a.merchantId, id, a.userId, a.sessionId),
      ]);
      return await ownerExists(env, a) ? empty() : json({ error: "merchant_forbidden" }, 403);
    }
    if (kind !== "invitations") return json({ error: "not_found" }, 404);
    if (id && !isUuid(id)) return unavailable();
    if (id && request.method === "DELETE" && !owner[4]) {
      const results = await env.DB.batch<{ state: string }>([
        env.DB.prepare(`UPDATE merchant_staff_invitation SET state='cancelled',decided_by_user_id=?,decided_at=${sqlNow} WHERE id=? AND merchant_id=? AND state='pending' AND EXISTS(SELECT 1 FROM merchant WHERE id=merchant_staff_invitation.merchant_id AND ${ownerGuard})`).bind(a.userId, id, a.merchantId, a.userId, a.sessionId),
        env.DB.prepare(`SELECT i.state FROM merchant_staff_invitation i JOIN merchant ON merchant.id=i.merchant_id WHERE i.id=? AND i.merchant_id=? AND ${ownerGuard}`).bind(id, a.merchantId, a.userId, a.sessionId),
      ]);
      if (!await ownerExists(env, a)) return json({ error: "merchant_forbidden" }, 403);
      return results[1].results[0]?.state === "cancelled" ? empty() : unavailable();
    }
    if (request.method !== "POST" || id && !owner[4]) return json({ error: "not_found" }, 404);
    if (!email || !session.user.emailVerified) return json({ error: "verified_email_required" }, 403);
    const body = await inputJson(request, 1024);
    if (Object.keys(body).some(key => id || key !== "email")) throw new TypeError("invalid_input");
    if (!await throttle(env, a)) return json({ error: "rate_limited" }, 429);
    const attempt = crypto.randomUUID();
    if (id) {
      const result = await env.DB.prepare(`UPDATE merchant_staff_invitation SET delivery_attempt_id=?,delivery_attempted_at=${sqlNow},delivery_state='sending',sent_at=NULL WHERE id=? AND merchant_id=? AND state='pending' AND expires_at>${sqlNow} AND delivery_attempted_at<=${sqlNow}-60000 AND EXISTS(SELECT 1 FROM merchant WHERE id=merchant_staff_invitation.merchant_id AND ${ownerGuard}) AND ${verifiedGuard}`).bind(attempt, id, a.merchantId, a.userId, a.sessionId, a.userId, a.sessionId, email).run();
      if (!result.meta.changes) {
        if (!await ownerExists(env, a)) return json({ error: "merchant_forbidden" }, 403);
        const pending = await env.DB.prepare(`SELECT delivery_attempted_at AS attemptedAt,${sqlNow} AS now FROM merchant_staff_invitation WHERE id=? AND merchant_id=? AND state='pending' AND expires_at>${sqlNow}`).bind(id, a.merchantId).first<{ attemptedAt: number; now: number }>();
        return pending ? Response.json({ error: "invite_cooldown" }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(Math.max(1, Math.ceil((pending.attemptedAt + 60_000 - pending.now) / 1000))) } }) : unavailable();
      }
      await deliver(env, id, attempt);
      return commandResult(env, a, id);
    }
    const recipient = normalizeEmail(body.email);
    if (!recipient) return json({ error: "invalid_email" }, 400);
    const invitationId = crypto.randomUUID();
    let admitted = false;
    try {
      const result = await env.DB.batch([
        env.DB.prepare(`UPDATE merchant_staff_invitation SET state='expired',decided_at=${sqlNow} WHERE merchant_id=? AND email=? AND state='pending' AND expires_at<=${sqlNow} AND EXISTS(SELECT 1 FROM merchant WHERE id=merchant_staff_invitation.merchant_id AND ${ownerGuard})`).bind(a.merchantId, recipient, a.userId, a.sessionId),
        env.DB.prepare(`INSERT INTO merchant_staff_invitation(id,merchant_id,email,invited_by_user_id,created_at,expires_at,state,delivery_attempt_id,delivery_attempted_at,delivery_state) SELECT ?,merchant.id,?,?,${sqlNow},${sqlNow}+?,'pending',?,${sqlNow},'sending' FROM merchant WHERE merchant.id=? AND ${ownerGuard} AND ${verifiedGuard} AND ${recipientAbsent} AND NOT EXISTS(SELECT 1 FROM merchant_staff_invitation i WHERE i.merchant_id=merchant.id AND i.email=? AND i.state='pending')`).bind(invitationId, recipient, a.userId, lifetime, attempt, a.merchantId, a.userId, a.sessionId, a.userId, a.sessionId, email, recipient, recipient),
      ]);
      admitted = result[1].meta.changes === 1;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("UNIQUE constraint failed: merchant_staff_invitation")) throw error;
    }
    if (!admitted) {
      if (!await ownerExists(env, a)) return json({ error: "merchant_forbidden" }, 403);
      const member = await env.DB.prepare(`SELECT 1 FROM merchant WHERE id=? AND NOT (${recipientAbsent})`).bind(a.merchantId, recipient).first();
      return json({ error: member ? "already_member" : "invite_pending" }, 409);
    }
    await deliver(env, invitationId, attempt);
    return commandResult(env, a, invitationId, 201);
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error instanceof RangeError) return json({ error: error instanceof RangeError ? "input_too_large" : "invalid_input" }, error instanceof RangeError ? 413 : 400);
    throw error;
  }
}
