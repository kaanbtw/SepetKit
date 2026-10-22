(function bootstrap(script = document.currentScript) {
  const merchantId = script?.dataset.sepetMerchant;
  const publicToken = script?.dataset.sepetToken;
  if (!merchantId || !publicToken) return;
  if (!document.body) { document.addEventListener("DOMContentLoaded", () => bootstrap(script), { once: true }); return; }
  const dashboardOrigin = new URL(script.src).origin;
  const modules = Promise.all([import(new URL("/cart-appearance.js?v=2", script.src).href), import(new URL("/cart-view.js?v=2", script.src).href)]);
  let parseAppearanceSnapshot;
  let mountCart;
  let parseStoredCart;
  const modulesReady = modules.then(([appearance, view]) => { parseAppearanceSnapshot = appearance.parseAppearanceSnapshot; mountCart = view.mountCart; parseStoredCart = view.parseStoredCart; });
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
      if (!uuid.test(binding.id) || bindings.has(binding.id) || !targetValid(binding.target)) return false;
      if (binding.kind === "existing") {
        if (!keys(binding, ["kind", "id", "productId", "target"]) || !products.has(binding.productId)) return false;
      } else if (binding.kind !== "cart" || !keys(binding, ["kind", "id", "target"])) return false;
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
    if (nodes.length !== 1) return { matches: [...nodes], issue: nodes.length ? "Seçici birden fazla öğeyle eşleşiyor" : "Hedef bulunamadı" };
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
      if (result.node && !eligible(result.node)) return { binding, ...result, issue: "Desteklenmeyen veya iç içe etkileşimli hedef" };
      return { binding, ...result };
    });
    for (let index = 0; index < resolved.length; index++) {
      const current = resolved[index];
      const currentNodes = current.node ? [current.node] : current.matches || [];
      for (let other = index + 1; other < resolved.length; other++) {
        const next = resolved[other];
        const nextNodes = next.node ? [next.node] : next.matches || [];
        if (currentNodes.some(node => nextNodes.some(otherNode => node === otherNode || node.contains(otherNode) || otherNode.contains(node)))) {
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
      ...(publicConfig ? { persistence: { key: cartKey, siteRevision: publicConfig.live.siteRevision, ...(publicCartMemory?.siteRevision === publicConfig.live.siteRevision ? { initialItems: publicCartMemory.items } : {}) }, checkout: { enabled: false, providerReady: false }, onEvent: (type, detail) => window.dispatchEvent(new CustomEvent(`sepetkit:${type}`, { detail: { merchantId, ...detail } })) } : {}) });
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
    let hoverAnchor = null;
    function dismissHover() { hoverAnchor = null; cart.dismissPreview(); }
    function cartTarget(node) {
      if (!eligible(node)) return false;
      const candidates = bindingTargets(doc).filter(entry => entry.node === node);
      return candidates.length === 1 && !candidates[0].issue && candidates[0].binding.kind === "cart";
    }
    function reconcile() {
      scheduled = undefined;
      if (disposed) return;
      if (!active() || pathname !== location.pathname) { dismissHover(); cart.close(); }
      pathname = location.pathname;
      if (!active()) return;
      const resolved = bindingTargets(doc);
      if (hoverAnchor && !cartTarget(hoverAnchor)) dismissHover();
      if (onIssues) {
        onIssues(resolved.filter(entry => entry.issue && !entry.away).map(entry => `${entry.binding.id}: ${entry.issue}`));
      }
    }
    function schedule() {
      if (scheduled !== undefined || disposed) return;
      scheduled = setTimeout(reconcile, 100);
    }
    document.addEventListener("click", (event) => {
      if (disposed) return;
      if (!active() || pathname !== location.pathname) { dismissHover(); cart.close(); return; }
      if (event.defaultPrevented) return;
      const node = event.composedPath().find(candidate => candidate instanceof HTMLElement && candidate.matches("button,a[href],input[type=button],input[type=submit]"));
      if (!node || !eligible(node)) return;
      const candidates = bindingTargets(doc).filter(entry => entry.node === node);
      if (candidates.length !== 1 || candidates[0].issue) return;
      const binding = candidates[0].binding;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (binding.kind === "cart") cart.open(node);
      else cart.addProduct(binding.productId);
    }, { capture: true, signal: listeners.signal });
    document.addEventListener("pointerover", event => {
      if (disposed || !active() || pathname !== location.pathname) { dismissHover(); cart.close(); return; }
      if (event.pointerType !== "mouse" || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      const node = event.composedPath().find(candidate => candidate instanceof HTMLElement && candidate.matches("button,a[href],input[type=button],input[type=submit]"));
      if (!node || (event.relatedTarget instanceof Node && node.contains(event.relatedTarget)) || !cartTarget(node)) return;
      hoverAnchor = node;
      cart.preview(node);
    }, { capture: true, signal: listeners.signal });
    document.addEventListener("pointerout", event => {
      if (disposed || !active() || pathname !== location.pathname) { dismissHover(); cart.close(); return; }
      const node = event.composedPath().find(candidate => candidate === hoverAnchor);
      if (!node || (event.relatedTarget instanceof Node && node.contains(event.relatedTarget))) return;
      if (!cartTarget(node)) { dismissHover(); return; }
      cart.leavePreview(node, event.relatedTarget);
    }, { capture: true, signal: listeners.signal });
    const targetAttributes = new Set(["id", "class", "disabled", "aria-disabled", "href", "type", "role", "contenteditable"]);
    const observer = new MutationObserver((records) => {
      if (records.some(record => !isOwned(record.target) && (record.type === "childList" || targetAttributes.has(record.attributeName) || record.attributeName?.startsWith("data-")))) schedule();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    const pathTimer = setInterval(() => { if (pathname !== location.pathname || !active()) { dismissHover(); cart.close(); schedule(); } }, 500);
    window.addEventListener("popstate", () => { if (pathname !== location.pathname) { dismissHover(); cart.close(); } schedule(); }, { signal: listeners.signal });
    reconcile();
    return () => {
      disposed = true;
      dismissHover();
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
  function readCartIds() {
    if (publicCart) return publicCart.getItems().map(item => item.productId);
    if (publicCartMemory) return publicCartMemory.items.map(item => item.productId);
    try { return parseStoredCart(localStorage.getItem(cartKey)).map(item => item.productId); } catch { return []; }
  }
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
      const enabled = buttons.filter(node => !node.disabled && !node.hidden);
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
    let reading = false;
    let activeTool = "none";
    let working = clone(saved.document);
    let conflict = false;
    let saving = null;
    let publishing = false;
    let disposed = false;
    let draftDispose;
    let cancelPick = null;
    const editorPath = location.pathname;
    let catalogItems = [];
    let catalogQuery = "";
    let nextCursor = null;
    let searching = false;
    let searchGeneration = 0;
    let catalogLoaded = false;
    let selectedProductId = null;
    let completed = null;
    const { host, root } = shadowHost("position:fixed;inset:0;z-index:2147483647;pointer-events:none");
    root.append(element("style", `
      .editor{position:absolute;right:max(16px,env(safe-area-inset-right));top:max(16px,env(safe-area-inset-top));width:min(368px,calc(100vw - 32px));max-height:calc(100dvh - 104px - env(safe-area-inset-top));overflow:auto;overscroll-behavior:contain;pointer-events:auto;padding:20px}
      .tools{border-top:2px solid var(--accent);padding-top:12px;margin-top:12px}.issues{max-height:100px;overflow:auto}.summary{color:var(--muted);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
      .dock{position:absolute;bottom:max(12px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);isolation:isolate;display:flex;align-items:center;gap:4px;padding:5px;width:max-content;max-width:calc(100vw - 24px);border:1px solid var(--line);border-radius:16px;background:var(--paper);box-shadow:0 2px 5px #0003,0 12px 40px #0004;pointer-events:auto}
      .dock button{flex:none;min-height:44px;padding:0 14px;border:0;border-radius:10px;background:transparent;color:var(--muted);font-size:13px;white-space:nowrap;transition:color .15s ease}
      .dock button:hover,.dock button:focus-visible,.dock button[aria-pressed=true]{color:var(--ink)}
      .dock button[aria-pressed=true]{background:color-mix(in oklab,var(--accent) 12%,transparent)}
      .dock button.save{background:#3782ee;color:#fff}.dock button.save:hover,.dock button.save:focus-visible{background:#246dd5;color:#fff}
      .dock button:active:not(:disabled){transform:none}.dock button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      .dock-label{position:relative;z-index:2;font-weight:500}
      .dock-highlight{position:absolute;z-index:1;left:0;top:0;border-radius:10px;background:color-mix(in oklab,var(--ink) 9%,transparent);pointer-events:none;opacity:0;transition:transform .28s cubic-bezier(.22,1,.36,1),width .28s cubic-bezier(.22,1,.36,1),height .28s cubic-bezier(.22,1,.36,1),opacity .15s ease,background-color .12s ease}
      .dock-highlight[data-pressing]{background:color-mix(in oklab,var(--ink) 15%,transparent)}
      .dock-separator{flex:none;width:1px;height:20px;margin-inline:2px;background:color-mix(in oklab,var(--ink) 12%,transparent)}
      .panel-head{display:flex;justify-content:space-between;align-items:center;gap:8px}
      .catalog{max-height:260px;overflow:auto;margin:12px 0}.product-row{display:flex;align-items:center;gap:10px;margin:0;padding:12px 4px;border-bottom:1px solid var(--line);cursor:pointer}.product-row:has(input:checked){background:color-mix(in oklab,var(--accent) 10%,transparent)}.product-row input{width:18px;min-height:18px;flex:none;accent-color:var(--accent)}.product-name{flex:1}.product-price{white-space:nowrap;color:var(--muted)}.continue{width:100%;margin-top:8px}.secondary{background:transparent;font-size:13px}.search-row{display:flex;gap:8px}.search-row input{flex:1}.search-label{margin:12px 0 6px}.mapping-details{border-top:1px solid var(--line);margin-top:16px;padding-top:14px}summary{cursor:pointer;min-height:44px;display:flex;align-items:center}.entry details{font-size:12px}.entry .row button{font-size:12px}.picker{top:auto;bottom:calc(78px + env(safe-area-inset-bottom));padding:16px}.picker .row{margin-top:10px}
      .search-row input{background:var(--default);border-color:var(--line)}
      @media(max-width:600px){.editor{top:auto;bottom:calc(78px + env(safe-area-inset-bottom));right:12px;width:calc(100vw - 24px);max-height:calc(100dvh - 112px - env(safe-area-inset-bottom) - env(safe-area-inset-top));padding:16px}.catalog{max-height:28dvh}.dock{padding:4px;gap:3px}.dock button{padding-inline:10px;font-size:12px}}
      @media(prefers-reduced-motion:reduce){.dock-highlight{transition:opacity .09s linear,background-color .09s linear}.dock button{transition:none}}
    `));
    const panel = element("section", undefined, "box editor");
    panel.setAttribute("aria-label", "SepetKit mağaza düzenleyicisi");
    const title = element("h2", "Buton eşle");
    const status = element("p", "", "status");
    status.setAttribute("aria-live", "polite");
    const message = element("p", "", "error");
    message.setAttribute("aria-live", "polite");
    const body = element("fieldset");
    const searchInput = element("input");
    searchInput.maxLength = 120;
    const searchLabel = element("label", "Ürün ara");
    searchLabel.className = "search-label";
    searchLabel.htmlFor = "sepet-product-search";
    searchInput.id = "sepet-product-search";
    const searchForm = element("form");
    const searchButton = element("button", "Ara");
    searchButton.type = "submit";
    const moreProducts = button("Sonraki ürünler", () => void searchProducts(true).catch(showError));
    moreProducts.hidden = true;
    const searchRow = element("div", undefined, "search-row");
    searchRow.append(searchInput, searchButton);
    searchForm.append(searchLabel, searchRow);
    const productStep = element("div");
    const productChoices = element("fieldset", undefined, "catalog");
    productChoices.setAttribute("aria-label", "Eşlenecek ürün");
    const continuePick = button("Sayfadaki butonu seç", () => pick("existing"));
    continuePick.className = "primary continue";
    const cartPick = button("Sepet butonunu eşle", () => pick("cart"));
    cartPick.className = "secondary";
    productStep.append(element("h3", "1. Ürünü seç"), searchForm, productChoices, moreProducts, continuePick, cartPick);
    const successStep = element("div");
    const successTitle = element("h3");
    successTitle.tabIndex = -1;
    const successText = element("p", "", "small");
    const another = button("Başka ürün eşle", () => { completed = null; selectedProductId = null; renderLists(); searchInput.focus(); });
    another.className = "primary continue";
    successStep.append(successTitle, successText, another);
    const pickStatus = element("p", "", "notice small");
    pickStatus.hidden = true;
    const focused = button("Odaktaki öğeyi seç");
    focused.hidden = true;
    const pickCancel = button("Geri", () => cancelPick?.());
    pickCancel.hidden = true;
    const pickerToolbar = element("section", undefined, "box editor picker");
    pickerToolbar.setAttribute("aria-label", "Sayfa hedefi seçimi");
    pickerToolbar.hidden = true;
    const pickerMessage = element("p", "", "error small");
    pickerMessage.setAttribute("aria-live", "polite");
    const pickerActions = element("div", undefined, "row");
    pickerActions.append(focused, pickCancel);
    pickerToolbar.append(element("strong", "2. Sayfadaki butonu seç"), pickStatus, pickerMessage, pickerActions);
    const bindings = element("div");
    const mappings = element("details", undefined, "mapping-details");
    const mappingsSummary = element("summary");
    mappings.append(mappingsSummary, bindings);
    const issues = element("p", "", "error small issues");
    const controls = element("div", undefined, "row tools");
    const save = button("Değişiklikleri kaydet", () => void saveDraft().catch(showError));
    save.className = "save";
    const publish = button("Yayın onayı iste", () => void publishChanges().catch(showError));
    publish.className = "secondary";
    const reload = button("Sunucu taslağını yeniden yükle", () => void reloadDraft().catch(showError));
    reload.hidden = true;
    controls.append(publish, reload);
    body.append(productStep, successStep, mappings, issues);
    const mappingHead = element("div", undefined, "panel-head");
    mappingHead.append(title, button("Kapat", () => setTool("none")));
    panel.id = "sepet-mapping-panel";
    const technical = element("details");
    technical.append(element("summary", "Teknik bilgiler"), element("p", "Eşlemeler tam sayfa yoluna bağlıdır; sorgu ve hash ayrılmaz. iframe, gölge DOM ve iç içe etkileşimli hedefler desteklenmez. Ürünleri kontrol panelinden yönetin.", "small"));
    panel.append(mappingHead, message, body, status, controls, technical);
    const dock = element("div", undefined, "dock"); dock.setAttribute("aria-label", "Mağaza düzenleme araçları");
    const mappingTool = button("Buton eşle", () => setTool(activeTool === "mapping" ? "none" : "mapping"));
    mappingTool.setAttribute("aria-controls", panel.id);
    const separator = element("span", undefined, "dock-separator"); separator.setAttribute("role", "separator"); separator.setAttribute("aria-orientation", "vertical");
    dock.append(mappingTool, separator, save);
    const disposeDock = mountFloatingGroup(dock, [mappingTool, save]);
    root.append(panel, pickerToolbar, dock);
    function setTool(tool, restoreFocus = true) {
      if (disposed) return;
      cancelPick?.(); activeTool = tool;
      panel.hidden = tool !== "mapping";
      mappingTool.setAttribute("aria-expanded", String(tool === "mapping"));
      mappingTool.setAttribute("aria-pressed", String(tool === "mapping"));
      if (tool === "mapping" && !catalogLoaded && !searching) void searchProducts(false).catch(showError);
      if (restoreFocus) {
        if (tool === "none") mappingTool.focus();
        else panel.querySelector("button,input,select")?.focus();
      }
    }
    root.addEventListener("keydown", event => { if (event.key === "Escape" && !cancelPick && activeTool !== "none") { event.preventDefault(); event.stopPropagation(); setTool("none"); } });
    function mutationBusy() { return publishing || !!saving || reading; }
    function beforeUnload(event) { if (!disposed && (mutationBusy() || (!localDevelopment && canonical(working) !== canonical(saved.document)))) { event.preventDefault(); event.returnValue = ""; } }
    window.addEventListener("beforeunload", beforeUnload);
    const errorMessages = {
      publication_cancelled: "Yayınlama iptal edildi. Kaydedilmiş taslağınız korunur.",
      installation_not_verified: "Yayınlamadan önce kontrol panelinde Bağlantıyı test et düğmesiyle site kurulumunu doğrulayın.",
      publication_pending: "Bu sürüm için kontrol panelinde yayın onayı bekleniyor.",
    };
    function showError(error) {
      if (disposed) return;
      message.textContent = errorMessages[error.code] || error.message;
      if (cancelPick) pickerMessage.textContent = message.textContent;
      renderState();
    }
    function renderState() {
      if (disposed) return;
      const dirty = canonical(working) !== canonical(saved.document);
      status.textContent = conflict ? "Çakışma · Yerel değişiklikler korundu" : publishing ? "Yayın onayı için kontrol paneline geçin" : saving ? "Taslak kaydediliyor…" : dirty ? "Kaydedilmemiş yerel değişiklikler" : `Taslak kaydedildi · Revizyon ${saved.revision}`;
      body.disabled = publishing || reading || location.pathname !== editorPath;
      searchButton.disabled = searching;
      moreProducts.disabled = searching;
      continuePick.disabled = searching || !selectedProductId;
      save.disabled = mutationBusy() || conflict;
      save.hidden = !dirty;
      separator.hidden = !dirty;
      if (!dirty && root.activeElement === save) mappingTool.focus();
      publish.disabled = mutationBusy() || conflict;
      reload.hidden = !conflict;
      reload.disabled = mutationBusy();
    }
    const bindingHealth = new Map();
    function refreshHealth() {
      const targets = bindingTargets(working);
      const count = targets.filter(entry => entry.issue && !entry.away).length;
      mappingsSummary.textContent = `Mevcut eşlemeler · ${working.bindings.length}${count ? ` · ${count} uyarı` : ""}`;
      for (const entry of targets) {
        const label = bindingHealth.get(entry.binding.id);
        if (!label) continue;
        label.textContent = entry.issue || "";
        label.hidden = !entry.issue;
        label.className = entry.away ? "small" : "error small";
      }
    }
    function preview() {
      draftDispose?.();
      draftDispose = mountDocument(working, data.cartAppearance.appearance, "", () => !disposed && !cancelPick && authorized(), (items) => {
        issues.textContent = items.length ? `${items.length} hedef uyarısı var. Ayrıntılar mevcut eşlemelerde.` : "";
        refreshHealth();
      }, 2147483646);
    }
    function renderLists() {
      const query = catalogQuery.toLocaleLowerCase("tr-TR");
      const pickerProducts = new Map([...working.products.filter(product => product.name.toLocaleLowerCase("tr-TR").includes(query)), ...catalogItems].map(product => [product.id, product]));
      const money = new Intl.NumberFormat("tr-TR", { style: "currency", currency: working.currency });
      if (!pickerProducts.has(selectedProductId)) selectedProductId = null;
      productStep.hidden = !!completed;
      successStep.hidden = !completed;
      if (completed) {
        successTitle.textContent = `${completed.name} eşlendi`;
        successText.textContent = completed.kind === "cart" ? "Bu sayfadaki mevcut buton sepeti açacak." : "Bu sayfadaki mevcut buton ürünü sepete ekleyecek.";
      }
      productChoices.replaceChildren(element("legend", "Eşlenecek ürün"));
      if (searching) productChoices.append(element("p", "Ürünler yükleniyor…", "small"));
      else if (!pickerProducts.size) productChoices.append(element("p", catalogLoaded ? "Ürün bulunamadı. Aramayı değiştirin. Ürünlerinizi kontrol panelinden yönetin." : "Ürünler panel açıldığında yüklenir.", "small"));
      else for (const product of pickerProducts.values()) {
        const row = element("label", undefined, "product-row");
        const radio = element("input");
        radio.type = "radio"; radio.name = "sepet-product"; radio.value = product.id; radio.checked = product.id === selectedProductId;
        radio.addEventListener("change", () => { selectedProductId = product.id; renderState(); });
        row.append(radio, element("span", product.name, "product-name"), element("span", money.format(product.priceMinor / 100), "product-price"));
        productChoices.append(row);
      }
      const resolved = bindingTargets(working);
      const issueCount = resolved.filter(entry => entry.issue && !entry.away).length;
      mappingsSummary.textContent = `Mevcut eşlemeler · ${working.bindings.length}${issueCount ? ` · ${issueCount} uyarı` : ""}`;
      bindings.replaceChildren();
      bindingHealth.clear();
      for (const binding of working.bindings) {
        const target = binding.target;
        const product = binding.kind === "existing" ? working.products.find((item) => item.id === binding.productId) : null;
        const row = element("div", undefined, "entry");
        const health = resolved.find(entry => entry.binding.id === binding.id);
        const details = element("details");
        const technicalTarget = element("details");
        technicalTarget.append(element("summary", "Teknik hedef"), element("p", target.selector, "small"));
        const remapButton = button("Başka buton seç", () => pick(binding.kind, binding));
        remapButton.disabled = target.pathname !== editorPath;
        const actions = element("div", undefined, "row");
        actions.append(remapButton, button("Eşlemeyi kaldır", () => change(() => { working.bindings = working.bindings.filter((item) => item.id !== binding.id); completed = null; })));
        details.append(element("summary", "Düzenle"), technicalTarget, actions);
        row.append(element("strong", binding.kind === "cart" ? "Sepeti aç" : product.name), element("p", `Mevcut buton veya link · ${target.pathname}`, "small"));
        const healthLabel = element("p", health?.issue || "", health?.away ? "small" : "error small");
        healthLabel.hidden = !health?.issue;
        bindingHealth.set(binding.id, healthLabel);
        row.append(healthLabel);
        if (target.pathname !== editorPath) row.append(element("p", "Başka buton seçmek için bu sayfada düzenleyiciyi açın.", "small"));
        row.append(details);
        bindings.append(row);
      }
      renderState();
    }
    function change(action) {
      if (disposed || publishing || reading || !authorized()) return;
      try {
        action();
        const referenced = new Set(working.bindings.filter(binding => binding.kind === "existing").map(binding => binding.productId));
        working.products = working.products.filter(product => referenced.has(product.id));
        message.textContent = ""; renderLists(); preview(); renderState();
      } catch (error) { showError(error); }
    }
    searchForm.addEventListener("submit", event => { event.preventDefault(); void searchProducts(false).catch(showError); });
    async function searchProducts(more) {
      if (searching || disposed || !authorized()) return;
      searching = true;
      const generation = ++searchGeneration;
      const query = more ? catalogQuery : searchInput.value.trim();
      renderState();
      renderLists();
      try {
        const page = await request("products", { q: query, limit: 50, ...(more && nextCursor ? { cursor: nextCursor } : {}) });
        if (disposed || generation !== searchGeneration) return;
        if (page.siteRevision !== saved.siteRevision) throw new Error("Site adresi değişti.");
        if (page.revision !== saved.revision) { conflict = true; throw new Error("Ürün kataloğu değişti. Sunucu taslağını yeniden yükleyin."); }
        catalogItems = page.items;
        catalogQuery = query;
        catalogLoaded = true;
        nextCursor = page.nextCursor;
        moreProducts.hidden = !nextCursor;
        renderLists();
      } finally { searching = false; renderLists(); renderState(); }
    }
    function pick(kind, remap = null) {
      if (publishing || reading || !authorized() || location.pathname !== editorPath || (remap && remap.target.pathname !== editorPath)) return;
      cancelPick?.();
      const productId = kind === "existing" ? (remap ? remap.productId : selectedProductId) : null;
      const product = kind === "existing" ? [...working.products, ...catalogItems].find(item => item.id === productId) : null;
      if (kind === "existing" && !product) { showError(new Error("Kontrol panelinde ürün oluşturun, sonra burada arayıp seçin.")); return; }
      const origin = root.activeElement;
      pickerMessage.textContent = "";
      message.textContent = "";
      const abort = new AbortController();
      let candidate = document.activeElement;
      const highlight = element("div");
      owned.add(highlight);
      highlight.style.cssText = "position:fixed;pointer-events:none;border:3px solid #0485f7;border-radius:12px;background:#0485f71f;z-index:2147483645";
      document.body.append(highlight);
      function placeHighlight(node) {
        highlight.hidden = !eligible(node);
        if (highlight.hidden) return;
        const rect = node.getBoundingClientRect();
        highlight.style.left = rect.left + "px"; highlight.style.top = rect.top + "px"; highlight.style.width = rect.width + "px"; highlight.style.height = rect.height + "px";
      }
      placeHighlight(candidate);
      function cleanup() {
        abort.abort(); highlight.remove(); focused.hidden = true; pickCancel.hidden = true; pickStatus.hidden = true; pickerToolbar.hidden = true; panel.hidden = activeTool !== "mapping"; cancelPick = null;
        if (!disposed && origin?.isConnected && !origin.disabled) origin.focus();
      }
      cancelPick = cleanup;
      pickStatus.hidden = false;
      focused.hidden = false;
      pickCancel.hidden = false;
      panel.hidden = true;
      pickerToolbar.hidden = false;
      pickStatus.textContent = kind === "cart" ? "Sepeti açacak mevcut butona tıklayın. Tab ve Enter ile de seçebilirsiniz." : `${product.name} için mevcut butona tıklayın. Tab ve Enter ile de seçebilirsiniz.`;
      function choose(node) {
        if (!authorized() || publishing || reading || location.pathname !== editorPath) { cleanup(); return; }
        try {
          if (!eligible(node)) throw new Error("Bu hedef desteklenmiyor. Mevcut ve etkin bir buton veya link seçin.");
          const selection = selectorFor(node);
          const target = { pathname: location.pathname, selector: selection.selector };
          const id = remap ? remap.id : crypto.randomUUID();
          const binding = kind === "cart" ? { kind: "cart", id, target } : { kind: "existing", id, productId, target };
          const next = { ...working, products: kind === "cart" || working.products.some(item => item.id === productId) ? working.products : [...working.products, clone(product)], bindings: remap ? working.bindings.map(item => item.id === id ? binding : item) : [...working.bindings, binding] };
          if (!documentValid(next)) throw new Error("Bu eşleme zaten mevcut veya belge sınırına ulaşıldı.");
          const issue = bindingTargets(next).find((item) => item.binding.id === binding.id)?.issue;
          if (issue) throw new Error(issue);
          cleanup();
          completed = { kind, name: kind === "cart" ? "Sepet butonu" : product.name };
          change(() => { working = next; });
          successTitle.focus();
          if (selection.structural) message.textContent = "Yapısal seçici kullanıldı. Sayfanın DOM yapısı değişirse eşleme çalışmayabilir; benzersiz id tercih edin.";
        } catch (error) { showError(error); }
      }
      focused.onclick = () => choose(candidate);
      document.addEventListener("pointerover", (event) => {
        const raw = event.composedPath()[0];
        if (!(raw instanceof HTMLElement) || isOwned(event.target) || raw.getRootNode() !== document) return;
        const node = raw.closest("button,a[href],input[type=button],input[type=submit]");
        placeHighlight(node);
      }, { capture: true, signal: abort.signal });
      document.addEventListener("focusin", (event) => {
        if (isOwned(event.target)) return;
        candidate = event.composedPath()[0];
        placeHighlight(candidate);
      }, { capture: true, signal: abort.signal });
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
        data.cartAppearance = response.cartAppearance;
        renderState();
      }
    }
    function saveDraft() {
      if (saving) return saving;
      if (!authorized() || conflict || reading) return Promise.reject(new Error("Kaydetmeden önce oturumu, devam eden işlemi veya çakışmayı çözün."));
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
        data.cartAppearance = result.cartAppearance;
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
        data.cartAppearance = current.cartAppearance;
        saved = clone(current.draft); working = clone(saved.document); conflict = false; catalogItems = []; catalogQuery = ""; searchInput.value = ""; nextCursor = null; catalogLoaded = false; selectedProductId = null; completed = null; moreProducts.hidden = true; message.textContent = "Sunucu taslağı yüklendi."; renderLists(); preview();
        if (activeTool === "mapping") void searchProducts(false).catch(showError);
      } finally { reading = false; renderState(); }
    }
    panel.hidden = true;
    mappingTool.setAttribute("aria-expanded", "false");
    mappingTool.setAttribute("aria-pressed", "false");
    renderLists();
    queueMicrotask(() => { if (!disposed) preview(); });
    renderState();
    return {
      pathChanged() { cancelPick?.(); message.textContent = location.pathname === editorPath ? "" : "Sayfa yolu değişti. Yerel eşlemeler korundu; kaydedin ve yeni sayfayı panelden açın."; renderState(); },
      dispose() { disposed = true; cancelPick?.(); disposeDock(); window.removeEventListener("beforeunload", beforeUnload); draftDispose?.(); host.remove(); }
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
