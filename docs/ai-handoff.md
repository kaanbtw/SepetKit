# SepetKit status and AI handoff

Updated: 2026-10-12. This is a verification snapshot, not a production-readiness certificate.

## Current status

The current application is deployed at https://sepet-website-prod-mvzt4zuqqi26s3kg.alsokaan.workers.dev, version `6ae94f51-2ede-47eb-abfa-9fcb602748b3` (2026-10-06), with live payments disabled. The local-demo host is not part of the hosted Worker; hosted authentication and approval controls remain normal. Real-provider production acceptance remains open.

The user grants standing approval to deploy verified application changes to the existing production Worker after each change. Build and exercise the changed behavior, deploy, and verify the live page. Preserve Worker/D1 identities and secrets. This approval does not cover destructive database changes, new infrastructure, DNS changes, enabling live payments, real-money tests, or customer messages.

Cart opening now maps existing merchant controls through `Butonları eşle → Sepet butonu seç`. The independent launcher is removed unconditionally. Product and cart controls share the finite `Binding` union, the picker, saved revision and publication flow. Cart bindings have no product reference and support empty catalogs and multiple independently selected controls. `catalog.ts` stores cart bindings in the existing `catalog_state.metadata_json.cartBindings` key. Product rows and unrelated metadata remain intact. The existing metadata snapshots publish and roll back both actions atomically. Origin changes clear draft cart targets under the same admission gate as product bindings. No schema migration or automatic owner-draft publication is added.

The runtime resolves both actions together before intercepting a click. Aliased or overlapping targets remain native. Missing targets have no fallback launcher. The cart controller opens from the actual merchant element and restores that element on close or Escape if it is still usable. Merchant markup stays unchanged. Completed demo installations require an explicit cart-button mapping. Legacy bootstrap updates preserve existing cart mappings.

Cart customization removal is verified locally and is not deployed. The editor dock now contains only `Butonları eşle` and `Çık`. The appearance workspace, mutable cart-controller appearance/presentation APIs, relay command and owner/editor appearance write routes are removed. Existing stored appearance values and revisions remain readable and render normally. No database migration or data reset is required.

Current cart-mapping verification passed typecheck, 115 tests, production build, compiled native Worker acceptance, isolated development acceptance and hosted-demo native acceptance. Real browser checks on a separate compiled local host covered normal OTP login, the genuine popup/opener relay, cart selection/save, explicit dashboard publication confirmation, cart-only selection and publication with no products, preserved quantities after reload, dynamic replacement and late insertion, two mapped cart controls, exact-opener focus, alias collision handling, removal without a fallback and checkout handoff. Desktop and 390 px mobile surfaces were inspected. The appearance-removal regressions still pass. Cloudflare authentication remains unavailable, so these changes are not deployed. No real provider, real-money payment or remote migration was exercised.

The Arc-inspired dashboard uses one management-scoped stylesheet, self-hosted Geist display headings and existing Inter body fonts. Acceptance passed typecheck, production build and release dry run. Real browser checks covered seven management pages in both themes at 1440×1000 and 390×844 (28 cases), plus long persisted Turkish store names at 320/390/768/1440px, collapsed/expanded navigation, reduced motion, mobile drawer focus return, select portals, manual dirty-change cancel/discard, invalid checkout fields and nested checkout geometry. Manual confirmations were exercised with only the local runtime metadata probe blocked; the genuine D1-backed session and merchant APIs remained active. The mobile overlay check caught an absent native `--z-index-overlay` token, fixed in the scoped bridge and verified after rebuilding.

Deployment used the existing Worker/D1 and `--keep-vars`, without migrations or secret uploads. The deployed login rendered without browser exceptions; its Inter/20px heading/16px button/12px radius baseline remained unchanged. Unauthenticated session and merchant requests returned 200 and 401 respectively; eight entry/font/license assets matched the local build by SHA-256. Authenticated production dashboard operations were not exercised. The isolated normal-client test checkout reached PayTR's maintenance response using dummy provider data; no card was entered, no real-money transaction occurred, and this is not real-provider acceptance. The Vite build retains a non-blocking main-chunk size warning.

