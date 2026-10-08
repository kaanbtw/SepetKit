import { CART_STYLE, parseCartAppearance, cartAppearanceStyle, cartLauncherText } from '@sepetkit/contracts/cart-appearance';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validItems(items) {
  if (!Array.isArray(items) || items.length > 50) return false;
  const ids = new Set();
  return items.every(item => item && typeof item === 'object' && Object.keys(item).length === 2 && uuid.test(item.productId) && Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 99 && !ids.has(item.productId) && !!ids.add(item.productId));
}
export function parseStoredCart(raw, siteRevision) {
  try {
    if (typeof raw !== 'string' || raw.length > 12000) return [];
    const value = JSON.parse(raw);
    if (!value || Object.keys(value).length !== 3 || value.version !== 1 || !Number.isSafeInteger(value.siteRevision) || value.siteRevision < 1 || (siteRevision !== undefined && value.siteRevision !== siteRevision) || !validItems(value.items)) return [];
    return value.items;
  } catch { return []; }
}
export function checkoutHandoff(context, items, idempotencyKey, returnUrl) {
  const quantities = items.map(({ productId, quantity }) => ({ productId, quantity }));
  if (!validItems(quantities) || !quantities.length) throw new TypeError('invalid_cart');
  return { merchantId: context.merchantId, installationToken: context.installationToken, siteRevision: context.siteRevision, publicationRevision: context.publicationRevision, idempotencyKey, items: quantities, returnUrl: new URL(returnUrl).origin };
}
export function subtractPurchased(items, purchased) {
  const paid = new Map(purchased.map(item => [item.productId, item.quantity]));
  return items.map(item => ({ productId: item.productId, quantity: Math.max(0, item.quantity - (paid.get(item.productId) || 0)) })).filter(item => item.quantity > 0);
}
export function mountCart({ container, document: store, appearance, active, persistence, checkout, onEvent }) {
  const doc = container.ownerDocument;
  // Detached iframe documents lose defaultView before their controller is disposed.
  const view = doc.defaultView;
  const root = container.attachShadow({ mode: 'open' });
  const node = (tag, text, className) => { const value = doc.createElement(tag); if (text !== undefined) value.textContent = text; if (className) value.className = className; return value; };
  let disposed = false;
  let settings = parseCartAppearance(appearance);
  const products = new Map(store.products.map(product => [product.id, product]));
  const quantities = new Map();
  let storage;
  let stored = [];
  try { storage = persistence ? view.localStorage : null; if (persistence) stored = parseStoredCart(storage?.getItem(persistence.key), persistence.siteRevision); } catch {}
  if (persistence?.initialItems && validItems(persistence.initialItems)) stored = persistence.initialItems;
  for (const item of stored) quantities.set(item.productId, item.quantity);
  const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: store.currency });
  const format = minor => money.format(minor / 100);
  const button = (text, action) => { const value = node('button', text); value.type = 'button'; value.addEventListener('click', action); return value; };
  const style = node('style');
  const fontOrigin = new URL(import.meta.url);
  fontOrigin.pathname = '/fonts/';
  const fonts = [400, 500].flatMap(weight => ['latin', 'latin-ext'].map(subset => `@font-face{font-family:Inter;font-style:normal;font-weight:${weight};font-display:swap;src:url("${new URL(`inter-${subset}-${weight}-normal.woff2`, fontOrigin).href}") format("woff2");unicode-range:${subset === 'latin' ? 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' : 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+2020-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'};}`)).join('');
  if (!doc.head.querySelector('style[data-sepet-fonts]')) {
    const fontStyle = node('style', fonts); fontStyle.dataset.sepetFonts = ''; doc.head.append(fontStyle);
  }
  style.textContent = CART_STYLE + `
    .dock{pointer-events:none}.dock>*{pointer-events:auto}.cart{overflow-wrap:anywhere}.row{flex-wrap:wrap}.launcher{white-space:normal}.announcement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    .checkout{width:100%;background:var(--sepet-accent);color:var(--sepet-primary-foreground)}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
  `;
  const dock = node('div', undefined, 'dock');
  const panel = node('section', undefined, 'cart');
  panel.id = 'sepet-cart'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Sepet');
  const launcher = button('', () => open(panel.hidden)); launcher.className = 'launcher'; launcher.setAttribute('aria-controls', panel.id); launcher.setAttribute('aria-expanded', 'false');
  const close = button('Kapat', () => open(false));
  const head = node('div', undefined, 'row head'); head.append(node('h2', store.storeName), close);
  const lines = node('div'); const total = node('p'); const announcement = node('p', '', 'announcement'); announcement.setAttribute('aria-live', 'polite'); announcement.setAttribute('role', 'status');
  const status = node('p', '', 'small'); status.id = 'sepet-checkout-status'; status.setAttribute('role', 'status');
  const clear = button('Sepeti temizle', () => { if (!active() || disposed) return; quantities.clear(); save(); render(); close.focus(); announce('Sepet temizlendi.'); emit('cart-change'); });
  const pay = button('Ödemeye geç', () => {
    if (disposed || !active() || pay.disabled) return;
    try { checkout.launch(items()); emit('checkout-start'); }
    catch { announce('Ödeme penceresi açılamadı. Açılır pencerelere izin verip yeniden deneyin.'); }
  });
  pay.className = 'checkout'; pay.setAttribute('aria-describedby', status.id);
  panel.append(head, lines, total, clear, pay, status); dock.append(panel, launcher, announcement); root.append(style, dock);
  function items() { return [...quantities].map(([productId, quantity]) => ({ productId, quantity })); }
  function emit(type) { onEvent?.(type, { itemCount: quantities.size, quantity: [...quantities.values()].reduce((sum, value) => sum + value, 0) }); }
  function announce(message) { announcement.textContent = message; }
  function save() {
    if (!persistence) return;
    try { storage?.setItem(persistence.key, JSON.stringify({ version: 1, siteRevision: persistence.siteRevision, items: items() })); }
    catch { announce('Tarayıcı depolaması kullanılamıyor; sepet bu sayfada korunuyor.'); }
  }
  function open(value) { if (disposed || !active()) return; panel.hidden = !value; launcher.setAttribute('aria-expanded', String(value)); (value ? close : launcher).focus({ preventScroll: true }); emit(value ? 'cart-open' : 'cart-close'); }
  function render(focusId, focusAction) {
    lines.replaceChildren(); let amount = 0; let count = 0; let missing = false;
    for (const [id, quantity] of quantities) {
      const product = products.get(id); const name = product?.name || 'Artık kullanılamayan ürün'; count += quantity;
      const row = node('div', undefined, 'line'); row.append(node('strong', name));
      if (product) { const subtotal = product.priceMinor * quantity; amount += subtotal; row.append(node('p', `${format(product.priceMinor)} × ${quantity} = ${format(subtotal)}`)); }
      else { missing = true; row.append(node('p', 'Bu ürünü kaldırıp devam edin.')); }
      const controls = node('div', undefined, 'row');
      for (const [action, label, next] of [['minus', '−', quantity - 1], ['plus', '+', quantity + 1], ['remove', 'Kaldır', 0]]) {
        const control = button(label, () => change(id, next, action)); control.setAttribute('aria-label', `${name} ${action === 'minus' ? 'adet azalt' : action === 'plus' ? 'adet artır' : 'kaldır'}`); control.disabled = action === 'plus' && (quantity >= 99 || !product); controls.append(control);
        if (id === focusId && action === focusAction) queueMicrotask(() => { if (!disposed && control.isConnected) (control.disabled ? close : control).focus({ preventScroll: true }); });
      }
      row.append(controls); lines.append(row);
    }
    if (!quantities.size) lines.append(node('p', 'Sepetiniz boş.'));
    total.textContent = (missing ? 'Kullanılabilir ürünlerin toplamı: ' : 'Toplam: ') + format(amount); launcher.textContent = cartLauncherText(settings, count);
    clear.disabled = !quantities.size;
    pay.disabled = !quantities.size || missing || !checkout?.enabled || !checkout?.providerReady;
    status.textContent = !checkout ? 'Önizlemede ödeme alınmaz.' : !checkout.enabled || !checkout.providerReady ? 'Bu mağazada ödeme henüz hazır değil.' : missing ? 'Kullanılamayan ürünleri kaldırın.' : 'Fiyat ve uygunluk ödeme öncesinde sunucuda doğrulanır.';
  }
  function change(id, quantity, action) {
    if (disposed || !active() || (!products.has(id) && !quantities.has(id)) || !Number.isInteger(quantity) || quantity < 0 || quantity > 99) return;
    if (quantity && !quantities.has(id) && quantities.size >= 50) { announce('Sepette en fazla 50 farklı ürün olabilir.'); return; }
    if (quantity) quantities.set(id, quantity); else quantities.delete(id);
    save(); render(id, action); if (!quantity && action) close.focus({ preventScroll: true });
    announce(`${products.get(id)?.name || 'Ürün'}: ${quantity} adet.`); emit('cart-change');
  }
  function setAppearance(value) { settings = parseCartAppearance(value); const presentation = cartAppearanceStyle(settings); for (const [name, value] of Object.entries(presentation.variables)) container.style.setProperty(name, value); dock.dataset.side = presentation.dockSide; container.style.colorScheme = settings.theme; render(); }
  const keyboard = event => {
    if (panel.hidden || disposed || !panel.contains(root.activeElement)) return;
    if (event.key === 'Escape') { event.preventDefault(); open(false); }
    else if (event.key === 'Tab' && panel.contains(root.activeElement)) {
      const controls = [...panel.querySelectorAll('button:not(:disabled)')]; const first = controls[0]; const last = controls.at(-1);
      if (event.shiftKey && root.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && root.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  doc.addEventListener('keydown', keyboard);
  const sync = event => { if (persistence && event.key === persistence.key) { quantities.clear(); for (const item of parseStoredCart(event.newValue, persistence.siteRevision)) quantities.set(item.productId, item.quantity); render(); } };
  view.addEventListener('storage', sync);
  setAppearance(settings);
  return {
    addProduct(id) { if (!products.has(id)) return; const quantity = quantities.get(id) || 0; if (quantity >= 99) { announce('Bir ürün en fazla 99 adet olabilir.'); return; } change(id, quantity + 1); },
    getItems: items,
    confirmPaid(purchased) { const remaining = subtractPurchased(items(), purchased); quantities.clear(); for (const item of remaining) quantities.set(item.productId, item.quantity); save(); render(); announce('Ödeme doğrulandı. Satın alınan ürünler sepetten kaldırıldı.'); emit('checkout-paid'); },
    setAppearance,
    dispose() { disposed = true; doc.removeEventListener('keydown', keyboard); view.removeEventListener('storage', sync); root.replaceChildren(); }
  };
}
