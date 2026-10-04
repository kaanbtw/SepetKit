# SepetKit status and AI handoff

Updated: 2026-10-04. This is a verification snapshot, not a production-readiness certificate.

## Current status

The repository implementation and local acceptance work are complete. No staging or production deployment has been performed. Production acceptance remains open until real PayTR and Resend configuration is available and a separate staging deployment is explicitly approved.

The latest user request authorizes a Git commit and this report. It does **not** authorize deployment, pushing to a remote, DNS changes, or charging a real customer.

Read [README](../README.md), [payment security](payment-security.md), [changelog](../CHANGELOG.md), and [decision/evidence log](../decisions.tsv) before making changes. Follow the repository's supplied agent instructions as well.

## Product boundaries to preserve

- SepetKit adds selling capability to an existing merchant website. It is not a website builder, inventory system, or shipping platform.
- Only map existing merchant buttons or links to products. Never create, insert, or restyle merchant product buttons. The integration's own cart launcher is allowed.
- Preserve React 19, Tailwind 4, HeroUI 3, Cloudflare Workers/D1, Drizzle, Better Auth, Alchemy, and `data-sepet-*` integration attributes.
- Dashboard controls use HeroUI. Preserve the authentication layout and decorative PatternWaves visual boundary.
- Do not add raw HTML, JavaScript, or arbitrary CSS customization.

## Implemented

- Passwordless email OTP, required new-user name, controlled legacy-account attachment, profile updates, verified dual-mailbox email changes, and session/editor-grant revocation.
- Owner memberships, multiple stores, tenant-scoped server authorization, normalized website origins, real origin-bound script heartbeat verification, and script-version diagnostics.
- Paginated catalog CRUD/archive, existing-button mapping, revision-bound saves, atomic draft/live publication, retained publication rollback, and scoped conditional public configuration reads.
- Persistent origin/store-scoped cart, bounded SPA remapping, count-only namespaced integration events, independent typed appearance settings, and disabled checkout until store readiness permits it.
- Server-authoritative checkout, immutable order/item snapshots, separate payment and fulfillment states, encrypted store-specific PayTR credentials, version-pinned attempts, hosted iframe initiation, authenticated/idempotent callbacks, and bounded same-order retries.
- Orders filters/details, backend-driven buyer result screens, mandatory data-processing consent, authority-checked merchant legal links, merchant-local timestamps/day boundaries, and UTC storage.
- Leased Resend receipt outbox, provider idempotency, held ambiguous deliveries beyond the provider deduplication window, authenticated delivery webhooks, and tenant-scoped delivery/bounce/suppression visibility.
- Safe error responses, request IDs, payload bounds, risk-specific rate limits, security headers, audit records, and bounded temporary-data retention without deleting business orders.

## Important files

| Area | Entry points |
| --- | --- |
| HTTP and security boundary | `src/worker.ts` |
| Authentication/account | `src/auth.ts`, `src/account.ts`, `src/account-page.tsx`, `src/auth-page.tsx` |
| Tenant/catalog/publication | `src/merchants.ts`, `src/catalog.ts`, `src/contracts.ts` |
| Checkout/orders/payments | `src/commerce.ts`, `src/commerce-contracts.ts`, `src/payment-provider.ts` |
| Credentials/callback trust | `src/payment-provider.ts`, `docs/payment-security.md` |
| Email/outbox/delivery | `src/mailer.ts`, `src/outbox.ts`, `src/email-delivery.ts` |
| Merchant integration/cart | `public/embed.js`, `src/cart-view.js`, `src/cart-appearance.js` |
| Browser checkout protocol | `src/ui/checkout-handoff.ts`, `src/checkout-page.tsx` |
| Dashboard | `src/main.tsx`, `src/product-catalog.tsx`, `src/settings-page.tsx`, `src/payment-page.tsx`, `src/orders-page.tsx` |
| Timezone boundaries | `src/date-time.ts` |
| Database/infrastructure | `src/db/schema.ts`, `drizzle/`, `alchemy.run.ts`, `wrangler.dev.jsonc` |

## Verified evidence and limits

Latest implementation verification:

- `bun run typecheck`: passed.
- `bun test`: 87 tests, 355 assertions, zero failures across 11 files.
- `bun run build`: passed without build warnings. Main frontend bundle 419.79 kB, gzip 133.20 kB; CSS 157.03 kB, gzip 20.67 kB.
- Wrangler dry-run and native compiled Worker/D1 acceptance: passed. Coverage includes OTP admission/rotation, tenant and buyer isolation, exact CORS, immutable snapshots, pinned credential/master-key rotation, callback races/mode/amount guards, five-attempt retry bounds, scheduled outbox leases/held delivery, and authenticated email delivery events.
- Real local Worker editor/cart-appearance acceptance commands: passed.
- Actual browser paths exercised: OTP login, store creation, account updates/email change/sign-out, real merchant heartbeat, mapping/publication, rejected-checkout correction, clipboard denial/recovery, live-currency labels, concurrent product edits, late DOM replacement, cart persistence, hosted-frame fallback, failed payment/same-order retry, and backend-confirmed paid cart clearing.
- Measured 320/390/768/1440 px surfaces had no document-level horizontal overflow. Modal keyboard focus/dismissal and icon-only close tooltip were exercised. Authentication canvas/layout was visually inspected.
- Twelve independent bounded reviews ran; their identified findings were resolved. This is not a whole-product WCAG certification or proof of real provider iframe accessibility.

