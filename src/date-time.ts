export const DEFAULT_TIME_ZONE = "Europe/Istanbul";
const displayFormatters = new Map<string, Intl.DateTimeFormat>();
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

export function normalizeTimeZone(input: unknown): string {
  if (input === undefined) return DEFAULT_TIME_ZONE;
  if (typeof input !== "string" || !input.trim() || input.length > 80) throw new TypeError("invalid_time_zone");
  try { return new Intl.DateTimeFormat("tr-TR", { timeZone: input.trim() }).resolvedOptions().timeZone; }
  catch { throw new TypeError("invalid_time_zone"); }
}
function formatter(timeZone: string, calendar: boolean): Intl.DateTimeFormat {
  const cache = calendar ? dayFormatters : displayFormatters;
  const existing = cache.get(timeZone);
  if (existing) return existing;
  const result = new Intl.DateTimeFormat("tr-TR", calendar
    ? { timeZone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" }
    : { timeZone, dateStyle: "medium", timeStyle: "medium" });
  if (cache.size >= 64) cache.clear();
  cache.set(timeZone, result);
  return result;
}
export function formatDateTime(timestamp: number | null | undefined, timeZone: string): string {
  return timestamp == null ? "—" : formatter(timeZone, false).format(timestamp);
}
export function localDayBoundary(value: string, timeZone: string, nextDay = false): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError("invalid_date");
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value || date.getUTCFullYear() < 1970) throw new TypeError("invalid_date");
  if (nextDay) date.setUTCDate(date.getUTCDate() + 1);
  const target = date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  const day = formatter(timeZone, true);
  let low = date.getTime() / 1000 - 36 * 60 * 60;
  let high = date.getTime() / 1000 + 36 * 60 * 60;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    let year = 0, month = 0, dayOfMonth = 0;
    for (const part of day.formatToParts(middle * 1000)) {
      if (part.type === "year") year = Number(part.value);
      else if (part.type === "month") month = Number(part.value);
      else if (part.type === "day") dayOfMonth = Number(part.value);
    }
    if (year * 10000 + month * 100 + dayOfMonth < target) low = middle + 1;
    else high = middle;
  }
  return low * 1000;
}
