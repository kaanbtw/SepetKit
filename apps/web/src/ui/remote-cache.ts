type PathMatcher = (path: string) => boolean;
type CacheEntry = { response: Promise<Response>; expiresAt: number; initial?: unknown };
export type RemoteCache = {
  read: (path: string) => Promise<Response>;
  seed: (path: string, data: unknown) => void;
  peek: <T>(path: string) => T | undefined;
  invalidate: (matches: PathMatcher) => void;
  dispose: () => void;
};

export function createRemoteCache(): RemoteCache {
  const entries = new Map<string, CacheEntry>();
  const controllers = new Set<AbortController>();
  return {
    seed(path, data) {
      entries.set(path, { response: Promise.resolve(Response.json(data)), initial: data, expiresAt: Date.now() + 30_000 });
    },
    peek<T>(path: string): T | undefined {
      const entry = entries.get(path);
      if (!entry || entry.expiresAt <= Date.now()) return undefined;
      // Seeds have the same trusted API contract as readResponse<T>.
      return entry.initial as T | undefined;
    },
    read(path) {
      const now = Date.now();
      for (const [key, entry] of entries) {
        if (entry.expiresAt <= now) entries.delete(key);
      }
      const existing = entries.get(path);
      if (existing) return existing.response.then(response => response.clone());
      if (entries.size >= 64) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      const controller = new AbortController();
      controllers.add(controller);
      const entry = {
        expiresAt: Infinity,
        response: fetch(path, { credentials: "same-origin", cache: "no-store", signal: controller.signal }),
      };
      entries.set(path, entry);
      void entry.response.then(response => {
        controllers.delete(controller);
        entry.expiresAt = Date.now() + 30_000;
        if (!response.ok && entries.get(path) === entry) entries.delete(path);
      }, () => {
        controllers.delete(controller);
        if (entries.get(path) === entry) entries.delete(path);
      });
      return entry.response.then(response => response.clone());
    },
    invalidate(matches) {
      for (const path of entries.keys()) {
        if (matches(path)) entries.delete(path);
      }
    },
    dispose() {
      for (const controller of controllers) controller.abort();
      entries.clear();
      controllers.clear();
    },
  };
}
