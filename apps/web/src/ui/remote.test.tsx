import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { RemoteScope, useRemote, useRemotePrefetch } from "./remote";
import type { RemotePrefetch } from "./remote";

function InitialDashboard() {
  const account = useRemote<{ user: { name: string } }>("/api/account");
  const stores = useRemote<{ merchants: { id: string }[] }>("/api/merchants");
  const overview = useRemote<{ total: number }>("/api/merchants/store/overview");
  const payments = useRemote<{ mode: string }>("/api/merchants/store/payments");
  if (account.kind !== "ready" || stores.kind !== "ready" || overview.kind !== "ready" || payments.kind !== "ready") return <p>Loading</p>;
  return <p>{account.data.user.name}:{stores.data.merchants[0]?.id}:{overview.data.total}:{payments.data.mode}</p>;
}

test("workspace bootstrap renders existing remote consumers ready before effects run", () => {
  const seeds: [string, unknown][] = [
    ["/api/account", { user: { name: "Owner" } }],
    ["/api/merchants", { merchants: [{ id: "store" }] }],
    ["/api/merchants/store/overview", { total: 42 }],
    ["/api/merchants/store/payments", { mode: "test" }],
  ];
  const html = renderToString(<RemoteScope seeds={seeds}><InitialDashboard /></RemoteScope>);
  expect(html).toContain("Owner");
  expect(html).toContain("store");
  expect(html).toContain("42");
  expect(html).toContain("test");
  expect(html).not.toContain("Loading");
});

test("a new session cannot render a previous session's bootstrap data", () => {
  const html = renderToString(<RemoteScope seeds={[]}><InitialDashboard /></RemoteScope>);
  expect(html).toContain("Loading");
  expect(html).not.toContain("Owner");
});

function CapturePrefetch({ receive }: { receive: (prefetch: RemotePrefetch) => void }) {
  receive(useRemotePrefetch());
  return null;
}

test("navigation prefetch shares pending reads only inside its current session and merchant", async () => {
  const requests: Record<string, number> = {};
  let release: () => void = () => {};
  const ready = new Promise<void>(resolve => { release = resolve; });
  let entered: () => void = () => {};
  const started = new Promise<void>(resolve => { entered = resolve; });
  const server = Bun.serve({ port: 0, async fetch(request) {
    const path = new URL(request.url).pathname;
    requests[path] = (requests[path] ?? 0) + 1;
    entered();
    await ready;
    return Response.json({ path });
  } });
  const helpers: RemotePrefetch[] = [];
  const receive = (prefetch: RemotePrefetch) => { helpers.push(prefetch); };
  renderToString(<RemoteScope seeds={[]}><CapturePrefetch receive={receive} /><CapturePrefetch receive={receive} /></RemoteScope>);
  renderToString(<RemoteScope seeds={[]}><CapturePrefetch receive={receive} /></RemoteScope>);
  const [first, duplicate, nextSession] = helpers;
  if (!first || !duplicate || !nextSession) throw new Error("missing scoped prefetch");
  const path = new URL("/api/merchants/first/products", server.url).href;
  try {
    const pending = first(path);
    await started;
    const shared = duplicate(path);
    release();
    await Promise.all([pending, shared]);
    await first(path);
    expect(requests["/api/merchants/first/products"]).toBe(1);
    await first(new URL("/api/merchants/second/products", server.url).href);
    expect(requests["/api/merchants/second/products"]).toBe(1);
    await nextSession(path);
    expect(requests["/api/merchants/first/products"]).toBe(2);
  } finally { release(); server.stop(true); }
});

test("failed speculative reads do not become a cached error or an unhandled rejection", async () => {
  let requests = 0;
  const server = Bun.serve({ port: 0, fetch() {
    requests++;
    return requests === 1 ? new Response("unavailable", { status: 503 }) : Response.json({ ready: true });
  } });
  const helpers: RemotePrefetch[] = [];
  renderToString(<RemoteScope seeds={[]}><CapturePrefetch receive={prefetch => { helpers.push(prefetch); }} /></RemoteScope>);
  const prefetch = helpers[0];
  if (!prefetch) throw new Error("missing scoped prefetch");
  try {
    await expect(prefetch(server.url.href)).resolves.toBeUndefined();
    await expect(prefetch(server.url.href)).resolves.toBeUndefined();
    expect(requests).toBe(2);
  } finally { server.stop(true); }
  await expect(prefetch(new URL("/not-cached", server.url).href)).resolves.toBeUndefined();
});

test("prefetch without a session scope never starts a private request", async () => {
  let requests = 0;
  const server = Bun.serve({ port: 0, fetch() { requests++; return Response.json({ private: true }); } });
  const helpers: RemotePrefetch[] = [];
  renderToString(<CapturePrefetch receive={prefetch => { helpers.push(prefetch); }} />);
  const prefetch = helpers[0];
  if (!prefetch) throw new Error("missing prefetch");
  try {
    await prefetch(server.url.href);
    expect(requests).toBe(0);
  } finally { server.stop(true); }
});
