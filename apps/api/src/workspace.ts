import type { WorkspaceResponse } from "@sepetkit/contracts/workspace";
import { isUuid } from "@sepetkit/contracts/editor-document";
import { accountProfile } from "./account";
import { createAuth } from "./auth";
import { commerceSnapshot, commerceSnapshotStatements, type CommerceReadEnv, type CommerceSnapshotResults } from "./commerce";
import { json } from "./contracts";
import { merchantReadStatements, merchantsResponse, workspaceMerchantQuery, type MerchantReadResults } from "./merchants";
import { invitationInboxStatement } from "./team";
import type { PendingStaffInvitation } from "@sepetkit/contracts/team";
import type { D1Result } from "@cloudflare/workers-types";

type WorkspaceEnv = CommerceReadEnv & { BETTER_AUTH_SECRET: string };

export async function handleWorkspaceRequest(request: Request, env: WorkspaceEnv): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/workspace") return null;
  if (url.origin !== env.AUTH_ORIGIN) return json({ error: "not_found" }, 404);
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || origin !== null && origin !== env.AUTH_ORIGIN || request.method !== "GET" && origin !== env.AUTH_ORIGIN) return json({ error: "forbidden" }, 403);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  for (const key of url.searchParams.keys()) {
    if (key !== "merchant" || url.searchParams.getAll(key).length !== 1) return json({ error: "invalid_query" }, 400);
  }
  const requestedMerchantId = url.searchParams.get("merchant");
  if (requestedMerchantId !== null && !isUuid(requestedMerchantId)) return json({ error: "invalid_query" }, 400);

  const session = await createAuth(env.DB, env.AUTH_ORIGIN, env.BETTER_AUTH_SECRET).api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
  if (!session) return json({ kind: "anonymous" } satisfies WorkspaceResponse);
  const authority = { userId: session.user.id, sessionId: session.session.id };
  const [userRows, merchantRows, inboxRows, storeRows, countRows, revenueRows, catalogRows, recentRows, paymentRows] = await env.DB.batch([
    ...merchantReadStatements(env.DB, authority),
    invitationInboxStatement(env.DB, authority),
    ...commerceSnapshotStatements(env, workspaceMerchantQuery(authority, requestedMerchantId), authority),
  ]) as [...MerchantReadResults, D1Result<PendingStaffInvitation>, ...CommerceSnapshotResults];
  const user = userRows.results[0];
  const stores = merchantsResponse([userRows, merchantRows]);
  if (!user || !stores) return json({ kind: "anonymous" } satisfies WorkspaceResponse);
  const account = accountProfile({ ...user, emailVerified: Boolean(user.emailVerified) });
  const requiresAttachment = account.user.requiresEmailAttachment;
  return json({
    kind: "authenticated",
    session: {
      user: { id: user.id, name: user.name, email: user.email, image: user.image },
      session: { id: session.session.id },
    },
    account,
    stores: requiresAttachment ? { merchants: [], onboardingCompletedAt: null } : stores,
    invitations: requiresAttachment ? [] : inboxRows.results,
    initial: !requiresAttachment
      ? commerceSnapshot(env, [storeRows, countRows, revenueRows, catalogRows, recentRows, paymentRows])
      : null,
  } satisfies WorkspaceResponse);
}
