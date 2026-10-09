import { describe, expect, test } from 'bun:test';
import { mountCart, parseStoredCart, checkoutHandoff, subtractPurchased } from './cart-view.js';
import { DEFAULT_CART_APPEARANCE } from '@sepetkit/contracts/cart-appearance';
const productId = '11111111-1111-4111-8111-111111111111';
const merchantId = '22222222-2222-4222-8222-222222222222';
const context = { merchantId, installationToken: 'installation-token', siteRevision: 3, publicationRevision: 7 };
describe('embed cart boundaries', () => {
  test('corrupted, oversized, cross-site and malformed storage is discarded', () => {
    for (const value of ['{', 'x'.repeat(20000), JSON.stringify({version:1,siteRevision:2,items:[{productId,quantity:1}]}), JSON.stringify({version:1,siteRevision:3,items:[{productId,quantity:100}]}), JSON.stringify({version:1,siteRevision:3,items:[{productId,quantity:1,priceMinor:1}]}), JSON.stringify({version:1,siteRevision:3,items:[{productId,quantity:1},{productId,quantity:2}]})]) expect(parseStoredCart(value, 3)).toEqual([]);
    expect(parseStoredCart(JSON.stringify({version:1,siteRevision:3,items:[{productId,quantity:99}]}),3)).toEqual([{productId,quantity:99}]);
  });
  test('checkout carries quantities and revisions, never display prices', () => {
    const payload = checkoutHandoff(context, [{productId,quantity:2,priceMinor:1}], 'nonce', 'https://shop.example/products?email=private');
    expect(payload).toEqual({...context,idempotencyKey:'nonce',items:[{productId,quantity:2}],returnUrl:'https://shop.example'});
    expect(() => checkoutHandoff(context, [], 'nonce', 'https://shop.example')).toThrow();
  });
  test('paid snapshot subtraction preserves quantities added while payment was pending', () => {
    expect(subtractPurchased([{productId,quantity:5}], [{productId,quantity:2}])).toEqual([{productId,quantity:3}]);
    expect(subtractPurchased([{productId,quantity:1}], [{productId,quantity:2}])).toEqual([]);
  });
  test('rejects more than 50 distinct persisted items', () => {
    const items = Array.from({length:51}, (_, index) => ({productId:`11111111-1111-4111-8111-${index.toString(16).padStart(12,'0')}`,quantity:1}));
    expect(parseStoredCart(JSON.stringify({version:1,siteRevision:3,items}),3)).toEqual([]);
  });
});

