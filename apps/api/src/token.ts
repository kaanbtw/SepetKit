const encoder = new TextEncoder();
let cachedSecret: string | undefined;
let cachedKey: Promise<CryptoKey> | undefined;

function signingKey(secret: string): Promise<CryptoKey> {
  if (cachedSecret !== secret || !cachedKey) {
    cachedSecret = secret;
    cachedKey = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  }
  return cachedKey;
}

export async function signToken(message: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(message));
  let token = "";
  for (const byte of new Uint8Array(signature)) token += byte.toString(16).padStart(2, "0");
  return token;
}

export async function verifyToken(message: string, signature: string, secret: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(signature) || signature.length !== 64) return false;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index++) bytes[index] = Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16);
  return crypto.subtle.verify("HMAC", await signingKey(secret), bytes, encoder.encode(message));
}
