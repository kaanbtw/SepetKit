import { expect, test } from "bun:test";
import { parseLocalDevelopment } from "./development";

const runtime = {
  kind: "local-demo", version: 1, appOrigin: "http://127.0.0.1:8787",
  capability: "a".repeat(43), demoEmail: "melike@sepetkit.com", storeUrl: "/dev/store", inboxUrl: "/dev/inbox", autoConfirm: true,
};

test("development capability requires the exact canonical HTTP loopback origin", () => {
  for (const origin of ["http://127.0.0.1:8787", "http://localhost:8797", "http://[::1]:8787"]) {
    const parsed = parseLocalDevelopment({ ...runtime, appOrigin: origin }, origin);
    expect(parsed?.appOrigin).toBe(origin);
    expect(parsed?.demoEmail).toBe("melike@sepetkit.com");
    expect(Object.isFrozen(parsed)).toBe(true);
  }
  for (const origin of ["https://localhost:8787", "http://127.0.0.2:8787", "http://localhost.attacker.test", "http://127.0.0.1:8787/", "null", "file://"]) {
    expect(parseLocalDevelopment({ ...runtime, appOrigin: origin }, origin)).toBeNull();
  }
  expect(parseLocalDevelopment(runtime, "http://localhost:8787")).toBeNull();
});

test("malformed or widened runtime responses never enable development behavior", () => {
  for (const input of [null, [], "local-demo", {}, { ...runtime, version: 2 }, { ...runtime, kind: "production" },
    { ...runtime, autoConfirm: false }, { ...runtime, storeUrl: "https://attacker.test" },
    { ...runtime, inboxUrl: "/dev/inbox?token=secret" }, { ...runtime, extra: true },
    { ...runtime, capability: "short" }, { ...runtime, capability: "a".repeat(129) },
    { ...runtime, capability: `${"a".repeat(42)}\n` }]) {
    expect(parseLocalDevelopment(input, runtime.appOrigin)).toBeNull();
  }
  const { capability: _capability, ...missing } = runtime;
  expect(parseLocalDevelopment(missing, runtime.appOrigin)).toBeNull();
});

test("demo identity must be a canonical bounded email in the exact runtime contract", () => {
  const { demoEmail: _demoEmail, ...missing } = runtime;
  expect(parseLocalDevelopment(missing, runtime.appOrigin)).toBeNull();
  for (const demoEmail of [null, 42, "", "melike", "melike@localhost", "Melike@sepetkit.com",
    " melike@sepetkit.com", "melike@sepetkit.com ", "melike@sepetkit.com\n", `${"a".repeat(243)}@sepetkit.com`]) {
    expect(parseLocalDevelopment({ ...runtime, demoEmail }, runtime.appOrigin)).toBeNull();
  }
  expect(parseLocalDevelopment({ ...runtime, demoEmail: "demo+owner@example.test" }, runtime.appOrigin)?.demoEmail).toBe("demo+owner@example.test");
});
