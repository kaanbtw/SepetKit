import type { MerchantRole } from "./merchant";

export type TeamMember = { userId: string; name: string; email: string; role: MerchantRole; joinedAt: number };
export type InvitationDelivery =
  | { kind: "sending"; retryAt: number }
  | { kind: "sent"; sentAt: number; retryAt: number }
  | { kind: "failed"; retryAt: number }
  | { kind: "unknown"; retryAt: number };
export type TeamInvitation = {
  id: string; email: string; createdAt: number; expiresAt: number;
  state: "pending" | "expired"; delivery: InvitationDelivery;
};
export type TeamResponse = { members: TeamMember[]; invitations: TeamInvitation[] };
export type PendingStaffInvitation = {
  id: string; merchantId: string; merchantName: string; websiteUrl: string; email: string; expiresAt: number;
};
export type InvitationInboxResponse = { invitations: PendingStaffInvitation[] };
export type InvitationCommandResponse = { invitation: TeamInvitation };
export type AcceptInvitationResponse = { merchantId: string; role: "staff" };
