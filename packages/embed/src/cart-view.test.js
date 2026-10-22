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

function cartFixture({ stored = null, unavailable = false, enabled = true, hover = true, appearance = DEFAULT_CART_APPEARANCE, products = [{ id: productId, name: 'Tea', priceMinor: 4990 }] } = {}) {
  const data = new Map(stored ? [['cart', stored]] : []);
  const documentEvents = new Map();
  const viewEvents = new Map();
  let active = true;
  const doc = {
    createElement(tag) { return new Node(tag); },
    head: { querySelector() { return true; } },
    addEventListener(type, listener) { documentEvents.set(type, listener); },
    removeEventListener(type) { documentEvents.delete(type); },
    defaultView: {
      innerWidth: 1280, innerHeight: 800,
      matchMedia() { return { matches: hover }; },
      get localStorage() { if (unavailable) throw new Error('SecurityError'); return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }; },
      addEventListener(type, listener) { viewEvents.set(type, listener); },
      removeEventListener(type) { viewEvents.delete(type); }
    }
  };
  class Node {
    constructor(tag) {
      this.tag = tag; this.ownerDocument = doc; this.children = []; this.listeners = new Map(); this.attributes = new Map(); this.dataset = {}; this.isConnected = true;
      this.nodeType = 1;
      const properties = new Map();
      this.style = {
        setProperty(key, value, priority = '') { properties.set(key, { value, priority }); },
        getPropertyValue(key) { return properties.get(key)?.value || ''; },
        getPropertyPriority(key) { return properties.get(key)?.priority || ''; },
        removeProperty(key) { properties.delete(key); }
      };
    }
    append(...children) { for (const child of children) { child.remove(); child.parentNode = this; this.children.push(child); } }
    remove() { if (this.parentNode) { const parent = this.parentNode; parent.children.splice(parent.children.indexOf(this), 1); this.parentNode = null; } }
    replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.append(...children); }
    setAttribute(key, value) { this.attributes.set(key, value); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    attachShadow() { this.shadowRoot = new Node('shadow'); return this.shadowRoot; }
    focus() { doc.activeElement = this; container.shadowRoot.activeElement = container.shadowRoot.contains(this) ? this : null; }
    contains(value) { return this === value || this.children.some(child => child.contains(value)); }
    querySelectorAll() { return this.children.flatMap(child => [...(child.tag === 'button' && !child.disabled ? [child] : []), ...child.querySelectorAll()]); }
    click() { if (!this.disabled) this.listeners.get('click')?.(); }
    matches(selector) { return selector.startsWith('button,') ? this.tag === 'button' : false; }
    closest() { return null; }
    getClientRects() { return this.isConnected ? [this.getBoundingClientRect()] : []; }
    getBoundingClientRect() { return this.className === 'cart-preview' ? { width: 360, height: 260 } : { left: 700, right: 800, top: 40, bottom: 84, width: 100, height: 44 }; }
    showModal() { this.open = true; this.modalOpens = (this.modalOpens || 0) + 1; }
    close() { this.open = false; this.listeners.get('close')?.(); }
  }
  const container = new Node('host');
  doc.documentElement = new Node('html'); doc.body = new Node('body'); doc.body.append(container);
  const events = [];
  const launched = [];
  const controller = mountCart({ container, document: { storeName: 'Shop', currency: 'TRY', products }, appearance, active: () => active, persistence: { key: 'cart', siteRevision: 3 }, checkout: { enabled, providerReady: true, launch: items => launched.push(items) }, onEvent: (type, detail) => events.push({ type, detail }) });
  function find(predicate, node = container.shadowRoot) { return predicate(node) ? node : node.children.map(child => find(predicate, child)).find(Boolean); }
  return {
    controller, container, doc, data, events, launched, documentEvents, viewEvents, find,
    button: text => container.shadowRoot.querySelectorAll().find(node => node.textContent === text),
    opener: () => new Node('button'), deactivate() { active = false; },
    panel: find(node => node.tag === 'dialog'), preview: find(node => node.className === 'cart-preview')
  };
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
  test('payment cannot launch even with a ready provider and cart remains editable', () => {
    const fixture = cartFixture();
    fixture.controller.addProduct(productId);
    const findPayment = node => node.className === 'checkout' ? node : node.children.map(findPayment).find(Boolean);
    const pay = findPayment(fixture.container.shadowRoot);
    expect(pay.disabled).toBe(true);
    pay.click();
    expect(fixture.launched).toEqual([]);
    expect(fixture.events.some(event => event.type === 'checkout-start')).toBe(false);
    expect(fixture.controller.getItems()).toEqual([{productId,quantity:1}]);
    fixture.controller.addProduct(productId);
    expect(fixture.controller.getItems()).toEqual([{productId,quantity:2}]);
    fixture.button('Sepeti temizle').click();
    expect(fixture.controller.getItems()).toEqual([]);
  });
  test('blocked storage does not prevent cart use and disabled checkout cannot launch', () => {
    const fixture = cartFixture({unavailable:true,enabled:false});
    fixture.controller.addProduct(productId);
    expect(fixture.controller.getItems()).toEqual([{productId,quantity:1}]);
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
test('full cart uses native modality and cancel restores the original opener once', () => {
  const fixture = cartFixture();
  const opener = fixture.opener(); opener.focus();
  fixture.controller.open(opener);
  fixture.controller.open(fixture.opener());
  expect(fixture.panel.open).toBe(true);
  expect(fixture.panel.modalOpens).toBe(1);
  expect(fixture.panel.contains(fixture.doc.activeElement)).toBe(true);
  expect(fixture.doc.body.style.getPropertyValue('overflow')).toBe('hidden');
  let prevented = false;
  fixture.panel.listeners.get('cancel')({ preventDefault() { prevented = true; } });
  expect(prevented).toBe(true);
  expect(fixture.panel.open).toBe(false);
  expect(fixture.doc.activeElement).toBe(opener);
  expect(fixture.events.filter(event => event.type === 'cart-open')).toHaveLength(1);
  expect(fixture.events.filter(event => event.type === 'cart-close')).toHaveLength(1);
  fixture.controller.dispose();
});
test('closing never focuses a replacement when the actual opener was removed', () => {
  const fixture = cartFixture();
  const opener = fixture.opener();
  fixture.controller.open(opener);
  fixture.controller.open(fixture.opener());
  opener.isConnected = false;
  fixture.controller.close();
  expect(fixture.doc.activeElement).not.toBe(opener);
  expect(fixture.events.filter(event => event.type === 'cart-open')).toHaveLength(1);
  fixture.controller.dispose();
});
test('close after deactivation and detached disposal restore exact scroll styles', () => {
  const fixture = cartFixture();
  fixture.doc.body.style.setProperty('overflow', 'clip', 'important');
  fixture.doc.documentElement.style.setProperty('overflow', 'scroll');
  fixture.controller.open(fixture.opener());
  fixture.deactivate(); fixture.controller.close();
  expect(fixture.doc.body.style.getPropertyValue('overflow')).toBe('clip');
  expect(fixture.doc.body.style.getPropertyPriority('overflow')).toBe('important');
  expect(fixture.doc.documentElement.style.getPropertyValue('overflow')).toBe('scroll');
  fixture.controller.dispose();
  const detached = cartFixture();
  const opener = detached.opener();
  detached.controller.open(opener);
  detached.doc.defaultView = null;
  detached.controller.dispose();
  expect(detached.panel.open).toBe(false);
  expect(detached.doc.body.style.getPropertyValue('overflow')).toBe('');
  expect(detached.doc.activeElement).not.toBe(opener);
  expect(detached.documentEvents.size).toBe(0);
  expect(detached.viewEvents.size).toBe(0);
});
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
test('hover preview preserves focus, holds crossing, and opens the same full cart', async () => {
  const fixture = cartFixture();
  fixture.controller.addProduct(productId);
  const opener = fixture.opener(); opener.focus();
  fixture.controller.preview(opener);
  await delay(120);
  expect(fixture.preview.hidden).toBe(false);
  expect(fixture.doc.activeElement).toBe(opener);
  expect(fixture.panel.open).not.toBe(true);
  expect(fixture.events.filter(event => /cart-(open|close)/.test(event.type))).toHaveLength(0);
  fixture.controller.leavePreview(opener, fixture.container);
  await delay(200);
  expect(fixture.preview.hidden).toBe(false);
  fixture.controller.leavePreview(opener, null);
  fixture.preview.listeners.get('pointerenter')();
  await delay(200);
  expect(fixture.preview.hidden).toBe(false);
  fixture.preview.children.at(-1).click();
  expect(fixture.preview.hidden).toBe(true);
  expect(fixture.panel.open).toBe(true);
  fixture.controller.close();
  expect(fixture.doc.activeElement).toBe(opener);
  fixture.controller.dispose();
});
test('preview intent is cancelled by click, dismissal and disposal, with no late reopen', async () => {
  for (const action of ['open', 'dismissPreview', 'dispose']) {
    const fixture = cartFixture(); const opener = fixture.opener();
    fixture.controller.preview(opener);
    fixture.controller[action](opener);
    await delay(120);
    expect(fixture.preview.hidden).toBe(true);
    if (action === 'open') expect(fixture.panel.open).toBe(true);
    fixture.controller.dispose();
    expect(fixture.documentEvents.size).toBe(0);
    expect(fixture.viewEvents.size).toBe(0);
  }
});
test('coarse pointers never open preview but can activate the full cart', async () => {
  const fixture = cartFixture({ hover: false }); const opener = fixture.opener();
  fixture.controller.preview(opener);
  await delay(120);
  expect(fixture.preview.hidden).toBe(true);
  fixture.controller.open(opener);
  expect(fixture.panel.open).toBe(true);
  fixture.controller.dispose();
});
test('preview close grace holds focused controls and invalidation returns deliberate focus', async () => {
  const fixture = cartFixture(); const opener = fixture.opener(); opener.focus();
  fixture.controller.preview(opener); await delay(120);
  const openAction = fixture.preview.children.at(-1); openAction.focus();
  fixture.controller.leavePreview(opener, null); await delay(200);
  expect(fixture.preview.hidden).toBe(false);
  fixture.viewEvents.get('resize')();
  expect(fixture.preview.hidden).toBe(true);
  expect(fixture.doc.activeElement).toBe(opener);
  fixture.controller.preview(opener); await delay(120);
  fixture.controller.leavePreview(opener, null); await delay(200);
  expect(fixture.preview.hidden).toBe(true);
  expect(fixture.doc.activeElement).toBe(opener);
  fixture.controller.dispose();
});
test('storage updates both projections without moving focus and empty cart hides summary', async () => {
  const fixture = cartFixture(); const opener = fixture.opener(); opener.focus();
  fixture.controller.preview(opener); await delay(120);
  fixture.viewEvents.get('storage')({ key: 'cart', newValue: JSON.stringify({ version: 1, siteRevision: 3, items: [{ productId, quantity: 2 }] }) });
  expect(fixture.controller.getItems()).toEqual([{ productId, quantity: 2 }]);
  expect(fixture.find(node => node.className === 'preview-lines').children).toHaveLength(1);
  expect(fixture.doc.activeElement).toBe(opener);
  fixture.controller.open(opener);
  fixture.viewEvents.get('storage')({ key: 'cart', newValue: null });
  expect(fixture.find(node => node.className === 'cart-summary').hidden).toBe(true);
  expect(fixture.find(node => node.className === 'cart-lines').hidden).toBe(true);
  expect(fixture.find(node => node.className === 'cart-empty').hidden).toBe(false);
  fixture.controller.dispose();
});
test('preview limits rows and projects quantities, safe images and unavailable persisted items', async () => {
  const products = Array.from({ length: 4 }, (_, index) => ({
    id: `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`,
    name: index === 0 ? '<img src=x onerror=alert(1)>' : `Product ${index}`,
    priceMinor: 1000,
    imageUrl: index === 0 ? 'javascript:alert(1)' : 'https://shop.example/product.png'
  }));
  const stored = JSON.stringify({ version: 1, siteRevision: 3, items: [...products.map(product => ({ productId: product.id, quantity: 2 })), { productId, quantity: 3 }] });
  const fixture = cartFixture({ products, stored, appearance: { ...DEFAULT_CART_APPEARANCE, showImages: true } });
  fixture.controller.preview(fixture.opener()); await delay(120);
  const rows = fixture.find(node => node.className === 'preview-lines').children;
  expect(rows).toHaveLength(3);
  expect(rows[0].children[0].textContent).toContain(products[0].name);
  expect(rows[0].children.some(node => node.tag === 'img')).toBe(false);
  expect(rows[1].children.find(node => node.tag === 'img').src).toBe(products[1].imageUrl);
  const fullRows = fixture.find(node => node.className === 'cart-lines').children;
  const unavailable = fullRows.at(-1);
  expect(unavailable.querySelectorAll()).toHaveLength(1);
  expect(fixture.preview.children.at(-3).hidden).toBe(false);
  expect(fixture.find(node => node.className === 'cart-summary').children[1].textContent).toBe(fixture.preview.children.at(-2).textContent);
  fixture.controller.dispose();
});
test('native external close releases modality and cleanup does not require an active document', () => {
  const fixture = cartFixture(); const opener = fixture.opener();
  fixture.controller.open(opener);
  fixture.deactivate();
  fixture.panel.close();
  expect(fixture.doc.activeElement).toBe(opener);
  expect(fixture.doc.body.style.getPropertyValue('overflow')).toBe('');
  expect(fixture.events.filter(event => event.type === 'cart-close')).toHaveLength(1);
  fixture.controller.dispose();
});
test('visible preview stays within the viewport after storage growth and dismisses a detached anchor', async () => {
  const fixture = cartFixture(); const opener = fixture.opener();
  fixture.doc.defaultView.innerHeight = 600;
  opener.getBoundingClientRect = () => ({ left: 700, right: 800, top: 300, bottom: 344, width: 100, height: 44 });
  fixture.preview.getBoundingClientRect = () => ({ width: 360, height: 100 + fixture.find(node => node.className === 'preview-lines').children.length * 100 });
  fixture.controller.preview(opener); await delay(120);
  const initialTop = Number.parseFloat(fixture.preview.style.top);
  const items = Array.from({ length: 3 }, (_, index) => ({ productId: `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`, quantity: 1 }));
  const storageEvent = { key: 'cart', newValue: JSON.stringify({ version: 1, siteRevision: 3, items }) };
  fixture.viewEvents.get('storage')(storageEvent);
  const top = Number.parseFloat(fixture.preview.style.top);
  expect(top).toBeLessThan(initialTop);
  expect(top + fixture.preview.getBoundingClientRect().height).toBeLessThanOrEqual(588);
  opener.isConnected = false;
  fixture.viewEvents.get('storage')(storageEvent);
  expect(fixture.preview.hidden).toBe(true);
  fixture.controller.dispose();
});
