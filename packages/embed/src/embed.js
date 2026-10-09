(function bootstrap(script = document.currentScript) {
  const merchantId = script?.dataset.sepetMerchant;
  const publicToken = script?.dataset.sepetToken;
  if (!merchantId || !publicToken) return;
  if (!document.body) { document.addEventListener("DOMContentLoaded", () => bootstrap(script), { once: true }); return; }
  const dashboardOrigin = new URL(script.src).origin;
  const modules = Promise.all([import(new URL("/cart-appearance.js?v=2", script.src).href), import(new URL("/cart-view.js?v=2", script.src).href)]);
  let parseAppearanceSnapshot;
  let parseCartAppearance;
  let canonicalCartAppearance;
  let defaultCartAppearance;
  let cartAppearanceStyle;
  let mountCart;
  let parseStoredCart;
  let checkoutHandoff;
  const modulesReady = modules.then(([appearance, view]) => { parseAppearanceSnapshot = appearance.parseAppearanceSnapshot; parseCartAppearance = appearance.parseCartAppearance; canonicalCartAppearance = appearance.canonicalCartAppearance; defaultCartAppearance = appearance.DEFAULT_CART_APPEARANCE; cartAppearanceStyle = appearance.cartAppearanceStyle; mountCart = view.mountCart; parseStoredCart = view.parseStoredCart; checkoutHandoff = view.checkoutHandoff; });
  modulesReady.catch(() => notice("SepetKit arayüzü yüklenemedi. Sayfayı yeniden yükleyin."));
  function appearanceValid(value) { try { return parseAppearanceSnapshot(value).merchantId === merchantId; } catch { return false; } }
  const publicBody = `${merchantId}:${publicToken}`;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const owned = new WeakSet();
  const pageUrl = new URL(location.href);
  const hints = new URLSearchParams(pageUrl.hash.slice(1));
  const editorHints = hints.getAll("commerce_editor");
  const hint = editorHints.length === 1 && uuid.test(editorHints[0]) ? editorHints[0] : null;
  const hadHint = editorHints.length > 0;
  const previews = pageUrl.searchParams.getAll("commerce_preview");
  let previewToken = null;
  if (previews.length) {
    previewToken = previews.length === 1 && previews[0] && new TextEncoder().encode(`${publicBody}:${previews[0]}`).length <= 512 ? previews[0] : "invalid";
    pageUrl.searchParams.delete("commerce_preview");
  }
  if (hadHint) pageUrl.hash = hints.get("commerce_editor_hash") || "";
  if (previews.length || hadHint) {
    try { history.replaceState(history.state, "", pageUrl.href); }
    catch { previewToken = previews.length ? "invalid" : null; }
  }
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const keys = (value, required, optional = []) => object(value) && required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
  let localDevelopment = null;
  if (dashboardOrigin === location.origin && location.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 3000);
    void fetch("/api/dev/runtime", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal })
      .then(async response => {
        if (!response.ok || response.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") return;
        const value = await response.json();
        if (keys(value, ["kind", "version", "appOrigin", "capability", "demoEmail", "storeUrl", "inboxUrl", "autoConfirm"]) &&
          value.kind === "local-demo" && value.version === 1 && value.appOrigin === location.origin &&
          typeof value.capability === "string" && value.capability.length >= 32 && value.capability.length <= 128 && !/[^A-Za-z0-9_-]/.test(value.capability) &&
          typeof value.demoEmail === "string" && value.demoEmail.length <= 254 && value.demoEmail === value.demoEmail.trim() && value.demoEmail === value.demoEmail.toLowerCase() &&
          /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(value.demoEmail) &&
          value.storeUrl === "/dev/store" && value.inboxUrl === "/dev/inbox" && value.autoConfirm === true) localDevelopment = Object.freeze(value);
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(timeout));
  }
  const integer = (value, minimum = 1) => Number.isSafeInteger(value) && value >= minimum;
  const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
  const currencies = ["TRY", "USD", "EUR"];
  function targetValid(target) {
    return keys(target, ["pathname", "selector"]) && typeof target.pathname === "string" && target.pathname.startsWith("/") && !/[?#\u0000-\u001f\u007f]/.test(target.pathname) && target.pathname.length <= 2048 && text(target.selector, 512);
  }
  function documentValid(value) {
    if (!keys(value, ["version", "storeName", "currency", "products", "bindings"]) || value.version !== 1 || !text(value.storeName, 120) || !currencies.includes(value.currency) || !Array.isArray(value.products) || value.products.length > 550 || !Array.isArray(value.bindings) || value.bindings.length > 500) return false;
    if (new TextEncoder().encode(JSON.stringify(value)).length > 1048576) return false;
    const products = new Set();
    for (const product of value.products) {
      if (!keys(product, ["id", "name", "priceMinor"], ["imageUrl", "status", "metadata", "description", "sku"]) || !uuid.test(product.id) || products.has(product.id) || !text(product.name, 120) || !integer(product.priceMinor) || product.priceMinor > 1000000000) return false;
      if (product.status !== undefined && !["active", "inactive", "archived"].includes(product.status)) return false;
      if (product.imageUrl !== undefined && product.imageUrl !== null && typeof product.imageUrl !== "string") return false;
      if (product.metadata !== undefined && (!object(product.metadata) || Object.values(product.metadata).some(value => typeof value !== "string"))) return false;
      if (product.description !== undefined && (typeof product.description !== "string" || product.description.length > 4000) || product.sku !== undefined && (typeof product.sku !== "string" || product.sku.length > 120)) return false;
      products.add(product.id);
    }
    const bindings = new Set();
    const targets = new Set();
    for (const binding of value.bindings) {
      if (!object(binding)) return false;
      if (binding.kind !== "existing" || !keys(binding, ["kind", "id", "productId", "target"]) || !uuid.test(binding.id) || bindings.has(binding.id) || !products.has(binding.productId) || !targetValid(binding.target)) return false;
      const target = binding.target;
      const identity = JSON.stringify([target.pathname, target.selector]);
      if (targets.has(identity)) return false;
      targets.add(identity);
      bindings.add(binding.id);
    }
    return true;
  }
  const draftValid = (value) => keys(value, ["siteRevision", "revision", "document"]) && integer(value.siteRevision) && integer(value.revision) && documentValid(value.document);
  const liveValid = (value) => keys(value, ["siteRevision", "revision", "publishedAt", "document"]) && integer(value.siteRevision) && integer(value.revision, 0) && (value.publishedAt === null || integer(value.publishedAt)) && documentValid(value.document);
  const readValid = (value, publication = false) => keys(value, publication ? ["draft", "live", "expiresAt", "outcome", "cartAppearance"] : ["draft", "live", "expiresAt", "cartAppearance"]) && appearanceValid(value.cartAppearance) && draftValid(value.draft) && liveValid(value.live) && value.draft.siteRevision === value.live.siteRevision && integer(value.expiresAt) && (!publication || ["published", "already-published"].includes(value.outcome));
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const canonical = (value) => JSON.stringify([...value.bindings].sort((a, b) => a.id.localeCompare(b.id)));
  function element(tag, label, className) {
    const node = document.createElement(tag);
    if (label !== undefined) node.textContent = label;
    if (className) node.className = className;
    return node;
  }
  function button(label, action) {
    const node = element("button", label);
    node.type = "button";
    if (action) node.addEventListener("click", action);
    return node;
  }
  function ensureFonts() {
    if (document.head.querySelector("style[data-sepet-fonts]")) return;
    const style = element("style");
    style.dataset.sepetFonts = "";
    const ranges = {
      latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
      "latin-ext": "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
    };
    style.textContent = [400, 500].flatMap((weight) => Object.entries(ranges).map(([subset, range]) => `
      @font-face { font-family:"Inter"; font-style:normal; font-weight:${weight}; font-display:swap; src:url("${dashboardOrigin}/fonts/inter-${subset}-${weight}-normal.woff2") format("woff2"); unicode-range:${range}; }
    `)).join("");
    owned.add(style);
    document.head.append(style);
  }
  const uiStyle = `
    :host { --radius-control:12px; --radius-surface:20px; --radius-badge:6px; --ink:#fcfcfc; --strong:#fcfcfc; --muted:#9f9fa9; --paper:#18181b; --default:#27272a; --hover:color-mix(in oklab,var(--default) 96%,var(--strong) 4%); --line:#28282c; --control-line:transparent; --field:#18181b; --field-hover:color-mix(in oklab,var(--field) 90%,var(--ink) 2%); --field-shadow:none; --accent:#0485f7; --primary:#0485f7; --primary-ink:#fcfcfc; --primary-hover:color-mix(in oklab,var(--primary) 90%,var(--primary-ink) 10%); --danger:#db3b3e; --error:color-mix(in oklab,var(--danger) 80%,var(--ink) 30%); color-scheme:dark; font-family:"Inter","Inter Fallback",ui-sans-serif,system-ui,sans-serif; font-size:13px; font-weight:400; font-synthesis:none; color:var(--ink); line-height:1.5; -webkit-font-smoothing:antialiased; }
    *,*::before,*::after { box-sizing:border-box; corner-shape:squircle squircle squircle squircle; font-family:"Inter","Inter Fallback",ui-sans-serif,system-ui,sans-serif; font-size:inherit; font-weight:400; font-synthesis:none; } [hidden] { display:none!important; }
    button,input,select { font:400 13px/1.5 "Inter","Inter Fallback",ui-sans-serif,system-ui,sans-serif; min-height:44px; max-width:100%; border:1px solid var(--control-line); border-radius:var(--radius-control); color:var(--ink); background:var(--field); padding:10px 12px; }
    input,select { box-shadow:var(--field-shadow); } input:hover,select:hover { background:var(--field-hover); }
    button { cursor:pointer; color:var(--strong); background:var(--default); font:500 16px/20px "Inter","Inter Fallback",ui-sans-serif,system-ui,sans-serif; letter-spacing:normal; transition:background-color .15s ease,transform .2s cubic-bezier(.16,1,.3,1); } button:hover { background:var(--hover); } button:active:not(:disabled) { transform:scale(.98); } button:disabled { opacity:.5; cursor:default; }
    :focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
    h2 { color:var(--strong); font-size:18px; font-weight:500; letter-spacing:-.025em; line-height:1.3; margin:0; } h3 { color:var(--strong); font-size:14px; font-weight:500; margin:20px 0 8px; } strong { color:var(--strong); font-weight:500; }
    p { color:var(--ink); line-height:1.5; margin:8px 0; } .row { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
    .box { font-size:13px; color:var(--ink); border:1px solid var(--line); border-radius:var(--radius-surface); background:var(--paper); padding:24px; overflow-wrap:anywhere; }
    .small { color:var(--muted); font-size:12px; } .status { color:var(--ink); } .primary { border-color:var(--primary); background:var(--primary); color:var(--primary-ink); } .primary:hover { background:var(--primary-hover); }
    label { display:grid; gap:8px; margin:14px 0; } input,select { width:100%; min-width:0; }
    fieldset { border:0; margin:0; padding:0; min-width:0; } .entry { padding:14px 0; border-top:1px solid var(--line); }
    .entry strong { display:block; margin-bottom:5px; } .error { color:var(--error); } .notice { border-left:2px solid var(--accent); padding-left:12px; }
    @media(prefers-reduced-motion:reduce) { button { transition:none; } button:active:not(:disabled) { transform:none; } }
  `;
  function shadowHost(css) {
    ensureFonts();
    const host = element("div");
    owned.add(host);
    host.style.cssText = css;
    const root = host.attachShadow({ mode: "open" });
    root.append(element("style", uiStyle));
    document.body.append(host);
    return { host, root };
  }
  function isOwned(node) {
    for (let current = node; current; current = current.parentNode) if (owned.has(current)) return true;
    return false;
  }
  function resolve(target) {
    if (target.pathname !== location.pathname) return { issue: "Başka sayfa: " + target.pathname };
    let nodes;
    try { nodes = document.querySelectorAll(target.selector); }
    catch { return { issue: "Geçersiz seçici" }; }
    if (nodes.length !== 1) return { issue: nodes.length ? "Seçici birden fazla öğeyle eşleşiyor" : "Hedef bulunamadı" };
    const node = nodes[0];
    if (isOwned(node) || node.getRootNode() !== document) return { issue: "SepetKit arayüzü veya gölge DOM seçilemez" };
    return { node };
  }
  const interactive = "button,a[href],input,select,textarea,label,[contenteditable],[role=button]";
  function eligible(node) {
    return node instanceof HTMLElement && node.matches("button,a[href],input[type=button],input[type=submit]") && !node.matches(":disabled,[aria-disabled=true]") && !isOwned(node) && node.getRootNode() === document && !node.parentElement?.closest(interactive);
  }
  function bindingTargets(doc) {
    const resolved = doc.bindings.map((binding) => {
      const target = binding.target;
      if (target.pathname !== location.pathname) return { binding, away: true };
      const result = resolve(target);
      if (result.node && !eligible(result.node)) return { binding, issue: "Desteklenmeyen veya iç içe etkileşimli hedef" };
      return { binding, ...result };
    });
    for (let index = 0; index < resolved.length; index++) {
      const current = resolved[index];
      if (!current.node) continue;
      for (let other = index + 1; other < resolved.length; other++) {
        const next = resolved[other];
        if (!next.node) continue;
        if (current.node === next.node || current.node.contains(next.node) || next.node.contains(current.node)) {
          current.issue = next.issue = "Birden fazla eşleme aynı hedefle çakışıyor";
        }
      }
    }
    return resolved;
  }
  function mountDocument(doc, appearance, notice, active, onIssues, cartLayer = 2147483645, publicConfig, onCart) {
    ensureFonts();
    const host = element("div");
    owned.add(host);
    host.style.setProperty("--sepet-cart-layer", String(cartLayer));
    document.body.append(host);
    const cart = mountCart({ container: host, document: doc, appearance, active,
      ...(publicConfig ? { persistence: { key: cartKey, siteRevision: publicConfig.live.siteRevision, ...(publicCartMemory?.siteRevision === publicConfig.live.siteRevision ? { initialItems: publicCartMemory.items } : {}) }, checkout: { enabled: publicConfig.checkoutEnabled, providerReady: publicConfig.providerReady, launch: (items) => launchCheckout(publicConfig, items) }, onEvent: (type, detail) => window.dispatchEvent(new CustomEvent(`sepetkit:${type}`, { detail: { merchantId, ...detail } })) } : {}) });
    if (publicConfig) publicCart = cart;
    onCart?.(cart, host);
    let noticeHost;
    if (notice) {
      const mountedNotice = shadowHost("position:fixed;right:12px;top:12px;z-index:2147483645;max-width:min(300px,calc(100vw - 24px))");
      noticeHost = mountedNotice.host;
      mountedNotice.root.append(element("p", notice, "box small"));
    }
    const listeners = new AbortController();
    let disposed = false;
    let scheduled;
    let pathname = location.pathname;
    function reconcile() {
      scheduled = undefined;
      if (disposed || !active()) return;
      pathname = location.pathname;
      if (onIssues) {
        const resolved = bindingTargets(doc);
        onIssues(resolved.filter(entry => entry.issue && !entry.away).map(entry => `${entry.binding.id}: ${entry.issue}`));
      }
    }
    function schedule() {
      if (scheduled !== undefined || disposed) return;
      scheduled = setTimeout(reconcile, 100);
    }
    document.addEventListener("click", (event) => {
      if (!active() || disposed || event.defaultPrevented || pathname !== location.pathname) return;
      const node = event.composedPath().find(candidate => candidate instanceof HTMLElement && candidate.matches("button,a[href],input[type=button],input[type=submit]"));
      if (!node || !eligible(node)) return;
      const candidates = doc.bindings.filter(item => item.target.pathname === location.pathname && (() => { try { return node.matches(item.target.selector); } catch { return false; } })());
      if (candidates.length !== 1) return;
      const binding = candidates[0];
      if (resolve(binding.target).node !== node) { schedule(); return; }
      event.preventDefault();
      event.stopImmediatePropagation();
      cart.addProduct(binding.productId);
    }, { capture: true, signal: listeners.signal });
    const observer = new MutationObserver((records) => {
      if (records.some(record => !isOwned(record.target))) schedule();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["id", "class", "disabled", "aria-disabled"] });
    const pathTimer = setInterval(() => { if (pathname !== location.pathname) schedule(); }, 500);
    window.addEventListener("popstate", schedule, { signal: listeners.signal });
    reconcile();
    return () => {
      disposed = true;
      observer.disconnect();
      clearTimeout(scheduled);
      clearInterval(pathTimer);
      listeners.abort();
      if (publicCart === cart) { publicCartMemory = { siteRevision: currentPublicSiteRevision, items: cart.getItems() }; publicCart = null; }
      cart.dispose();
      noticeHost?.remove();
      host.remove();
    };
  }
  let publicDispose = null;
  let publicGeneration = 0;
  let previewTimer;
  let editor = null;
  let stopped = false;
  const cartKey = `sepetkit:cart:v1:${merchantId}`;
  let publicCart = null;
  let publicCartMemory = null;
  const checkoutWindows = new Map();
  function readCartIds() {
    if (publicCart) return publicCart.getItems().map(item => item.productId);
    if (publicCartMemory) return publicCartMemory.items.map(item => item.productId);
    try { return parseStoredCart(localStorage.getItem(cartKey)).map(item => item.productId); } catch { return []; }
  }
  function launchCheckout(config, items) {
    if (config.mode !== "live" || !config.checkoutEnabled || !config.providerReady) throw new Error("checkout_unavailable");
    const fingerprint = JSON.stringify([config.live.siteRevision, config.publicationRevision, [...items].sort((a, b) => a.productId.localeCompare(b.productId))]);
    let idempotencyKey = crypto.randomUUID();
    try {
      const raw = localStorage.getItem(`${cartKey}:checkout`);
      const saved = raw && raw.length <= 12000 ? JSON.parse(raw) : null;
      if (saved && saved.fingerprint === fingerprint && uuid.test(saved.idempotencyKey)) idempotencyKey = saved.idempotencyKey;
      localStorage.setItem(`${cartKey}:checkout`, JSON.stringify({ fingerprint, idempotencyKey }));
    } catch {}
    const previous = checkoutWindows.get(idempotencyKey);
    if (previous && !previous.window.closed) { previous.window.focus(); return; }
    const payload = checkoutHandoff({ merchantId, installationToken: publicToken, siteRevision: config.live.siteRevision, publicationRevision: config.publicationRevision }, items, idempotencyKey, location.origin);
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const encoded = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const popup = window.open(`${dashboardOrigin}/checkout#${encoded}`, `sepetkit-checkout-${merchantId}-${idempotencyKey}`, "popup,width=540,height=780");
    if (!popup) throw new Error("popup_blocked");
    for (const [nonce, entry] of checkoutWindows) if (entry.window.closed) checkoutWindows.delete(nonce);
    checkoutWindows.set(idempotencyKey, { window: popup, items: clone(items), siteRevision: config.live.siteRevision, confirming: false });
  }
  window.addEventListener("message", async (event) => {
    const value = event.data;
    if (event.origin !== dashboardOrigin || !keys(value, ["type", "version", "action", "merchantId", "idempotencyKey", "orderPublicId", "orderAccessToken", "statusUrl"]) || value.type !== "sepet-checkout" || value.version !== 1 || value.action !== "paid" || value.merchantId !== merchantId || !text(value.orderPublicId, 120) || !text(value.orderAccessToken, 4096)) return;
    const entry = checkoutWindows.get(value.idempotencyKey);
    if (!entry || entry.confirming || event.source !== entry.window) return;
    const statusUrl = `${dashboardOrigin}/api/public/orders/${encodeURIComponent(value.orderPublicId)}/status`;
    if (value.statusUrl !== statusUrl && value.statusUrl !== new URL(statusUrl).pathname) return;
    entry.confirming = true;
    try {
      const response = await fetch(statusUrl, { headers: { Authorization: `Bearer ${value.orderAccessToken}` }, mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(15000) });
      const result = response.ok ? await response.json() : null;
      if (result?.status !== "paid" || result.orderPublicId !== value.orderPublicId) return;
      if (publicCart && currentPublicSiteRevision === entry.siteRevision) publicCart.confirmPaid(entry.items);
      else {
        const stored = parseStoredCart(localStorage.getItem(cartKey), entry.siteRevision);
        const purchased = new Map(entry.items.map(item => [item.productId, item.quantity]));
        const remaining = stored.map(item => ({ productId: item.productId, quantity: Math.max(0, item.quantity - (purchased.get(item.productId) || 0)) })).filter(item => item.quantity);
        localStorage.setItem(cartKey, JSON.stringify({ version: 1, siteRevision: entry.siteRevision, items: remaining }));
      }
      checkoutWindows.delete(value.idempotencyKey);
      try { localStorage.removeItem(`${cartKey}:checkout`); } catch {}
      entry.window.postMessage({ type: "sepet-checkout", version: 1, action: "cleared", merchantId, idempotencyKey: value.idempotencyKey }, dashboardOrigin);
    } catch {} finally { entry.confirming = false; }
  });
  let currentPublicSiteRevision = 0;
  let publicPathname = location.pathname;
  let publicRequest;
  const configCache = new Map();
  let installationSeen = false;
  async function fetchPublic() {
    const generation = ++publicGeneration;
    const started = performance.now();
    const startedAt = Date.now();
    try { await modulesReady; } catch { return; }
    publicRequest?.abort();
    publicRequest = new AbortController();
    const pathname = location.pathname;
    const liveRead = previewToken === null;
    if (!installationSeen) {
      installationSeen = true;
      void fetch(new URL("/api/embed/seen?scriptVersion=2", script.src), { method: "POST", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", headers: { "Content-Type": "text/plain" }, body: publicBody, keepalive: true }).catch(() => {});
    }
    const url = new URL("/api/embed/read", script.src);
    url.searchParams.set("pathname", pathname);
    url.searchParams.set("scriptVersion", "2");
    const cartIds = [...new Set(readCartIds().map(id => id.toLowerCase()))].sort();
    if (cartIds.length) url.searchParams.set("cartProducts", cartIds.join(","));
    let cacheKey;
    let cached;
    if (liveRead) {
      url.searchParams.set("merchantId", merchantId);
      url.searchParams.set("token", publicToken);
      cacheKey = JSON.stringify([dashboardOrigin, merchantId, publicToken, location.origin, pathname, cartIds]);
      cached = configCache.get(cacheKey);
    }
    let etag;
    const data = await fetch(url, {
      method: liveRead ? "GET" : "POST", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
      headers: liveRead ? (cached ? { "If-None-Match": cached.etag } : {}) : { "Content-Type": "text/plain" },
      ...(liveRead ? {} : { body: `${publicBody}:${previewToken}` }), signal: publicRequest.signal,
    }).then(async response => {
      etag = response.headers.get("ETag");
      if (liveRead && response.status === 304) return cached && etag === cached.etag ? cached.data : null;
      return response.ok ? await response.json() : null;
    }).catch(() => null);
    if (generation !== publicGeneration || editor || pathname !== location.pathname) return;
    publicDispose?.();
    publicDispose = null;
    clearTimeout(previewTimer);
    if (!object(data) || !appearanceValid(data.cartAppearance) || !["live", "preview"].includes(data.mode) || !text(data.name, 120) || !currencies.includes(data.currency) || !liveValid(data.live) || data.hostname !== location.hostname || data.scriptVersion !== 2 || typeof data.checkoutEnabled !== "boolean" || typeof data.providerReady !== "boolean" || !integer(data.publicationRevision, 0) || data.live.document.bindings.some(binding => binding.target.pathname !== pathname) || previewToken === "invalid" || (data.mode === "preview") !== !liveRead) {
      if (liveRead) configCache.delete(cacheKey);
      return;
    }
    if (liveRead && /^"[0-9a-f]{64}"$/.test(etag || "")) {
      configCache.delete(cacheKey);
      configCache.set(cacheKey, { etag, data });
      while (configCache.size > 8) configCache.delete(configCache.keys().next().value);
    }
    let deadline = Infinity;
    let deadlineAt = Infinity;
    if (data.mode === "preview") {
      if (!integer(data.previewTtlMs) || data.previewTtlMs > 1800000 || !integer(data.previewExpiresAt)) return;
      deadline = started + data.previewTtlMs;
      deadlineAt = Math.min(startedAt + data.previewTtlMs, data.previewExpiresAt);
    }
    function active() {
      if (pathname !== location.pathname) return false;
      if (performance.now() < deadline && Date.now() < deadlineAt) return true;
      publicDispose?.();
      publicDispose = null;
      return false;
    }
    if (!active()) return;
    currentPublicSiteRevision = data.live.siteRevision;
    publicDispose = mountDocument(data.live.document, data.cartAppearance.appearance, data.mode === "preview" ? "Önizleme · Süreli önizleme bağlantısı" : "", active, undefined, 2147483645, data.mode === "live" ? data : undefined);
    if (data.mode === "preview") previewTimer = setTimeout(active, Math.max(0, Math.min(deadline - performance.now(), deadlineAt - Date.now())));
  }
  const opener = window.opener;
  const documentNonce = crypto.randomUUID();
  let channelId = hint;
  const pending = new Map();
  let helloTimer;
  let connectionTimer;
  let healthTimer;
  let leaseAt = 0;
  let leaseMono = 0;
  let expiresAt = 0;
  let expiryMono = 0;
  function envelope(action, requestId) {
    return { type: "sepet-editor", version: 1, merchantId, action, channelId, documentNonce, requestId, pathname: location.pathname };
  }
  function sendHello() {
    if (!opener || stopped || editor) return;
    const message = { type: "sepet-editor", version: 1, merchantId, action: "hello", documentNonce, pathname: location.pathname };
    if (hint) message.channelId = hint;
    try { opener.postMessage(message, dashboardOrigin); } catch { stopEditor("Düzenleyici bağlantısı kurulamadı."); }
  }
  function openerClosed() {
    try { return !opener || opener.closed; } catch { return true; }
  }
  function authorized() {
    if (!editor || stopped) return false;
    if (openerClosed() || Date.now() >= expiresAt || performance.now() >= expiryMono || Date.now() >= leaseAt || performance.now() >= leaseMono) {
      stopEditor("Düzenleme oturumu sona erdi. Panelden siteyi yeniden açın.");
      return false;
    }
    return true;
  }
  function renew(deadline) {
    if (expiresAt && deadline !== expiresAt) return false;
    if (!integer(deadline) || deadline <= Date.now() || deadline - Date.now() > 900000) return false;
    if (!expiresAt) { expiresAt = deadline; expiryMono = performance.now() + deadline - Date.now(); }
    leaseAt = Date.now() + 30000;
    leaseMono = performance.now() + 30000;
    return true;
  }
  function request(action, extra = {}) {
    if (!authorized()) return Promise.reject(new Error("Oturum kapalı"));
    const requestId = crypto.randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(action === "publish" ? "Yayın onayı bekleme süresi doldu" : "Yanıt alınamadı; sunucu durumu yeniden okunmalı"));
    }, action === "publish" ? Math.max(1, expiresAt - Date.now()) : 20000);
    pending.set(requestId, { action, resolve, reject, timer });
    try { opener.postMessage({ ...envelope(action, requestId), pathname: location.pathname, ...extra }, dashboardOrigin); }
    catch { clearTimeout(timer); pending.delete(requestId); reject(new Error("Bağlantı kurulamadı")); }
    return promise;
  }
  function notice(message) {
    const { host, root } = shadowHost("position:fixed;left:12px;top:12px;z-index:2147483647;width:min(350px,calc(100vw - 24px))");
    const box = element("section", undefined, "box");
    box.append(element("p", message), button("Kapat", () => host.remove()));
    root.append(box);
  }
  function stopEditor(reason, notify = false, restorePublic = true) {
    if (stopped) return;
    if (notify && channelId && opener) {
      try { opener.postMessage(envelope("exit", crypto.randomUUID()), dashboardOrigin); } catch {}
    }
    stopped = true;
    clearInterval(helloTimer);
    clearTimeout(connectionTimer);
    clearInterval(healthTimer);
    window.removeEventListener("message", receive);
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error(reason || "Düzenleyici kapatıldı")); }
    pending.clear();
    editor?.dispose();
    editor = null;
    if (reason) notice(reason);
    if (restorePublic) void fetchPublic();
  }
  async function receive(event) {
    if (stopped || event.source !== opener || event.origin !== dashboardOrigin) return;
    try { await modulesReady; } catch { return; }
    if (stopped) return;
    const message = event.data;
    if (!object(message) || message.type !== "sepet-editor" || message.version !== 1 || message.merchantId !== merchantId || message.documentNonce !== documentNonce || !uuid.test(message.channelId)) return;
    const base = ["type", "version", "merchantId", "action", "channelId", "documentNonce"];
    if (message.action === "welcome") {
      if (editor || (channelId && message.channelId !== channelId) || !keys(message, [...base, "requestId", "data"]) || message.requestId !== documentNonce || !readValid(message.data) || !renew(message.data.expiresAt)) return;
      channelId = message.channelId;
      clearInterval(helloTimer);
      clearTimeout(connectionTimer);
      ++publicGeneration;
      publicDispose?.();
      publicDispose = null;
      clearTimeout(previewTimer);
      editor = mountEditor(message.data);
      healthTimer = setInterval(() => {
        if (!authorized()) return;
        if (!Array.from(pending.values()).some((entry) => entry.action === "check")) void request("check").catch(() => stopEditor("Panel bağlantısı kayboldu. Siteyi panelden yeniden açın."));
      }, 10000);
      return;
    }
    if (!editor || message.channelId !== channelId || !authorized()) return;
    if (message.action === "stop") {
      if (keys(message, [...base, "error"]) && text(message.error, 160)) stopEditor("Düzenleyici durduruldu: " + message.error);
      return;
    }
    if (message.action !== "result" || !keys(message, [...base, "requestId", "ok"], ["data", "error"]) || !uuid.test(message.requestId) || typeof message.ok !== "boolean") return;
    const entry = pending.get(message.requestId);
    if (!entry) return;
    if (message.ok) {
      if (Object.hasOwn(message, "error")) return;
      const page = message.data;
      const productsValid = keys(page, ["items", "nextCursor", "revision", "siteRevision"]) && Array.isArray(page.items) && page.items.length <= 100 && (page.nextCursor === null || text(page.nextCursor, 2048)) && integer(page.revision) && integer(page.siteRevision) && documentValid({ version: 1, storeName: "Catalog", currency: "TRY", products: page.items, bindings: [] });
      const valid = entry.action === "products" ? productsValid : entry.action === "check" ? keys(page, ["expiresAt"]) && integer(page.expiresAt) : readValid(page, entry.action === "publish");
      if (!valid || (entry.action !== "products" && !renew(page.expiresAt))) return;
    } else if (!text(message.error, 160) || (Object.hasOwn(message, "data") && !readValid(message.data) && !draftValid(message.data))) return;
    clearTimeout(entry.timer);
    pending.delete(message.requestId);
    if (message.ok) entry.resolve(message.data);
    else {
      const error = new Error(message.error);
      error.code = message.error;
      error.data = message.data;
      entry.reject(error);
      if (["unauthenticated", "editor_forbidden", "stale_site", "expired"].includes(message.error)) stopEditor("Düzenleme yetkisi sona erdi. Panelden yeniden açın.");
    }
  }
  function selectorFor(node) {
    function unique(selector) {
      if (selector.length > 512) return false;
      try { const matches = document.querySelectorAll(selector); return matches.length === 1 && matches[0] === node; } catch { return false; }
    }
    if (node.id) { const selector = "#" + CSS.escape(node.id); if (unique(selector)) return { selector, structural: false }; }
    for (const attribute of node.attributes) {
      if (!attribute.name.startsWith("data-") || attribute.name.startsWith("data-sepet") || !attribute.value || attribute.value.length > 120) continue;
      const selector = `[${CSS.escape(attribute.name)}="${CSS.escape(attribute.value)}"]`;
      if (unique(selector)) return { selector, structural: false };
    }
    const parts = [];
    for (let current = node; current && current !== document.body && parts.length < 10; current = current.parentElement) {
      const siblings = current.parentElement ? Array.from(current.parentElement.children).filter((sibling) => sibling.localName === current.localName) : [current];
      parts.unshift(`${CSS.escape(current.localName)}:nth-of-type(${siblings.indexOf(current) + 1})`);
      const selector = "body > " + parts.join(" > ");
      if (unique(selector)) return { selector, structural: true };
      if (current.id) {
        parts[0] = "#" + CSS.escape(current.id);
        const anchored = parts.join(" > ");
        if (unique(anchored)) return { selector: anchored, structural: true };
      }
    }
    throw new Error("Kalıcı ve tekil seçici üretilemedi. Hedefe benzersiz bir id ekleyin.");
  }
  function mountFloatingGroup(tray, buttons) {
    const highlight = element("span", undefined, "dock-highlight");
    highlight.setAttribute("aria-hidden", "true");
    tray.prepend(highlight);
    tray.setAttribute("role", "toolbar");
    tray.setAttribute("aria-orientation", "horizontal");
    const events = new AbortController();
    let hovered = null;
    let focused = null;
    let active = null;
    let visible = false;
    let pressed = false;
    function place() {
      const target = hovered && !hovered.disabled ? hovered : focused;
      active = target;
      if (!target || target.disabled) { highlight.style.opacity = "0"; visible = false; return; }
      const outer = tray.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      const scale = outer.width ? tray.offsetWidth / outer.width : 1;
      const dpr = window.devicePixelRatio || 1;
      const x = Math.round((box.left - outer.left) * scale * dpr) / dpr - tray.clientLeft;
      const y = Math.round((box.top - outer.top) * scale * dpr) / dpr - tray.clientTop;
      if (!visible) {
        highlight.style.transition = "none";
        highlight.style.transform = `translate(${x}px,${y}px) scale(.94)`;
        highlight.style.width = `${box.width * scale}px`;
        highlight.style.height = `${box.height * scale}px`;
        void highlight.offsetWidth;
        highlight.style.transition = "";
      }
      highlight.style.transform = `translate(${x}px,${y}px) scale(${pressed ? ".965" : "1"})`;
      highlight.style.width = `${box.width * scale}px`;
      highlight.style.height = `${box.height * scale}px`;
      highlight.style.opacity = "1";
      highlight.toggleAttribute("data-pressing", pressed);
      visible = true;
    }
    for (const [index, node] of buttons.entries()) {
      node.tabIndex = index === 0 ? 0 : -1;
      const label = element("span", node.textContent, "dock-label");
      node.replaceChildren(label);
      node.addEventListener("pointermove", event => { if (event.pointerType !== "touch") { hovered = node; place(); } }, { signal: events.signal });
      node.addEventListener("pointerdown", event => { if (node.disabled || event.button !== 0) return; hovered = node; pressed = true; place(); }, { signal: events.signal });
      node.addEventListener("focus", () => {
        buttons.forEach(button => { button.tabIndex = button === node ? 0 : -1; });
        focused = node.matches(":focus-visible") ? node : null;
        place();
      }, { signal: events.signal });
    }
    tray.addEventListener("pointerleave", () => { hovered = null; pressed = false; place(); }, { signal: events.signal });
    window.addEventListener("pointerup", event => { pressed = false; if (event.pointerType === "touch") hovered = null; place(); }, { signal: events.signal });
    tray.addEventListener("pointercancel", () => { hovered = null; pressed = false; place(); }, { signal: events.signal });
    tray.addEventListener("focusout", event => { if (!tray.contains(event.relatedTarget)) { focused = null; pressed = false; place(); } }, { signal: events.signal });
    tray.addEventListener("keydown", event => {
      const index = buttons.indexOf(tray.getRootNode().activeElement);
      if (index < 0) return;
      if (event.key === "Enter" || event.key === " ") { pressed = true; place(); return; }
      const enabled = buttons.filter(node => !node.disabled);
      if (!enabled.length) return;
      let target;
      if (event.key === "Home") target = enabled[0];
      else if (event.key === "End") target = enabled[enabled.length - 1];
      else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const current = enabled.indexOf(buttons[index]);
        target = enabled[(current + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length];
      } else return;
      event.preventDefault(); hovered = null; focused = target; target.focus(); place();
    }, { signal: events.signal });
    tray.addEventListener("keyup", event => { if (event.key === "Enter" || event.key === " ") { pressed = false; place(); } }, { signal: events.signal });
    const resize = new ResizeObserver(() => { if (active) place(); });
    resize.observe(tray); buttons.forEach(node => resize.observe(node));
    return () => { events.abort(); resize.disconnect(); };
  }
  function mountEditor(data) {
    let saved = clone(data.draft);
    let savedAppearance = clone(data.cartAppearance);
    let workingAppearance = clone(savedAppearance.appearance);
    let lastValidAppearance = clone(workingAppearance);
    let appearanceBlocked = false;
    let appearanceSaving = false;
    let reading = false;
    let activeTool = "none";
    let draftCart;
    let working = clone(saved.document);
    let conflict = false;
    let saving = null;
    let publishing = false;
    let disposed = false;
    let draftDispose;
    let cancelPick = null;
    const editorPath = location.pathname;
    let catalogItems = [];
    let nextCursor = null;
    let searching = false;
    let searchGeneration = 0;
    const { host, root } = shadowHost("position:fixed;left:50%;bottom:max(12px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:2147483647;width:min(440px,calc(100vw - 24px));pointer-events:none");
    root.append(element("style", `
      .editor{max-height:calc(100dvh - 112px - env(safe-area-inset-bottom) - env(safe-area-inset-top));overflow:auto;overscroll-behavior:contain;margin-bottom:10px;pointer-events:auto}
      .tools{border-top:2px solid var(--accent);padding-top:12px;margin-top:12px}.issues{max-height:100px;overflow:auto}.summary{color:var(--muted);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
      .dock{position:relative;isolation:isolate;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;padding:5px;margin-inline:auto;width:max-content;max-width:100%;border:1px solid color-mix(in oklab,var(--ink) 12%,transparent);border-radius:16px;background:var(--paper);color:var(--muted);box-shadow:0 2px 5px #0003,0 12px 40px #0004;pointer-events:auto;-webkit-tap-highlight-color:transparent}
      .dock button{flex:none;min-height:44px;padding:0 14px;border:0;border-radius:10px;background:transparent;color:var(--muted);font-size:13px;white-space:nowrap;transition:color .15s ease}
      .dock button:hover,.dock button:focus-visible,.dock button[aria-pressed=true]{color:var(--ink)}
      .dock button[aria-pressed=true]{background:color-mix(in oklab,var(--accent) 12%,transparent)}
      .dock button:active:not(:disabled){transform:none}.dock button:focus-visible{outline:none}
      .dock-label{position:relative;z-index:2;font-weight:500}
      .dock-highlight{position:absolute;z-index:1;left:0;top:0;border-radius:10px;background:color-mix(in oklab,var(--ink) 9%,transparent);pointer-events:none;opacity:0;transition:transform .28s cubic-bezier(.22,1,.36,1),width .28s cubic-bezier(.22,1,.36,1),height .28s cubic-bezier(.22,1,.36,1),opacity .15s ease,background-color .12s ease}
      .dock-highlight[data-pressing]{background:color-mix(in oklab,var(--ink) 15%,transparent)}
      .dock-separator{flex:none;width:1px;height:20px;margin-inline:2px;background:color-mix(in oklab,var(--ink) 12%,transparent)}
      .compact{padding:5px 8px;min-height:44px}.color-controls{display:flex;gap:8px}.color-controls input[type=color]{width:64px;flex:none}.panel-head{display:flex;justify-content:space-between;align-items:center;gap:8px}
      .workspace{--ink:#ededed;--strong:#ededed;--muted:#b5b5b5;--paper:#232323;--default:#333333;--field:#292929;--line:#414141;--control-line:#666666;--accent:#ededed;--primary:#ededed;--primary-ink:#232323;color-scheme:dark;position:fixed;inset:0;width:min(1440px,calc(100vw - 32px));height:min(920px,calc(100dvh - 32px));max-width:none;max-height:none;margin:auto;padding:0;border:1px solid var(--line);border-radius:20px;background:var(--paper);color:var(--ink);pointer-events:auto;overflow:hidden}
      .workspace::backdrop{background:#0009}.workspace[open]{display:flex;flex-direction:column}.workspace-head,.workspace-footer{flex:none;padding:16px 20px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:12px}.workspace-head h2{font-size:18px}.workspace-head .row{flex-wrap:nowrap}.workspace-footer{border-bottom:0;border-top:1px solid var(--line);align-items:flex-start}.workspace-footer .tools{border:0;padding:0;margin:0}.workspace button{font-size:13px;white-space:normal}.workspace button:focus-visible,.workspace input:focus-visible,.workspace select:focus-visible{outline:2px solid #ededed;outline-offset:2px}
      .workspace-grid{display:grid;grid-template-columns:240px minmax(0,1fr) 240px;flex:1;min-height:0;overflow:hidden}.appearance-rail{padding:20px;overflow:auto;overscroll-behavior:contain}.appearance-rail legend{float:none;width:100%;font-size:16px;font-weight:500;margin-bottom:8px}.appearance-rail h3{border-top:1px solid var(--line);padding-top:20px}.appearance-rail label{gap:6px}.appearance-rail input[type=checkbox]{width:24px;min-height:24px;accent-color:#ededed}.check-field{display:flex;align-items:center;min-height:44px;gap:10px}.color-field{margin:14px 0}.color-field>label{margin:0 0 6px}.color-field .color-controls{align-items:center}.color-field input[type=color]{padding:4px;width:44px}.color-field button{width:100%;margin-top:6px;min-height:44px}.range-label{display:flex;justify-content:space-between;gap:8px}.range-label output{color:var(--muted)}.workspace-preview{min-width:0;padding:24px;background:#191919;display:flex;flex-direction:column;align-items:center;gap:12px;overflow:auto}.cart-stage{position:relative;display:flex;align-items:center;width:100%;max-width:620px;min-height:360px;flex:1;scroll-margin-top:16px}.workspace[data-preview=mobile] .cart-stage{max-width:390px}.preview-note{width:100%;max-width:620px;margin:0}.preview-return{display:none}.workspace-validation{margin:0 0 4px}.workspace-state{min-width:0;flex:1}.workspace-state p{margin:0 0 4px}.workspace-view{width:auto}
      @media(max-width:1099px){.workspace-grid{grid-template-columns:1fr 1fr;overflow:auto;align-content:start}.workspace-preview{grid-column:1/-1;grid-row:1;overflow:visible;padding:20px}.cart-stage{flex:none;min-height:360px}.appearance-rail{overflow:visible}.workspace-footer{flex-wrap:wrap}.workspace-state{flex-basis:100%}.preview-return{display:block;width:100%;margin-bottom:16px}}
      @media(max-width:599px){.workspace{width:100%;height:100dvh;border-radius:0;border:0;overflow:auto;overscroll-behavior:contain}.workspace-head{padding:12px;flex-wrap:wrap}.workspace-head .row{gap:6px}.workspace-grid{grid-template-columns:1fr;flex:none;overflow:visible}.workspace-preview{padding:16px 12px}.appearance-rail{padding:20px 16px}.workspace-footer{padding:12px 12px max(12px,env(safe-area-inset-bottom))}.workspace-footer .tools{width:100%;display:grid;grid-template-columns:1fr 1fr}.workspace-footer .primary{grid-column:1/-1}.workspace-head h2{font-size:16px}}
      @media(max-width:480px){.box{padding:16px}.dock{padding:4px;gap:3px}.dock button{padding-inline:10px;font-size:12px}}
      @media(prefers-reduced-motion:reduce){.dock-highlight{transition:opacity .09s linear,background-color .09s linear}.dock button{transition:none}}
    `));
    root.append(element("style", "@media(max-width:960px){.editor{margin-bottom:112px;max-height:calc(100dvh - 224px - env(safe-area-inset-bottom) - env(safe-area-inset-top))}}"));
    const panel = element("section", undefined, "box editor");
    panel.setAttribute("aria-label", "SepetKit mağaza düzenleyicisi");
    const title = element("h2", "Mağaza düzenleyicisi");
    const status = element("p", "", "status");
    status.setAttribute("aria-live", "polite");
    const message = element("p", "", "error");
    message.setAttribute("aria-live", "polite");
    const body = element("fieldset");
    const searchInput = element("input");
    searchInput.maxLength = 120;
    const searchLabel = element("label", "Ürün ara");
    searchLabel.append(searchInput);
    const searchForm = element("form");
    const searchButton = element("button", "Ara");
    searchButton.type = "submit";
    const moreProducts = button("Sonraki ürünler", () => void searchProducts(true).catch(showError));
    moreProducts.hidden = true;
    searchForm.append(searchLabel, searchButton, moreProducts);
    const selectedProduct = element("select");
    const selectLabel = element("label", "Eşlenecek ürün");
    selectLabel.append(selectedProduct);
    const pickStatus = element("p", "", "notice small");
    pickStatus.hidden = true;
    const focused = button("Odaktaki öğeyi seç");
    focused.hidden = true;
    const pickCancel = button("Seçimi iptal et", () => cancelPick?.());
    pickCancel.hidden = true;
    const pickerToolbar = element("section", undefined, "box editor");
    pickerToolbar.setAttribute("aria-label", "Sayfa hedefi seçimi");
    pickerToolbar.hidden = true;
    pickerToolbar.append(pickStatus, focused, pickCancel);
    const bindings = element("div");
    const issues = element("p", "", "error small issues");
    const controls = element("div", undefined, "row tools");
    const save = button("Taslağı kaydet", () => void saveDraft().catch(showError));
    const publish = button("Değişiklikleri yayınla", () => void publishChanges().catch(showError));
    publish.className = "primary";
    const reload = button("Sunucu taslağını yeniden yükle", () => void reloadDraft().catch(showError));
    reload.hidden = true;
    controls.append(save, publish, reload);
    body.append(element("h3", "Sepete ekleme eşlemeleri"), element("p", "Ürünleri kontrol panelinden yönetin; burada yalnızca mevcut site butonlarını eşleyin.", "small"), searchForm, selectLabel, button("Mevcut butonu seç", () => pick()), bindings, issues);
    const mappingHead = element("div", undefined, "panel-head");
    mappingHead.append(title, button("Daralt", () => setTool("none")));
    panel.id = "sepet-mapping-panel";
    panel.append(element("p", "SEPETKIT / ÖZEL TASLAK", "summary"), mappingHead, element("p", "Eşlemeler sadece bu pencerede görünür. Yayın için kontrol panelindeki açık onay gerekir.", "small"), status, message, body, controls, element("p", "Eşlemeler tam sayfa yoluna bağlıdır; sorgu ve hash ayrılmaz. iframe, gölge DOM ve iç içe etkileşimli hedefler desteklenmez.", "small"));
    const appearancePanel = element("dialog", undefined, "workspace");
    appearancePanel.id = "sepet-appearance-panel";
    appearancePanel.setAttribute("aria-labelledby", "sepet-workspace-title");
    const appearanceHead = element("header", undefined, "workspace-head");
    const appearanceTitle = element("h2", "Sepeti düzenle"); appearanceTitle.id = "sepet-workspace-title";
    function choices(options) { const input = element("select"); for (const [value, label] of options) { const option = element("option", label); option.value = value; input.append(option); } return input; }
    const previewMode = choices([["desktop", "Masaüstü"], ["mobile", "Mobil"]]); previewMode.className = "workspace-view"; previewMode.setAttribute("aria-label", "Önizleme boyutu");
    previewMode.addEventListener("change", () => { appearancePanel.dataset.preview = previewMode.value; });
    const headActions = element("div", undefined, "row"); headActions.append(previewMode, button("Kapat", () => setTool("none")));
    appearanceHead.append(appearanceTitle, headActions);
    const appearanceGrid = element("div", undefined, "workspace-grid");
    const appearanceBody = element("fieldset", undefined, "appearance-rail");
    appearanceBody.append(element("legend", "Görünüm"));
    const contentBody = element("fieldset", undefined, "appearance-rail");
    contentBody.append(element("legend", "İçerik ve düğme"));
    const previewArea = element("section", undefined, "workspace-preview"); previewArea.setAttribute("aria-label", "Gerçek sepet önizlemesi");
    const cartStage = element("div", undefined, "cart-stage"); cartStage.id = "sepet-cart-preview"; cartStage.tabIndex = -1;
    const previewInstruction = element("p", "Bu gerçek taslak sepettir. Boşsa çalışma alanını kapatıp sitedeki eşlenmiş ürün butonlarından ürün ekleyin. Örnek ürün eklenmez.", "small preview-note");
    const widthInstruction = element("p", "Tercih edilen genişlik kullanılabilir alana sığdırılır. Mobil görünüm yalnızca bu önizlemeyi daraltır.", "small preview-note");
    previewArea.append(cartStage, previewInstruction, widthInstruction);
    for (const rail of [appearanceBody, contentBody]) rail.append(button("Önizlemeye dön", () => { previewArea.scrollIntoView({ block: "start" }); cartStage.focus({ preventScroll: true }); }));
    for (const rail of [appearanceBody, contentBody]) rail.lastChild.className = "preview-return";
    const appearanceInputs = new Map();
    const colorInputs = new Map();
    const rangeOutputs = new Map();
    function appearanceField(rail, label, input, key, type = "text") {
      const field = element("label", label); field.append(input); rail.append(field);
      input.id = `sepet-appearance-${key}`; field.htmlFor = input.id;
      if (type === "boolean") field.className = "check-field";
      input.setAttribute("aria-describedby", "sepet-appearance-validation");
      appearanceInputs.set(key, { input, type });
      input.addEventListener("input", () => {
        if (disposed || mutationBusy() || !authorized()) return;
        workingAppearance[key] = type === "boolean" ? input.checked : type === "number" ? Number(input.value) : type === "nullable" && !input.value.trim() ? null : input.value;
        appearanceMessage.textContent = ""; updateAppearance();
      });
      return field;
    }
    function selectField(rail, label, key, options, type) { return appearanceField(rail, label, choices(options), key, type); }
    function textField(rail, label, key, max, nullable = false) { const input = element("input"); input.maxLength = max * 2; return appearanceField(rail, label, input, key, nullable ? "nullable" : "text"); }
    function rangeField(label, key, min, max, unit) {
      const input = element("input"); input.type = "range"; input.min = String(min); input.max = String(max); input.step = "1";
      const field = appearanceField(appearanceBody, "", input, key, "number");
      const caption = element("span", undefined, "range-label"); const output = element("output");
      caption.append(element("span", label), output); field.prepend(caption); rangeOutputs.set(key, { output, unit });
    }
    function colorField(label, key, nullable) {
      const field = element("div", undefined, "color-field"); const input = element("input"); input.maxLength = 7; input.spellcheck = false; input.placeholder = nullable ? "Tema rengi" : "#0485f7";
      const picker = element("input"); picker.type = "color"; picker.setAttribute("aria-label", `${label} seç`);
      const controls = element("div", undefined, "color-controls"); controls.append(picker);
      appearanceField(field, `${label} · HEX`, input, key, nullable ? "nullable" : "text"); field.append(controls); controls.append(input);
      picker.addEventListener("input", () => { if (disposed || mutationBusy() || !authorized()) return; workingAppearance[key] = picker.value; input.value = picker.value; appearanceMessage.textContent = ""; updateAppearance(); });
      if (nullable) { const resetColor = button("Tema rengine dön", () => { if (disposed || mutationBusy() || !authorized()) return; workingAppearance[key] = null; input.value = ""; appearanceMessage.textContent = ""; updateAppearance(); }); resetColor.setAttribute("aria-label", `${label} rengini temaya sıfırla`); field.append(resetColor); }
      appearanceBody.append(field); colorInputs.set(key, picker);
    }
    selectField(appearanceBody, "Tema", "theme", [["dark", "Koyu"], ["light", "Açık"]]);
    appearanceBody.append(element("h3", "Renkler"));
    colorField("Vurgu", "accent", false); colorField("Yüzey", "surfaceColor", true); colorField("Ana metin", "textColor", true); colorField("İkincil metin", "mutedColor", true); colorField("Dekoratif kenarlık", "borderColor", true);
    appearanceBody.append(element("h3", "Yazı ve yerleşim"));
    rangeField("Yazı boyutu", "fontSize", 14, 18, "px");
    selectField(appearanceBody, "Yazı ağırlığı", "fontWeight", [["400", "Normal"], ["500", "Orta"]], "number");
    rangeField("Tercih edilen sepet genişliği", "width", 320, 560, "px");
    selectField(appearanceBody, "Yoğunluk", "density", [["compact", "Sıkı"], ["comfortable", "Rahat"], ["spacious", "Geniş"]]);
    rangeField("Köşe yuvarlaklığı", "radius", 0, 24, "px");
    selectField(appearanceBody, "Gölge", "shadow", [["none", "Yok"], ["soft", "Hafif"], ["raised", "Belirgin"]]);
    textField(contentBody, "Sepet başlığı · en çok 120 karakter, boşsa mağaza adı", "cartTitle", 120, true);
    textField(contentBody, "Ödeme düğmesi metni · 1–40 karakter", "checkoutLabel", 40);
    textField(contentBody, "Boş sepet mesajı · 1–120 karakter", "emptyMessage", 120);
    function checkField(label, key) { const input = element("input"); input.type = "checkbox"; appearanceField(contentBody, label, input, key, "boolean"); }
    checkField("Ürün görsellerini göster", "showImages");
    contentBody.append(element("p", "Yalnızca ürünün mevcut görseli kullanılır. Eksik veya yüklenemeyen görseller gösterilmez.", "small"), element("h3", "Sepeti açan düğme"));
    textField(contentBody, "Sepet düğmesi metni · 1–40 karakter", "launcherLabel", 40);
    selectField(contentBody, "Ekrandaki konum", "position", [["bottom-right", "Sağ alt"], ["bottom-left", "Sol alt"]]);
    selectField(contentBody, "Düğme boyutu", "launcherSize", [["compact", "Küçük"], ["regular", "Normal"], ["large", "Büyük"]]);
    selectField(contentBody, "Düğme stili", "launcherStyle", [["filled", "Dolgulu"], ["outline", "Çerçeveli"]]);
    checkField("Düğmede ürün adedini göster", "showLauncherCount");
    const validation = element("p", "", "error small workspace-validation"); validation.id = "sepet-appearance-validation"; validation.setAttribute("role", "alert");
    const contrastMessage = element("p", "", "small"); contrastMessage.setAttribute("aria-live", "polite"); appearanceBody.append(contrastMessage);
    const appearanceStatus = element("p", "", "status"); appearanceStatus.setAttribute("aria-live", "polite");
    const appearanceMessage = element("p", "", "error"); appearanceMessage.setAttribute("aria-live", "polite");
    const appearanceSave = button("Görünümü kaydet", () => void saveAppearance()); appearanceSave.className = "primary";
    const resetAppearance = button("Varsayılana sıfırla", () => { if (!authorized() || mutationBusy() || location.pathname !== editorPath) return; workingAppearance = clone(defaultCartAppearance); syncAppearanceInputs(); updateAppearance(); });
    const appearanceReload = button("Kaydedilmiş görünümü yeniden yükle", () => void reloadAppearance());
    const appearanceControls = element("div", undefined, "row tools"); appearanceControls.append(resetAppearance, appearanceReload, appearanceSave);
    const appearanceState = element("div", undefined, "workspace-state"); appearanceState.append(validation, appearanceStatus, appearanceMessage, element("p", "Görünüm kaydı ürünleri ve buton eşlemelerini yayınlamaz.", "small"));
    const appearanceFooter = element("footer", undefined, "workspace-footer"); appearanceFooter.append(appearanceState, appearanceControls);
    appearanceGrid.append(appearanceBody, previewArea, contentBody);
    appearancePanel.append(appearanceHead, appearanceGrid, appearanceFooter);
    appearancePanel.addEventListener("cancel", event => { event.preventDefault(); setTool("none"); });
    appearancePanel.addEventListener("close", () => { if (!disposed && !appearancePanel.open && activeTool === "appearance") setTool("none"); });
    const dock = element("div", undefined, "dock"); dock.setAttribute("aria-label", "Mağaza düzenleme araçları");
    const mappingTool = button("Butonları eşle", () => setTool(activeTool === "mapping" ? "none" : "mapping"));
    const appearanceTool = button("Sepeti düzenle", () => setTool(activeTool === "appearance" ? "none" : "appearance"));
    mappingTool.setAttribute("aria-controls", panel.id); appearanceTool.setAttribute("aria-controls", appearancePanel.id);
    const separator = element("span", undefined, "dock-separator"); separator.setAttribute("role", "separator"); separator.setAttribute("aria-orientation", "vertical");
    const exitTool = button("Çık", exitEditor);
    dock.append(mappingTool, appearanceTool, separator, exitTool);
    const disposeDock = mountFloatingGroup(dock, [mappingTool, appearanceTool, exitTool]);
    root.append(panel, appearancePanel, pickerToolbar, dock);
    function setTool(tool, restoreFocus = true) {
      if (disposed) return;
      const previousTool = activeTool;
      cancelPick?.(); activeTool = tool;
      panel.hidden = tool !== "mapping";
      if (tool === "appearance") {
        if (!appearancePanel.open) appearancePanel.showModal();
        draftCart?.setPresentation({ kind: "workspace", stage: cartStage });
      } else {
        draftCart?.setPresentation({ kind: "dock" });
        if (appearancePanel.open) appearancePanel.close();
      }
      mappingTool.setAttribute("aria-expanded", String(tool === "mapping")); appearanceTool.setAttribute("aria-expanded", String(tool === "appearance"));
      mappingTool.setAttribute("aria-pressed", String(tool === "mapping")); appearanceTool.setAttribute("aria-pressed", String(tool === "appearance"));
      if (restoreFocus) {
        if (tool === "none") (previousTool === "appearance" ? appearanceTool : mappingTool).focus();
        else (tool === "mapping" ? panel : appearancePanel).querySelector("button,input,select")?.focus();
      }
    }
    root.addEventListener("keydown", event => { if (event.key === "Escape" && !cancelPick && activeTool !== "none") { event.preventDefault(); event.stopPropagation(); setTool("none"); } });
    function mutationBusy() { return publishing || !!saving || appearanceSaving || reading; }
    function parsedAppearance() { try { return parseCartAppearance(workingAppearance); } catch { return null; } }
    function appearanceDirty() { const parsed = parsedAppearance(); return !parsed || canonicalCartAppearance(parsed) !== canonicalCartAppearance(savedAppearance.appearance); }
    function exitEditor() { if (!authorized() || (localDevelopment && mutationBusy())) return; if (!localDevelopment && (canonical(working) !== canonical(saved.document) || appearanceDirty() || mutationBusy()) && !window.confirm("Kaydedilmemiş veya sonucu beklenen değişiklikler var. Düzenleyiciden çıkılsın mı?")) return; stopEditor("", true); }
    function beforeUnload(event) { if (!disposed && (mutationBusy() || (!localDevelopment && (canonical(working) !== canonical(saved.document) || appearanceDirty())))) { event.preventDefault(); event.returnValue = ""; } }
    window.addEventListener("beforeunload", beforeUnload);
    function syncAppearanceInputs() {
      for (const [key, { input, type }] of appearanceInputs) {
        if (type === "boolean") input.checked = workingAppearance[key];
        else input.value = workingAppearance[key] === null ? "" : String(workingAppearance[key]);
      }
    }
    function updateAppearance() {
      let parsed;
      let error;
      try { parsed = parseCartAppearance(workingAppearance); } catch (caught) { error = caught; }
      if (parsed) { lastValidAppearance = parsed; draftCart?.setAppearance(parsed); }
      const themePalette = cartAppearanceStyle({ ...defaultCartAppearance, theme: workingAppearance.theme }).variables;
      const effectiveColors = { surfaceColor: themePalette["--sepet-surface"], textColor: themePalette["--sepet-foreground"], mutedColor: themePalette["--sepet-muted"], borderColor: themePalette["--sepet-border"] };
      for (const [key, picker] of colorInputs) picker.value = /^#[0-9a-f]{6}$/i.test(workingAppearance[key]) ? workingAppearance[key] : key === "accent" ? lastValidAppearance.accent : effectiveColors[key];
      for (const [key, { output, unit }] of rangeOutputs) output.textContent = `${workingAppearance[key]} ${unit}`;
      validation.textContent = parsed ? "" : error?.message === "invalid_contrast" ? "Metin ve yüzey renklerinin etkin kontrastı 4,5:1 altında. Ana metin, ikincil metin veya yüzey rengini değiştirin ya da Tema rengine dön ile sıfırlayın. Önizleme son geçerli görünümü gösteriyor." : "Altı basamaklı HEX renk ve belirtilen uzunlukta tek satırlı metin girin. Önizleme son geçerli görünümü gösteriyor.";
      for (const [key, { input, type }] of appearanceInputs) {
        let invalid = !input.checkValidity();
        if (colorInputs.has(key)) invalid = !(type === "nullable" && workingAppearance[key] === null) && !/^#[0-9a-f]{6}$/i.test(workingAppearance[key]);
        if (["cartTitle", "checkoutLabel", "emptyMessage", "launcherLabel"].includes(key)) {
          const value = workingAppearance[key]; const max = key === "cartTitle" || key === "emptyMessage" ? 120 : 40;
          invalid = value !== null && (typeof value !== "string" || !value.trim() || [...value.trim()].length > max || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value));
        }
        if (error?.message === "invalid_contrast" && ["surfaceColor", "textColor", "mutedColor"].includes(key)) invalid = true;
        input.setAttribute("aria-invalid", String(invalid));
      }
      contrastMessage.textContent = `Etkin yüzey ${workingAppearance.surfaceColor || effectiveColors.surfaceColor}, ana metin ${workingAppearance.textColor || effectiveColors.textColor}, ikincil metin ${workingAppearance.mutedColor || effectiveColors.mutedColor}. ${error?.message === "invalid_contrast" ? "Kontrast yetersiz." : parsed ? "Her iki metin kontrastı en az 4,5:1." : "Kontrast için önce geçerli renk girin."} Özel renkler tema değişiminde korunur.`;
      renderState();
    }
    function syncCleanAppearance(snapshot) { if (appearanceDirty() || appearanceBlocked) return; savedAppearance = clone(snapshot); workingAppearance = clone(snapshot.appearance); syncAppearanceInputs(); updateAppearance(); }
    const errorMessages = {
      publication_cancelled: "Yayınlama iptal edildi. Kaydedilmiş taslağınız korunur.",
      installation_not_verified: "Yayınlamadan önce kontrol panelinde Bağlantıyı test et düğmesiyle site kurulumunu doğrulayın.",
      publication_pending: "Bu sürüm için kontrol panelinde yayın onayı bekleniyor.",
    };
    function showError(error) {
      if (disposed) return;
      message.textContent = errorMessages[error.code] || error.message;
      renderState();
    }
    function renderState() {
      if (disposed) return;
      const dirty = canonical(working) !== canonical(saved.document);
      status.textContent = conflict ? "Çakışma · Yerel değişiklikler korundu" : publishing ? "Yayın onayı için kontrol paneline geçin" : saving ? "Taslak kaydediliyor…" : dirty ? "Kaydedilmemiş yerel değişiklikler" : `Taslak kaydedildi · Revizyon ${saved.revision}`;
      body.disabled = publishing || appearanceSaving || reading || location.pathname !== editorPath;
      searchButton.disabled = searching;
      moreProducts.disabled = searching;
      save.disabled = mutationBusy() || conflict;
      publish.disabled = mutationBusy() || conflict;
      reload.hidden = !conflict;
      reload.disabled = mutationBusy();
      appearanceBody.disabled = contentBody.disabled = mutationBusy() || location.pathname !== editorPath;
      previewMode.disabled = mutationBusy();
      appearanceSave.disabled = mutationBusy() || appearanceBlocked || !parsedAppearance() || !appearanceDirty() || location.pathname !== editorPath;
      appearanceSave.setAttribute("aria-busy", String(appearanceSaving));
      resetAppearance.disabled = mutationBusy() || location.pathname !== editorPath;
      appearanceReload.disabled = mutationBusy() || location.pathname !== editorPath;
      appearanceReload.textContent = appearanceDirty() || appearanceBlocked ? "Değişikliklerden vazgeç ve yeniden yükle" : "Kaydedilmiş görünümü yeniden yükle";
      appearanceStatus.textContent = appearanceBlocked ? "Kaydetme engellendi · Girdileriniz korundu" : appearanceSaving ? "Görünüm kaydediliyor…" : reading ? "Sunucu okunuyor…" : appearanceDirty() ? "Kaydedilmemiş görünüm değişiklikleri" : `Görünüm kaydedildi · Revizyon ${savedAppearance.revision}`;
    }
    function preview() {
      draftDispose?.();
      draftDispose = mountDocument(working, lastValidAppearance, "", () => !disposed && authorized(), (items) => { issues.textContent = items.length ? "Hedef uyarıları: " + items.join(" · ") : ""; }, 2147483646, undefined, (cart, cartHost) => {
        draftCart = cart;
        cartHost.style.setProperty("--sepet-editor-dock-offset", "88px");
        if (activeTool === "appearance") cart.setPresentation({ kind: "workspace", stage: cartStage });
      });
    }
    function renderLists() {
      const pickerProducts = new Map([...working.products, ...catalogItems].map(product => [product.id, product]));
      const previous = selectedProduct.value;
      selectedProduct.replaceChildren();
      for (const product of pickerProducts.values()) {
        const option = element("option", product.name); option.value = product.id; selectedProduct.append(option);
      }
      if (pickerProducts.has(previous)) selectedProduct.value = previous;
      bindings.replaceChildren();
      for (const binding of working.bindings) {
        const target = binding.target;
        const product = working.products.find((item) => item.id === binding.productId);
        const row = element("div", undefined, "entry");
        row.append(element("strong", product.name), element("p", `Mevcut buton/link · ${target.pathname} · ${target.selector}`, "small"), button("Eşlemeyi kaldır", () => change(() => { working.bindings = working.bindings.filter((item) => item.id !== binding.id); })));
        bindings.append(row);
      }
    }
    function change(action) {
      if (disposed || publishing || appearanceSaving || reading || !authorized()) return;
      try {
        action();
        const referenced = new Set(working.bindings.map(binding => binding.productId));
        working.products = working.products.filter(product => referenced.has(product.id));
        message.textContent = ""; renderLists(); preview(); renderState();
      } catch (error) { showError(error); }
    }
    searchForm.addEventListener("submit", event => { event.preventDefault(); void searchProducts(false).catch(showError); });
    async function searchProducts(more) {
      if (searching || disposed || !authorized()) return;
      searching = true;
      const generation = ++searchGeneration;
      renderState();
      try {
        const page = await request("products", { q: searchInput.value.trim(), limit: 50, ...(more && nextCursor ? { cursor: nextCursor } : {}) });
        if (disposed || generation !== searchGeneration) return;
        if (page.siteRevision !== saved.siteRevision) throw new Error("Site adresi değişti.");
        if (page.revision !== saved.revision) { conflict = true; throw new Error("Ürün kataloğu değişti. Sunucu taslağını yeniden yükleyin."); }
        catalogItems = page.items;
        nextCursor = page.nextCursor;
        moreProducts.hidden = !nextCursor;
        renderLists();
      } finally { searching = false; renderState(); }
    }
    function pick() {
      if (publishing || appearanceSaving || reading || !authorized() || location.pathname !== editorPath) return;
      cancelPick?.();
      if (!selectedProduct.value) { showError(new Error("Kontrol panelinde ürün oluşturun, sonra burada arayıp seçin.")); return; }
      const productId = selectedProduct.value;
      const product = [...working.products, ...catalogItems].find(item => item.id === productId);
      if (!product) return;
      const abort = new AbortController();
      let candidate = document.activeElement;
      const highlight = element("div");
      owned.add(highlight);
      highlight.style.cssText = "position:fixed;pointer-events:none;border:3px solid #0485f7;border-radius:12px;background:#0485f71f;z-index:2147483645";
      document.body.append(highlight);
      function cleanup() {
        abort.abort(); highlight.remove(); focused.hidden = true; pickCancel.hidden = true; pickStatus.hidden = true; pickerToolbar.hidden = true; panel.hidden = activeTool !== "mapping"; cancelPick = null;
      }
      cancelPick = cleanup;
      pickStatus.hidden = false;
      focused.hidden = false;
      pickCancel.hidden = false;
      panel.hidden = true;
      pickerToolbar.hidden = false;
      pickStatus.textContent = "Sayfadaki hedefe tıklayın veya Tab ile odaklanıp Enter / Odaktaki öğeyi seç kullanın. Escape iptal eder.";
      function choose(node) {
        if (!authorized() || publishing || appearanceSaving || reading || location.pathname !== editorPath) { cleanup(); return; }
        try {
          if (!eligible(node)) throw new Error("Bu hedef desteklenmiyor. Mevcut ve etkin bir buton veya link seçin.");
          const selection = selectorFor(node);
          const target = { pathname: location.pathname, selector: selection.selector };
          const binding = { kind: "existing", id: crypto.randomUUID(), productId, target };
          const next = { ...working, products: working.products.some(item => item.id === productId) ? working.products : [...working.products, clone(product)], bindings: [...working.bindings, binding] };
          if (!documentValid(next)) throw new Error("Bu eşleme zaten mevcut veya belge sınırına ulaşıldı.");
          const issue = bindingTargets(next).find((item) => item.binding.id === binding.id)?.issue;
          if (issue) throw new Error(issue);
          cleanup();
          change(() => { working = next; });
          if (selection.structural) message.textContent = "Yapısal seçici kullanıldı. Sayfanın DOM yapısı değişirse eşleme çalışmayabilir; benzersiz id tercih edin.";
        } catch (error) { showError(error); }
      }
      focused.onclick = () => choose(candidate);
      document.addEventListener("pointerover", (event) => {
        const raw = event.composedPath()[0];
        if (!(raw instanceof HTMLElement) || isOwned(event.target) || raw.getRootNode() !== document) return;
        const node = raw.closest("button,a[href],input[type=button],input[type=submit]");
        if (!eligible(node)) return;
        const rect = node.getBoundingClientRect();
        highlight.style.left = rect.left + "px"; highlight.style.top = rect.top + "px"; highlight.style.width = rect.width + "px"; highlight.style.height = rect.height + "px";
      }, { capture: true, signal: abort.signal });
      document.addEventListener("focusin", (event) => { if (!isOwned(event.target)) candidate = event.composedPath()[0]; }, { capture: true, signal: abort.signal });
      document.addEventListener("click", (event) => {
        if (isOwned(event.target)) return;
        event.preventDefault(); event.stopImmediatePropagation();
        const raw = event.composedPath()[0];
        const node = raw instanceof HTMLElement && raw.getRootNode() === document ? raw.closest("button,a[href],input[type=button],input[type=submit]") : null;
        choose(node);
      }, { capture: true, signal: abort.signal });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); cleanup(); }
        else if (event.key === "Enter" && !isOwned(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); choose(event.composedPath()[0]); }
      }, { capture: true, signal: abort.signal });
    }
    async function readCurrent() {
      const current = await request("read", { pathname: editorPath });
      if (current.draft.siteRevision !== saved.siteRevision) { stopEditor("Site adresi değişti. Siteyi panelden yeniden açın."); throw new Error("stale_site"); }
      return current;
    }
    async function drainSaves() {
      while (!disposed && canonical(working) !== canonical(saved.document)) {
        if (conflict) throw new Error("Çakışmayı çözmek için sunucu taslağını yeniden yükleyin.");
        const snapshot = clone(working);
        const snapshotText = canonical(snapshot);
        const expectedDraftRevision = saved.revision;
        let response;
        try { response = await request("save", { bindings: snapshot.bindings, pathname: editorPath, expectedDraftRevision }); }
        catch (error) {
          if (disposed) throw error;
          if (error.code === "stale_draft") { conflict = true; throw new Error("Başka bir düzenleyici taslağı değiştirdi. Yerel çalışmanız korundu; sunucu taslağını yeniden yükleyerek açıkça vazgeçebilirsiniz."); }
          if (error.code) throw error;
          const current = await readCurrent();
          if (canonical(current.draft.document) !== snapshotText) { conflict = true; throw new Error("Kaydın sonucu belirsiz ve sunucu taslağı farklı. Yerel çalışmanız korundu."); }
          response = current;
        }
        if (disposed) throw new Error("Düzenleyici kapalı");
        if (response.draft.siteRevision !== saved.siteRevision) { stopEditor("Site değişti. Düzenleyiciyi yeniden açın."); throw new Error("stale_site"); }
        saved = clone(response.draft);
        syncCleanAppearance(response.cartAppearance);
        renderState();
      }
    }
    function saveDraft() {
      if (saving) return saving;
      if (!authorized() || conflict || appearanceSaving || reading) return Promise.reject(new Error("Kaydetmeden önce oturumu, devam eden işlemi veya çakışmayı çözün."));
      message.textContent = "";
      saving = drainSaves().finally(() => { saving = null; renderState(); });
      renderState();
      return saving;
    }
    async function publishChanges() {
      if (mutationBusy() || conflict || !authorized()) return;
      cancelPick?.();
      publishing = true;
      message.textContent = "Son yerel değişiklikler kaydediliyor; ardından kontrol panelinde bu revizyonu onaylayın.";
      renderState();
      try {
        await saveDraft();
        const expectedDraftRevision = saved.revision;
        const result = await request("publish", { expectedDraftRevision });
        if (disposed) return;
        syncCleanAppearance(result.cartAppearance);
        message.textContent = `Canlı sürüm yayınlandı · Revizyon ${result.live.revision}. Ziyaretçiler sonraki yüklemede görür.`;
      } catch (error) {
        if (error.code === "stale_draft") conflict = true;
        throw error;
      } finally { publishing = false; renderState(); }
    }
    async function reloadDraft() {
      if (!authorized() || mutationBusy()) return;
      if (!localDevelopment && canonical(working) !== canonical(saved.document) && !window.confirm("Kaydedilmemiş buton eşlemeleri silinecek. Sunucu taslağı yeniden yüklensin mi?")) return;
      reading = true; renderState();
      try {
        const current = await readCurrent();
        if (disposed) return;
        saved = clone(current.draft); working = clone(saved.document); conflict = false; catalogItems = []; nextCursor = null; message.textContent = "Sunucu taslağı yüklendi."; renderLists(); preview();
      } finally { reading = false; renderState(); }
    }
    async function saveAppearance() {
      const submitted = parsedAppearance();
      if (!submitted || !appearanceDirty() || appearanceBlocked || mutationBusy() || !authorized() || location.pathname !== editorPath) return;
      cancelPick?.(); appearanceSaving = true; appearanceMessage.textContent = ""; renderState();
      try {
        const current = await request("appearance-save", { pathname: editorPath, expectedRevision: savedAppearance.revision, appearance: submitted });
        if (disposed) return;
        if (current.draft.siteRevision !== saved.siteRevision) { stopEditor("Site değişti. Düzenleyiciyi yeniden açın."); return; }
        if (canonicalCartAppearance(current.cartAppearance.appearance) !== canonicalCartAppearance(submitted) || current.cartAppearance.revision <= savedAppearance.revision) throw new Error("invalid_response");
        savedAppearance = clone(current.cartAppearance); workingAppearance = clone(savedAppearance.appearance); syncAppearanceInputs(); updateAppearance();
        appearanceMessage.textContent = "Görünüm kaydedildi. Ziyaretçiler sonraki sayfa yüklemesinde görür. Eşlemeler yayınlanmadı.";
      } catch (error) {
        if (disposed) return;
        appearanceBlocked = true;
        appearanceMessage.textContent = error.code === "stale_appearance" ? "Görünüm başka bir oturumda değişti. Girdileriniz korundu. Yeniden kaydetmeden önce sunucu görünümünü açıkça yükleyin." : error.code === "publication_pending" ? "Kontrol panelinde yayın onayı bekleniyor. Girdileriniz korundu. Onay tamamlandıktan sonra sunucu görünümünü yükleyin." : "Kaydın sonucu doğrulanamadı. Girdileriniz korundu. Yeniden kaydetmeden önce kaydedilmiş görünümü yükleyin.";
      } finally { appearanceSaving = false; renderState(); }
    }
    async function reloadAppearance() {
      if (!authorized() || mutationBusy() || location.pathname !== editorPath) return;
      if (!localDevelopment && !window.confirm("Kaydedilmiş sepet görünümü yüklensin mi? Yerel görünüm değişikliklerinden vazgeçilir; buton eşlemeleri değişmez.")) return;
      reading = true; appearanceMessage.textContent = ""; renderState();
      try {
        const current = await readCurrent();
        if (disposed) return;
        savedAppearance = clone(current.cartAppearance); workingAppearance = clone(savedAppearance.appearance); appearanceBlocked = false; syncAppearanceInputs(); updateAppearance(); appearanceMessage.textContent = "Kaydedilmiş görünüm yüklendi.";
      } catch { if (!disposed) appearanceMessage.textContent = "Görünüm alınamadı. Girdileriniz korundu; yeniden yüklemeyi deneyin."; }
      finally { reading = false; renderState(); }
    }
    syncAppearanceInputs(); updateAppearance();
    panel.hidden = true;
    mappingTool.setAttribute("aria-expanded", "false"); appearanceTool.setAttribute("aria-expanded", "false");
    mappingTool.setAttribute("aria-pressed", "false"); appearanceTool.setAttribute("aria-pressed", "false");
    renderLists();
    queueMicrotask(() => { if (!disposed) preview(); });
    renderState();
    return {
      pathChanged() { cancelPick?.(); message.textContent = location.pathname === editorPath ? "" : "Sayfa yolu değişti. Yerel eşlemeler korundu; kaydedin ve yeni sayfayı panelden açın."; renderState(); },
      dispose() { disposed = true; cancelPick?.(); disposeDock(); window.removeEventListener("beforeunload", beforeUnload); draftDispose?.(); draftCart = null; if (appearancePanel.open) appearancePanel.close(); host.remove(); }
    };
  }
  window.addEventListener("message", receive);
  window.addEventListener("pageshow", event => {
    if (event.persisted) { publicPathname = location.pathname; clearInterval(publicPathTimer); publicPathTimer = setInterval(pathChanged, 500); if (!editor) void fetchPublic(); }
    if (editor && authorized()) void request("check").catch(() => stopEditor("Düzenleyici bağlantısı yenilenemedi."));
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (editor && authorized()) void request("check").catch(() => stopEditor("Düzenleyici bağlantısı yenilenemedi."));
    else if (!editor) void fetchPublic();
  });
  window.addEventListener("pagehide", () => { if (!stopped) stopEditor("", true, false); });
  void fetchPublic();
  const pathChanged = () => {
    if (publicPathname === location.pathname) return;
    publicPathname = location.pathname;
    if (editor) {
      editor.pathChanged();
    } else void fetchPublic();
  };
  window.addEventListener("popstate", pathChanged);
  let publicPathTimer = setInterval(pathChanged, 500);
  window.addEventListener("pagehide", () => { clearInterval(publicPathTimer); publicRequest?.abort(); publicDispose?.(); });
  if (opener) {
    sendHello();
    helloTimer = setInterval(sendHello, 500);
    connectionTimer = setTimeout(() => { if (!editor) stopEditor(hadHint ? "Düzenleyiciye bağlanılamadı. Kontrol panelini açık tutun ve Siteyi düzenle ile yeniden açın. COOP / opener ayarları bağlantıyı engelleyebilir." : ""); }, 12000);
  } else if (hadHint) {
    stopped = true;
    notice("Bu bağlantı düzenleme yetkisi vermez. Açık kontrol panelindeki Siteyi düzenle düğmesinden açın. Opener / COOP desteği gerekir.");
  }
})();
