import type { merchant } from "./db/schema";
import type { DraftSummary } from "./editor-document";

export const EMBED_SCRIPT_VERSION = 2;
type MerchantRecord = typeof merchant.$inferSelect;

export type MerchantView = Pick<MerchantRecord,
  "id" | "name" | "websiteUrl" | "currency" | "timeZone" | "privacyUrl" | "termsUrl" | "refundPolicyUrl" | "lastSeenAt" | "lastSeenScriptVersion" | "verifiedAt" |
  "status" | "publishedAt" | "siteRevision"
> & { draftRevision: number; liveRevision: number };
export type MerchantResponse = { merchant: MerchantView | null; embedCode: string | null; draftSummary: DraftSummary | null };
export type MerchantsResponse = { merchants: MerchantView[]; onboardingCompletedAt: number | null };
export type OnboardingFinishResponse = { onboardingCompletedAt: number };
export type PreviewResponse = { previewUrl: string; expiresAt: number };
