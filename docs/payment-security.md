# Payment security boundaries

## Authoritative admission

`apps/api/src/commerce.ts` validates merchant installation, live site/publication revision, checkout readiness and guest fields before admitting an order. Product IDs/quantities are inputs; names, prices and currency come from the live D1 catalog. Orders and items are immutable snapshots. Client totals, browser return URLs and postMessage payloads never settle payments.

PayTR initiation limits apply before insertion: name60, address400, phone20, ASCII email100. Definitive admission validation rejection permits correction; ambiguous network failure reuses the frozen body/idempotency key instead of creating another order.

## Development-only payment policy

`apps/api/src/payment-policy.ts` permits live initiation only when `APP_ENV` is exactly `production` and `ALLOW_LIVE_PAYMENTS` is exactly `1`. Local/staging, missing or malformed opt-in fail closed. The current authorized configuration is local with opt-in disabled.

Restricted live-settings writes fail before encryption, credentials, settings or audit mutations. Public readiness disables checkout for saved-live merchants without changing the saved preference or the credential-configured `providerReady` fact. Owners must explicitly save test mode; authenticated owner tests always create test orders.

Orders keep their immutable mode. Admission and retry guards also cover idempotency replay and race winners. Initiation checks policy before credential decryption; the PayTR adapter independently refuses a live request before signing or fetching. Actionable legacy live status hides payment URLs and disables retry. The browser still polls pending status so historical authenticated callbacks and scheduled expiry remain visible. Paid history and callback reconciliation are not relabeled or discarded.

PayTR credentials remain separate encrypted records for each merchant. No platform-global merchant account is configured. A previously disclosed genuine provider token cannot be revoked by this application gate; native acceptance uses only synthetic legacy tokens.

## Credential encryption and rotation

`apps/api/src/paytr.ts` uses native Worker WebCrypto AES-GCM with random12-byte IVs. AAD binds store ID and master-key version; moved/tampered envelopes fail decryption. `PAYMENT_CREDENTIALS_ENCRYPTION_KEY` is base64-encoded32 random bytes, stored as a Worker secret, not in D1 or the dashboard.

Each attempt pins its encrypted merchant credential version. Replacing current credentials leaves existing attempts bound to the original version. Buyer capabilities also pin an access-key version.

To rotate the platform master key:

1. Back up D1 and the old secrets using the operator's secure secret store.
2. Choose a new `PAYMENT_CREDENTIALS_KEY_VERSION` and random current key. Alchemy reads the configured version, with1 only as an initial-install default.
3. Put still-needed prior versions in `PAYMENT_CREDENTIALS_PREVIOUS_KEYS`, a JSON object mapping version to base64 key. Never print the object or commit it.
4. Stage the new bindings together. Exercise an old pending callback, old buyer capability and new checkout before production rollout.
5. Retain old keys while any stored credential envelope or necessary callback/capability references them. Time-based checkout expiry alone does not remove encrypted credential rows; do not delete an old key merely because one pending order expired.

Do not overwrite a key while retaining the same version identifier. A missing referenced version fails closed; a fake provider fallback is not used.

## PayTR callback

Official callback URL: platform origin + `/api/payments/paytr/callback`. Copy the exact value from the merchant payment screen to the PayTR panel. The endpoint receives a bounded URL-encoded POST; duplicate authentication and consistency fields are rejected.

HMAC-SHA256 authenticates **exactly** `merchant_oid + merchant_salt + status + total_amount`. Preserve original signed text. The attempt resolves the merchant/credential snapshot; body-supplied tenant identifiers cannot substitute another credential.

A successful signed `total_amount` is the provider's collected amount and may exceed the immutable goods amount due to documented alternative-method/installment charges. Underpayment is rejected. The collected text stays in `payment_event.total_amount`; order totals and revenue remain goods totals. A failed callback may report zero collected amount.

`test_mode`, `payment_amount` and `currency` are outside the official HMAC. They are consistency vetoes, **not independent cryptographic proof**. The documented test callback carries`test_mode=1`; live may omit it. A mismatch against immutable application mode is rejected, as are supplied original-amount/currency mismatches. Removing or altering unsigned fields cannot be detected by that HMAC alone. Pinning the signed initiation mode and respecting the genuine provider callback contract remain required.

The accepted first terminal transition, payment event, audit and two notification jobs commit atomically. Callback-before-token, repeated and contradictory callbacks cannot revive or duplicate a terminal order. Later callbacks for inactive/replaced attempts cannot settle the active order. The endpoint acknowledges accepted/replayed callbacks with the provider's required`OK`; rejected authentication/consistency cannot settle.

Hosted PayTR handles card entry/3DS. SepetKit stores no card number/CVV. An iframe load/return URL does not prove payment; polling reads authoritative state. A blocked-frame fallback opens the same validated hosted URL, not a second order/charge.

## Notifications and privacy

Only authenticated paid transitions create receipt jobs. Customer and merchant notifications have stable provider idempotency keys; TEST transactions are labelled and excluded from live revenue/fulfillment.

Outbox leases prevent concurrent senders from independently claiming a job. Network ambiguity retries within Resend's24-hour deduplication window. After that window the job is held for operator handling rather than risking duplicate delivery. Provider API acceptance is not inbox delivery.

The Resend webhook verifies native Svix HMAC over exact bounded body bytes and a five-minute attempt timestamp. Duplicate/out-of-order delivery events cannot resurrect a terminal bounce/suppression state or change payment state. Only provider identity/state/timestamps are persisted; raw recipient/subject/body are not. Merchant order detail exposes delivery/bounce/suppression/held state only under owner/session authority.

Worker logs contain safe event/request IDs, not credentials, cookies, customer details, provider bodies or buyer capabilities. Public buyer DTOs contain minimal payment summary, not full order PII. Rate limits, active-pending budgets and expiry constrain public admission.

## Verification and deployment limits

`bun run test` covers crypto tampering, Unicode basket encoding, field/amount/mode boundaries, immutable data and concurrency. `bun run check:worker` builds and executes the compiled Worker/D1 and native scheduled outbox with only official provider network boundaries simulated. Node independently generates callback/webhook HMACs; fixtures enforce official form limits and provider idempotency bodies.

Neither these tests nor a dry-run proves genuine PayTR merchant activation, live iframe/3DS, internet callback delivery or Resend DNS/inbox acceptance. Run credentialed staging acceptance and backup/restore validation before an explicitly approved deploy. The current work performs no deployment.

References: [PayTR initiation](https://dev.paytr.com/en/iframe-api/iframe-api-1-adim), [PayTR callback](https://dev.paytr.com/en/iframe-api/iframe-api-2-adim), [Resend events](https://resend.com/docs/webhooks/event-types), [Svix manual verification](https://docs.svix.com/receiving/verifying-payloads/how-manual).
