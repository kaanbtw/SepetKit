import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { RemoteScope, useRemote } from "./remote";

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
