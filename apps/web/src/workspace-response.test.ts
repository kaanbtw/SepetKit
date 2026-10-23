import { expect, test } from "bun:test";
import type { WorkspaceResponse } from "@sepetkit/contracts/workspace";
import { parseWorkspaceResponse } from "./workspace-response";

const authenticated = {
  kind: "authenticated",
  invitations: [],
  session: { user: { id: "owner", name: "Owner", email: "owner@example.test", image: null }, session: { id: "session" } },
  account: { user: { id: "owner", name: "Owner", email: "owner@example.test", emailVerified: true, requiresEmailAttachment: false } },
  stores: { merchants: [{
    role: "owner",
    id: "store", name: "Store", websiteUrl: "https://example.test", currency: "TRY", timeZone: "Europe/Istanbul",
    privacyUrl: null, termsUrl: null, refundPolicyUrl: null, lastSeenAt: null, lastSeenScriptVersion: null, verifiedAt: 1,
    status: "live", publishedAt: 1, siteRevision: 1, draftRevision: 1, liveRevision: 1,
  }], onboardingCompletedAt: 1 },
  initial: {
    role: "owner",
    merchantId: "store",
    overview: {
      demoMode: false,
      revenue: [{ currency: "TRY", amountMinor: 100 }], paidOrders: 1, pendingOrders: 0, failedOrders: 0, unfulfilledOrders: 1,
      products: 1, liveProducts: 1, bindings: 1,
      recentOrders: [{ id: "order", orderPublicId: "public-order", customerName: "Buyer", customerEmail: "buyer@example.test", amountMinor: 100, currency: "TRY", isTest: false, paymentStatus: "paid", fulfillmentStatus: "unfulfilled", createdAt: 1, paidAt: 1, fulfilledAt: null }],
      checklist: [{ id: "payment", label: "Payment", complete: true }],
    },
    payments: { configured: true, merchantId: null, merchantKey: null, merchantSalt: null, currency: "TRY", mode: "test", checkoutEnabled: true, livePaymentsAllowed: true, readiness: true, readinessReasons: [], callbackUrl: "https://example.test/callback", credentialVersion: "1" },
  },
} satisfies WorkspaceResponse;

test("workspace boundary constructs the complete dashboard DTO", () => {
  expect(parseWorkspaceResponse(authenticated)).toEqual(authenticated);
  expect(parseWorkspaceResponse({ kind: "anonymous" })).toEqual({ kind: "anonymous" });
  expect(parseWorkspaceResponse({ ...authenticated, initial: null })).toEqual({ ...authenticated, initial: null });
});

test("workspace boundary rejects malformed private data before cache seeding", () => {
  const malformed: unknown[] = [
    null, [], { kind: "unknown" }, { kind: "authenticated" },
    { ...authenticated, session: { ...authenticated.session, session: { id: undefined } } },
    { ...authenticated, account: { user: { ...authenticated.account.user, emailVerified: "true" } } },
    { ...authenticated, stores: { ...authenticated.stores, merchants: [{ ...authenticated.stores.merchants[0], liveRevision: Infinity }] } },
    { ...authenticated, initial: { ...authenticated.initial, overview: { ...authenticated.initial.overview, demoMode: undefined } } },
    { ...authenticated, initial: { ...authenticated.initial, overview: { ...authenticated.initial.overview, demoMode: "true" } } },
    { ...authenticated, initial: { ...authenticated.initial, overview: { ...authenticated.initial.overview, recentOrders: [{ ...authenticated.initial.overview.recentOrders[0], paymentStatus: "settled" }] } } },
    { ...authenticated, initial: { ...authenticated.initial, payments: { ...authenticated.initial.payments, readinessReasons: ["unknown"] } } },
    { ...authenticated, initial: undefined },
  ];
  for (const input of malformed) expect(() => parseWorkspaceResponse(input)).toThrow();
});

test("workspace parsing never forwards additional credential or session fields", () => {
  const parsed = parseWorkspaceResponse({
    ...authenticated,
    token: "private-token",
    session: { ...authenticated.session, session: { ...authenticated.session.session, token: "private-token" } },
    initial: { ...authenticated.initial, payments: { ...authenticated.initial.payments, credentialCiphertext: "private-ciphertext" } },
  });
  expect(parsed).toEqual(authenticated);
  expect(JSON.stringify(parsed)).not.toContain("private-token");
  expect(JSON.stringify(parsed)).not.toContain("private-ciphertext");
});

test("staff workspace has no payment projection and rejects unknown roles", () => {
  const staff = { ...authenticated, stores: { ...authenticated.stores, merchants: authenticated.stores.merchants.map(store => ({ ...store, role: "staff" })) }, initial: { role: "staff", merchantId: "store", overview: authenticated.initial.overview } } satisfies WorkspaceResponse;
  expect(parseWorkspaceResponse(staff)).toEqual(staff);
  expect(() => parseWorkspaceResponse({ ...staff, initial: { ...staff.initial, payments: authenticated.initial.payments } })).toThrow();
  expect(() => parseWorkspaceResponse({ ...staff, initial: { ...staff.initial, role: "admin" } })).toThrow();
  expect(() => parseWorkspaceResponse({ ...staff, stores: { ...staff.stores, merchants: [{ ...staff.stores.merchants[0], role: "admin" }] } })).toThrow();
});
