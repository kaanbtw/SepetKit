import type { WorkspaceResponse } from "@sepetkit/contracts/workspace";
import type { WorkspaceMerchant } from "@sepetkit/contracts/merchant";
import type { PaymentSettingsResponse } from "@sepetkit/contracts/commerce";
import { parseOverviewResponse } from "./commerce-response";
import { parseInvitationInboxResponse } from "./team-response";

function invalid(): never { throw new Error("Oturum yanıtı doğrulanamadı. Lütfen tekrar deneyin."); }
function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown): string { return typeof value === "string" ? value : invalid(); }
function numeric(value: unknown): number { return typeof value === "number" && Number.isFinite(value) ? value : invalid(); }
function flag(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
function nullable<T>(value: unknown, parse: (value: unknown) => T): T | null { return value === null ? null : parse(value); }
function list<T>(value: unknown, parse: (value: unknown) => T): T[] { return Array.isArray(value) ? value.map(parse) : invalid(); }
function choice<const T extends string>(value: unknown, choices: readonly T[]): T {
  const match = choices.find(item => item === value);
  return match === undefined ? invalid() : match;
}
function currency(value: unknown) { return choice(value, ["TRY", "USD", "EUR"]); }

function merchant(input: unknown): WorkspaceMerchant {
  const value = record(input);
  return {
    role: choice(value.role, ["owner", "staff"]),
    id: text(value.id), name: text(value.name), websiteUrl: text(value.websiteUrl),
    currency: currency(value.currency), timeZone: text(value.timeZone),
    privacyUrl: nullable(value.privacyUrl, text), termsUrl: nullable(value.termsUrl, text), refundPolicyUrl: nullable(value.refundPolicyUrl, text),
    lastSeenAt: nullable(value.lastSeenAt, numeric), lastSeenScriptVersion: nullable(value.lastSeenScriptVersion, numeric), verifiedAt: nullable(value.verifiedAt, numeric),
    status: choice(value.status, ["draft", "live"]), publishedAt: nullable(value.publishedAt, numeric),
    siteRevision: numeric(value.siteRevision), draftRevision: numeric(value.draftRevision), liveRevision: numeric(value.liveRevision),
  };
}
function payments(input: unknown): PaymentSettingsResponse {
  const value = record(input);
  return {
    configured: flag(value.configured), merchantId: nullable(value.merchantId, text), merchantKey: nullable(value.merchantKey, text), merchantSalt: nullable(value.merchantSalt, text),
    currency: currency(value.currency), mode: choice(value.mode, ["test", "live"]), checkoutEnabled: flag(value.checkoutEnabled), livePaymentsAllowed: flag(value.livePaymentsAllowed), readiness: flag(value.readiness),
    readinessReasons: list(value.readinessReasons, input => choice(input, ["payment_credentials", "checkout_disabled", "site_unverified", "owner_email_unverified", "publication_required", "live_payments_disabled"])),
    callbackUrl: text(value.callbackUrl), credentialVersion: nullable(value.credentialVersion, text),
  };
}

export function parseWorkspaceResponse(input: unknown): WorkspaceResponse {
  const value = record(input);
  if (value.kind === "anonymous") return { kind: "anonymous" };
  if (value.kind !== "authenticated") return invalid();
  const session = record(value.session);
  const sessionUser = record(session.user);
  const sessionIdentity = record(session.session);
  const accountUser = record(record(value.account).user);
  const stores = record(value.stores);
  const initial = value.initial === null ? null : record(value.initial);
  if (initial && initial.role !== "owner" && initial.role !== "staff") return invalid();
  if (initial?.role === "staff" && Object.keys(initial).some(key => !["role", "merchantId", "overview"].includes(key))) return invalid();
  const merchants = list(stores.merchants, merchant);
  if (initial && !merchants.some(store => store.id === initial.merchantId && store.role === initial.role)) return invalid();
  return {
    kind: "authenticated",
    session: {
      user: { id: text(sessionUser.id), name: text(sessionUser.name), email: text(sessionUser.email), image: nullable(sessionUser.image, text) },
      session: { id: text(sessionIdentity.id) },
    },
    account: { user: { id: text(accountUser.id), name: text(accountUser.name), email: text(accountUser.email), emailVerified: flag(accountUser.emailVerified), requiresEmailAttachment: flag(accountUser.requiresEmailAttachment) } },
    stores: { merchants, onboardingCompletedAt: nullable(stores.onboardingCompletedAt, numeric) },
    invitations: parseInvitationInboxResponse({ invitations: value.invitations }).invitations,
    initial: initial === null ? null : initial.role === "owner"
      ? { role: "owner", merchantId: text(initial.merchantId), overview: parseOverviewResponse(initial.overview), payments: payments(initial.payments) }
      : { role: "staff", merchantId: text(initial.merchantId), overview: parseOverviewResponse(initial.overview) },
  };
}
