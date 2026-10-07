export const DEFAULT_CART_APPEARANCE = Object.freeze({ version: 1, theme: "dark", accent: "#0485f7", radius: 12, position: "bottom-right", launcherLabel: "Sepeti aç" });

function object(input, keys) {
  if (input === null || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== keys.length || keys.some((key) => !Object.hasOwn(input, key))) throw new TypeError("invalid_input");
  return input;
}

export function parseCartAppearance(input) {
  const value = object(input, ["version", "theme", "accent", "radius", "position", "launcherLabel"]);
  if (value.version !== 1 || !["light", "dark"].includes(value.theme) || typeof value.accent !== "string" || !/^#[0-9a-f]{6}$/i.test(value.accent) || !Number.isInteger(value.radius) || value.radius < 0 || value.radius > 24 || !["bottom-left", "bottom-right"].includes(value.position) || typeof value.launcherLabel !== "string" || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value.launcherLabel)) throw new TypeError("invalid_input");
  const launcherLabel = value.launcherLabel.trim();
  if (!launcherLabel || [...launcherLabel].length > 40) throw new TypeError("invalid_input");
  return { version: 1, theme: value.theme, accent: value.accent.toLowerCase(), radius: value.radius, position: value.position, launcherLabel };
}

export function parseAppearanceSnapshot(input) {
  const value = object(input, ["merchantId", "revision", "appearance"]);
  if (typeof value.merchantId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.merchantId) || !Number.isSafeInteger(value.revision) || value.revision < 1) throw new TypeError("invalid_input");
  return { merchantId: value.merchantId.toLowerCase(), revision: value.revision, appearance: parseCartAppearance(value.appearance) };
}

export function canonicalCartAppearance(appearance) {
  return JSON.stringify(parseCartAppearance(appearance));
}

export function cartAppearanceStyle(appearance) {
  const value = parseCartAppearance(appearance);
  const channels = [1, 3, 5].map((offset) => parseInt(value.accent.slice(offset, offset + 2), 16) / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  const primaryForeground = (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#000000" : "#ffffff";
  const dark = value.theme === "dark";
  return { variables: { "--sepet-accent": value.accent, "--sepet-primary-foreground": primaryForeground, "--sepet-surface": dark ? "#171a21" : "#ffffff", "--sepet-foreground": dark ? "#f5f6fa" : "#171a21", "--sepet-muted": dark ? "#b9c0ce" : "#525b6b", "--sepet-border": dark ? "#454d5b" : "#c9ced8", "--sepet-focus": dark ? "#ffffff" : "#000000", "--sepet-radius": `${value.radius}px`, "--sepet-surface-radius": `${value.radius === 0 ? 0 : Math.min(24, value.radius + 8)}px` }, dockSide: value.position === "bottom-left" ? "left" : "right", primaryForeground };
}

export function cartLauncherText(appearance, quantity) {
  return `${appearance.launcherLabel}${quantity > 0 ? ` (${quantity})` : ""}`;
}

export const CART_STYLE = `
:host{all:initial;font-family:Inter,"Inter Fallback",ui-sans-serif,system-ui,sans-serif;color:var(--sepet-foreground);font-size:16px;line-height:20px;font-weight:400;letter-spacing:normal}
*,*::before,*::after{box-sizing:border-box;corner-shape:squircle squircle squircle squircle}[hidden]{display:none!important}
.dock{position:fixed;bottom:max(16px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:12px;max-width:calc(100vw - 32px);max-height:calc(100dvh - max(16px,env(safe-area-inset-bottom)) - max(16px,env(safe-area-inset-top)));z-index:var(--sepet-cart-layer,2147483645);align-items:flex-end}
.dock[data-side="left"]{left:max(16px,env(safe-area-inset-left));align-items:flex-start}.dock[data-side="right"]{right:max(16px,env(safe-area-inset-right))}
.cart{width:360px;max-width:calc(100vw - 32px);min-height:0;flex:0 1 auto;overflow:auto;background:var(--sepet-surface);color:var(--sepet-foreground);border:1px solid var(--sepet-border);border-radius:var(--sepet-surface-radius);padding:20px;box-shadow:0 12px 40px #0005}
button{font:inherit;font-size:16px;line-height:20px;font-weight:500;letter-spacing:normal;min-width:44px;min-height:44px;border:1px solid var(--sepet-border);border-radius:var(--sepet-radius);background:var(--sepet-surface);color:var(--sepet-foreground);cursor:pointer;padding:8px 12px}button:disabled{opacity:.6;cursor:default}button:focus-visible{outline:3px solid var(--sepet-focus);outline-offset:3px}
.launcher{flex:0 0 auto;background:var(--sepet-accent);color:var(--sepet-primary-foreground);border-color:var(--sepet-accent);max-width:calc(100vw - 32px);overflow-wrap:anywhere;box-shadow:0 4px 20px #0004}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px}.row>span,.row>strong{min-width:0;overflow-wrap:anywhere}.line{padding:12px 0;border-bottom:1px solid var(--sepet-border)}.status,.small{color:var(--sepet-muted);font-size:12px}.status{margin:12px 0}.small{display:block}h2{font-size:18px;line-height:1.3;margin:0}p{margin:12px 0}.line .row{flex-wrap:wrap}
@media(max-width:480px){.cart{padding:16px}.dock{bottom:max(12px,env(safe-area-inset-bottom));max-width:calc(100vw - 24px);max-height:calc(100dvh - max(12px,env(safe-area-inset-bottom)) - max(12px,env(safe-area-inset-top)))}.cart,.launcher{max-width:calc(100vw - 24px)}}
`;
