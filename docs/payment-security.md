# Payment security primitives

`src/paytr.ts` contains the Worker-compatible cryptographic boundary. It uses Web Crypto, not Node crypto or a browser payment SDK.

## Credential encryption

Supply `PAYMENT_CREDENTIALS_ENCRYPTION_KEY` as a base64-encoded 32-byte secret. Keep it in Worker secrets. Never store it in D1 or expose it to the dashboard.

`encryptCredentials` returns an AES-GCM envelope containing a random 12-byte IV, ciphertext and key version. Authenticated additional data binds the ciphertext to the store ID and key version. Moving an envelope to another store, changing its version or modifying its ciphertext causes decryption to fail.

Keep each payment attempt bound to its original encrypted credential version. Replacing current credentials must not replace the credential envelope associated with an existing attempt.

## Callback authentication

`verifyPaytrCallback` authenticates the exact concatenation of `merchant_oid`, merchant salt, `status` and `total_amount`. Preserve the original signed text when parsing the form. Verification uses HMAC-SHA256 and Web Crypto signature verification.

Authentication alone does not settle an order. The callback handler must resolve the persisted attempt and store, check the expected successful amount, and commit the state transition and notification jobs atomically. A failed payment's collected amount need not equal the purchase total. Browser return URLs cannot mark an order paid.

## Basket encoding

`paytrBasket` encodes UTF-8 JSON as base64. Prices come from server-side integer minor units and become exact decimal strings. Validate product IDs, prices and quantities before calling it.

## Verification

Run `bun test src/paytr.test.ts`.

The tests cover signed-field tampering, a wrong merchant key, malformed signatures, Unicode basket values, exact decimal formatting and credential envelope isolation. These checks do not prove live PayTR payment initialization, callback delivery or order settlement.
