import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { decryptCredentials, encryptCredentials, paytrBasket, verifyPaytrCallback } from "./paytr";

const credentials = { merchantId: "123456", merchantKey: "test-key-not-a-live-secret", merchantSalt: "test-salt-not-a-live-secret" };
const masterKey = Buffer.alloc(32, 7).toString("base64");

function signedCallback(totalAmount = "4990", status: "success" | "failed" = "success") {
  const merchantOid = "SKtestorder123";
  const hash = createHmac("sha256", credentials.merchantKey)
    .update(merchantOid + credentials.merchantSalt + status + totalAmount)
    .digest("base64");
  return { merchantOid, status, totalAmount, hash };
}

describe("PayTR security boundary", () => {
  test("authenticates the signed order, status and amount", async () => {
    const callback = signedCallback();
    expect(await verifyPaytrCallback(credentials, callback)).toBe(true);
    expect(await verifyPaytrCallback(credentials, { ...callback, totalAmount: "1" })).toBe(false);
    expect(await verifyPaytrCallback(credentials, { ...callback, status: "failed" })).toBe(false);
    expect(await verifyPaytrCallback(credentials, { ...callback, merchantOid: "anotherorder" })).toBe(false);
    expect(await verifyPaytrCallback({ ...credentials, merchantKey: "another-key" }, callback)).toBe(false);
    expect(await verifyPaytrCallback(credentials, { ...callback, hash: "not-base64" })).toBe(false);
  });

  test("official callback HMAC does not authenticate mode, original amount or currency", async () => {
    const callback = { ...signedCallback("5490"), testMode: "1", paymentAmount: "4990", currency: "TL" };
    expect(await verifyPaytrCallback(credentials, callback)).toBe(true);
    const changedUnsignedFields = { ...callback, testMode: "0", paymentAmount: "1", currency: "USD" };
    expect(await verifyPaytrCallback(credentials, changedUnsignedFields)).toBe(true);
    expect(await verifyPaytrCallback(credentials, { ...callback, totalAmount: "4990" })).toBe(false);
  });

  test("preserves Unicode and exact minor-unit basket prices", () => {
    const basket = paytrBasket([{ name: "Çay ☕", unitPriceMinor: 4990, quantity: 2 }]);
    expect(JSON.parse(Buffer.from(basket, "base64").toString("utf8"))).toEqual([["Çay ☕", "49.90", 2]]);
  });

  test("binds encrypted credentials to their store and key version", async () => {
    const envelope = await encryptCredentials(masterKey, "store-a", "1", credentials);
    expect(await decryptCredentials(masterKey, "store-a", envelope)).toEqual(credentials);
    await expect(decryptCredentials(masterKey, "store-b", envelope)).rejects.toThrow();
    await expect(decryptCredentials(masterKey, "store-a", { ...envelope, keyVersion: "2" })).rejects.toThrow();
    await expect(decryptCredentials(Buffer.alloc(32, 8).toString("base64"), "store-a", envelope)).rejects.toThrow();
    const bytes = Buffer.from(envelope.ciphertext, "base64");
    bytes[0] ^= 1;
    await expect(decryptCredentials(masterKey, "store-a", { ...envelope, ciphertext: bytes.toString("base64") })).rejects.toThrow();
  });
});