Live initiation requires both `APP_ENV=production` and exactly `ALLOW_LIVE_PAYMENTS=1`; local/staging cannot enable live even with that flag. The deployed Worker uses production/0 and local files use local/0. Preserve this policy. Existing Worker/D1 identities and the remote auth secret were retained; the existing user/account survived all 15 migrations. Backup restore and the 13 pending migrations were validated locally before applying them with Alchemy's existing migration core. Wrangler was used for code/assets while retaining Alchemy tags; the Alchemy state store was not updated. Private release config/secrets and the pre-release SQL backup are recorded in the README.

Release checks: typecheck, frontend build and compiled native Worker acceptance passed. The live login screen rendered without browser errors, `get-session` returned 200/null, unauthenticated merchant access returned 401, and the app/onboarding module hashes matched the current build. Live authenticated onboarding, OTP inbox delivery, PayTR and delivery webhook acceptance were not exercised. The Resend trial sender remains account-recipient-only and no webhook signing secret was invented.

Embed hotfix: the real version-2 script previously omitted `scriptVersion` from its installation heartbeat, so the server correctly defaulted that signal to legacy version 1. The client now reports version 2 on `/api/embed/seen`. Actual browser execution against isolated Worker/D1 corrected a seeded legacy observation, removed the outdated warning and enabled setup completion after verification. The deployed merchant page also emitted a version-2 heartbeat with HTTP 200 and remote D1 persisted version 2. Existing embed snippets and honest legacy-version detection remain unchanged; no migration or secret rotation was needed.

Editor connection hotfix: comparing the server expiry against browser `Date.now() + 15 minutes` rejected valid grants even with 500 ms clock skew. Session responses now include server `issuedAt`; the relay validates the bounded server lifetime, subtracts request duration, and translates API expiries to the browser clock for popup messages. Signed server expiry and owner/session/origin checks remain unchanged. Actual browser smoke passed with a 500 ms slow clock and ±2-minute skew, including existing-button mapping saves and HTTP-200 periodic authorization checks. Deployed app/editor/embed hashes matched the build; the real merchant popup retained its opener and emitted the expected origin/source/channel-scoped hello. Live user-authenticated editor authorization was not exercised because browser relay access was unavailable. Close old editor windows and refresh the dashboard before reopening; no snippet, migration, or secret changes.

Navigation hotfix: leaving the cart appearance preview removed its iframe before the controller's cleanup accessed `document.defaultView`, causing `Cannot read properties of null (reading 'removeEventListener')` and the application fallback. `mountCart` now retains the original window for listener registration and removal. The detached-document regression failed before the fix and passed afterward; all 99 tests, typecheck and build passed. Real authenticated browser execution against isolated D1 exercised preview carts before leaving and completed 27 transitions across all 9 panels without console errors. Deployed cart/preview/app hashes matched the build; the deployed renderer also disposed a real removed iframe, cleared its UI, and rejected subsequent cart additions. Live account-authenticated navigation was not exercised. No migration, secret or snippet change; refresh an already-open dashboard to load the corrected bundle.

The earlier unified site-editor deployment included mapping and appearance tools. Appearance customization has since been removed locally as recorded above. `Siteyi düzenle` still opens the merchant popup directly from the navigation gesture. Workspace-level relay ownership and top-level publication approval remain unchanged.

Historical acceptance before customization removal passed typecheck, build, 99 tests, and real Worker/D1 editor and appearance scripts. Browser checks exercised direct launch, mapping saves, appearance preview and persistence, preserved cart items, invalid input, appearance conflicts and explicit publication. Those appearance-editing checks describe the retired feature, not current behavior.

Deployment acceptance passed typecheck, 99 tests, build, and Wrangler dry run before uploading code and assets with `--keep-vars`. The existing production D1 binding and Alchemy tags were retained; no migration or secret upload was performed. Live entry HTML, app JS, CSS, embed JS, and cart renderer matched the local build by SHA-256. The live login page rendered without browser errors; unauthenticated session read returned 200/null and merchant access returned 401. Authenticated live dock editing was not exercised.

Local development defaults to an isolated Node/tsx loopback host, outside the production Worker import graph. `bun run dev` provides a persistent ready store, current embed, local automatic approvals, simulated signed payment settlement and simulated inbox. It does not sign in automatically: a compact `/login`-only card fills `melike@sepetkit.com` and the code through the normal OTP request/verification endpoints, producing a real Better Auth session. The protected host route returns only the fixed seeded owner's current usable OTP; the normal Worker has no such route. It does not read `.dev.vars` or call real payment/email providers. `.wrangler/local-demo/` is separate from manual Wrangler state; `bun run dev:strict` retains normal OTP and manual approvals.

