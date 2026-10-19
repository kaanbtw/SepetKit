import { expect, test } from "bun:test";
import { createRemoteCache } from "./remote-cache";

test("panel reads share one response but merchant and session scopes never share data", async () => {
  const requests: Record<string, number> = {};
  const server = Bun.serve({ port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    requests[path] = (requests[path] ?? 0) + 1;
    return Response.json({ path, request: requests[path] });
  } });
  const cache = createRemoteCache();
  const nextSession = createRemoteCache();
  const first = new URL("/api/merchants/first/overview", server.url).href;
  const second = new URL("/api/merchants/second/overview", server.url).href;
  try {
    const [one, duplicate] = await Promise.all([cache.read(first), cache.read(first)]);
    expect(await one.json()).toEqual(await duplicate.json());
    expect(await (await cache.read(first)).json()).toEqual({ path: "/api/merchants/first/overview", request: 1 });
    expect(await (await cache.read(second)).json()).toEqual({ path: "/api/merchants/second/overview", request: 1 });
    cache.invalidate(path => path === first);
    expect(await (await cache.read(first)).json()).toEqual({ path: "/api/merchants/first/overview", request: 2 });
    expect(await (await cache.read(second)).json()).toEqual({ path: "/api/merchants/second/overview", request: 1 });
    cache.dispose();
    expect(await (await nextSession.read(first)).json()).toEqual({ path: "/api/merchants/first/overview", request: 3 });
  } finally { cache.dispose(); nextSession.dispose(); server.stop(true); }
});

test("failed reads are retried instead of becoming a cached error panel", async () => {
  let requests = 0;
  const server = Bun.serve({ port: 0, fetch() {
    requests++;
    return requests === 1 ? new Response("unavailable", { status: 503 }) : Response.json({ ready: true });
  } });
  const cache = createRemoteCache();
  try {
    expect((await cache.read(server.url.href)).status).toBe(503);
    expect(await (await cache.read(server.url.href)).json()).toEqual({ ready: true });
    expect(requests).toBe(2);
  } finally { cache.dispose(); server.stop(true); }
});

test("mutation invalidation cannot let an older in-flight response replace the fresh panel read", async () => {
  let entered: () => void = () => {};
  const started = new Promise<void>(resolve => { entered = resolve; });
  let release: () => void = () => {};
  const released = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  const server = Bun.serve({ port: 0, async fetch() {
    const revision = ++requests;
    if (revision === 1) { entered(); await released; }
    return Response.json({ revision });
  } });
  const cache = createRemoteCache();
  try {
    const older = cache.read(server.url.href);
    await started;
    cache.invalidate(path => path === server.url.href);
    expect(await (await cache.read(server.url.href)).json()).toEqual({ revision: 2 });
    release();
    expect(await (await older).json()).toEqual({ revision: 1 });
    expect(await (await cache.read(server.url.href)).json()).toEqual({ revision: 2 });
    expect(requests).toBe(2);
  } finally { release(); cache.dispose(); server.stop(true); }
});

test("leaving a session aborts its pending reads", async () => {
  let entered: () => void = () => {};
  const started = new Promise<void>(resolve => { entered = resolve; });
  let release: () => void = () => {};
  const released = new Promise<void>(resolve => { release = resolve; });
  const server = Bun.serve({ port: 0, async fetch() { entered(); await released; return Response.json({ private: true }); } });
  const cache = createRemoteCache();
  try {
    const pending = cache.read(server.url.href);
    await started;
    cache.dispose();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  } finally { release(); cache.dispose(); server.stop(true); }
});

test("bootstrap seeds are synchronously available and satisfy reads without replaying requests", async () => {
  let requests = 0;
  const server = Bun.serve({ port: 0, fetch() { requests++; return Response.json({ revision: requests }); } });
  const cache = createRemoteCache();
  const nextSession = createRemoteCache();
  try {
    const initial = { revision: 0 };
    cache.seed(server.url.href, initial);
    expect(cache.peek<typeof initial>(server.url.href)).toBe(initial);
    expect(nextSession.peek(server.url.href)).toBeUndefined();
    expect(await (await cache.read(server.url.href)).json()).toEqual(initial);
    expect(await (await cache.read(server.url.href)).json()).toEqual(initial);
    expect(requests).toBe(0);
    cache.invalidate(path => path === server.url.href);
    expect(cache.peek(server.url.href)).toBeUndefined();
    expect(await (await cache.read(server.url.href)).json()).toEqual({ revision: 1 });
    cache.seed(server.url.href, { revision: 2 });
    expect(await (await cache.read(server.url.href)).json()).toEqual({ revision: 2 });
    cache.dispose();
    expect(cache.peek(server.url.href)).toBeUndefined();
  } finally { cache.dispose(); nextSession.dispose(); server.stop(true); }
});
