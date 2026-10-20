import { activityCategories, activityKinds } from "@sepetkit/contracts/activity";
import type { ActivitiesResponse, ActivityEntry } from "@sepetkit/contracts/activity";

function invalid(): never { throw new Error("İşlem geçmişi doğrulanamadı. Lütfen tekrar deneyin."); }
function choice<const T extends string>(value: unknown, choices: readonly T[]): T {
  const match = choices.find(item => item === value);
  return match === undefined ? invalid() : match;
}
function activity(input: unknown): ActivityEntry {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    !("id" in input) || typeof input.id !== "string" || input.id.length === 0 ||
    !("kind" in input) || !("category" in input) ||
    !("createdAt" in input) || typeof input.createdAt !== "number" || !Number.isSafeInteger(input.createdAt) || input.createdAt < 0 || input.createdAt > 8_640_000_000_000_000 ||
    !("actorName" in input) || (input.actorName !== null && typeof input.actorName !== "string") ||
    !("subject" in input) || (input.subject !== null && typeof input.subject !== "string") ||
    !("revision" in input) || (input.revision !== null && (typeof input.revision !== "number" || !Number.isSafeInteger(input.revision) || input.revision < 0)) ||
    !("isTest" in input) || typeof input.isTest !== "boolean") return invalid();
  return {
    id: input.id, kind: choice(input.kind, activityKinds), category: choice(input.category, activityCategories),
    createdAt: input.createdAt, actorName: input.actorName, subject: input.subject,
    revision: input.revision, isTest: input.isTest,
  };
}

export function parseActivitiesResponse(input: unknown): ActivitiesResponse {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    !("items" in input) || !Array.isArray(input.items) || !("nextCursor" in input) ||
    (input.nextCursor !== null && (typeof input.nextCursor !== "string" || input.nextCursor.length === 0))) return invalid();
  return { items: input.items.map(activity), nextCursor: input.nextCursor };
}
