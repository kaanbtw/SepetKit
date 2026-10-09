import { expect, test } from 'bun:test';
import { DEFAULT_CART_APPEARANCE, canonicalCartAppearance, parseCartAppearance } from './cart-appearance.js';
const legacy = { version: 1, theme: 'dark', accent: '#0485f7', radius: 12, position: 'bottom-right', launcherLabel: 'Sepeti aç' };
test('legacy and explicit normalized defaults have identical canonical bytes', () => {
  expect(parseCartAppearance(legacy)).toEqual(DEFAULT_CART_APPEARANCE);
  expect(canonicalCartAppearance(legacy)).toBe(JSON.stringify(legacy));
  expect(canonicalCartAppearance(DEFAULT_CART_APPEARANCE)).toBe(JSON.stringify(legacy));
  expect(canonicalCartAppearance({ ...DEFAULT_CART_APPEARANCE, width: 560 })).not.toBe(JSON.stringify(legacy));
});
test('added fields are strict and bounded while absence alone defaults', () => {
  for (const patch of [{ width: 319 }, { width: 561 }, { width: 360.5 }, { fontSize: 13 }, { fontSize: 19 }, { fontWeight: 600 }, { density: 'tight' }, { shadow: 'deep' }, { surfaceColor: '#fff' }, { borderColor: 'red' }, { showImages: 1 }, { showLauncherCount: null }, { launcherStyle: 'plain' }, { launcherSize: 'huge' }, { cartTitle: '' }, { cartTitle: 'x'.repeat(121) }, { checkoutLabel: 'x'.repeat(41) }, { emptyMessage: 'a\nb' }, { width: undefined }, { css: 'body{}' }]) expect(() => parseCartAppearance({ ...legacy, ...patch })).toThrow();
  expect(parseCartAppearance({ ...legacy, width: 320, fontSize: 14, cartTitle: '  🛍️  ' }).cartTitle).toBe('🛍️');
  expect(parseCartAppearance({ ...legacy, width: 560, fontSize: 18, checkoutLabel: '😀'.repeat(40) }).checkoutLabel).toBe('😀'.repeat(40));
});
test('effective theme and overridden surface enforce readable text and muted colors', () => {
  for (const patch of [{ textColor: '#232323' }, { mutedColor: '#232323' }, { surfaceColor: '#ffffff' }]) expect(() => parseCartAppearance({ ...legacy, ...patch })).toThrow('invalid_contrast');
  expect(parseCartAppearance({ ...legacy, surfaceColor: '#ffffff', textColor: '#232323', mutedColor: '#666666' }).surfaceColor).toBe('#ffffff');
  expect(() => parseCartAppearance({ ...legacy, theme: 'light', textColor: '#ffffff' })).toThrow('invalid_contrast');
});
