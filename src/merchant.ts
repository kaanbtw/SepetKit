import type { merchant } from "./db/schema";
import type { DraftSummary } from "./editor-document";

type MerchantRecord = typeof merchant.$inferSelect;

export type Currency = MerchantRecord["currency"];
export type MerchantStatus = MerchantRecord["status"];
export type MerchantView = Pick<MerchantRecord,
  "id" | "name" | "websiteUrl" | "currency" | "lastSeenAt" | "verifiedAt" |
  "status" | "publishedAt" | "siteRevision"
>;
export type MerchantResponse = { merchant: MerchantView | null; embedCode: string | null; draftSummary: DraftSummary | null };
export type PreviewResponse = { previewUrl: string; expiresAt: number };
