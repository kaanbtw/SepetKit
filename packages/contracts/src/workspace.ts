import type { OverviewResponse, PaymentSettingsResponse } from "./commerce-contracts";
import type { MerchantsResponse } from "./merchant";
import type { PendingStaffInvitation } from "./team";

export type WorkspaceInitial =
  | { role: "owner"; merchantId: string; overview: OverviewResponse; payments: PaymentSettingsResponse }
  | { role: "staff"; merchantId: string; overview: OverviewResponse };

export type WorkspaceAccount = {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    requiresEmailAttachment: boolean;
  };
};

export type WorkspaceResponse =
  | { kind: "anonymous" }
  | {
      kind: "authenticated";
      session: {
        user: { id: string; name: string; email: string; image: string | null };
        session: { id: string };
      };
      account: WorkspaceAccount;
      stores: MerchantsResponse;
      invitations: PendingStaffInvitation[];
      initial: WorkspaceInitial | null;
    };
