import type { D1Database, ExecutionContext, RateLimit } from "@cloudflare/workers-types";
export interface MerchantEnv {
  DB: D1Database;
  AUTH_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  EMBED_RATE_LIMIT: RateLimit;
  APP_ENV?: string;
  ALLOW_LIVE_PAYMENTS?: string;
  LOCAL_TEST_ACCOUNT?: string;
}
export type MerchantContext = Pick<ExecutionContext, "waitUntil">;
export type Authority = Readonly<{
  merchantId: string;
  userId: string;
  sessionId: string;
}>;
export type SessionAuthority = Pick<Authority, "userId" | "sessionId">;
export type MerchantSelection = Readonly<{ sql: string; bindings: readonly (string | null)[] }>;
export function ownedMerchantQuery(auth: Authority): MerchantSelection {
  return {
    sql: `SELECT merchant.id FROM merchant WHERE merchant.id=? AND ${ownerGuard}`,
    bindings: [auth.merchantId, auth.userId, auth.sessionId],
  };
}
export const sqlNow = "CAST(unixepoch('subsecond') * 1000 AS INTEGER)";
export const sessionGuard = `EXISTS (
  SELECT 1 FROM session s
  WHERE s.id = ? AND s.user_id = ? AND s.expires_at > ${sqlNow}
)`;
export const ownerGuard = `EXISTS (
  SELECT 1 FROM merchant_membership mm JOIN session s ON s.user_id = mm.user_id
  WHERE mm.merchant_id = merchant.id AND mm.user_id = ? AND mm.role = 'owner'
    AND s.id = ? AND s.expires_at > ${sqlNow}
)`;

export const operationalGuard = `EXISTS (
  SELECT 1 FROM session s WHERE s.user_id=? AND s.id=? AND s.expires_at>${sqlNow}
  AND (EXISTS(SELECT 1 FROM merchant_membership mm WHERE mm.merchant_id=merchant.id AND mm.user_id=s.user_id AND mm.role='owner')
    OR EXISTS(SELECT 1 FROM merchant_staff_access staff WHERE staff.merchant_id=merchant.id AND staff.user_id=s.user_id))
)`;
export function operationalMerchantQuery(auth: Authority): MerchantSelection {
  return { sql: `SELECT merchant.id FROM merchant WHERE merchant.id=? AND ${operationalGuard}`,
    bindings: [auth.merchantId, auth.userId, auth.sessionId] };
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("invalid_input");
  }
  return value as Record<string, unknown>;
}

export function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError("invalid_revision");
  }
  return value;
}

export async function inputBytes(request: Request, limit: number): Promise<Uint8Array> {
  const reader = request.body?.getReader();
  if (!reader) throw new TypeError("invalid_input");
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (length + next.value.byteLength > limit) {
        await reader.cancel();
        throw new RangeError("input_too_large");
      }
      bytes.set(next.value, length);
      length += next.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return bytes.subarray(0, length);
}

export async function inputJson(request: Request, limit = 131072): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    throw new TypeError("expected_json");
  }
  const bytes = await inputBytes(request, limit);
  return record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
}
