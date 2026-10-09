export type CartAppearance = Readonly<{ version: 1; theme: "light" | "dark"; accent: string; radius: number; position: "bottom-left" | "bottom-right"; launcherLabel: string; surfaceColor: string | null; textColor: string | null; mutedColor: string | null; borderColor: string | null; fontSize: number; fontWeight: 400 | 500; width: number; density: "compact" | "comfortable" | "spacious"; shadow: "none" | "soft" | "raised"; cartTitle: string | null; checkoutLabel: string; emptyMessage: string; showImages: boolean; launcherSize: "compact" | "regular" | "large"; launcherStyle: "filled" | "outline"; showLauncherCount: boolean }>;
export type AppearanceSnapshot = Readonly<{ merchantId: string; revision: number; appearance: CartAppearance }>;
export const DEFAULT_CART_APPEARANCE: CartAppearance;
export function parseCartAppearance(input: unknown): CartAppearance;
export function parseAppearanceSnapshot(input: unknown): AppearanceSnapshot;
export function canonicalCartAppearance(appearance: CartAppearance): string;
export function cartAppearanceStyle(appearance: CartAppearance): { variables: Readonly<Record<string, string>>; dockSide: "left" | "right"; primaryForeground: "#000000" | "#ffffff" };
export function cartLauncherText(appearance: CartAppearance, quantity: number): string;
export const CART_STYLE: string;
