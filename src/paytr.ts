export type PaytrCredentials = Readonly<{
  merchantId: string;
  merchantKey: string;
  merchantSalt: string;
}>;

export type CredentialEnvelope = Readonly<{
  keyVersion: string;
  iv: string;
  ciphertext: string;
}>;

export type PaymentBasketItem = Readonly<{
  name: string;
  unitPriceMinor: number;
  quantity: number;
}>;

export type PaytrCallback = Readonly<{
  merchantOid: string;
  status: "success" | "failed";
  totalAmount: string;
  hash: string;
}>;

const encoder = new TextEncoder();

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error("Invalid base64 encoding");
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function encryptionKey(masterKey: string): Promise<CryptoKey> {
  const bytes = decodeBase64(masterKey);
  if (bytes.length !== 32) throw new Error("Payment encryption key must contain 32 bytes");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function credentialContext(storeId: string, keyVersion: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(JSON.stringify(["sepetkit-paytr", storeId, keyVersion]));
}

export async function encryptCredentials(
  masterKey: string,
  storeId: string,
  keyVersion: string,
  credentials: PaytrCredentials,
): Promise<CredentialEnvelope> {
  const key = await encryptionKey(masterKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: credentialContext(storeId, keyVersion) },
    key,
    encoder.encode(JSON.stringify(credentials)),
  );
  return { keyVersion, iv: base64(iv), ciphertext: base64(new Uint8Array(ciphertext)) };
}

export async function decryptCredentials(
  masterKey: string,
  storeId: string,
  envelope: CredentialEnvelope,
): Promise<PaytrCredentials> {
  const key = await encryptionKey(masterKey);
  const iv = decodeBase64(envelope.iv);
  if (iv.length !== 12) throw new Error("Invalid credential envelope");
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: credentialContext(storeId, envelope.keyVersion) },
    key,
    decodeBase64(envelope.ciphertext),
  );
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
  if (!value || typeof value !== "object" ||
    !("merchantId" in value) || typeof value.merchantId !== "string" ||
    !("merchantKey" in value) || typeof value.merchantKey !== "string" ||
    !("merchantSalt" in value) || typeof value.merchantSalt !== "string") {
    throw new Error("Invalid credential envelope");
  }
  return { merchantId: value.merchantId, merchantKey: value.merchantKey, merchantSalt: value.merchantSalt };
}

export function paytrBasket(items: readonly PaymentBasketItem[]): string {
  return base64(encoder.encode(JSON.stringify(items.map(item => [
    item.name,
    `${Math.floor(item.unitPriceMinor / 100)}.${String(item.unitPriceMinor % 100).padStart(2, "0")}`,
    item.quantity,
  ]))));
}

async function signingKey(merchantKey: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw", encoder.encode(merchantKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

export async function verifyPaytrCallback(credentials: PaytrCredentials, callback: PaytrCallback): Promise<boolean> {
  let signature: Uint8Array<ArrayBuffer>;
  try {
    signature = decodeBase64(callback.hash);
  } catch {
    return false;
  }
  if (signature.length !== 32) return false;
  return crypto.subtle.verify(
    "HMAC",
    await signingKey(credentials.merchantKey),
    signature,
    encoder.encode(callback.merchantOid + credentials.merchantSalt + callback.status + callback.totalAmount),
  );
}
