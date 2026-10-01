(() => {
  const script = document.currentScript;
  const merchantId = script?.dataset.sepetMerchant;
  const publicToken = script?.dataset.sepetToken;
  if (!merchantId || !publicToken || !document.body) return;
  const dashboardOrigin = new URL(script.src).origin;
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
  const integer = (value, minimum = 1) => Number.isSafeInteger(value) && value >= minimum;
  const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
  const currencies = ["TRY", "USD", "EUR"];
  function targetValid(target, inserted = false) {
    return keys(target, inserted ? ["pathname", "selector", "placement"] : ["pathname", "selector"]) && typeof target.pathname === "string" && target.pathname.startsWith("/") && !/[?#\u0000-\u001f\u007f]/.test(target.pathname) && target.pathname.length <= 2048 && text(target.selector, 512) && (!inserted || ["before", "after", "append"].includes(target.placement));
  }
  function documentValid(value) {
    if (!keys(value, ["version", "storeName", "currency", "products", "bindings"]) || value.version !== 1 || !text(value.storeName, 120) || !currencies.includes(value.currency) || !Array.isArray(value.products) || value.products.length > 200 || !Array.isArray(value.bindings) || value.bindings.length > 500) return false;
    if (new TextEncoder().encode(JSON.stringify(value)).length > 131072) return false;
    const products = new Set();
    for (const product of value.products) {
      if (!keys(product, ["id", "name", "priceMinor"]) || !uuid.test(product.id) || products.has(product.id) || !text(product.name, 120) || !integer(product.priceMinor) || product.priceMinor > 1000000000) return false;
      products.add(product.id);
    }
    const bindings = new Set();
    const targets = new Set();
    for (const binding of value.bindings) {
      if (!object(binding)) return false;
      const inserted = binding.kind === "inserted";
      if ((!inserted && binding.kind !== "existing") || !keys(binding, inserted ? ["kind", "id", "productId", "anchor", "label"] : ["kind", "id", "productId", "target"]) || !uuid.test(binding.id) || bindings.has(binding.id) || !products.has(binding.productId) || !targetValid(inserted ? binding.anchor : binding.target, inserted) || (inserted && !text(binding.label, 80))) return false;
      const target = inserted ? binding.anchor : binding.target;
      const identity = JSON.stringify([binding.kind, target.pathname, target.selector, inserted ? target.placement : ""]);
      if (targets.has(identity)) return false;
      targets.add(identity);
      bindings.add(binding.id);
    }
    return true;
  }
  const draftValid = (value) => keys(value, ["siteRevision", "revision", "document"]) && integer(value.siteRevision) && integer(value.revision) && documentValid(value.document);
  const liveValid = (value) => keys(value, ["siteRevision", "revision", "publishedAt", "document"]) && integer(value.siteRevision) && integer(value.revision, 0) && (value.publishedAt === null || integer(value.publishedAt)) && documentValid(value.document);
  const readValid = (value, publication = false) => keys(value, publication ? ["draft", "live", "expiresAt", "outcome"] : ["draft", "live", "expiresAt"]) && draftValid(value.draft) && liveValid(value.live) && value.draft.siteRevision === value.live.siteRevision && integer(value.expiresAt) && (!publication || ["published", "already-published"].includes(value.outcome));
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const canonical = (value) => JSON.stringify({ version: value.version, storeName: value.storeName, currency: value.currency, products: [...value.products].sort((a, b) => a.id.localeCompare(b.id)), bindings: [...value.bindings].sort((a, b) => a.id.localeCompare(b.id)) });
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
  const themeValue = (value) => value === "light" || value === "dark" ? value : "system";
  let themePreference = "system";
  try { themePreference = themeValue(localStorage.getItem("sepet-theme")); } catch {}
  function updateTheme() {
    for (const host of document.body.children) {
      if (!owned.has(host) || !host.shadowRoot) continue;
      host.dataset.theme = themePreference;
      for (const select of host.shadowRoot.querySelectorAll("[data-sepet-theme]")) select.value = themePreference;
    }
  }
  window.addEventListener("storage", (event) => {
    if (event.key !== "sepet-theme" && event.key !== null) return;
    themePreference = themeValue(event.newValue);
    updateTheme();
  });
  function themeControl() {
    const label = element("label", "Görünüm", "theme-control");
    const select = element("select");
    select.dataset.sepetTheme = "";
    for (const [value, text] of [["system", "Sistem"], ["light", "Açık"], ["dark", "Koyu"]]) {
      const option = element("option", text);
      option.value = value;
      select.append(option);
    }
    select.value = themePreference;
    select.addEventListener("change", () => {
      themePreference = themeValue(select.value);
      try { localStorage.setItem("sepet-theme", themePreference); } catch {}
      updateTheme();
    });
    label.append(select);
    return label;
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
    style.textContent += `
      button[data-sepet-binding]:hover { --sepet-button-background:color-mix(in oklab,#0485f7 90%,#fcfcfc 10%); }
      button[data-sepet-binding]:focus-visible { outline:2px solid #0485f7;outline-offset:3px; }
      button[data-sepet-binding]:disabled { opacity:.5;cursor:default; }
    `;
    owned.add(style);
    document.head.append(style);
  }
  const uiStyle = `
    :host { --radius-control:12px; --radius-surface:20px; --radius-badge:6px; --ink:#18181b; --strong:#18181b; --muted:#71717a; --paper:#ffffff; --default:#ebebec; --hover:color-mix(in oklab,var(--default) 96%,var(--strong) 4%); --line:#dedee0; --control-line:transparent; --field:#ffffff; --field-hover:color-mix(in oklab,var(--field) 90%,var(--ink) 2%); --field-shadow:0 2px 4px rgb(24 24 27 / 4%),0 1px 2px rgb(24 24 27 / 6%),0 0 1px rgb(24 24 27 / 6%); --accent:#0485f7; --primary:#0485f7; --primary-ink:#fcfcfc; --primary-hover:color-mix(in oklab,var(--primary) 90%,var(--primary-ink) 10%); --danger:#ff383c; --error:color-mix(in oklab,var(--danger) 70%,var(--ink) 40%); color-scheme:light; font-family:"Inter","Inter Fallback",ui-sans-serif,system-ui,sans-serif; font-size:13px; font-weight:400; font-synthesis:none; color:var(--ink); line-height:1.5; -webkit-font-smoothing:antialiased; }
    :host([data-theme="dark"]) { --ink:#fcfcfc; --strong:#fcfcfc; --muted:#9f9fa9; --paper:#18181b; --default:#27272a; --line:#28282c; --field:#18181b; --field-shadow:none; --danger:#db3b3e; --error:color-mix(in oklab,var(--danger) 80%,var(--ink) 30%); color-scheme:dark; }
    @media(prefers-color-scheme:dark) { :host([data-theme="system"]) { --ink:#fcfcfc; --strong:#fcfcfc; --muted:#9f9fa9; --paper:#18181b; --default:#27272a; --line:#28282c; --field:#18181b; --field-shadow:none; --danger:#db3b3e; --error:color-mix(in oklab,var(--danger) 80%,var(--ink) 30%); color-scheme:dark; } }
    *,*::before,*::after { box-sizing:border-box; font-family:"Inter","Inter Fallback",ui-sans-serif,system-ui,sans-serif; font-size:inherit; font-weight:400; font-synthesis:none; } [hidden] { display:none!important; }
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
    .entry strong { display:block; margin-bottom:5px; } .error { color:var(--error); } .notice { border-left:2px solid var(--accent); padding-left:12px; } .theme-control { color:var(--muted); margin:0 0 16px; font-size:12px; }
    @media(prefers-reduced-motion:reduce) { button { transition:none; } button:active:not(:disabled) { transform:none; } }
  `;
  function shadowHost(css) {
    ensureFonts();
    const host = element("div");
    owned.add(host);
    host.dataset.theme = themePreference;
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
    if (isOwned(node) || node.getRootNode() !== document) return { issue: "Sepet arayüzü veya gölge DOM seçilemez" };
    return { node };
  }
  const interactive = "button,a[href],input,select,textarea,label,[contenteditable],[role=button]";
  const excluded = "iframe,frame,script,style,template,svg,math,head,html,body,table,thead,tbody,tfoot,tr,colgroup,col,select,optgroup,option,textarea";
  function eligible(node) {
    return node instanceof HTMLElement && node.matches("button,a[href],input[type=button],input[type=submit]") && !node.matches(":disabled,[aria-disabled=true]") && !isOwned(node) && node.getRootNode() === document && !node.parentElement?.closest(interactive);
  }
  function insertionSafe(node, placement) {
    if (!(node instanceof HTMLElement) || node.getRootNode() !== document || isOwned(node) || node.matches(excluded)) return false;
    const parent = placement === "append" ? node : node.parentElement;
    if (!parent || (parent !== document.body && parent.matches(excluded)) || parent.closest(interactive) || parent.closest("svg,math,iframe,template")) return false;
    return placement !== "append" || !node.matches("area,base,br,embed,hr,img,input,link,meta,param,source,track,wbr");
  }
  function bindingTargets(doc) {
    const resolved = doc.bindings.map((binding) => {
      const target = binding.kind === "existing" ? binding.target : binding.anchor;
      if (target.pathname !== location.pathname) return { binding, away: true };
      const result = resolve(target);
      if (result.node && !(binding.kind === "existing" ? eligible(result.node) : insertionSafe(result.node, target.placement))) return { binding, issue: "Desteklenmeyen veya iç içe etkileşimli hedef" };
      return { binding, ...result };
    });
    for (let index = 0; index < resolved.length; index++) {
      const current = resolved[index];
      if (!current.node) continue;
      for (let other = index + 1; other < resolved.length; other++) {
        const next = resolved[other];
        if (!next.node) continue;
        const sameInsert = current.binding.kind === "inserted" && next.binding.kind === "inserted" && current.binding.anchor.placement !== next.binding.anchor.placement;
        if ((current.node === next.node && !sameInsert) || (current.node !== next.node && current.binding.kind === "existing" && next.binding.kind === "existing" && (current.node.contains(next.node) || next.node.contains(current.node)))) {
          current.issue = next.issue = "Birden fazla eşleme aynı hedefle çakışıyor";
        }
      }
    }
    return resolved;
  }
  function mountDocument(doc, notice, active, onIssues) {
    const { host, root } = shadowHost("position:fixed;right:12px;bottom:12px;z-index:2147483646;max-width:calc(100vw - 24px)");
    const css = element("style", ".cart{position:fixed;right:12px;bottom:72px;width:min(360px,calc(100vw - 24px));max-height:65dvh;overflow:auto}.launcher{border-radius:var(--radius-control);border-color:var(--primary);background:var(--primary);color:var(--primary-ink)}.launcher:hover{background:var(--primary-hover)}.line{padding:16px 0;border-bottom:1px solid var(--line)}");
    const panel = element("section", undefined, "box cart");
    panel.id = "sepet-cart";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Sepet");
    const head = element("div", undefined, "row");
    const heading = element("h2", doc.storeName);
    const launcher = button("Sepeti aç", () => open(true));
    launcher.className = "launcher";
    launcher.setAttribute("aria-controls", panel.id);
    launcher.setAttribute("aria-expanded", "false");
    const close = button("Kapat", () => open(false));
    head.append(heading, close);
    const lines = element("div");
    const total = element("p", undefined, "status");
    const announcement = element("p", undefined, "small");
    announcement.setAttribute("aria-live", "polite");
    panel.append(head, themeControl(), lines, total, element("p", "Sepet bu sayfa belleğinde tutulur; ödeme alınmaz.", "small"));
    if (notice) root.append(element("p", notice, "box small"));
    root.append(css, panel, launcher, announcement);
    const products = new Map(doc.products.map((product) => [product.id, product]));
    const cart = new Map();
    const mounted = new Map();
    const listeners = new AbortController();
    let disposed = false;
    let scheduled = false;
    let pathname = location.pathname;
    const money = (minor) => new Intl.NumberFormat("tr-TR", { style: "currency", currency: doc.currency }).format(minor / 100);
    function open(value) {
      if (!active() || disposed) return;
      panel.hidden = !value;
      launcher.setAttribute("aria-expanded", String(value));
      (value ? close : launcher).focus();
    }
    function renderCart() {
      lines.replaceChildren();
      let amount = 0;
      let count = 0;
      for (const [id, quantity] of cart) {
        const product = products.get(id);
        const subtotal = product.priceMinor * quantity;
        if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(amount + subtotal)) return;
        amount += subtotal;
        count += quantity;
        const row = element("div", undefined, "line");
        row.append(element("strong", product.name), element("p", `${money(product.priceMinor)} × ${quantity} = ${money(subtotal)}`));
        const controls = element("div", undefined, "row");
        const minus = button("−", () => changeQuantity(id, quantity - 1));
        minus.setAttribute("aria-label", product.name + " adet azalt");
        const plus = button("+", () => changeQuantity(id, quantity + 1));
        plus.disabled = quantity >= 99;
        plus.setAttribute("aria-label", product.name + " adet artır");
        controls.append(minus, element("span", String(quantity)), plus, button("Kaldır", () => changeQuantity(id, 0)));
        row.append(controls);
        lines.append(row);
      }
      if (!cart.size) lines.append(element("p", "Sepetiniz boş."));
      total.textContent = "Toplam: " + money(amount);
      launcher.textContent = count ? `Sepeti aç (${count})` : "Sepeti aç";
    }
    function changeQuantity(id, quantity) {
      if (disposed || !active() || !products.has(id) || !Number.isInteger(quantity) || quantity < 0 || quantity > 99) return;
      if (quantity) cart.set(id, quantity);
      else cart.delete(id);
      renderCart();
    }
    function add(id) {
      if (!active() || disposed || !products.has(id)) return;
      const quantity = cart.get(id) || 0;
      if (quantity >= 99) { announcement.textContent = "Bir ürün en fazla 99 adet olabilir."; return; }
      changeQuantity(id, quantity + 1);
      announcement.textContent = products.get(id).name + " sepete eklendi.";
    }
    function removeBinding(id) {
      const entry = mounted.get(id);
      if (!entry) return;
      entry.node.removeEventListener("click", entry.click, true);
      if (entry.inserted) entry.node.remove();
      mounted.delete(id);
    }
    function reconcile() {
      scheduled = false;
      if (disposed || !active()) return;
      pathname = location.pathname;
      const targets = bindingTargets(doc);
      const wanted = new Set();
      const issues = [];
      for (const entry of targets) {
        const { binding, node, issue, away } = entry;
        if (away) continue;
        if (!node || issue) { issues.push(`${binding.id}: ${issue}`); continue; }
        wanted.add(binding.id);
        const previous = mounted.get(binding.id);
        if (previous && (previous.anchor !== node || !previous.node.isConnected)) removeBinding(binding.id);
        if (mounted.has(binding.id)) {
          const existing = mounted.get(binding.id);
          if (existing.inserted) {
            const placement = binding.anchor.placement;
            if (placement === "append" && existing.node.parentElement !== node) node.append(existing.node);
            if (placement === "before" && existing.node.nextSibling !== node) node.before(existing.node);
            if (placement === "after" && existing.node.previousSibling !== node) node.after(existing.node);
          }
          continue;
        }
        const inserted = binding.kind === "inserted";
        const control = inserted ? button(binding.label) : node;
        if (inserted) {
          owned.add(control);
          control.dataset.sepetBinding = binding.id;
          control.style.cssText = 'font:500 16px/20px "Inter","Inter Fallback",ui-sans-serif,system-ui,sans-serif;letter-spacing:normal;font-synthesis:none;padding:10px 16px;min-height:44px;border:1px solid #0485f7;border-radius:12px;background:var(--sepet-button-background,#0485f7);color:#fcfcfc;cursor:pointer;max-width:100%;white-space:normal;box-sizing:border-box';
          if (binding.anchor.placement === "append") node.append(control);
          else node[binding.anchor.placement](control);
        }
        const click = (event) => {
          if (!active() || disposed || event.defaultPrevented) return;
          const current = resolve(inserted ? binding.anchor : binding.target);
          if (current.node !== node || bindingTargets(doc).find((item) => item.binding.id === binding.id)?.issue) { schedule(); return; }
          event.preventDefault();
          event.stopImmediatePropagation();
          add(binding.productId);
        };
        control.addEventListener("click", click, true);
        mounted.set(binding.id, { node: control, anchor: node, click, inserted });
      }
      for (const id of mounted.keys()) if (!wanted.has(id)) removeBinding(id);
      onIssues?.(issues);
    }
    function schedule() {
      if (scheduled || disposed) return;
      scheduled = true;
      queueMicrotask(reconcile);
    }
    const observer = new MutationObserver((records) => {
      if (records.some((record) => !isOwned(record.target) && (record.type !== "childList" || [...record.addedNodes, ...record.removedNodes].some((node) => !isOwned(node))))) schedule();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    const pathTimer = setInterval(() => { if (pathname !== location.pathname) schedule(); }, 500);
    window.addEventListener("popstate", schedule, { signal: listeners.signal });
    root.addEventListener("keydown", (event) => { if (event.key === "Escape" && !panel.hidden) open(false); }, { signal: listeners.signal });
    renderCart();
    reconcile();
    return () => {
      disposed = true;
      observer.disconnect();
      clearInterval(pathTimer);
      listeners.abort();
      for (const id of mounted.keys()) removeBinding(id);
      host.remove();
    };
  }
  let publicDispose = null;
  let publicGeneration = 0;
  let previewTimer;
  let editor = null;
  let stopped = false;
  async function fetchPublic() {
    const generation = ++publicGeneration;
    const started = performance.now();
    const startedAt = Date.now();
    const data = await fetch(new URL("/api/embed/seen", script.src), { method: "POST", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", headers: { "Content-Type": "text/plain" }, body: previewToken === null ? publicBody : `${publicBody}:${previewToken}` }).then((response) => response.ok ? response.json() : null).catch(() => null);
    if (generation !== publicGeneration || editor) return;
    publicDispose?.();
    publicDispose = null;
    clearTimeout(previewTimer);
    if (!object(data) || !["live", "preview"].includes(data.mode) || !text(data.name, 120) || !currencies.includes(data.currency) || !liveValid(data.live) || previewToken === "invalid" || (data.mode === "preview") !== (previewToken !== null)) return;
    let deadline = Infinity;
    let deadlineAt = Infinity;
    if (data.mode === "preview") {
      if (!integer(data.previewTtlMs) || data.previewTtlMs > 1800000 || !integer(data.previewExpiresAt)) return;
      deadline = started + data.previewTtlMs;
      deadlineAt = Math.min(startedAt + data.previewTtlMs, data.previewExpiresAt);
    }
    function active() {
      if (performance.now() < deadline && Date.now() < deadlineAt) return true;
      publicDispose?.();
      publicDispose = null;
      return false;
    }
    if (!active()) return;
    publicDispose = mountDocument(data.live.document, data.mode === "preview" ? "Önizleme · Süreli önizleme bağlantısı" : "", active);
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
    return { type: "sepet-editor", version: 1, merchantId, action, channelId, documentNonce, requestId };
  }
  function sendHello() {
    if (!opener || stopped || editor) return;
    const message = { type: "sepet-editor", version: 1, merchantId, action: "hello", documentNonce };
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
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        rejectRequest(new Error(action === "publish" ? "Yayın onayı bekleme süresi doldu" : "Yanıt alınamadı; sunucu durumu yeniden okunmalı"));
      }, action === "publish" ? Math.max(1, expiresAt - Date.now()) : 20000);
      pending.set(requestId, { action, resolve: resolveRequest, reject: rejectRequest, timer });
      try { opener.postMessage({ ...envelope(action, requestId), ...extra }, dashboardOrigin); }
      catch { clearTimeout(timer); pending.delete(requestId); rejectRequest(new Error("Bağlantı kurulamadı")); }
    });
  }
  function notice(message) {
    const { host, root } = shadowHost("position:fixed;left:12px;top:12px;z-index:2147483647;width:min(350px,calc(100vw - 24px))");
    const box = element("section", undefined, "box");
    box.append(element("p", message), button("Kapat", () => host.remove()));
    root.append(box);
  }
  function stopEditor(reason, notify = false) {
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
    void fetchPublic();
  }
  function receive(event) {
    if (stopped || event.source !== opener || event.origin !== dashboardOrigin) return;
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
      const valid = entry.action === "check" ? keys(message.data, ["expiresAt"]) && integer(message.data.expiresAt) : readValid(message.data, entry.action === "publish");
      if (!valid || !renew(message.data.expiresAt)) return;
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
  function decimalMinor(value) {
    if (!/^(?:0|[1-9]\d{0,8})(?:[.,]\d{1,2})?$/.test(value)) throw new Error("Fiyatı en fazla iki ondalık basamakla girin (örn. 125,50).");
    const [whole, fraction = ""] = value.replace(",", ".").split(".");
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!integer(amount) || amount > 1000000000) throw new Error("Fiyat 0'dan büyük ve en fazla 10.000.000 olmalıdır.");
    return amount;
  }
  function mountEditor(data) {
    let saved = clone(data.draft);
    let working = clone(saved.document);
    let conflict = false;
    let saving = null;
    let publishing = false;
    let disposed = false;
    let draftDispose;
    let cancelPick = null;
    let editingProduct = null;
    const { host, root } = shadowHost("position:fixed;left:12px;top:12px;z-index:2147483647;width:min(360px,calc(100vw - 24px))");
    root.append(element("style", ".editor{max-height:calc(100dvh - 100px);overflow:auto}.tools{border-top:2px solid var(--accent);padding-top:12px;margin-top:12px}.issues{max-height:100px;overflow:auto}.summary{color:var(--muted);font-size:12px;letter-spacing:.08em;text-transform:uppercase} .compact{padding:5px 8px;min-height:44px}"));
    const panel = element("section", undefined, "box editor");
    panel.setAttribute("aria-label", "Sepet mağaza düzenleyicisi");
    const title = element("h2", "Mağaza düzenleyicisi");
    const status = element("p", "", "status");
    status.setAttribute("aria-live", "polite");
    const message = element("p", "", "error");
    message.setAttribute("aria-live", "polite");
    const body = element("fieldset");
    const nameInput = element("input");
    nameInput.maxLength = 120;
    nameInput.required = true;
    const priceInput = element("input");
    priceInput.inputMode = "decimal";
    priceInput.placeholder = "125,50";
    priceInput.required = true;
    const productForm = element("form");
    const nameLabel = element("label", "Ürün adı");
    const priceLabel = element("label", "Fiyat · " + working.currency);
    nameLabel.append(nameInput);
    priceLabel.append(priceInput);
    const submitProduct = element("button", "Ürün ekle");
    submitProduct.type = "submit";
    const cancelEdit = button("Düzenlemeyi iptal et", () => resetForm());
    cancelEdit.hidden = true;
    productForm.append(nameLabel, priceLabel, submitProduct, cancelEdit);
    const productList = element("div");
    const selectedProduct = element("select");
    const selectLabel = element("label", "Eşlenecek ürün");
    selectLabel.append(selectedProduct);
    const placement = element("select");
    for (const [value, label] of [["after", "Seçilen öğeden sonra"], ["before", "Seçilen öğeden önce"], ["append", "Seçilen öğenin içine"]]) { const option = element("option", label); option.value = value; placement.append(option); }
    const placementLabel = element("label", "Yeni buton konumu");
    placementLabel.append(placement);
    const labelInput = element("input");
    labelInput.value = "Sepete ekle";
    labelInput.maxLength = 80;
    const labelLabel = element("label", "Yeni buton yazısı");
    labelLabel.append(labelInput);
    const pickStatus = element("p", "", "notice small");
    pickStatus.hidden = true;
    const focused = button("Odaktaki öğeyi seç");
    focused.hidden = true;
    const pickCancel = button("Seçimi iptal et", () => cancelPick?.());
    pickCancel.hidden = true;
    const pickerToolbar = element("section", undefined, "box");
    pickerToolbar.setAttribute("aria-label", "Sayfa hedefi seçimi");
    pickerToolbar.hidden = true;
    pickerToolbar.append(pickStatus, focused, pickCancel);
    const bindings = element("div");
    const issues = element("p", "", "error small issues");
    const controls = element("div", undefined, "row tools");
    const save = button("Taslağı kaydet", () => void saveDraft().catch(showError));
    const publish = button("Publish Changes", () => void publishChanges().catch(showError));
    publish.className = "primary";
    const reload = button("Sunucu taslağını yeniden yükle", () => void reloadDraft().catch(showError));
    reload.hidden = true;
    controls.append(save, publish, reload);
    body.append(element("h3", "Ürünler"), productForm, productList, element("h3", "Sepete ekleme noktaları"), selectLabel, button("Mevcut butonu seç", () => pick("existing")), placementLabel, labelLabel, button("Yeni buton için yer seç", () => pick("inserted")), bindings, issues);
    panel.append(element("p", "SEPET / ÖZEL TASLAK", "summary"), title, themeControl(), element("p", "Değişiklikler sadece bu pencerede görünür. Yayın için kontrol panelindeki açık onay gerekir.", "small"), status, message, body, controls, element("p", "Eşlemeler tam sayfa yoluna bağlıdır; sorgu ve hash ayrılmaz. iframe, gölge DOM ve iç içe etkileşimli hedefler desteklenmez. Kaydedilmemiş değişiklikler yeniden yüklemede kaybolur.", "small"), button("Düzenleyiciden çık", () => stopEditor("", true)));
    root.append(panel, pickerToolbar);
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
    function resetForm() { editingProduct = null; nameInput.value = ""; priceInput.value = ""; submitProduct.textContent = "Ürün ekle"; cancelEdit.hidden = true; }
    function renderState() {
      if (disposed) return;
      const dirty = canonical(working) !== canonical(saved.document);
      status.textContent = conflict ? "Çakışma · Yerel değişiklikler korundu" : publishing ? "Yayın onayı için kontrol paneline geçin" : saving ? "Taslak kaydediliyor…" : dirty ? "Kaydedilmemiş yerel değişiklikler" : `Taslak kaydedildi · Revizyon ${saved.revision}`;
      body.disabled = publishing;
      save.disabled = publishing || conflict || !!saving;
      publish.disabled = publishing || conflict || !!saving;
      reload.hidden = !conflict;
      reload.disabled = publishing || !!saving;
    }
    function preview() {
      draftDispose?.();
      draftDispose = mountDocument(working, "Özel taslak önizlemesi · Ziyaretçiler canlı sürümü görür", () => !disposed && authorized(), (items) => { issues.textContent = items.length ? "Hedef uyarıları: " + items.join(" · ") : ""; });
    }
    function renderLists() {
      productList.replaceChildren();
      const previous = selectedProduct.value;
      selectedProduct.replaceChildren();
      for (const product of working.products) {
        const option = element("option", product.name); option.value = product.id; selectedProduct.append(option);
        const row = element("div", undefined, "entry");
        row.append(element("strong", product.name), element("p", new Intl.NumberFormat("tr-TR", { style: "currency", currency: working.currency }).format(product.priceMinor / 100)));
        const actions = element("div", undefined, "row");
        actions.append(button("Düzenle", () => {
          if (publishing || !authorized()) return;
          editingProduct = product.id;
          nameInput.value = product.name;
          priceInput.value = `${Math.floor(product.priceMinor / 100)},${String(product.priceMinor % 100).padStart(2, "0")}`;
          submitProduct.textContent = "Ürünü güncelle";
          cancelEdit.hidden = false;
          nameInput.focus();
        }), button("Ürünü kaldır", () => change(() => {
          if (working.bindings.some((binding) => binding.productId === product.id)) throw new Error("Ürün eşlemelerde kullanılıyor. Önce eşlemelerini kaldırın.");
          working.products = working.products.filter((item) => item.id !== product.id);
          if (editingProduct === product.id) resetForm();
        })));
        row.append(actions); productList.append(row);
      }
      if (working.products.some((product) => product.id === previous)) selectedProduct.value = previous;
      if (!working.products.length) productList.append(element("p", "Henüz ürün yok. Bir ürün oluşturarak başlayın."));
      bindings.replaceChildren();
      for (const binding of working.bindings) {
        const target = binding.kind === "existing" ? binding.target : binding.anchor;
        const product = working.products.find((item) => item.id === binding.productId);
        const row = element("div", undefined, "entry");
        row.append(element("strong", product.name), element("p", `${binding.kind === "existing" ? "Mevcut buton" : "Yeni buton · " + target.placement} · ${target.pathname} · ${target.selector}`, "small"), button("Eşlemeyi kaldır", () => change(() => { working.bindings = working.bindings.filter((item) => item.id !== binding.id); })));
        bindings.append(row);
      }
    }
    function change(action) {
      if (disposed || publishing || !authorized()) return;
      try { action(); message.textContent = ""; renderLists(); preview(); renderState(); }
      catch (error) { showError(error); }
    }
    productForm.addEventListener("submit", (event) => {
      event.preventDefault();
      change(() => {
        const name = nameInput.value.trim();
        if (!text(name, 120)) throw new Error("Geçerli bir ürün adı girin.");
        const priceMinor = decimalMinor(priceInput.value.trim());
        if (editingProduct) working.products = working.products.map((product) => product.id === editingProduct ? { ...product, name, priceMinor } : product);
        else { if (working.products.length >= 200) throw new Error("En fazla 200 ürün oluşturulabilir."); working.products.push({ id: crypto.randomUUID(), name, priceMinor }); }
        resetForm();
      });
    });
    function pick(kind) {
      if (publishing || !authorized()) return;
      cancelPick?.();
      if (!selectedProduct.value) { showError(new Error("Önce bir ürün oluşturun ve seçin.")); return; }
      if (kind === "inserted" && !text(labelInput.value.trim(), 80)) { showError(new Error("Yeni buton yazısı girin.")); return; }
      const productId = selectedProduct.value;
      const insertPlacement = placement.value;
      const insertLabel = labelInput.value.trim();
      const abort = new AbortController();
      let candidate = document.activeElement;
      const highlight = element("div");
      owned.add(highlight);
      highlight.style.cssText = "position:fixed;pointer-events:none;border:3px solid #0485f7;border-radius:12px;background:#0485f71f;z-index:2147483645";
      document.body.append(highlight);
      function cleanup() {
        abort.abort(); highlight.remove(); focused.hidden = true; pickCancel.hidden = true; pickStatus.hidden = true; pickerToolbar.hidden = true; panel.hidden = false; cancelPick = null;
      }
      cancelPick = cleanup;
      pickStatus.hidden = false;
      focused.hidden = false;
      pickCancel.hidden = false;
      panel.hidden = true;
      pickerToolbar.hidden = false;
      pickStatus.textContent = "Sayfadaki hedefe tıklayın veya Tab ile odaklanıp Enter / Odaktaki öğeyi seç kullanın. Escape iptal eder.";
      function choose(node) {
        if (!authorized() || publishing) { cleanup(); return; }
        try {
          if (!node || isOwned(node) || node.getRootNode() !== document || !(kind === "existing" ? eligible(node) : insertionSafe(node, insertPlacement))) throw new Error("Bu hedef desteklenmiyor. Mevcut buton/link veya güvenli bir HTML alanı seçin.");
          const selection = selectorFor(node);
          const target = { pathname: location.pathname, selector: selection.selector };
          const binding = kind === "existing" ? { kind, id: crypto.randomUUID(), productId, target } : { kind, id: crypto.randomUUID(), productId, anchor: { ...target, placement: insertPlacement }, label: insertLabel };
          const next = { ...working, bindings: [...working.bindings, binding] };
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
        const node = kind === "existing" ? raw.closest("button,a[href],input[type=button],input[type=submit]") : raw;
        if (!node) return;
        const rect = node.getBoundingClientRect();
        highlight.style.left = rect.left + "px"; highlight.style.top = rect.top + "px"; highlight.style.width = rect.width + "px"; highlight.style.height = rect.height + "px";
      }, { capture: true, signal: abort.signal });
      document.addEventListener("focusin", (event) => { if (!isOwned(event.target)) candidate = event.composedPath()[0]; }, { capture: true, signal: abort.signal });
      document.addEventListener("click", (event) => {
        if (isOwned(event.target)) return;
        event.preventDefault(); event.stopImmediatePropagation();
        const raw = event.composedPath()[0];
        const node = raw instanceof HTMLElement && raw.getRootNode() === document ? kind === "existing" ? raw.closest("button,a[href],input[type=button],input[type=submit]") : raw : null;
        choose(node);
      }, { capture: true, signal: abort.signal });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); cleanup(); }
        else if (event.key === "Enter" && !isOwned(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); choose(event.composedPath()[0]); }
      }, { capture: true, signal: abort.signal });
    }
    async function readCurrent() {
      const current = await request("read");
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
        try { response = await request("save", { document: snapshot, expectedDraftRevision }); }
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
        renderState();
      }
    }
    function saveDraft() {
      if (saving) return saving;
      if (!authorized() || conflict) return Promise.reject(new Error("Kaydetmeden önce oturumu veya çakışmayı çözün."));
      message.textContent = "";
      saving = drainSaves().finally(() => { saving = null; renderState(); });
      renderState();
      return saving;
    }
    async function publishChanges() {
      if (publishing || conflict || !authorized()) return;
      cancelPick?.();
      publishing = true;
      message.textContent = "Son yerel değişiklikler kaydediliyor; ardından kontrol panelinde bu revizyonu onaylayın.";
      renderState();
      try {
        await saveDraft();
        const expectedDraftRevision = saved.revision;
        const result = await request("publish", { expectedDraftRevision });
        if (disposed) return;
        message.textContent = `Canlı sürüm yayınlandı · Revizyon ${result.live.revision}. Ziyaretçiler sonraki yüklemede görür.`;
      } catch (error) {
        if (error.code === "stale_draft") conflict = true;
        throw error;
      } finally { publishing = false; renderState(); }
    }
    async function reloadDraft() {
      if (!authorized() || publishing || saving) return;
      if (canonical(working) !== canonical(saved.document) && !window.confirm("Kaydedilmemiş yerel değişiklikler silinecek. Sunucu taslağı yeniden yüklensin mi?")) return;
      const current = await readCurrent();
      if (disposed) return;
      saved = clone(current.draft); working = clone(saved.document); conflict = false; resetForm(); message.textContent = "Sunucu taslağı yüklendi."; renderLists(); preview(); renderState();
    }
    renderLists();
    queueMicrotask(() => { if (!disposed) preview(); });
    renderState();
    return { dispose() { disposed = true; cancelPick?.(); draftDispose?.(); host.remove(); } };
  }
  window.addEventListener("message", receive);
  window.addEventListener("pageshow", () => { if (editor && authorized()) void request("check").catch(() => stopEditor("Düzenleyici bağlantısı yenilenemedi.")); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && editor && authorized()) void request("check").catch(() => stopEditor("Düzenleyici bağlantısı yenilenemedi.")); });
  window.addEventListener("pagehide", () => stopEditor("", true));
  void fetchPublic();
  if (opener) {
    sendHello();
    helloTimer = setInterval(sendHello, 500);
    connectionTimer = setTimeout(() => { if (!editor) stopEditor(hadHint ? "Düzenleyiciye bağlanılamadı. Kontrol panelini açık tutun ve Siteyi düzenle ile yeniden açın. COOP / opener ayarları bağlantıyı engelleyebilir." : ""); }, 12000);
  } else if (hadHint) {
    stopped = true;
    notice("Bu bağlantı düzenleme yetkisi vermez. Açık kontrol panelindeki Siteyi düzenle düğmesinden açın. Opener / COOP desteği gerekir.");
  }
})();
