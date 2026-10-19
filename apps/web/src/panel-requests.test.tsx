import { expect, test } from "bun:test";
import { Suspense } from "react";
import { renderToString } from "react-dom/server";
import { createPanelModule } from "./panel-requests";

test("cold panels render loading without suspending and loaded sibling panels render immediately", async () => {
  let imports = 0;
  let finish: () => void = () => {};
  const ready = new Promise<void>(resolve => { finish = resolve; });
  const panels = createPanelModule(async () => {
    imports++;
    await ready;
    return {
      Overview: () => <p>Overview</p>,
      Orders: ({ count }: { count: number }) => <p>{count} orders</p>,
    };
  });
  const Overview = panels.component(module => module.Overview);
  const Orders = panels.component(module => module.Orders);
  expect(imports).toBe(0);
  const initial = renderToString(<Suspense fallback={<p>Waiting</p>}><Overview /></Suspense>);
  expect(initial).not.toContain("Waiting");
  expect(imports).toBe(0);
  const first = panels.load();
  expect(panels.load()).toBe(first);
  expect(imports).toBe(1);
  const cold = renderToString(<Suspense fallback={<p>Waiting</p>}><Overview /></Suspense>);
  expect(cold).not.toContain("Waiting");
  finish();
  await first;
  const warm = renderToString(<Suspense fallback={<p>Waiting</p>}><Orders count={42} /></Suspense>);
  expect(warm).toContain("42");
  expect(warm).toContain("orders");
  expect(warm).not.toContain("Waiting");
  expect(imports).toBe(1);
});

test("a failed module load is retained and thrown on render for the application boundary", async () => {
  const failure = new Error("module unavailable");
  let imports = 0;
  const panels = createPanelModule(async () => {
    imports++;
    throw failure;
  });
  const Panel = panels.component(() => () => <p>Unavailable</p>);
  const pending = panels.load();
  await expect(pending).rejects.toBe(failure);
  expect(panels.load()).toBe(pending);
  expect(() => renderToString(<Panel />)).toThrow(failure);
  expect(imports).toBe(1);
});