Local-demo acceptance passed typecheck, 101 tests (533 assertions), and `packages/integration/src/check-development.ts`: exact host/origin/capability denial, normal owner authorization, verified publication, test-only checkout, nonce denial, signed settlement, simulated receipts, and profile/store/pending-token persistence across host restart. The same compiled normal Worker rejected demo routes even with local flags.

Login-card acceptance passed root typecheck, unit tests, build and native `dev:check`. Chromium observed nineteen email-entry frames, all six OTP lengths, exactly one ordinary request/code/verify sequence, the fixed seeded owner and its existing store. Desktop geometry placed the 264px card 16px from the viewport's right/bottom edges; 320px and 390px mobile layouts had no horizontal overflow and kept the card below the form. Registration and the signed-in dashboard had no card. Navigation during typing sent no OTP request; reduced-motion login and double activation still produced one authenticated sequence. The native checks denied wrong origin/capability, other recipients, expired/exhausted/stale/consumed challenges and production demo routes, and preserved the edited profile/store across email reconciliation and restart.

Actual Chromium acceptance exercised automatic login, archive approval, dirty-discard popup launch with a retained opener, automatic publication (live revision 4 → 5), logout persistence after reload, explicit demo login, paid checkout/cart clearing, declined checkout/cart retention, and successful retry. Browser proof caught two issues corrected before release: `no-referrer` made native form POST use `Origin: null`, and automatic top navigation lost the original cart handshake. Local HTML now uses same-origin referrers, while exact origin/nonce checks remain; simulator completion stays inside the iframe so ordinary checkout polling verifies payment and reconciles the cart.

Latest deployment acceptance: frontend build, release dry run, normal compiled Worker OTP/payment/commerce/mail-delivery acceptance, and the local-demo checks passed before deploying with `--keep-vars`. Existing Worker/D1 identities, Alchemy tags and production/0 payment policy were retained; no migration or secret upload was performed. The live login page rendered without browser errors or a demo notice; session was null, unauthenticated merchant access returned 401, and runtime/session/payment-frame/legacy-seed demo API routes returned 404. Entry HTML, actual app module, CSS, theme, checkout module, embed and cart renderer matched the verified build by SHA-256. No live OTP, authenticated merchant mutation, real payment or customer email was exercised.

Read [README](../README.md), [payment security](payment-security.md), [changelog](../CHANGELOG.md), and [decision/evidence log](../decisions.tsv) before making changes. Follow the repository's supplied agent instructions as well.

## Monorepo ownership and verification scope

The migration keeps one same-origin Worker deployment and existing Worker/D1 identities. Root retains `drizzle/`, infrastructure configuration, ignored local state, and deployment authority. This migration performs no deployment and makes no real PayTR or Resend calls.

The five owners are `apps/web` for browser UI, Vite configuration and public fonts; `apps/api` for the Worker and D1-backed server; `packages/contracts` for neutral DTO/protocol sources; `packages/embed` for the merchant script and cart renderer; and `packages/integration` for Node tools, local development, acceptance, workspace checking, and asset assembly.

Shared packages expose only finite manifest-listed source entry points, with no wildcard or barrel exports and no library build artifacts. API exposes only four Node-only `tooling/*` entries with `browser: null`; web and integration have no source exports. `bun run workspace:check` checks manifests, exports, declared direct dependencies, runtime and type-only import edges, package direction, and cycles. Root `typecheck` runs this gate before compiler checks.

Use Bun 1.4.2 and `bun install --frozen-lockfile`; `bunfig.toml` selects isolated linking. This layout does not itself enforce a security boundary. Root commands are `bun run typecheck`, `bun run test`, `bun run build`, `bun run check:worker`, and `bun run dev:check`.

Web builds to `apps/web/dist/`, embed builds to `packages/embed/dist/`, and the root assembler alone owns `dist/`. Stable embed/cart/font HTTP paths remain unchanged. Turbo `topo` tasks hash transitive source-only dependencies, including declaration changes. Typechecks and tests declare no artifact outputs. Turbo uses strict environment mode, `.turbo/cache`, and disabled remote cache. Build inputs declare only `NODE_ENV`, tests declare only `TZ`, and root wrappers disable framework inference. No secret environment inputs or global passthrough are configured.

