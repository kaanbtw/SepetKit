export type CartAppearance = Readonly<{ version: 1; theme: "light" | "dark"; accent: string; radius: number; position: "bottom-left" | "bottom-right"; launcherLabel: string }>;
export type AppearanceSnapshot = Readonly<{ merchantId: string; revision: number; appearance: CartAppearance }>;
export const DEFAULT_CART_APPEARANCE: CartAppearance;
export function parseCartAppearance(input: unknown): CartAppearance;
export function parseAppearanceSnapshot(input: unknown): AppearanceSnapshot;
export function canonicalCartAppearance(appearance: CartAppearance): string;
export function cartAppearanceStyle(appearance: CartAppearance): { variables: Readonly<Record<string, string>>; dockSide: "left" | "right"; primaryForeground: "#000000" | "#ffffff" };
export function cartLauncherText(appearance: CartAppearance, quantity: number): string;
export const CART_STYLE: string;
