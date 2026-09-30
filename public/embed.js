(async () => {
  const script = document.currentScript;
  const merchantId = script?.dataset.sepetMerchant;
  const token = script?.dataset.sepetToken;
  if (!merchantId || !token || !document.body) return;

  const pageUrl = new URL(window.location.href);
  const previewValues = pageUrl.searchParams.getAll("commerce_preview");
  const publicBody = `${merchantId}:${token}`;
  let previewToken = null;
  if (previewValues.length) {
    previewToken = "invalid";
    if (previewValues.length === 1 && previewValues[0] &&
      previewValues[0].length <= 512 - publicBody.length - 1 &&
      new TextEncoder().encode(`${publicBody}:${previewValues[0]}`).length <= 512) {
      previewToken = previewValues[0];
    }
    pageUrl.searchParams.delete("commerce_preview");
    try {
      window.history.replaceState(window.history.state, "", pageUrl.href);
    } catch {
      previewToken = "invalid";
    }
  }

  const requestStarted = performance.now();
  const requestStartedAt = Date.now();
  const merchant = await fetch(new URL("/api/embed/seen", script.src), {
    method: "POST",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "text/plain" },
    body: previewToken === null ? publicBody : `${publicBody}:${previewToken}`,
  }).then((response) => response.ok ? response.json() : null).catch(() => null);
  if (!merchant || typeof merchant !== "object" || Array.isArray(merchant) ||
    (merchant.mode !== "live" && merchant.mode !== "preview") ||
    typeof merchant.name !== "string" || !merchant.name.trim() ||
    merchant.name.length > 120 || /[\u0000-\u001f\u007f]/.test(merchant.name) ||
    (merchant.currency !== "TRY" && merchant.currency !== "USD" && merchant.currency !== "EUR")) return;
  if (previewToken === "invalid" ||
    (merchant.mode === "preview") !== (previewToken !== null)) return;

  let previewDeadline = null;
  let previewDeadlineAt = null;
  if (merchant.mode === "preview") {
    if (!Number.isSafeInteger(merchant.previewTtlMs) || merchant.previewTtlMs <= 0 ||
      merchant.previewTtlMs > 1800000 ||
      !Number.isSafeInteger(merchant.previewExpiresAt) || merchant.previewExpiresAt <= 0) return;
    previewDeadline = requestStarted + merchant.previewTtlMs;
    previewDeadlineAt = Math.min(requestStartedAt + merchant.previewTtlMs, merchant.previewExpiresAt);
    if (performance.now() >= previewDeadline || Date.now() >= previewDeadlineAt) return;
  }

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:auto 20px 20px auto;z-index:2147483647";
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { font-family: system-ui, sans-serif; color: #f5f8f4; }
    button { font: inherit; cursor: pointer; }
    button:focus-visible { outline: 3px solid #a4f5bd; outline-offset: 3px; }
    .launcher { border: 1px solid #77b794; border-radius: 999px; background: #133c2d; color: #fff; padding: 13px 20px; box-shadow: 0 8px 28px #0005; }
    .launcher:hover { background: #20533d; }
    .preview { margin: 0 0 8px; border: 1px solid #77b794; border-radius: 8px; background: #13251c; color: #f5f8f4; padding: 8px 12px; font-size: 13px; text-align: center; }
    .backdrop { position: fixed; inset: 0; background: #07160eb3; }
    .panel { position: fixed; right: 20px; bottom: 80px; width: min(360px, calc(100vw - 40px)); box-sizing: border-box; border: 1px solid #456654; border-radius: 18px; background: #13251c; box-shadow: 0 20px 60px #0009; padding: 24px; }
    .panel[hidden], .backdrop[hidden] { display: none; }
    .head { display: flex; align-items: start; justify-content: space-between; gap: 16px; }
    h2 { margin: 0; font-size: 20px; line-height: 1.35; overflow-wrap: anywhere; }
    p { margin: 28px 0 8px; color: #c7d6ca; }
    .close { border: 1px solid #668274; border-radius: 8px; background: transparent; color: inherit; padding: 6px 10px; }
    @media (max-width: 420px) { .panel { right: 12px; bottom: 76px; width: calc(100vw - 24px); } }
  `;
  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "launcher";
  launcher.textContent = "Sepeti aç";
  launcher.setAttribute("aria-expanded", "false");
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  backdrop.hidden = true;
  const panel = document.createElement("section");
  panel.id = "sepet-cart";
  launcher.setAttribute("aria-controls", panel.id);
  panel.className = "panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Sepet");
  const heading = document.createElement("h2");
  heading.textContent = merchant.name;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "close";
  close.textContent = "Kapat";
  const head = document.createElement("div");
  head.className = "head";
  head.append(heading, close);
  const empty = document.createElement("p");
  empty.textContent = "Sepetiniz boş.";
  panel.append(head, empty);
  root.append(style, backdrop);
  if (merchant.mode === "preview") {
    const notice = document.createElement("div");
    notice.className = "preview";
    notice.textContent = "Önizleme · Süreli önizleme bağlantısı";
    root.append(notice);
  }
  root.append(launcher, panel);

  const listeners = new AbortController();
  const listenerOptions = { signal: listeners.signal };
  let expiryTimer;

  function removeWidget() {
    clearTimeout(expiryTimer);
    listeners.abort();
    host.remove();
  }

  function isActive() {
    if (listeners.signal.aborted) return false;
    if (previewDeadline !== null &&
      (performance.now() >= previewDeadline || Date.now() >= previewDeadlineAt)) {
      removeWidget();
      return false;
    }
    return true;
  }

  function setOpen(open) {
    if (!isActive()) return;
    panel.hidden = !open;
    backdrop.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) close.focus();
    else launcher.focus();
  }
  launcher.addEventListener("click", () => setOpen(true), listenerOptions);
  close.addEventListener("click", () => setOpen(false), listenerOptions);
  backdrop.addEventListener("click", () => setOpen(false), listenerOptions);
  root.addEventListener("keydown", (event) => {
    if (!isActive()) return;
    if (event.key === "Escape" && !panel.hidden) setOpen(false);
  }, listenerOptions);

  if (!isActive()) return;
  document.body.append(host);
  if (previewDeadline !== null) {
    window.addEventListener("pageshow", isActive, listenerOptions);
    document.addEventListener("visibilitychange", isActive, listenerOptions);
    expiryTimer = setTimeout(removeWidget, Math.max(0, Math.min(
      previewDeadline - performance.now(),
      previewDeadlineAt - Date.now(),
    )));
  }
})().catch(() => {});
