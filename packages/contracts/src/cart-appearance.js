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
  return { variables: { "--sepet-accent": value.accent, "--sepet-primary-foreground": primaryForeground, "--sepet-surface": colors.surface, "--sepet-foreground": colors.foreground, "--sepet-muted": colors.muted, "--sepet-border": colors.border, "--sepet-control-border": control, "--sepet-focus": luminance(colors.surface) > 0.179 ? "#000000" : "#ffffff", "--sepet-radius": `${value.radius}px`, "--sepet-surface-radius": `${value.radius === 0 ? 0 : Math.min(24, value.radius + 8)}px`, "--sepet-font-size": `${value.fontSize}px`, "--sepet-font-weight": String(value.fontWeight), "--sepet-width": `${value.width}px`, "--sepet-padding": `${{ compact: 12, comfortable: 20, spacious: 28 }[value.density]}px`, "--sepet-row-gap": `${{ compact: 8, comfortable: 12, spacious: 18 }[value.density]}px`, "--sepet-shadow": { none: "none", soft: "0 4px 16px #0002", raised: "0 12px 40px #0005" }[value.shadow] }, dockSide: value.position === "bottom-left" ? "left" : "right", primaryForeground };
}
export const CART_STYLE = `
:host{all:initial;font-family:Inter,"Inter Fallback",ui-sans-serif,system-ui,sans-serif;color:var(--sepet-foreground);font-size:var(--sepet-font-size);line-height:1.4;font-weight:var(--sepet-font-weight);letter-spacing:normal}
*,*::before,*::after{box-sizing:border-box;corner-shape:squircle squircle squircle squircle}[hidden]{display:none!important}
button{font:inherit;line-height:1.3;min-width:44px;min-height:44px;border:1px solid var(--sepet-control-border);border-radius:var(--sepet-radius);background:var(--sepet-surface);color:var(--sepet-foreground);cursor:pointer;padding:8px 12px}button:disabled{opacity:.6;cursor:default}button:focus-visible{outline:3px solid var(--sepet-focus);outline-offset:3px}
.product-image{width:56px;height:56px;object-fit:cover;border-radius:var(--sepet-radius)}.small{display:block;color:var(--sepet-muted);font-size:.8em}h2{font-size:1.125em;line-height:1.3;margin:0}p{margin:12px 0}
dialog.cart{position:fixed;inset:0;margin:0;width:100%;max-width:none;height:100dvh;max-height:none;min-height:0;background:var(--sepet-surface);color:var(--sepet-foreground);overflow-wrap:anywhere;border:0;border-radius:0;padding:0;box-shadow:none;overflow:hidden}dialog.cart[open]{display:flex;flex-direction:column}
dialog.cart::backdrop{background:var(--sepet-surface)}
.cart-head{display:flex;flex:none;align-items:center;justify-content:space-between;gap:24px;width:min(100%,1184px);margin:0 auto;padding:max(20px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) 20px max(24px,env(safe-area-inset-left));border-bottom:1px solid var(--sepet-border)}
.cart-body{display:grid;flex:1;grid-template-columns:minmax(0,1fr) 280px;gap:48px;width:min(100%,1184px);margin:0 auto;padding:24px max(24px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(24px,env(safe-area-inset-left));min-height:0}
.cart-lines,.preview-lines{list-style:none;margin:0;padding:0;min-width:0}.cart-lines{overflow:auto;padding-right:8px}
.cart-line{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(80px,auto);gap:var(--sepet-row-gap);align-items:center;padding:var(--sepet-padding) 0;border-bottom:1px solid var(--sepet-border)}
.cart-line:has(.product-image:not([hidden])){grid-template-columns:64px minmax(0,1fr) auto minmax(80px,auto)}
.product-description{min-width:0;overflow-wrap:anywhere}.product-description strong{display:block}.product-description .remove-product{display:block}
.quantity-controls{display:flex;gap:8px;align-items:center}.quantity-controls>span{min-width:2ch;text-align:center}.line-subtotal{text-align:right;white-space:nowrap}
.remove-product,.cart-clear{border-color:transparent;color:var(--sepet-muted);background:none;padding-left:0;padding-right:0;text-decoration:underline;text-underline-offset:3px}
.cart-summary{padding:0 0 0 24px;border-left:1px solid var(--sepet-border)}.cart-summary h3{font-size:1em;font-weight:500;margin:0}.cart-total{font-weight:500;margin:20px 0}
.checkout{width:100%;background:var(--sepet-accent);color:var(--sepet-primary-foreground)}
.cart-empty{grid-column:1/-1;align-self:center;text-align:center}.cart-empty p{margin-bottom:20px}
.cart-preview{position:fixed;z-index:var(--sepet-cart-layer,2147483645);width:var(--sepet-width);max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);overflow:auto;overflow-wrap:anywhere;background:var(--sepet-surface);color:var(--sepet-foreground);border:1px solid var(--sepet-border);border-radius:var(--sepet-surface-radius);padding:var(--sepet-padding);box-shadow:var(--sepet-shadow)}
.preview-line{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--sepet-border)}.preview-line>span{flex:1;min-width:0}.preview-line>strong{white-space:nowrap}.preview-line .product-image{width:40px;height:40px;flex:none}.cart-preview>button{width:100%}
.preview-bridge{position:fixed;z-index:var(--sepet-cart-layer,2147483645);background:transparent}
@media(max-width:720px),(max-height:480px){.cart-head{padding-left:max(16px,env(safe-area-inset-left));padding-right:max(16px,env(safe-area-inset-right))}.cart-body{display:block;overflow:auto;padding:16px max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}.cart-lines{overflow:visible;padding:0}.cart-line,.cart-line:has(.product-image:not([hidden])){grid-template-columns:minmax(0,1fr) auto}.cart-line .product-image{grid-column:1;grid-row:1}.cart-line:has(.product-image:not([hidden])) .product-description{grid-column:2}.quantity-controls{grid-column:1}.line-subtotal{grid-column:2}.cart-summary{border-left:0;border-top:1px solid var(--sepet-border);padding:24px 0;margin-top:24px}.cart-empty{padding:64px 0}}
`;
