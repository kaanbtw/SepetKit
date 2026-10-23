import type { AcceptInvitationResponse, InvitationCommandResponse, InvitationDelivery, InvitationInboxResponse, PendingStaffInvitation, TeamInvitation, TeamMember, TeamResponse } from "@sepetkit/contracts/team";
function invalid(): never { throw new Error("Ekip yanıtı doğrulanamadı. Lütfen yenileyin."); }
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const row = Object.fromEntries(Object.entries(value));
  if (Object.keys(row).some(key => !keys.includes(key)) || keys.some(key => !(key in row))) return invalid();
  return row;
}
function text(value: unknown): string { return typeof value === "string" && value.length > 0 ? value : invalid(); }
function time(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(); }
function list<T>(value: unknown, parse: (item: unknown) => T): T[] { return Array.isArray(value) ? value.map(parse) : invalid(); }
function delivery(value: unknown): InvitationDelivery {
  if (!value || typeof value !== "object" || !("kind" in value)) return invalid();
  const row = object(value, value.kind === "sent" ? ["kind", "retryAt", "sentAt"] : ["kind", "retryAt"]);
  const retryAt = time(row.retryAt);
  switch (row.kind) {
    case "sent": return { kind: "sent", sentAt: time(row.sentAt), retryAt };
    case "sending": case "failed": case "unknown": return { kind: row.kind, retryAt };
    default: return invalid();
  }
}
function invitation(value: unknown): TeamInvitation {
  const row = object(value, ["id", "email", "createdAt", "expiresAt", "state", "delivery"]);
  if (row.state !== "pending" && row.state !== "expired") return invalid();
  return { id: text(row.id), email: text(row.email), createdAt: time(row.createdAt), expiresAt: time(row.expiresAt), state: row.state, delivery: delivery(row.delivery) };
}
function member(value: unknown): TeamMember {
  const row = object(value, ["userId", "name", "email", "role", "joinedAt"]);
  if (row.role !== "owner" && row.role !== "staff") return invalid();
  return { userId: text(row.userId), name: text(row.name), email: text(row.email), role: row.role, joinedAt: time(row.joinedAt) };
}
function pending(value: unknown): PendingStaffInvitation {
  const row = object(value, ["id", "merchantId", "merchantName", "websiteUrl", "email", "expiresAt"]);
  return { id: text(row.id), merchantId: text(row.merchantId), merchantName: text(row.merchantName), websiteUrl: text(row.websiteUrl), email: text(row.email), expiresAt: time(row.expiresAt) };
}
export function parseTeamResponse(value: unknown): TeamResponse { const row = object(value, ["members", "invitations"]); return { members: list(row.members, member), invitations: list(row.invitations, invitation) }; }
export function parseInvitationInboxResponse(value: unknown): InvitationInboxResponse { const row = object(value, ["invitations"]); return { invitations: list(row.invitations, pending) }; }
export function parseInvitationCommandResponse(value: unknown): InvitationCommandResponse { const row = object(value, ["invitation"]); return { invitation: invitation(row.invitation) }; }
export function parseAcceptInvitationResponse(value: unknown): AcceptInvitationResponse { const row = object(value, ["merchantId", "role"]); if (row.role !== "staff") return invalid(); return { merchantId: text(row.merchantId), role: "staff" }; }
