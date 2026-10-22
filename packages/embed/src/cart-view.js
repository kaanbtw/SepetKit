import { CART_STYLE, parseCartAppearance, cartAppearanceStyle } from '@sepetkit/contracts/cart-appearance';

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
  const settings = parseCartAppearance(appearance);
  const rows = new Map();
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
    .announcement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    @media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
  `;
  let presentation = { mode: 'closed' };
  let openingTimer;
  let closingTimer;
  let pendingAnchor = null;
  let scrollLocks = [];
  function lockScroll() {
    scrollLocks = [doc.documentElement, doc.body].filter(Boolean).map(element => {
      const value = element.style.getPropertyValue('overflow');
      const priority = element.style.getPropertyPriority('overflow');
      element.style.setProperty('overflow', 'hidden', 'important');
      return { element, value, priority };
    });
  }
  function unlockScroll() {
    for (const { element, value, priority } of scrollLocks) {
      if (value) element.style.setProperty('overflow', value, priority);
      else element.style.removeProperty('overflow');
    }
    scrollLocks = [];
  }
  const panel = node('dialog', undefined, 'cart');
  panel.id = 'sepet-cart';
  const close = button('Kapat', closePanel);
  const title = node('h2'); title.id = 'sepet-cart-title';
  panel.setAttribute('aria-labelledby', title.id);
  const count = node('span', '', 'small');
  const heading = node('div'); heading.append(title, count);
  const head = node('header', undefined, 'cart-head'); head.append(heading, close);
  const lines = node('ul', undefined, 'cart-lines');
  const empty = node('div', undefined, 'cart-empty');
  empty.append(node('p', settings.emptyMessage), button('Alışverişe dön', closePanel));
  const summary = node('aside', undefined, 'cart-summary');
  const total = node('p', '', 'cart-total');
  const status = node('p', 'Ödeme hizmeti henüz kullanılamıyor.', 'small');
  status.id = 'sepet-checkout-status';
  const clear = button('Sepeti temizle', () => {
    if (!active() || disposed) return;
    quantities.clear(); save(); render();
    if (presentation.mode === 'full') close.focus({ preventScroll: true });
    announce('Sepet temizlendi.'); emit('cart-change');
  });
  clear.className = 'cart-clear';
  const pay = node('button', 'Ödemeler kullanım dışı', 'checkout');
  pay.type = 'button'; pay.disabled = true; pay.setAttribute('aria-describedby', status.id);
  summary.append(node('h3', 'Sipariş özeti'), total, pay, status, clear);
  const body = node('div', undefined, 'cart-body'); body.append(lines, empty, summary);
  panel.append(head, body);
  const announcement = node('p', '', 'announcement');
  announcement.setAttribute('aria-live', 'polite'); announcement.setAttribute('role', 'status');
  const previewPanel = node('section', undefined, 'cart-preview'); previewPanel.hidden = true;
  previewPanel.setAttribute('aria-labelledby', 'sepet-preview-title');
  const previewTitle = node('h2'); previewTitle.id = 'sepet-preview-title';
  const previewLines = node('ul', undefined, 'preview-lines');
  const previewEmpty = node('p', settings.emptyMessage);
  const overflow = node('p', '', 'small');
  const previewTotal = node('p', '', 'cart-total');
  const previewOpen = button('Sepeti aç', () => { if (presentation.mode === 'preview') open(presentation.anchor); });
  previewPanel.append(previewTitle, previewLines, previewEmpty, overflow, previewTotal, previewOpen);
  const bridge = node('div', undefined, 'preview-bridge'); bridge.hidden = true;
  root.append(style, panel, previewPanel, bridge, announcement);
  function items() { return [...quantities].map(([productId, quantity]) => ({ productId, quantity })); }
  function emit(type) { onEvent?.(type, { itemCount: quantities.size, quantity: [...quantities.values()].reduce((sum, value) => sum + value, 0) }); }
  function announce(message) { announcement.textContent = message; }
  function save() {
    if (!persistence) return;
    try { storage?.setItem(persistence.key, JSON.stringify({ version: 1, siteRevision: persistence.siteRevision, items: items() })); }
    catch { announce('Tarayıcı depolaması kullanılamıyor; sepet bu sayfada korunuyor.'); }
  }
  function canRestore(opener) {
    return opener?.isConnected && opener.matches('button,a[href],input[type=button],input[type=submit],[tabindex]') && !opener.matches(':disabled,[aria-disabled=true],[hidden]') && !opener.closest('[inert],[hidden]') && opener.getClientRects().length;
  }
  function open(actualOpener) {
    if (disposed || !active() || presentation.mode === 'full') return;
    dismissPreview();
    presentation = { mode: 'full', opener: actualOpener };
    panel.showModal();
    lockScroll();
    close.focus({ preventScroll: true });
    emit('cart-open');
  }
  function closePanel() {
    if (disposed || presentation.mode !== 'full') return;
    const opener = presentation.opener;
    presentation = { mode: 'closed' };
    if (panel.open) panel.close();
    unlockScroll();
    if (canRestore(opener)) opener.focus({ preventScroll: true });
    emit('cart-close');
  }
  panel.addEventListener('cancel', event => { event.preventDefault(); closePanel(); });
  panel.addEventListener('close', () => { if (!panel.open) closePanel(); });
  function imageFor(product) {
    if (!settings.showImages) return null;
    try {
      const url = new URL(product?.imageUrl);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      const image = node('img', undefined, 'product-image');
      image.alt = ''; image.referrerPolicy = 'no-referrer'; image.loading = 'lazy'; image.src = url.href;
      const reposition = () => {
        if (!disposed && image.isConnected && !previewPanel.hidden && presentation.mode === 'preview' && previewPanel.contains(image) && !positionPreview(presentation.anchor)) dismissPreview();
      };
      image.addEventListener('load', reposition);
      image.addEventListener('error', () => { image.hidden = true; reposition(); });
      return image;
    } catch { return null; }
  }
  function totals() {
    let amount = 0; let missing = false; let quantity = 0;
    for (const [id, value] of quantities) {
      quantity += value;
      const product = products.get(id);
      if (product) amount += product.priceMinor * value; else missing = true;
    }
    return { quantity, text: `${missing ? 'Kullanılabilir ürünlerin toplamı' : 'Toplam'}: ${format(amount)}` };
  }
  function render(focusId, focusAction) {
    for (const [id, entry] of rows) if (!quantities.has(id)) { entry.row.remove(); rows.delete(id); }
    for (const [id, quantity] of quantities) {
      const product = products.get(id); const name = product?.name || 'Artık kullanılamayan ürün';
      let entry = rows.get(id);
      if (!entry) {
        const row = node('li', undefined, 'cart-line');
        const image = imageFor(product);
        const description = node('div', undefined, 'product-description');
        description.append(node('strong', name), node('span', product ? format(product.priceMinor) : 'Bu ürünü sepetten kaldırın.', 'small'));
        const controls = node('div', undefined, 'quantity-controls'); const buttons = new Map();
        const quantityLabel = node('span'); quantityLabel.setAttribute('aria-label', `${name} adet`);
        const subtotal = node('strong', '', 'line-subtotal');
        for (const [action, label] of [['minus', '−'], ['plus', '+'], ['remove', 'Kaldır']]) {
          if (!product && action !== 'remove') continue;
          const control = button(label, () => { const current = quantities.get(id) || 0; change(id, action === 'minus' ? current - 1 : action === 'plus' ? current + 1 : 0, action); });
          control.setAttribute('aria-label', `${name} ${action === 'minus' ? 'adet azalt' : action === 'plus' ? 'adet artır' : 'kaldır'}`);
          buttons.set(action, control);
          if (action === 'remove') { control.className = 'remove-product'; description.append(control); }
          else { controls.append(control); if (action === 'minus') controls.append(quantityLabel); }
        }
        if (!product) controls.append(quantityLabel);
        if (image) row.append(image);
        row.append(description, controls, subtotal);
        entry = { row, buttons, quantityLabel, subtotal }; rows.set(id, entry); lines.append(row);
      }
      entry.quantityLabel.textContent = String(quantity);
      entry.subtotal.textContent = product ? format(product.priceMinor * quantity) : '';
      if (entry.buttons.has('plus')) entry.buttons.get('plus').disabled = quantity >= 99;
      if (id === focusId && focusAction && presentation.mode === 'full') {
        const control = entry.buttons.get(focusAction);
        queueMicrotask(() => { if (!disposed && presentation.mode === 'full' && control?.isConnected) (control.disabled ? close : control).focus({ preventScroll: true }); });
      }
    }
    title.textContent = settings.cartTitle ?? 'Sepetiniz';
    const totalValue = totals();
    count.textContent = `${totalValue.quantity} ürün`;
    total.textContent = totalValue.text;
    empty.hidden = !!quantities.size;
    lines.hidden = !quantities.size;
    summary.hidden = !quantities.size;
    clear.disabled = !quantities.size;
    if (presentation.mode === 'preview') {
      renderPreview();
      if (!positionPreview(presentation.anchor)) dismissPreview();
    }
  }
  function renderPreview() {
    previewTitle.textContent = settings.cartTitle ?? 'Sepetiniz';
    const content = [];
    for (const [id, quantity] of quantities) {
      if (content.length === 3) break;
      const product = products.get(id);
      const row = node('li', undefined, 'preview-line');
      const image = imageFor(product); if (image) row.append(image);
      row.append(node('span', `${product?.name || 'Artık kullanılamayan ürün'} × ${quantity}`), node('strong', product ? format(product.priceMinor * quantity) : ''));
      content.push(row);
    }
    previewLines.replaceChildren(...content);
    previewEmpty.hidden = !!quantities.size;
    previewTotal.hidden = !quantities.size;
    previewTotal.textContent = totals().text;
    overflow.hidden = quantities.size <= 3;
    overflow.textContent = `+${Math.max(0, quantities.size - 3)} ürün daha`;
  }
  function cancelClosing() { clearTimeout(closingTimer); closingTimer = undefined; }
  function containsTarget(region, target) { return !!target && typeof target.nodeType === 'number' && region.contains(target); }
  function ownsPreview(target) {
    return target === container || containsTarget(previewPanel, target) || containsTarget(bridge, target);
  }
  function scheduleClosing() {
    cancelClosing();
    closingTimer = setTimeout(() => {
      closingTimer = undefined;
      if (presentation.mode === 'preview' && previewPanel.contains(root.activeElement)) return;
      dismissPreview();
    }, 180);
  }
  function dismissPreview() {
    clearTimeout(openingTimer); openingTimer = undefined; pendingAnchor = null; cancelClosing();
    const focusedAnchor = presentation.mode === 'preview' && previewPanel.contains(root.activeElement) ? presentation.anchor : null;
    if (presentation.mode === 'preview') presentation = { mode: 'closed' };
    previewPanel.hidden = bridge.hidden = true;
    if (!disposed && canRestore(focusedAnchor)) focusedAnchor.focus({ preventScroll: true });
    doc.removeEventListener('scroll', dismissPreview, true);
    view?.removeEventListener('resize', dismissPreview);
  }
  function positionPreview(anchor) {
    if (!anchor.isConnected || !anchor.getClientRects().length) return false;
    const rect = anchor.getBoundingClientRect();
    const width = view.innerWidth; const height = view.innerHeight;
    if (rect.bottom <= 0 || rect.top >= height || rect.right <= 0 || rect.left >= width || width < 48 || height < 48) return false;
    const bounds = previewPanel.getBoundingClientRect();
    const left = Math.max(12, Math.min(width - bounds.width - 12, settings.position === 'bottom-left' ? rect.left : rect.right - bounds.width));
    const below = height - rect.bottom - 20 >= bounds.height || rect.top - 20 < bounds.height;
    const top = Math.max(12, Math.min(height - bounds.height - 12, below ? rect.bottom + 8 : rect.top - bounds.height - 8));
    previewPanel.style.left = `${left}px`; previewPanel.style.top = `${top}px`;
    const bridgeLeft = Math.max(left, rect.left); const bridgeRight = Math.min(left + bounds.width, rect.right);
    bridge.hidden = bridgeRight <= bridgeLeft;
    bridge.style.left = `${bridgeLeft}px`; bridge.style.width = `${Math.max(0, bridgeRight - bridgeLeft)}px`;
    bridge.style.top = `${below ? rect.bottom : top + bounds.height}px`;
    bridge.style.height = `${Math.max(0, below ? top - rect.bottom : rect.top - top - bounds.height)}px`;
    return true;
  }
  function preview(anchor) {
    if (disposed || !active() || presentation.mode === 'full' || !view?.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    cancelClosing();
    if (presentation.mode === 'preview' && presentation.anchor === anchor) return;
    clearTimeout(openingTimer);
    if (presentation.mode === 'preview') {
      presentation = { mode: 'preview', anchor };
      if (!positionPreview(anchor)) dismissPreview();
      return;
    }
    pendingAnchor = anchor;
    openingTimer = setTimeout(() => {
      openingTimer = undefined;
      if (disposed || !active() || pendingAnchor !== anchor || presentation.mode === 'full') return;
      pendingAnchor = null; presentation = { mode: 'preview', anchor };
      renderPreview(); previewPanel.hidden = false;
      if (!positionPreview(anchor)) { dismissPreview(); return; }
      doc.addEventListener('scroll', dismissPreview, true); view.addEventListener('resize', dismissPreview);
    }, 100);
  }
  function leavePreview(anchor, relatedTarget) {
    if (presentation.mode === 'full' || (presentation.mode === 'preview' ? presentation.anchor : pendingAnchor) !== anchor) return;
    if (containsTarget(anchor, relatedTarget) || ownsPreview(relatedTarget)) return;
    if (pendingAnchor) { clearTimeout(openingTimer); openingTimer = undefined; pendingAnchor = null; }
    else scheduleClosing();
  }
  for (const region of [previewPanel, bridge]) {
    region.addEventListener('pointerenter', cancelClosing);
    region.addEventListener('pointerleave', event => {
      if (presentation.mode !== 'preview' || ownsPreview(event.relatedTarget) || containsTarget(presentation.anchor, event.relatedTarget)) return;
      scheduleClosing();
    });
  }
  previewPanel.addEventListener('focusin', cancelClosing);
  previewPanel.addEventListener('focusout', () => { if (presentation.mode === 'preview') scheduleClosing(); });
  function change(id, quantity, action) {
    if (disposed || !active() || (!products.has(id) && !quantities.has(id)) || !Number.isInteger(quantity) || quantity < 0 || quantity > 99) return;
    if (quantity && !quantities.has(id) && quantities.size >= 50) { announce('Sepette en fazla 50 farklı ürün olabilir.'); return; }
    if (quantity) quantities.set(id, quantity); else quantities.delete(id);
    save(); render(id, action);
    if (!quantity && action && presentation.mode === 'full') close.focus({ preventScroll: true });
    announce(`${products.get(id)?.name || 'Ürün'}: ${quantity} adet.`); emit('cart-change');
  }
  const keyboard = event => {
    if (!disposed && event.key === 'Escape' && (presentation.mode === 'preview' || pendingAnchor)) dismissPreview();
  };
  doc.addEventListener('keydown', keyboard);
  const sync = event => { if (!disposed && persistence && event.key === persistence.key) { quantities.clear(); for (const item of parseStoredCart(event.newValue, persistence.siteRevision)) quantities.set(item.productId, item.quantity); render(); } };
  view?.addEventListener('storage', sync);
  const appearanceStyle = cartAppearanceStyle(settings);
  for (const [name, value] of Object.entries(appearanceStyle.variables)) container.style.setProperty(name, value);
  container.style.fontSize = appearanceStyle.variables['--sepet-font-size']; container.style.fontWeight = appearanceStyle.variables['--sepet-font-weight']; container.style.colorScheme = settings.theme;
  render();
  return {
    close() { dismissPreview(); closePanel(); },
    open, preview, leavePreview, dismissPreview,
    addProduct(id) { if (disposed || !products.has(id)) return; const quantity = quantities.get(id) || 0; if (quantity >= 99) { announce('Bir ürün en fazla 99 adet olabilir.'); return; } change(id, quantity + 1); },
    getItems: items,
    confirmPaid(purchased) { if (disposed || !active()) return; const remaining = subtractPurchased(items(), purchased); quantities.clear(); for (const item of remaining) quantities.set(item.productId, item.quantity); save(); render(); announce('Ödeme doğrulandı. Satın alınan ürünler sepetten kaldırıldı.'); emit('checkout-paid'); },
    dispose() {
      if (disposed) return;
      disposed = true; dismissPreview(); presentation = { mode: 'closed' };
      if (panel.open) panel.close();
      unlockScroll();
      doc.removeEventListener('keydown', keyboard); view?.removeEventListener('storage', sync); root.replaceChildren();
    }
  };
}
