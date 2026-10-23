import type { MerchantRole } from "@sepetkit/contracts/merchant";
export type Panel = "dashboard" | "store" | "editor" | "orders" | "team" | "activities" | "general" | "site" | "payments" | "account" | "create";
export function canOpenPanel(role: MerchantRole, panel: Panel): boolean {
  return role === "owner" || panel === "dashboard" || panel === "store" || panel === "orders" || panel === "activities" || panel === "account";
}
