import { describe, expect, test } from "bun:test";
import { localDayBoundary, normalizeTimeZone } from "./date-time";

describe("merchant-local order dates", () => {
  test("includes the full local day rather than its UTC namesake", () => {
    expect(localDayBoundary("2026-10-04", "Asia/Tokyo")).toBe(Date.parse("2026-10-03T15:00:00Z"));
    expect(localDayBoundary("2026-10-04", "Asia/Tokyo", true)).toBe(Date.parse("2026-10-04T15:00:00Z"));
  });
  test("spring and autumn days follow the store's daylight-saving transitions", () => {
    const spring = localDayBoundary("2026-03-08", "America/New_York");
    const autumn = localDayBoundary("2026-11-01", "America/New_York");
    expect(spring).toBe(Date.parse("2026-03-08T05:00:00Z"));
    expect(localDayBoundary("2026-03-08", "America/New_York", true) - spring).toBe(23 * 60 * 60 * 1000);
    expect(autumn).toBe(Date.parse("2026-11-01T04:00:00Z"));
    expect(localDayBoundary("2026-11-01", "America/New_York", true) - autumn).toBe(25 * 60 * 60 * 1000);
  });
  test("a skipped calendar day does not invent an extra day of orders", () => {
    expect(localDayBoundary("2011-12-30", "Pacific/Apia")).toBe(localDayBoundary("2011-12-30", "Pacific/Apia", true));
  });
  test("invalid dates and zones cannot silently widen a filter", () => {
    expect(() => localDayBoundary("2026-02-30", "Europe/Istanbul")).toThrow(TypeError);
    expect(() => localDayBoundary("not-a-date", "Europe/Istanbul")).toThrow(TypeError);
    expect(() => normalizeTimeZone("Not/AZone")).toThrow(TypeError);
    expect(() => normalizeTimeZone(17)).toThrow(TypeError);
  });
});
