import type { EditorRelay, RelayState } from "./editor-relay";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowUpRight01Icon, Globe02Icon, Link01Icon, FloppyDiskIcon, CheckmarkCircle01Icon, ShoppingBag01Icon, Loading03Icon } from "@hugeicons/core-free-icons";
import { Button } from "./components/ui/button";
import { ErrorNotice } from "./ui/loading";
import { StatusBadge } from "./ui/StatusBadge";

export function EditorPage({ merchant, relay, state, published, hidden, disabled }: { merchant: MerchantView; relay: EditorRelay; state: RelayState; published: number | null; hidden: boolean; disabled: boolean }) {
  const busy = disabled || state.kind === "connecting" || state.kind === "publishing" || state.kind === "publication-requested";
  const connected = state.kind === "connected" || state.kind === "publishing" || state.kind === "publication-requested";
  const working = state.kind === "connecting" || state.kind === "publishing";
  const guidance: Record<string, string> = { framed_dashboard: "Paneli ayrı bir sekmede doğrudan açın.", popup_blocked: "Editörü açmak için açılır pencereye izin verin.", popup_closed: "Editör penceresi kapandı. Kaydedilmiş taslak korunur.", connection_timeout: "Site bağlantısı zaman aşımına uğradı. Kurulum kodunu ve pencere güvenlik ayarlarını kontrol edin.", opener_unavailable: "Site güvenlik ayarları panel bağlantısını engelliyor. İki pencereyi açık tutun ve Cross-Origin-Opener-Policy ayarını kontrol edin.", stale_site: "Site bilgileri değişti. Güncel mağazayı yeniden yükleyin.", expired: "Düzenleme oturumu sona erdi. Yeni oturum açın.", unauthenticated: "Oturumunuz sona erdi. Yeniden giriş yapın." };
  const status = state.kind === "connecting" ? "Bağlantı kuruluyor" : state.kind === "publication-requested" ? "Yayın onayı bekleniyor" : state.kind === "publishing" ? `Sürüm ${state.revision} yayınlanıyor` : connected ? "Editör bağlı." : null;

  return <section hidden={hidden} className="merchant-panel merchant-editor-panel dashboard-page">
    <div className="dashboard-editor-launch" aria-busy={state.kind === "connecting" || state.kind === "publishing"}>
      <div className="dashboard-editor-site"><HugeiconsIcon icon={Globe02Icon} size={16} strokeWidth={1.75} aria-hidden="true" /><span title={merchant.websiteUrl}>{new URL(merchant.websiteUrl).host}</span></div>
      <div className="dashboard-editor-symbol" aria-hidden="true"><HugeiconsIcon icon={Globe02Icon} size={54} strokeWidth={1.25} /><span><HugeiconsIcon icon={ShoppingBag01Icon} size={22} strokeWidth={1.75} /></span></div>
      <h2>{connected ? "Editör sitenizde açık." : "Butonlarınızı satışa bağlayın."}</h2>
      <p className="dashboard-editor-intro">{connected ? "Alt araç çubuğundan Butonları eşle aracını açın. Ürün veya sepet butonunu sitenizin üzerinde seçin." : "Mevcut ürün ve sepet butonlarını sitenizde seçip eşleyin. Sitenizin tasarımı olduğu gibi kalır."}</p>
      <div className="merchant-actions dashboard-editor-actions">
        <Button disabled={busy} isPending={working} onClick={() => relay.open({ merchant })}>{working ? <HugeiconsIcon icon={Loading03Icon} className="animate-spin" size={18} aria-hidden="true" /> : <HugeiconsIcon icon={ArrowUpRight01Icon} size={18} strokeWidth={1.75} aria-hidden="true" />}{state.kind === "connecting" ? "Site açılıyor, bağlanıyor…" : state.kind === "publishing" ? "Değişiklikler yayınlanıyor…" : state.kind === "publication-requested" ? "Yayın onayı bekleniyor…" : connected ? "Editörü yeniden aç" : "Siteyi aç ve düzenle"}</Button>
        {state.kind !== "idle" && <Button variant="outline" disabled={disabled || state.kind === "publishing"} onClick={() => relay.stop()}>Düzenlemeyi bitir</Button>}
      </div>
      {(status !== null || published !== null) && <div className="dashboard-editor-connection" role="status" aria-live="polite">{status !== null && <StatusBadge verified={connected} label={status} />}{published !== null && <span>Sürüm {published} yayınlandı.</span>}</div>}
      <p className="dashboard-editor-window-note">Bağlantı için bu paneli açık tutun.</p>
      {state.kind === "error" && <div className="dashboard-editor-error"><ErrorNotice message={guidance[state.reason] ?? "Editör bağlantısı kurulamadı. Oturumu, site kurulumunu ve açılır pencere izinlerini kontrol edip yeniden açın."} /></div>}
    </div>
    <ol className="dashboard-editor-workflow" aria-label="Site düzenleme akışı">
      <li><span className="dashboard-editor-step-icon"><HugeiconsIcon icon={Link01Icon} size={21} strokeWidth={1.75} aria-hidden="true" /></span><div><h3>Butonu eşle</h3><p>Ürününüzü veya sepeti bağlayın.</p></div></li>
      <li><span className="dashboard-editor-step-icon"><HugeiconsIcon icon={FloppyDiskIcon} size={21} strokeWidth={1.75} aria-hidden="true" /></span><div><h3>Taslağı kaydet</h3><p>Yayındaki siteniz henüz değişmez.</p></div></li>
      <li><span className="dashboard-editor-step-icon"><HugeiconsIcon icon={CheckmarkCircle01Icon} size={21} strokeWidth={1.75} aria-hidden="true" /></span><div><h3>Onaylayıp yayınla</h3><p>Son kontrolü bu panelde yapın.</p></div></li>
    </ol>
  </section>;
}