Worker dry runs and native/demo acceptance are uncached. The actual local dev host starts outside Turbo so `LOCAL_DEMO_PORT` is retained. Manual state, migrations, and infrastructure commands also remain outside cached tasks; D1, keys and simulated receipts are not cache outputs.

Final migration acceptance passed a fresh frozen isolated install, the workspace gate, all compiler checks, all 101 tests with 533 assertions, asset build, and compiled native Worker acceptance. The final Vite filesystem policy also passed native demo acceptance with existing-file checks for direct API source, its real workspace symlink, integration source, and the example Worker variables file.

Warm cache hits and byte-identical restoration passed for web, embed, and root outputs. Web CSS and embed source invalidated only their own producer plus assembly. Neutral JavaScript and declarations invalidated both consumers and assembly. API-only source preserved asset cache hits. Synthetic environment changes did not enter public-prefix inputs or change task hashes. Duplicate assets, escaping symlinks, and missing required assets failed before changing existing root output.

Ten negative boundary scenarios rejected type-only relative escapes, private reexports, dynamic and computed imports, host imports, neutral external dependencies, paired JavaScript and declaration violations, dependency cycles, and unconditional API exports. Scoped independent security and comment audits found no actionable findings. The separate import-gate reviewer did not produce a verdict; parent source inspection and executable negative cases provide that evidence instead.

Actual Chromium checks passed dashboard rendering, account navigation, theme switching, fonts and stable SDK asset responses, persisted cart quantity, declined payment with cart retention, successful retry, signed payment confirmation, and paid-cart clearing. A separate browser process verified UI logout and reload without shared-profile cookie interference. Private source, its existing alias, encoded traversal, and the owned ignored fixture returned 403; neutral source returned JavaScript with 200. A temporary stylesheet edit reached the browser through same-port HMR without replacing the document and was then removed.

Earlier product and release evidence below remains historical. This migration performs no deployment, real payment, customer email, or manual-state mutation. Real PayTR iframe/3DS and Resend DNS/inbox/webhook acceptance remains separate.

## Product boundaries to preserve

- SepetKit adds selling capability to an existing merchant website. It is not a website builder, inventory system, or shipping platform.
- Map only existing merchant buttons or links to products or cart opening. Never create, insert, restyle or relabel merchant controls. Do not inject an independent cart launcher.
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
| HTTP and security boundary | `apps/api/src/worker.ts` |
| Authentication/account | `apps/api/src/auth.ts`, `apps/api/src/account.ts`, `apps/web/src/account-page.tsx`, `apps/web/src/auth-page.tsx` |
| Tenant/catalog/publication | `apps/api/src/merchants.ts`, `apps/api/src/catalog.ts`, `apps/api/src/contracts.ts`, `packages/contracts/src/catalog.ts` |
| Checkout/orders/payments | `apps/api/src/commerce.ts`, `packages/contracts/src/commerce-contracts.ts`, `apps/api/src/payment-provider.ts`, `apps/api/src/payment-policy.ts` |
| Credentials/callback trust | `apps/api/src/payment-provider.ts`, `docs/payment-security.md` |
| Email/outbox/delivery | `apps/api/src/mailer.ts`, `apps/api/src/outbox.ts`, `apps/api/src/email-delivery.ts` |
| Merchant integration/cart | `packages/embed/src/embed.js`, `packages/embed/src/cart-view.js`, `packages/contracts/src/cart-appearance.js` |
| Browser checkout protocol | `apps/web/src/ui/checkout-handoff.ts`, `apps/web/src/checkout-page.tsx` |
| Dashboard | `apps/web/src/main.tsx`, `apps/web/src/product-catalog.tsx`, `apps/web/src/settings-page.tsx`, `apps/web/src/payment-page.tsx`, `apps/web/src/orders-page.tsx` |
| Timezone boundaries | `packages/contracts/src/date-time.ts` |
| Database/infrastructure | `apps/api/src/db/schema.ts`, `drizzle/`, `alchemy.run.ts`, `wrangler.dev.jsonc` |
| Shared demo seed/providers | `apps/api/src/development/bootstrap.ts`, `apps/api/src/development/providers.ts`, `apps/api/src/development/sade-store.ts` |
| Local demo host/migrations | `packages/integration/src/dev.ts`, `packages/integration/src/development-migrations.ts` |
| Hosted demo runtime/deploy | `apps/api/src/development-worker.ts`, `wrangler.hosted-dev.jsonc`, `packages/integration/src/deploy-development.ts`, `packages/integration/src/check-hosted-development.ts` |
| Local browser capability/acceptance | `apps/web/src/development.ts`, `apps/web/src/development.test.ts`, `packages/integration/src/check-development.ts` |