**Provider-boundary simulation is not a real payment or real inbox delivery.** Native acceptance simulates only official PayTR get-token and Resend outbound boundaries; Worker, D1, WebCrypto, callback, cron, and outbox behavior run for real. Real PayTR iframe/3DS and Resend verified-domain/DNS/inbox acceptance have not run.

Owned acceptance services were stopped, managed browser handles released, and ignored smoke outputs containing OTP/dummy-credential/callback fixtures removed. Recreate these only when needed; never commit or share them.

## Recent fixes not to regress

- Confirmed-paid messages project only the closed protocol envelope; spreading the full checkout response made the SDK reject the message and leave the cart uncleared.
- Checkout popup names include store and idempotency identity. A constant name reused a retained paid window through same-document fragment navigation and stranded a later checkout.
- Definitive pre-admission checkout validation rejection unlocks customer fields; ambiguous transport failures retain the frozen idempotent request.
- Product edit/archive revisions are captured when the action begins. Reloading search results must not silently advance an old form's write revision.
- Rejected account email-change requests retain editable fields and apply a resend cooldown, rather than letting an immediate correction enter verification without a new code delivery.
- Successful clipboard retry clears the preceding denial alert. Test-product prices use authoritative live catalog currency.
- Checkbox controls sit inside their clickable content. Cart quantity-limit focus restoration falls back to an enabled control. Safety modal text uses a foreground token and footer actions wrap outside the application shell.

## Next actions, in order

1. **Obtain explicit staging deployment approval.** Do not infer it from the commit authorization. Existing `infra:plan` and `infra:deploy` scripts target the `prod` stage; do not run them as staging commands. Review the installed Alchemy CLI and stage selection first.
2. **Configure an isolated staging environment.** Use a separate Alchemy stage, Worker, D1, and secret set. Alchemy accepts staging/production environment modes; local loopback/test-account allowances are local-only. Never overwrite existing secret files or expose secret values in logs/chat.
3. **Configure Resend.** Verify the sender domain, apply provider SPF/DKIM and an appropriate DMARC policy, configure the platform API key/from address, and register `/api/email/resend/webhook` with its signing secret and documented delivery events.
4. **Prepare database deployment safely.** Back up the target database, review/apply the existing migrations in staging, and check restore procedures. Do not rewrite applied migration history. Generated SQLite table rebuilds must preserve custom immutable triggers and backfills that snapshots do not model.
5. **Deploy staging only after approval.** Verify environment validation, HTTPS origin/cookies, CSP and dependencies, rate limits, cron operation, and that local weak test credentials are not enabled or seeded.
6. **Configure a real merchant in staging.** Set website/timezone/legal links, install the supplied script, verify the actual site heartbeat, add products, map existing buttons, and explicitly publish. Enter merchant PayTR credentials through payment settings in test mode; copy the exact callback URL into PayTR.
7. **Run real provider acceptance.** Prove OTP inbox delivery; complete the real PayTR test iframe/3DS flow; observe authenticated callback settlement, unchanged snapshots, correct test/live separation, same-order failure/retry behavior, cart clearing only after backend confirmation, and customer/merchant receipts. Check real delivery/bounce/suppression events and scheduled outbox recovery. Record evidence without PII or secrets.
8. **Reassess production readiness.** The original final acceptance gate remains open until these external checks pass. Any production deployment or real-money test requires separate explicit approval.

Do not invent work for already functioning areas, fake provider success, infer payment from redirects, or loosen tenant/signature/amount checks to make acceptance pass.

## Environment and secrets

Runtime names: `APP_ENV`, `AUTH_ORIGIN`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_FROM_NAME`, `RESEND_WEBHOOK_SECRET`, `PAYMENT_CREDENTIALS_ENCRYPTION_KEY`, `PAYMENT_CREDENTIALS_KEY_VERSION`, `PAYMENT_CREDENTIALS_PREVIOUS_KEYS`, `LOCAL_TEST_ACCOUNT`. D1 is provided through the `DB` binding.

Use `.dev.vars.example` for local setup and `.env.example` for Alchemy configuration. Real `.dev.vars`, `.env`, generated outputs, and `.wrangler/` are ignored. PayTR credentials are per-store encrypted database records, not platform frontend environment variables. Retain previous master keys while stored credential envelopes, pending attempts, or buyer capabilities still reference them.

## Reproducing local verification

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
bunx wrangler deploy --dry-run --config wrangler.dev.jsonc --outdir .wrangler/smoke
node scripts/check-worker.ts .wrangler/smoke/worker.js
```

The native harness requires Node 24. The dry-run does not deploy. For actual local Worker checks, start `bun run dev` with private local configuration, then run:

```sh
bun run scripts/check-editor.ts
bun run scripts/check-cart-appearance.ts
```

For browser acceptance, see the README's `--serve` fixture and demo-merchant instructions. Restart the fixture after frontend rebuilds to refresh its asset manifest. Its D1 is ephemeral. Wait for SDK readiness and completed modal animations rather than assuming navigation/click completion means the surface is settled. Browser automation's controlled-input/date `fill` helper produced incorrect values during prior acceptance; native keyboard/input events were used instead, and actual saved/rendered state was checked.
