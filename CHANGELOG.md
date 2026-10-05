# Changelog

## Unreleased

- Unify site editing in a bottom floating dock on the actual merchant site. Launch directly from the dashboard navigation, preserve local mappings and appearance across tool switches, preview cart changes without losing items, and save appearance through session-bound editor grants with independent CAS. Remove the separate appearance page and keep explicit dashboard publication approval. Separate the cart and tool panels on compact screens.
- Fix dashboard navigation crashes after leaving the cart appearance preview: retain the window used for cart listeners so cleanup still works after its iframe document loses `defaultView`. Add a detached-frame regression covering cleanup and inactive cart behavior.
- Fix editor sessions being rejected by browser/server clock skew. Validate the fifteen-minute grant against server `issuedAt`, subtract request time, and normalize relay expiry timestamps to the browser clock without extending signed server authority.
- Report embed script version 2 on installation heartbeats, preventing current integrations from being recorded as legacy version 1 and incorrectly flagged as outdated.
- Allow first-signup onboarding to return from integration to prefilled store details and update the same store, preserving origin-change confirmation and verification reset. Add logout to both setup steps with shared dirty-change confirmation and pending-action guards.
- Add centered two-step first-signup onboarding with store details and verified site integration before revealing the dashboard. Persist explicit completion per user, resume saved setup after refresh, and grandfather existing owners without changing installation verification or publication requirements.
- Enforce server-side development-only PayTR payments with production plus exact explicit opt-in; block restricted live settings, old-live admission/replay/retry and released tokens without rewriting immutable orders or merchant-scoped credentials. Keep pending status polling for historical callback reconciliation.
- Expose truthful test-only dashboard controls and policy-scoped public readiness/ETags; verify two-merchant test signatures and local/staging/default opt-in restrictions in the native Worker. Default local configuration and infrastructure scripts away from production; retain secret-file exclusion and documented Resend trial-sender limits.
- Replace normal username/password login with Better Auth email OTP and awaited server-side Resend delivery; preserve controlled fresh-password legacy attachment and user/store identity.
- Enforce one active OTP issuance per namespace, bounded attempts/resends, enumeration-safe missing-name checks, single-use enrollment SQL admission and session/grant revocation.
- Add owner memberships and multistore dashboard, normalized paginated draft/live catalog, strict mapping commands, atomic publication, retained rollback and scoped ETag public reads separate from heartbeat writes.
- Add immutable guest checkout/order snapshots, separate payment/fulfillment states, encrypted version-pinned merchant PayTR credentials and hosted iframe initiation.
- Authenticate PayTR callbacks, distinguish signed collected totals from goods totals, veto documented mode/amount/currency mismatches, and atomically admit terminal events/audit/outbox jobs.
- Add bounded payment retries, abandoned-session maintenance, leased Resend deduplication-window-aware receipts, authenticated delivery/bounce/suppression metadata and merchant notification visibility.
- Migrate dashboard controls and confirmations to HeroUI3; preserve auth visuals, improve dirty/pending ownership, customer validation recovery, consent composition and blocked-payment-frame help.
- Preserve merchant buttons and persistent scoped cart; clear only backend-confirmed paid quantities. Keep theme bootstrap compatible with CSP and key version configurable for rotation.
- Add additive merchant timezone and HTTPS legal-link settings, authority-checked checkout disclosure, outdated-script diagnostics, merchant-local day filters and safe provider references in order detail.
- Project confirmed-paid browser messages to the closed protocol envelope, recover clipboard error state after successful retries, and format test-product prices in the server's live catalog currency.
- Keep rejected account email-change requests on the editable form with a resend cooldown, preventing an immediate corrected request from entering an undelivered-code verification step.
- Scope checkout popup names to the store and idempotency key so a retained paid window cannot strand a later checkout on its old result screen.
- Add native compiled Worker/D1/provider-boundary acceptance, environment examples and deployment/rotation/troubleshooting documentation. Real PayTR iframe/3DS and Resend DNS/inbox delivery require separate credentialed staging acceptance; no deployment performed.