## Verified evidence and limits

Persistent demo deployment is verified at https://sepet-dev.alsokaan.workers.dev using `sepet-dev-db`, UUID `d6e97609-4a8c-4466-9bbb-a70b5622e8c0`. The separate hosted entry requires staging mode, exact HTTPS origin, dummy providers and disabled live payments. Production Alchemy and local Wrangler configs remain unchanged. Normal browser demo OTP login reached the authenticated ready dashboard; public routes returned 200. A deployed simulated test checkout settled paid through the normal signed callback and displayed a merchant receipt. Native hosted acceptance passed with zero provider egress, persistent frames across fresh isolates, protected bootstrap/idempotence, enrollment mail and non-demo inbox privacy. Typecheck, 105 unit tests and both production/demo builds passed.

The production Worker artifact was inspected separately. It contains real provider defaults and no newly hosted bootstrap/runtime/demo-code/frame/store/inbox handlers or simulator modules. The pre-existing `/api/dev/seed` remains guarded to local loopback/test-account requests; this deployment does not remove that existing path. Production was not deployed.

Keep `.wrangler/hosted-dev/<account>/deployment-state.json` private and backed up. Redeployment refuses lost ownership/secret state rather than rotating keys. Interrupted deployment or bootstrap locks require deliberate recovery after confirming the old holder is inactive. The public demo mailbox and shared demo owner are not private accounts. Remote Sade assets still need browser network access; no real PayTR/Resend acceptance was performed.


Historical development-policy verification, with earlier product acceptance distinguished below:

- `bun run typecheck`: passed.
- Historical pre-migration `bun test`: 98 tests, 502 assertions, zero failures across 11 files.
- `bun run build`: passed.
- Wrangler dry-run and native compiled Worker/D1 acceptance: passed with 20 intercepted PayTR calls, 7 receipt calls and 11 intercepted Resend calls for 9 distinct messages. Coverage includes OTP admission/rotation, tenant/buyer isolation, exact CORS, immutable snapshots, credential/master-key rotation, callback races/mode/amount guards, retry bounds, scheduled outbox and authenticated email events. The additional local/staging/missing/malformed-opt-in matrix rejects live writes without row mutations and blocks old-live replay/retry/token release. Two merchants retain distinct encrypted pinned credentials and emit independently verified test-mode signatures.
- Configured `bun run dev` started at `127.0.0.1:8787`; home and unauthenticated session GET both returned 200. No real OTP, email or payment request was sent.
- Browser verification used the local/test-only native fixture. Merchant creation and the actual payment settings page exposed only a disabled Test selector, saved Test mode and the server-side real-charge prohibition. A separate buyer UI smoke used synthetic status responses to prove old-live iframe/retry suppression and continued polling through a later paid result. Review found and corrected an initial polling-stop regression.
- Earlier product acceptance, not rerun in this policy task: local editor/cart-appearance commands, OTP/account flows, merchant heartbeat/mapping/publication, rejected-checkout correction, clipboard recovery, product concurrency, late DOM/cart persistence, hosted-frame fallback, failed payment/retry and confirmed-paid cart clearing. Earlier 320/390/768/1440 px overflow and modal/auth visual checks remain a historical snapshot.
- This task added independent bounded correctness and no-comments reviews; identified fixture typing/mutation issues and the polling regression were resolved. Earlier implementation had twelve bounded reviews. Neither is a whole-product WCAG certification or real provider iframe accessibility proof.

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

The following staging/provider steps are future prerequisites, not authorization to leave local development.

