export type LocalDevelopment = Readonly<{
  kind: "local-demo";
  version: 1;
  appOrigin: string;
  capability: string;
  storeUrl: "/dev/store";
  inboxUrl: "/dev/inbox";
  autoConfirm: true;
}>;

let runtime: LocalDevelopment | null = null;
const logoutKey = "sepet-local-demo-signed-out";

function loopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.origin === origin && url.protocol === "http:" && !url.username && !url.password &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch { return false; }
}

export function parseLocalDevelopment(input: unknown, appOrigin: string): LocalDevelopment | null {
  if (!loopbackOrigin(appOrigin) || !input || typeof input !== "object" || Array.isArray(input)) return null;
  const required = ["kind", "version", "appOrigin", "capability", "storeUrl", "inboxUrl", "autoConfirm"];
  if (Object.keys(input).length !== required.length || required.some(key => !Object.hasOwn(input, key))) return null;
  if (!("kind" in input) || input.kind !== "local-demo" || !("version" in input) || input.version !== 1 ||
    !("appOrigin" in input) || input.appOrigin !== appOrigin || !("capability" in input) ||
    typeof input.capability !== "string" || input.capability.length < 32 || input.capability.length > 128 || /[^A-Za-z0-9_-]/.test(input.capability) ||
    !("storeUrl" in input) || input.storeUrl !== "/dev/store" || !("inboxUrl" in input) || input.inboxUrl !== "/dev/inbox" ||
    !("autoConfirm" in input) || input.autoConfirm !== true) return null;
  return Object.freeze({ kind: "local-demo", version: 1, appOrigin, capability: input.capability, storeUrl: "/dev/store", inboxUrl: "/dev/inbox", autoConfirm: true });
}

export function localDevelopment(): LocalDevelopment | null { return runtime; }

export async function initializeDevelopment(): Promise<void> {
  if (!loopbackOrigin(location.origin)) return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch("/api/dev/runtime", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal });
    if (response.ok && response.headers.get("content-type")?.split(";", 1)[0]?.trim() === "application/json") {
      const body: unknown = await response.json();
      runtime = parseLocalDevelopment(body, location.origin);
    }
  } catch { runtime = null; }
  finally { window.clearTimeout(timeout); }
}

export function rememberDevelopmentLogout(): void {
  if (!runtime) return;
  try { sessionStorage.setItem(logoutKey, "true"); } catch {}
}

export function shouldStartDevelopmentSession(): boolean {
  if (!runtime || !["/", "/login", "/register"].includes(location.pathname)) return false;
  try { return sessionStorage.getItem(logoutKey) !== "true"; } catch { return location.pathname === "/"; }
}

export async function startDevelopmentSession(): Promise<void> {
  if (!runtime || !["/", "/login", "/register"].includes(location.pathname)) throw new Error("Demo oturumu yalnızca yerel satış panelinde açılabilir.");
  const response = await fetch("/api/dev/session", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", "X-Development-Capability": runtime.capability }, body: "{}",
  });
  if (!response.ok) throw new Error("Yerel demo oturumu açılamadı. Yerel sunucuyu kontrol edin ve tekrar deneyin.");
  try { sessionStorage.removeItem(logoutKey); } catch {}
}

export async function developmentPaymentFrame(paymentUrl: string, signal: AbortSignal): Promise<string> {
  if (!runtime) throw new Error("Yerel ödeme ortamı doğrulanamadı.");
  const response = await fetch("/api/dev/payment-frame", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
    headers: { "Content-Type": "application/json", "X-Development-Capability": runtime.capability },
    body: JSON.stringify({ paymentUrl }),
  });
  if (!response.ok) throw new Error("Yerel ödeme ekranı açılamadı. Gerçek ödeme sağlayıcısına yönlendirilmediniz.");
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 ||
    !("frameUrl" in body) || typeof body.frameUrl !== "string") throw new Error("Yerel ödeme adresi doğrulanamadı.");
  const url = new URL(body.frameUrl);
  if (url.origin !== runtime.appOrigin || url.href !== body.frameUrl || url.username || url.password ||
    url.search || url.hash || !/^\/dev\/payment\/[A-Za-z0-9_-]{16,128}$/.test(url.pathname)) throw new Error("Yerel ödeme adresi doğrulanamadı.");
  return url.href;
}
