(() => {
  if (location.pathname === "/register") history.replaceState(null, "", `/login${location.search}${location.hash}`);
  let current = null;

  function refresh() {
    current?.controller.abort();
    const controller = new AbortController();
    const merchant = location.pathname === "/login" ? null : new URLSearchParams(location.search).get("merchant");
    const path = merchant === null ? "/api/workspace" : `/api/workspace?merchant=${encodeURIComponent(merchant)}`;
    const promise = fetch(path, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Oturum kontrol edilemedi. Lütfen tekrar deneyin.");
        const workspace = await response.json();
        controller.signal.throwIfAborted();
        return workspace;
      });
    current = { controller, promise };
    return promise;
  }

  window.sepetWorkspaceRequest = {
    read() { return current?.promise ?? refresh(); },
    refresh,
    clear() { current?.controller.abort(); current = null; },
  };

  if (location.pathname !== "/checkout" && location.pathname !== "/checkout/result") {
    void window.sepetWorkspaceRequest.read().catch(() => {});
    window.addEventListener("pagehide", () => current?.controller.abort());
  }
})();
