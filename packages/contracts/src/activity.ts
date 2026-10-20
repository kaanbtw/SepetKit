export const activityCategories = ["catalog", "site", "store", "payments", "orders"] as const;
export type ActivityCategory = typeof activityCategories[number];
export const activityKinds = [
  "merchant.created", "merchant.updated", "site.verified",
  "product.created", "product.updated", "product.archived", "bindings.updated",
  "catalog.published", "catalog.rolled_back", "payment.settings_updated",
  "payment.paid", "payment.failed", "order.fulfilled",
] as const;
export type ActivityKind = typeof activityKinds[number];
export type ActivityEntry = {
  id: string;
  kind: ActivityKind;
  category: ActivityCategory;
  createdAt: number;
  actorName: string | null;
  subject: string | null;
  revision: number | null;
  isTest: boolean;
};
export type ActivitiesResponse = { items: ActivityEntry[]; nextCursor: string | null };