function cartFixture({ stored = null, unavailable = false, enabled = true } = {}) {
  const data = new Map(stored ? [['cart', stored]] : []);
  const documentEvents = new Map();
  const viewEvents = new Map();
  const doc = {
    createElement(tag) { return new Node(tag); },
    head: { querySelector() { return true; } },
    addEventListener(type, listener) { documentEvents.set(type, listener); },
    removeEventListener(type) { documentEvents.delete(type); },
    defaultView: {
      get localStorage() { if (unavailable) throw new Error('SecurityError'); return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }; },
      addEventListener(type, listener) { viewEvents.set(type, listener); },
      removeEventListener(type) { viewEvents.delete(type); }
    }
  };
  class Node {
    constructor(tag) { this.tag = tag; this.ownerDocument = doc; this.children = []; this.listeners = new Map(); this.attributes = new Map(); this.dataset = {}; this.style = { setProperty() {} }; this.isConnected = true; }
    append(...children) { for (const child of children) { child.remove(); child.parentNode = this; this.children.push(child); } }
    insertBefore(child, next) { child.remove(); child.parentNode = this; const index = this.children.indexOf(next); this.children.splice(index < 0 ? this.children.length : index, 0, child); }
    remove() { if (this.parentNode) { const parent = this.parentNode; parent.children.splice(parent.children.indexOf(this), 1); this.parentNode = null; } }
    get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null; }
    replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.append(...children); }
    setAttribute(key, value) { this.attributes.set(key, value); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    attachShadow() { this.shadowRoot = new Node('shadow'); return this.shadowRoot; }
    focus() { container.shadowRoot.activeElement = this; }
    contains(value) { return this === value || this.children.some(child => child.contains(value)); }
    querySelectorAll() { return this.children.flatMap(child => [...(child.tag === 'button' && !child.disabled ? [child] : []), ...child.querySelectorAll()]); }
    click() { if (!this.disabled) this.listeners.get('click')?.(); }
  }
  const container = new Node('host');
  const parent = new Node('body'); const sibling = new Node('aside'); parent.append(container, sibling);
  const events = [];
  const launched = [];
  const controller = mountCart({ container, document: { storeName: 'Shop', currency: 'TRY', products: [{ id: productId, name: 'Tea', priceMinor: 4990 }] }, appearance: DEFAULT_CART_APPEARANCE, active: () => true, persistence: { key: 'cart', siteRevision: 3 }, checkout: { enabled, providerReady: true, launch: items => launched.push(items) }, onEvent: (type, detail) => events.push({ type, detail }) });
  return { controller, container, parent, sibling, stage: new Node('stage'), data, events, launched, documentEvents, viewEvents, button: text => container.shadowRoot.querySelectorAll().find(node => node.textContent === text) };
}
describe('cart controller behavior', () => {
  test('caps quantities, persists only IDs and quantities, and restores reloads', () => {
    const fixture = cartFixture();
    for (let index = 0; index < 101; index++) fixture.controller.addProduct(productId);
    expect(fixture.controller.getItems()).toEqual([{productId,quantity:99}]);
    const raw = fixture.data.get('cart');
    expect(JSON.parse(raw)).toEqual({version:1,siteRevision:3,items:[{productId,quantity:99}]});
    expect(cartFixture({stored:raw}).controller.getItems()).toEqual([{productId,quantity:99}]);
    expect(fixture.events.every(event => Object.keys(event.detail).sort().join(',') === 'itemCount,quantity')).toBe(true);
  });
  test('checkout leaves cart intact until authenticated caller confirms purchased snapshot', () => {
    const fixture = cartFixture();
    fixture.controller.addProduct(productId);
    fixture.button('Ödemeye geç').click();
    expect(fixture.launched).toEqual([[{productId,quantity:1}]]);
    expect(fixture.controller.getItems()).toEqual([{productId,quantity:1}]);
    fixture.controller.addProduct(productId);
    fixture.controller.confirmPaid([{productId,quantity:1}]);
    expect(fixture.controller.getItems()).toEqual([{productId,quantity:1}]);
    fixture.button('Sepeti temizle').click();
    expect(fixture.controller.getItems()).toEqual([]);
  });
  test('blocked storage does not prevent cart use and disabled checkout cannot launch', () => {
    const fixture = cartFixture({unavailable:true,enabled:false});
    fixture.controller.addProduct(productId);
    expect(fixture.controller.getItems()).toEqual([{productId,quantity:1}]);
    expect(fixture.button('Ödemeye geç')).toBeUndefined();
    fixture.button('Kaldır').click();
    expect(fixture.controller.getItems()).toEqual([]);
    fixture.controller.dispose();
    expect(fixture.documentEvents.size).toBe(0);
  });
  test('detached iframe cleanup releases listeners and leaves the cart inactive', () => {
    const fixture = cartFixture();
    fixture.controller.addProduct(productId);
    fixture.container.ownerDocument.defaultView = null;
    fixture.controller.dispose();
    expect(fixture.documentEvents.size).toBe(0);
    expect(fixture.viewEvents.size).toBe(0);
    expect(fixture.container.shadowRoot.children).toEqual([]);
    fixture.controller.addProduct(productId);
    expect(fixture.controller.getItems()).toEqual([{ productId, quantity: 1 }]);
  });
});
test('cart keyboard focus stays inside its own panel and Escape restores launcher', () => {
  const fixture = cartFixture();
  fixture.controller.addProduct(productId);
  const launcher = fixture.button('Sepeti aç (1)');
  launcher.click();
  expect(fixture.container.shadowRoot.activeElement.textContent).toBe('Kapat');
  let prevented = false;
  fixture.documentEvents.get('keydown')({key:'Tab',shiftKey:true,preventDefault(){prevented=true;}});
  expect(prevented).toBe(true);
  expect(fixture.container.shadowRoot.activeElement.textContent).toBe('Ödemeye geç');
  fixture.documentEvents.get('keydown')({key:'Escape',preventDefault(){}});
  expect(fixture.container.shadowRoot.activeElement).toBe(launcher);
  expect(launcher.attributes.get('aria-expanded')).toBe('false');
});

test('appearance changes retain focused controls, quantities and open state', () => {
  const fixture = cartFixture();
  fixture.controller.addProduct(productId);
  const launcher = fixture.button('Sepeti aç (1)'); launcher.click();
  const plus = fixture.button('+'); plus.focus();
  fixture.controller.setAppearance({ ...DEFAULT_CART_APPEARANCE, width: 560, density: 'compact', cartTitle: 'Basket', showLauncherCount: false });
  expect(fixture.button('+')).toBe(plus);
  expect(fixture.container.shadowRoot.activeElement).toBe(plus);
  expect(launcher.attributes.get('aria-expanded')).toBe('true');
  plus.click();
  expect(fixture.controller.getItems()).toEqual([{ productId, quantity: 2 }]);
});

test('workspace reparents the same host, delegates keyboard and restores dock location', () => {
  const fixture = cartFixture();
  fixture.controller.addProduct(productId);
  const plus = fixture.button('+');
  fixture.controller.setPresentation({ kind: 'workspace', stage: fixture.stage });
  expect(fixture.container.parentNode).toBe(fixture.stage);
  plus.focus();
  let prevented = false;
  fixture.documentEvents.get('keydown')({ key: 'Escape', preventDefault() { prevented = true; } });
  expect(prevented).toBe(false);
  const launcher = fixture.button('Sepeti aç (1)');
  launcher.click();
  fixture.controller.setPresentation({ kind: 'workspace', stage: fixture.stage });
  expect(launcher.attributes.get('aria-expanded')).toBe('false');
  launcher.click();
  fixture.controller.setPresentation({ kind: 'dock' });
  expect(fixture.parent.children).toEqual([fixture.container, fixture.sibling]);
  expect(launcher.attributes.get('aria-expanded')).toBe('false');
  expect(fixture.button('+')).toBe(plus);
  expect(fixture.controller.getItems()).toEqual([{ productId, quantity: 1 }]);
});
