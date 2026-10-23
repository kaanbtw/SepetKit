import { expect, test } from "bun:test";
import type { TeamInvitation, TeamResponse } from "@sepetkit/contracts/team";
import { parseAcceptInvitationResponse, parseInvitationCommandResponse, parseInvitationInboxResponse, parseTeamResponse } from "./team-response";
import { canOpenPanel, type Panel } from "./workspace-permissions";

const invitation: TeamInvitation = { id: "invite", email: "staff@example.com", createdAt: 1, expiresAt: 86400001, state: "pending", delivery: { kind: "failed", retryAt: 60001 } };

test("team parsers reject unknown roles, delivery variants, extra fields and malformed inbox before rendering", () => {
  const team = { members: [{ userId: "owner", name: "Owner", email: "owner@example.com", role: "owner", joinedAt: 1 }], invitations: [invitation] } satisfies TeamResponse;
  expect(parseTeamResponse(team)).toEqual(team);
  for (const input of [null, {}, { ...team, members: [{ ...team.members[0], role: "admin" }] }, { ...team, invitations: [{ ...invitation, delivery: { kind: "delivered", retryAt: 1 } }] }, { ...team, invitations: [{ ...invitation, delivery: { kind: "sent", retryAt: 1 } }] }, { ...team, invitations: [{ ...invitation, providerId: "private-provider-id" }] }]) expect(() => parseTeamResponse(input)).toThrow();
  expect(() => parseInvitationInboxResponse({ invitations: [{ id: "invite", email: "staff@example.com" }] })).toThrow();
  expect(() => parseInvitationCommandResponse({ invitation, token: "secret" })).toThrow();
  expect(parseAcceptInvitationResponse({ merchantId: "store", role: "staff" })).toEqual({ merchantId: "store", role: "staff" });
  expect(() => parseAcceptInvitationResponse({ merchantId: "store", role: "owner" })).toThrow();
});

test("fixed staff panel policy rejects every owner deep-link target while retaining operations and account", () => {
  const operational: Panel[] = ["dashboard", "store", "orders", "activities", "account"];
  const ownerOnly: Panel[] = ["team", "general", "site", "payments", "editor", "create"];
  for (const panel of operational) expect(canOpenPanel("staff", panel)).toBe(true);
  for (const panel of ownerOnly) { expect(canOpenPanel("staff", panel)).toBe(false); expect(canOpenPanel("owner", panel)).toBe(true); }
});

