import type { CommerceCurrency } from "./commerce-contracts";
import type { DraftSummary } from "./editor-document";

export const EMBED_SCRIPT_VERSION = 2;
export type MerchantView = {
  id: string;
  name: string;
  websiteUrl: string;
  currency: CommerceCurrency;
  timeZone: string;
  privacyUrl: string | null;
  termsUrl: string | null;
  refundPolicyUrl: string | null;
  lastSeenAt: number | null;
  lastSeenScriptVersion: number | null;
  verifiedAt: number | null;
  status: "draft" | "live";
  publishedAt: number | null;
  siteRevision: number;
  draftRevision: number;
  liveRevision: number;
};
export type MerchantResponse = { merchant: MerchantView | null; embedCode: string | null; draftSummary: DraftSummary | null };
export type MerchantRole = "owner" | "staff";
export type WorkspaceMerchant = MerchantView & { role: MerchantRole };
export type MerchantsResponse = { merchants: WorkspaceMerchant[]; onboardingCompletedAt: number | null };
export type OnboardingFinishResponse = { onboardingCompletedAt: number };
export type PreviewResponse = { previewUrl: string; expiresAt: number };
