(() => {
  const script = document.currentScript;
  const merchantId = script?.dataset.sepetMerchant;
  const token = script?.dataset.sepetToken;
  if (!merchantId || !token || !document.body) return;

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
  heading.textContent = "Sepet";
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
  root.append(style, backdrop, launcher, panel);

  function setOpen(open) {
    panel.hidden = !open;
    backdrop.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) close.focus();
    else launcher.focus();
  }
  launcher.addEventListener("click", () => setOpen(true));
  close.addEventListener("click", () => setOpen(false));
  backdrop.addEventListener("click", () => setOpen(false));
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) setOpen(false);
  });

  fetch(new URL("/api/embed/seen", script.src), {
    method: "POST",
    mode: "cors",
    credentials: "omit",
    headers: { "Content-Type": "text/plain" },
    body: `${merchantId}:${token}`,
  }).then((response) => response.ok ? response.json() : null)
    .then((merchant) => {
      if (!merchant || typeof merchant.name !== "string") return;
      heading.textContent = merchant.name;
      document.body.append(host);
    }).catch(() => {});
})();
