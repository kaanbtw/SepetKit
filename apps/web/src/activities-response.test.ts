import { expect, test } from "bun:test";
import { activityCategories, activityKinds } from "@sepetkit/contracts/activity";
import type { ActivitiesResponse, ActivityEntry } from "@sepetkit/contracts/activity";
import { parseActivitiesResponse } from "./activities-response";

const entry = {
  id: "activity-new", kind: "product.created", category: "catalog", createdAt: 1_792_444_800_000,
  actorName: "Deniz", subject: "El yapımı fincan", revision: 3, isTest: false,
} satisfies ActivityEntry;
const response = { items: [entry], nextCursor: "opaque+/cursor=" } satisfies ActivitiesResponse;

test("activity boundary preserves record order and opaque pagination cursors", () => {
  const input = { ...response, items: [entry, { ...entry, id: "activity-older", createdAt: entry.createdAt - 1 }] };
  expect(parseActivitiesResponse(input)).toEqual(input);
  expect(parseActivitiesResponse({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null });
});

test("activity boundary preserves system actors, nullable context, test mode and zero revisions", () => {
  const item = { ...entry, actorName: null, subject: null, revision: null, isTest: true };
  expect(parseActivitiesResponse({ items: [item], nextCursor: null }).items).toEqual([item]);
  expect(parseActivitiesResponse({ ...response, items: [{ ...entry, revision: 0 }] }).items[0]?.revision).toBe(0);
});

test("activity boundary accepts every shared kind and category without inventing events", () => {
  for (const kind of activityKinds) {
    expect(parseActivitiesResponse({ ...response, items: [{ ...entry, kind }] }).items[0]?.kind).toBe(kind);
  }
  for (const category of activityCategories) {
    expect(parseActivitiesResponse({ ...response, items: [{ ...entry, category }] }).items[0]?.category).toBe(category);
  }
  expect(() => parseActivitiesResponse({ ...response, items: [{ ...entry, kind: "product.deleted" }] })).toThrow();
  expect(() => parseActivitiesResponse({ ...response, items: [{ ...entry, category: "account" }] })).toThrow();
});

test("activity boundary rejects malformed envelopes and missing fields instead of silently showing empty history", () => {
  for (const input of [null, [], {}, { items: null, nextCursor: null }, { items: [], nextCursor: 12 }, { items: [] }, { items: [], nextCursor: "" }]) {
    expect(() => parseActivitiesResponse(input)).toThrow();
  }
  for (const field of Object.keys(entry)) {
    const incomplete: Record<string, unknown> = { ...entry };
    delete incomplete[field];
    expect(() => parseActivitiesResponse({ ...response, items: [incomplete] })).toThrow();
  }
  for (const item of [null, [], { ...entry, id: "" }, { ...entry, actorName: 12 }, { ...entry, subject: {} }, { ...entry, isTest: "false" }]) {
    expect(() => parseActivitiesResponse({ ...response, items: [item] })).toThrow();
  }
});

test("activity boundary rejects unsafe timestamps and invalid revision numbers before display", () => {
  for (const createdAt of [NaN, Infinity, -1, 8_640_000_000_000_001, "1792444800000"]) {
    expect(() => parseActivitiesResponse({ ...response, items: [{ ...entry, createdAt }] })).toThrow();
  }
  for (const revision of [-1, 1.5, Infinity, "3"]) {
    expect(() => parseActivitiesResponse({ ...response, items: [{ ...entry, revision }] })).toThrow();
  }
});

test("activity boundary returns only safe contract fields and keeps subject text as text", () => {
  const item = { ...entry, subject: "<script>alert('test')</script>", actorName: "<b>Deniz</b>", rawMetadata: { token: "not-for-display" } };
  expect(parseActivitiesResponse({ ...response, items: [item], internalCount: 99 })).toEqual({
    items: [{ ...entry, subject: item.subject, actorName: item.actorName }], nextCursor: response.nextCursor,
  });
});
