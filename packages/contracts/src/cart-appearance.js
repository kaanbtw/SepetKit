const addedDefaults = Object.freeze({ surfaceColor: null, textColor: null, mutedColor: null, borderColor: null, fontSize: 16, fontWeight: 400, width: 360, density: "comfortable", shadow: "raised", cartTitle: null, checkoutLabel: "Ödemeye geç", emptyMessage: "Sepetiniz boş.", showImages: false, launcherSize: "regular", launcherStyle: "filled", showLauncherCount: true });
const legacyKeys = ["version", "theme", "accent", "radius", "position", "launcherLabel"];
export const DEFAULT_CART_APPEARANCE = Object.freeze({ version: 1, theme: "dark", accent: "#0485f7", radius: 12, position: "bottom-right", launcherLabel: "Sepeti aç", ...addedDefaults });
const color = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
function object(input, keys) {
  if (input === null || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) throw new TypeError("invalid_input");
  return input;
}
function label(value, max) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value)) throw new TypeError("invalid_input");
  const result = value.trim();
  if (!result || [...result].length > max) throw new TypeError("invalid_input");
  return result;
}
function luminance(value) {
  const channels = [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function palette(value) {
  const dark = value.theme === "dark";
  return { surface: value.surfaceColor ?? (dark ? "#232323" : "#ffffff"), foreground: value.textColor ?? (dark ? "#ededed" : "#232323"), muted: value.mutedColor ?? (dark ? "#b8b8b8" : "#666666"), border: value.borderColor ?? (dark ? "#484848" : "#dedede") };
}
export function parseCartAppearance(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input) || legacyKeys.some(key => !Object.hasOwn(input, key)) || Object.keys(input).some(key => !legacyKeys.includes(key) && !Object.hasOwn(addedDefaults, key))) throw new TypeError("invalid_input");
  if (input.version !== 1 || !["light", "dark"].includes(input.theme) || !color(input.accent) || !Number.isInteger(input.radius) || input.radius < 0 || input.radius > 24 || !["bottom-left", "bottom-right"].includes(input.position)) throw new TypeError("invalid_input");
  const value = { version: 1, theme: input.theme, accent: input.accent.toLowerCase(), radius: input.radius, position: input.position, launcherLabel: label(input.launcherLabel, 40), ...addedDefaults };
  for (const key of Object.keys(addedDefaults)) if (Object.hasOwn(input, key)) value[key] = input[key];
  for (const key of ["surfaceColor", "textColor", "mutedColor", "borderColor"]) {
    if (value[key] !== null && !color(value[key])) throw new TypeError("invalid_input");
    if (value[key] !== null) value[key] = value[key].toLowerCase();
  }
  if (!Number.isInteger(value.fontSize) || value.fontSize < 14 || value.fontSize > 18 || ![400, 500].includes(value.fontWeight) || !Number.isInteger(value.width) || value.width < 320 || value.width > 560 || !["compact", "comfortable", "spacious"].includes(value.density) || !["none", "soft", "raised"].includes(value.shadow) || !["compact", "regular", "large"].includes(value.launcherSize) || !["filled", "outline"].includes(value.launcherStyle) || typeof value.showImages !== "boolean" || typeof value.showLauncherCount !== "boolean") throw new TypeError("invalid_input");
  if (value.cartTitle !== null) value.cartTitle = label(value.cartTitle, 120);
  value.checkoutLabel = label(value.checkoutLabel, 40); value.emptyMessage = label(value.emptyMessage, 120);
  const colors = palette(value); const surface = luminance(colors.surface);
  for (const foreground of [colors.foreground, colors.muted]) { const light = luminance(foreground); if ((Math.max(surface, light) + 0.05) / (Math.min(surface, light) + 0.05) < 4.5) throw new TypeError("invalid_contrast"); }
  return value;
}
export function parseAppearanceSnapshot(input) {
  const value = object(input, ["merchantId", "revision", "appearance"]);
  if (typeof value.merchantId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.merchantId) || !Number.isSafeInteger(value.revision) || value.revision < 1) throw new TypeError("invalid_input");
  return { merchantId: value.merchantId.toLowerCase(), revision: value.revision, appearance: parseCartAppearance(value.appearance) };
}
export function canonicalCartAppearance(appearance) {
  const value = parseCartAppearance(appearance); const sparse = {};
  for (const key of legacyKeys) sparse[key] = value[key];
  for (const key of Object.keys(addedDefaults)) if (value[key] !== addedDefaults[key]) sparse[key] = value[key];
  return JSON.stringify(sparse);
}
export function cartAppearanceStyle(appearance) {
  const value = parseCartAppearance(appearance); const colors = palette(value); const light = luminance(value.accent);
  const primaryForeground = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
  const control = luminance(colors.surface) > 0.179 ? "#000000" : "#ffffff";
  return { variables: { "--sepet-accent": value.accent, "--sepet-primary-foreground": primaryForeground, "--sepet-surface": colors.surface, "--sepet-foreground": colors.foreground, "--sepet-muted": colors.muted, "--sepet-border": colors.border, "--sepet-control-border": control, "--sepet-focus": luminance(colors.surface) > 0.179 ? "#000000" : "#ffffff", "--sepet-radius": `${value.radius}px`, "--sepet-surface-radius": `${value.radius === 0 ? 0 : Math.min(24, value.radius + 8)}px`, "--sepet-font-size": `${value.fontSize}px`, "--sepet-font-weight": String(value.fontWeight), "--sepet-width": `${value.width}px`, "--sepet-padding": `${{ compact: 12, comfortable: 20, spacious: 28 }[value.density]}px`, "--sepet-row-gap": `${{ compact: 8, comfortable: 12, spacious: 18 }[value.density]}px`, "--sepet-shadow": { none: "none", soft: "0 4px 16px #0002", raised: "0 12px 40px #0005" }[value.shadow], "--sepet-launcher-padding": { compact: "8px 12px", regular: "12px 16px", large: "16px 24px" }[value.launcherSize] }, dockSide: value.position === "bottom-left" ? "left" : "right", primaryForeground };
}
export function cartLauncherText(appearance, quantity) { return `${appearance.launcherLabel}${appearance.showLauncherCount && quantity > 0 ? ` (${quantity})` : ""}`; }
export const CART_STYLE = `
:host{all:initial;font-family:Inter,"Inter Fallback",ui-sans-serif,system-ui,sans-serif;color:var(--sepet-foreground);font-size:var(--sepet-font-size);line-height:1.4;font-weight:var(--sepet-font-weight);letter-spacing:normal}
:host([data-sepet-presentation="workspace"]){display:block;width:100%;min-width:0}
*,*::before,*::after{box-sizing:border-box;corner-shape:squircle squircle squircle squircle}[hidden]{display:none!important}
.dock{position:fixed;bottom:max(16px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:12px;max-width:calc(100vw - 32px);max-height:calc(100dvh - 32px);z-index:var(--sepet-cart-layer,2147483645);align-items:flex-end}
.dock[data-side="left"]{left:max(16px,env(safe-area-inset-left));align-items:flex-start}.dock[data-side="right"]{right:max(16px,env(safe-area-inset-right))}
.dock[data-presentation="workspace"]{position:static;max-height:none;max-width:100%;width:100%;align-items:center}.dock[data-presentation="workspace"] .cart{max-width:100%;max-height:none}
.cart{width:var(--sepet-width);max-width:calc(100vw - 32px);min-height:0;flex:0 1 auto;overflow:auto;background:var(--sepet-surface);color:var(--sepet-foreground);border:1px solid var(--sepet-border);border-radius:var(--sepet-surface-radius);padding:var(--sepet-padding);box-shadow:var(--sepet-shadow)}
button{font:inherit;line-height:1.3;min-width:44px;min-height:44px;border:1px solid var(--sepet-control-border);border-radius:var(--sepet-radius);background:var(--sepet-surface);color:var(--sepet-foreground);cursor:pointer;padding:8px 12px}button:disabled{opacity:.6;cursor:default}button:focus-visible{outline:3px solid var(--sepet-focus);outline-offset:3px}
.launcher{flex:0 0 auto;background:var(--sepet-accent);color:var(--sepet-primary-foreground);border-color:var(--sepet-accent);padding:var(--sepet-launcher-padding);max-width:100%;overflow-wrap:anywhere;box-shadow:var(--sepet-shadow)}.launcher[data-style="outline"]{background:var(--sepet-surface);color:var(--sepet-foreground);border-color:var(--sepet-control-border)}
.row{display:flex;align-items:center;justify-content:space-between;gap:var(--sepet-row-gap)}.row>span,.row>strong{min-width:0;overflow-wrap:anywhere}.line{padding:var(--sepet-row-gap) 0;border-bottom:1px solid var(--sepet-border)}.product-image{width:56px;height:56px;object-fit:cover;border-radius:var(--sepet-radius);float:left;margin:0 12px 8px 0}.status,.small{color:var(--sepet-muted);font-size:.8em}.status{margin:12px 0}.small{display:block}h2{font-size:1.125em;line-height:1.3;margin:0}p{margin:12px 0}.line .row{flex-wrap:wrap}
@media(max-width:960px){.dock{bottom:calc(max(16px,env(safe-area-inset-bottom)) + var(--sepet-editor-dock-offset,0px));max-height:calc(100dvh - 32px - var(--sepet-editor-dock-offset,0px))}}
@media(max-width:480px){.dock{bottom:calc(max(12px,env(safe-area-inset-bottom)) + var(--sepet-editor-dock-offset,0px));max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px - var(--sepet-editor-dock-offset,0px))}.cart,.launcher{max-width:calc(100vw - 24px)}}
`;
