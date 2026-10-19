import type { MerchantView } from "@sepetkit/contracts/merchant";
import type { Draft } from "@sepetkit/contracts/editor-document";
import type { EditorRelay, RelayState } from "./editor-relay";

type RelayOptions = {
  onState: (state: RelayState) => void;
  onDraft: (draft: Draft, merchant: MerchantView) => void;
  onPublished: (revision: number) => void;
};

export function createLazyEditorRelay(options: RelayOptions): EditorRelay {
  let relay: EditorRelay | null = null;
  let reserved: Window | null = null;
  let generation = 0;
  function stop() {
    generation++;
    try { reserved?.close(); } catch {}
    reserved = null;
    relay?.stop();
    window.removeEventListener("pagehide", stop);
    options.onState({ kind: "idle" });
  }
  function open({ merchant }: { merchant: MerchantView }) {
    stop();
    if (window.top !== window) { options.onState({ kind: "error", reason: "framed_dashboard" }); return; }
    try {
      const website = new URL(merchant.websiteUrl);
      if (!["http:", "https:"].includes(website.protocol) || website.username || website.password) throw new Error("invalid_input");
      const child = window.open("about:blank", "_blank");
      if (!child) { options.onState({ kind: "error", reason: "popup_blocked" }); return; }
      reserved = child;
      child.document.title = "SepetKit editörü açılıyor";
      window.addEventListener("pagehide", stop);
      options.onState({ kind: "connecting" });
      const current = generation;
      void import("./editor-relay").then(module => {
        if (current !== generation) return;
        if (child.closed) { stop(); options.onState({ kind: "error", reason: "popup_closed" }); return; }
        relay ??= module.createEditorRelay(options);
        reserved = null;
        relay.open({ merchant, child });
      }).catch(() => {
        if (current !== generation) return;
        stop();
        options.onState({ kind: "error", reason: "popup_unavailable" });
      });
    } catch {
      stop();
      options.onState({ kind: "error", reason: "popup_unavailable" });
    }
  }
  return {
    open,
    stop,
    confirmPublication() { relay?.confirmPublication(); },
    cancelPublication() { relay?.cancelPublication(); },
  };
}
