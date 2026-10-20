import { useEffect, useState } from "react";
import type { BuyerOrderStatus } from "@sepetkit/contracts/commerce";
import { HugeiconsIcon } from "@hugeicons/react";
import { CreditCardIcon } from "@hugeicons/core-free-icons";
import { Button } from "./components/ui/button";
import { money } from "./ui/application";
import { ErrorNotice } from "./ui/loading";
import { api, errorText } from "./ui/remote";
import { parseCheckoutHandoff } from "./ui/checkout-handoff";
import type { BuyerCapability, CheckoutHandoff } from "./ui/checkout-handoff";
import brandLogo from "./assets/brand-logo.webp";

type Entry = { kind: "cart"; handoff: CheckoutHandoff } | { kind: "result"; capability: BuyerCapability } | { kind: "unavailable" };
function entry(): Entry {
  try {
    const decoded: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(location.hash.slice(1).replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0))));
    if (location.pathname === "/checkout/result") {
      if (!decoded || typeof decoded !== "object" || !("orderPublicId" in decoded) || typeof decoded.orderPublicId !== "string" || !("orderAccessToken" in decoded) || typeof decoded.orderAccessToken !== "string") return { kind: "unavailable" };
      return { kind: "result", capability: { orderPublicId: decoded.orderPublicId, orderAccessToken: decoded.orderAccessToken, statusUrl: `/api/public/orders/${encodeURIComponent(decoded.orderPublicId)}/status` } };
    }
    return { kind: "cart", handoff: parseCheckoutHandoff(decoded) };
  } catch { return { kind: "unavailable" }; }
}

export function CheckoutPage() {
  const [initial] = useState(entry);
  const [status, setStatus] = useState<BuyerOrderStatus | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (initial.kind !== "result") return;
    const capability = initial.capability;
    const controller = new AbortController();
    let timer: number | undefined;
    async function load() {
      try {
        const next = await api<BuyerOrderStatus>(capability.statusUrl, { signal: controller.signal, headers: { Authorization: `Bearer ${capability.orderAccessToken}` } });
        if (controller.signal.aborted) return;
        if (next.orderPublicId !== capability.orderPublicId || !["pending", "paid", "failed", "expired"].includes(next.status)) throw new Error("Sipariş durumu doğrulanamadı.");
        setStatus(next); setError("");
        if (next.status === "pending") timer = window.setTimeout(() => void load(), 10000);
      } catch (cause) { if (!controller.signal.aborted) setError(errorText(cause)); }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [initial, revision]);
  return <main className="checkout-shell"><section className="merchant-panel checkout-card payment-unavailable-checkout">
    <a className="merchant-brand" href="/landing/" aria-label="SepetKit ana sayfa"><img className="merchant-logo" src={brandLogo} alt="" width={600} height={200} /></a>
    <div className="payment-unavailable-icon" aria-hidden="true"><HugeiconsIcon icon={CreditCardIcon} size={32} strokeWidth={1.5} /></div>
    <header className="merchant-section-heading"><span className="payment-unavailable-label">Ödeme durumu · Kullanım dışı</span><h1>Ödemeler şu anda kullanım dışı.</h1><p>Ödeme işlemleri bu sürümde kullanıma açık değil. Kart veya alıcı bilgisi girmenize gerek yok.</p></header>
    <div className="payment-unavailable-note"><strong>Sepetiniz korunur.</strong><p>Ürünleri inceleyebilir, sepetinizi düzenleyebilirsiniz. Bu ekranda yeni sipariş veya ödeme işlemi başlatılmaz.</p></div>
    {initial.kind === "result" && <section className="payment-order-status" aria-labelledby="historical-order-title"><h2 id="historical-order-title">Kayıtlı sipariş</h2><p>Önceden oluşturulmuş siparişin durumu aşağıdadır. Yeni ödeme veya yeniden deneme yapılamaz.</p><ErrorNotice message={error} />{error && <Button variant="outline" onClick={() => setRevision(value => value + 1)}>Sipariş durumunu tekrar kontrol et</Button>}{status ? <div role="status"><strong>{status.status === "paid" ? "Ödeme doğrulanmış" : status.status === "failed" ? "Ödeme başarısız" : status.status === "expired" ? "Ödeme süresi dolmuş" : "Ödeme bekliyor"}</strong><p>{money(status.amountMinor, status.currency)} · Sipariş {status.orderPublicId}</p>{status.isTest && <p className="ui-test-badge">Test kaydı · Gerçek satış değildir.</p>}</div> : !error && <p role="status">Sipariş durumu yükleniyor…</p>}</section>}
    <a href={initial.kind === "cart" ? initial.handoff.returnUrl : "/landing/"} rel="noopener noreferrer" className="ui-return-link">{initial.kind === "cart" ? "Mağazaya dön" : "Ana sayfaya dön"}</a>
  </section></main>;
}
