import { useSyncExternalStore } from "react";

export type LocalDevelopment = Readonly<{
  kind: "local-demo";
  version: 1;
  appOrigin: string;
  capability: string;
  demoEmail: string;
  storeUrl: "/dev/store";
  inboxUrl: "/dev/inbox";
  autoConfirm: true;
}>;

let runtime: LocalDevelopment | null = null;
const runtimeListeners = new Set<() => void>();
let initialized = !import.meta.env.DEV && import.meta.env.VITE_HOSTED_DEMO !== "1";

function subscribeRuntime(listener: () => void) {
  runtimeListeners.add(listener);
  return () => { runtimeListeners.delete(listener); };
}

export function useLocalDevelopment(): LocalDevelopment | null {
  return useSyncExternalStore(subscribeRuntime, localDevelopment, () => null);
}

export function useDevelopmentReady(): boolean {
  return useSyncExternalStore(subscribeRuntime, () => initialized, () => false);
}

function developmentOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.origin === origin && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

export function parseLocalDevelopment(input: unknown, appOrigin: string): LocalDevelopment | null {
  if (!developmentOrigin(appOrigin) || !input || typeof input !== "object" || Array.isArray(input)) return null;
  const required = ["kind", "version", "appOrigin", "capability", "demoEmail", "storeUrl", "inboxUrl", "autoConfirm"];
  if (Object.keys(input).length !== required.length || required.some(key => !Object.hasOwn(input, key))) return null;
  if (!("kind" in input) || input.kind !== "local-demo" || !("version" in input) || input.version !== 1 ||
    !("appOrigin" in input) || input.appOrigin !== appOrigin || !("capability" in input) ||
    typeof input.capability !== "string" || input.capability.length < 32 || input.capability.length > 128 || /[^A-Za-z0-9_-]/.test(input.capability) ||
    !("demoEmail" in input) || typeof input.demoEmail !== "string" || input.demoEmail.length > 254 ||
    input.demoEmail !== input.demoEmail.trim() || input.demoEmail !== input.demoEmail.toLowerCase() ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(input.demoEmail) ||
    !("storeUrl" in input) || input.storeUrl !== "/dev/store" || !("inboxUrl" in input) || input.inboxUrl !== "/dev/inbox" ||
    !("autoConfirm" in input) || input.autoConfirm !== true) return null;
  return Object.freeze({ kind: "local-demo", version: 1, appOrigin, capability: input.capability, demoEmail: input.demoEmail, storeUrl: "/dev/store", inboxUrl: "/dev/inbox", autoConfirm: true });
}

export function localDevelopment(): LocalDevelopment | null { return runtime; }

export async function initializeDevelopment(): Promise<void> {
  if (!import.meta.env.DEV && import.meta.env.VITE_HOSTED_DEMO !== "1") return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch("/api/dev/runtime", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal });
    if (response.ok && response.headers.get("content-type")?.split(";", 1)[0]?.trim() === "application/json") {
      const body: unknown = await response.json();
      runtime = parseLocalDevelopment(body, location.origin);
    }
  } catch { runtime = null; }
  finally { window.clearTimeout(timeout); initialized = true; for (const listener of runtimeListeners) listener(); }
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
