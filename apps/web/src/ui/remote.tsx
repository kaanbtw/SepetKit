import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { PropsWithChildren } from "react";
import { createRemoteCache } from "./remote-cache";
import type { RemoteCache } from "./remote-cache";

type RemoteSeeds = readonly (readonly [string, unknown])[];
const RemoteContext = createContext<{ cache: RemoteCache; seeds: RemoteSeeds } | null>(null);
const activeCaches = new Set<RemoteCache>();

export function RemoteScope({ children, seeds }: PropsWithChildren<{ seeds: RemoteSeeds }>) {
  const [cache] = useState(createRemoteCache);
  const context = useMemo(() => {
    for (const [path, data] of seeds) cache.seed(path, data);
    return { cache, seeds };
  }, [cache, seeds]);
  useEffect(() => {
    activeCaches.add(cache);
    return () => { activeCaches.delete(cache); cache.dispose(); };
  }, [cache]);
  return <RemoteContext value={context}>{children}</RemoteContext>;
}

export function disposeRemoteScopes(): void {
  for (const cache of activeCaches) cache.dispose();
}

export function invalidateMerchantReads(merchantId: string): void {
  const prefix = storePath(merchantId);
  for (const cache of activeCaches) cache.invalidate(path => path === "/api/merchants" || path === prefix || path.startsWith(`${prefix}/`));
}

export function invalidateInvitations(): void {
  for (const cache of activeCaches) cache.invalidate(path => path === "/api/account/invitations" || path === "/api/merchants");
}

export class ApiError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store", headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers } });
  if (response.ok && options.method && !["GET", "HEAD"].includes(options.method.toUpperCase())) {
    const merchant = /^\/api\/merchants\/([^/?]+)/.exec(path)?.[1];
    if (merchant) invalidateMerchantReads(decodeURIComponent(merchant));
    else for (const cache of activeCaches) cache.invalidate(candidate => candidate === path || candidate.startsWith(`${path}/`) || (path.startsWith("/api/account") && candidate === "/api/account"));
  }
  return readResponse<T>(response);
}
async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    if (typeof window !== "undefined" && (response.status === 401 || response.status === 403)) window.dispatchEvent(new Event("workspace-authority-changed"));
    let code: string | undefined;
    try {
      const body: unknown = await response.json();
      if (body && typeof body === "object" && "error" in body && typeof body.error === "string" && /^[a-z_]{1,80}$/.test(body.error)) code = body.error;
    } catch {}
    if (typeof window !== "undefined" && code === "store_not_found") window.dispatchEvent(new Event("workspace-authority-changed"));
    throw new ApiError(response.status, code === "payments_unavailable" || code === "live_payments_disabled" ? "Ödemeler şu anda kullanım dışı. Yeni ödeme işlemi başlatılamaz." : response.status === 409 ? "Bilgiler başka bir oturumda değişti. Girdileriniz korundu; güncel bilgileri yükleyin." : response.status === 401 ? "Oturumunuz sona erdi. Yeniden giriş yapın." : response.status === 403 ? "Bu mağazada işlem yapma yetkiniz yok." : response.status === 400 ? "Girdiğiniz bilgileri kontrol edin." : "İşlem tamamlanamadı. Bağlantınızı kontrol edip tekrar deneyin.", code);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}
export function storePath(id: string, suffix = ""): string { return `/api/merchants/${encodeURIComponent(id)}${suffix}`; }
export function errorText(error: unknown): string { return error instanceof Error ? error.message : "İşlem tamamlanamadı."; }
export type RemotePrefetch = (path: string) => Promise<void>;
export function useRemotePrefetch(): RemotePrefetch {
  const cache = useContext(RemoteContext)?.cache;
  return useCallback(async (path: string) => {
    try { await cache?.read(path); } catch {}
  }, [cache]);
}
export type Remote<T> = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: T; requestRevision: number };
export function useRemote<T>(path: string | null, revision = 0): Remote<T> {
  const context = useContext(RemoteContext);
  const cache = context?.cache;
  const seed = useMemo(() => path ? cache?.peek<T>(path) : undefined, [cache, context?.seeds, path]);
  const seeded: Remote<T> = seed === undefined ? { kind: "loading" } : { kind: "ready", data: seed, requestRevision: revision };
  const [state, setState] = useState<Remote<T>>(seeded);
  const previous = useRef({ path, revision, seed });
  useEffect(() => {
    const controller = new AbortController();
    if (previous.current.path !== path || (previous.current.seed !== seed && seed !== undefined)) setState(seed === undefined ? { kind: "loading" } : { kind: "ready", data: seed, requestRevision: revision });
    if (path && previous.current.path === path && previous.current.revision !== revision) cache?.invalidate(candidate => candidate === path);
    previous.current = { path, revision, seed };
    async function load() {
      if (!path) return;
      try {
        const data = cache ? await readResponse<T>(await cache.read(path)) : await api<T>(path, { signal: controller.signal });
        if (!controller.signal.aborted) setState({ kind: "ready", data, requestRevision: revision });
      } catch (error) {
        if (!controller.signal.aborted) setState({ kind: "error", message: errorText(error) });
      }
    }
    void load();
    return () => controller.abort();
  }, [cache, path, revision, seed]);
  return previous.current.path === path && previous.current.seed === seed ? state : seed === undefined && previous.current.path === path ? state : seeded;
}