1. **Obtain separate explicit staging deployment approval if later requested.** Current `infra:plan` and `infra:deploy` scripts select `dev`, not the deployed `prod`; stage names are not safety gates. The 2026-10-05 existing-Worker update is complete, not standing authorization for further releases. Inspect the Alchemy plan and preserve remote secrets before any future deployment.
2. **Configure an isolated staging environment.** Use a separate Alchemy stage, Worker, D1, and secret set. Alchemy accepts staging/production environment modes; local loopback/test-account allowances are local-only. Never overwrite existing secret files or expose secret values in logs/chat.
3. **Configure Resend.** Verify the sender domain, apply provider SPF/DKIM and an appropriate DMARC policy, configure the platform API key/from address, and register `/api/email/resend/webhook` with its signing secret and documented delivery events.
4. **Prepare database deployment safely.** Back up the target database, review/apply the existing migrations in staging, and check restore procedures. Do not rewrite applied migration history. Generated SQLite table rebuilds must preserve custom immutable triggers and backfills that snapshots do not model.
5. **Deploy staging only after approval.** Verify environment validation, HTTPS origin/cookies, CSP and dependencies, rate limits, cron operation, and that local weak test credentials are not enabled or seeded.
6. **Configure a real merchant in staging.** Set website/timezone/legal links, install the supplied script, verify the actual site heartbeat, add products, map existing buttons, and explicitly publish. Enter merchant PayTR credentials through payment settings in test mode; copy the exact callback URL into PayTR.
7. **Run real provider acceptance.** Prove OTP inbox delivery; complete the real PayTR test iframe/3DS flow; observe authenticated callback settlement, unchanged snapshots, correct test/live separation, same-order failure/retry behavior, cart clearing only after backend confirmation, and customer/merchant receipts. Check real delivery/bounce/suppression events and scheduled outbox recovery. Record evidence without PII or secrets.
8. **Reassess production readiness.** The original final acceptance gate remains open until these external checks pass. Any production deployment or real-money test requires separate explicit approval.

Do not invent work for already functioning areas, fake provider success, infer payment from redirects, or loosen tenant/signature/amount checks to make acceptance pass.

## Environment and secrets

Runtime names: `APP_ENV`, `ALLOW_LIVE_PAYMENTS`, `AUTH_ORIGIN`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_FROM_NAME`, `RESEND_WEBHOOK_SECRET`, `PAYMENT_CREDENTIALS_ENCRYPTION_KEY`, `PAYMENT_CREDENTIALS_KEY_VERSION`, `PAYMENT_CREDENTIALS_PREVIOUS_KEYS`, `LOCAL_TEST_ACCOUNT`. D1 is provided through the `DB` binding.

Use `.dev.vars.example` for local setup and `.env.example` for Alchemy configuration. Real `.dev.vars`, `.env`, generated outputs, and `.wrangler/` are ignored. PayTR credentials are per-store encrypted database records, not platform frontend environment variables. Retain previous master keys while stored credential envelopes, pending attempts, or buyer capabilities still reference them.

The authorized sending-only Resend key is configured in ignored `.dev.vars`; existing authentication secrets were preserved and a missing 32-byte encryption master was generated privately. Both local environment files keep live opt-in disabled. No global PayTR merchant credential or invented Resend webhook secret was added. The current trial sender is `onboarding@resend.dev`, limited to the email associated with the Resend account; other recipients need a verified domain. API-key validity and real inbox delivery have not been exercised. Chat-disclosed keys must be rotated before durable/nonlocal use; never reproduce their values.

## Reproducing local verification

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run build
bun run check:worker
```

The native harness requires Node 24. The dry-run does not deploy. `bun run dev:check` builds and exercises the isolated local demo, including restart persistence, without real provider calls or modifying user data. For the manual editor and preserved-cart read fixtures, start `bun run dev:strict` with private local configuration, then run:

```sh
bun run check:editor
bun run check:cart-appearance
```

For default browser acceptance, run `bun run dev`; use `/dev/store` and `/dev/inbox`. Its generated keys and D1 persist under `.wrangler/local-demo/`. Vite middleware provides UI HMR and React Fast Refresh on the same port; restart the host after Worker or host-tool changes. The README's `--serve` fixture and separate demo-merchant command remain available for manual acceptance; that fixture's D1 is ephemeral. Wait for SDK readiness and completed modal animations rather than assuming navigation/click completion means the surface is settled. Browser automation's controlled-input/date `fill` helper produced incorrect values during prior acceptance; native keyboard/input events were used instead, and actual saved/rendered state was checked.
