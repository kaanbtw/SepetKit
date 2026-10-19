import type { OverviewResponse, PaymentSettingsResponse } from "./commerce-contracts";
import type { MerchantsResponse } from "./merchant";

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
      initial: {
        merchantId: string;
        overview: OverviewResponse;
        payments: PaymentSettingsResponse;
      } | null;
    };
