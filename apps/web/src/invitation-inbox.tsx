import { useRef, useState } from "react";
import { Button } from "./components/ui/button";
import { ErrorNotice, Loading } from "./ui/loading";
import { api, errorText, invalidateInvitations } from "./ui/remote";
import { useDirty } from "./ui/application";
import { useCommerceResource } from "./commerce-resource";
import { parseAcceptInvitationResponse, parseInvitationInboxResponse } from "./team-response";
import { clearWorkspace } from "./workspace-request";

export function InvitationInbox({ onAccepted, onContinue, refreshSession }: { onAccepted: (merchantId: string) => void; onContinue: () => void; refreshSession: () => Promise<void> }) {
  const [revision, setRevision] = useState(0), [pending, setPending] = useState<string | null>(null), [error, setError] = useState("");
  const busy = useRef(false);
  useDirty(false, pending !== null);
  const state = useCommerceResource("/api/account/invitations", parseInvitationInboxResponse, revision);
  async function decide(id: string, action: "accept" | "decline") {
    if (busy.current) return;
    busy.current = true; setPending(id); setError("");
    try {
      const result = await api<unknown>(`/api/account/invitations/${encodeURIComponent(id)}/${action}`, { method: "POST", body: "{}" });
      const accepted = action === "accept" ? parseAcceptInvitationResponse(result) : null;
      invalidateInvitations(); clearWorkspace();
      await refreshSession();
      if (accepted) onAccepted(accepted.merchantId);
    } catch (cause) {
      setError(`${errorText(cause)} Davetler ve mağaza listesi yenileniyor. İşlemi otomatik tekrarlamıyoruz.`);
      invalidateInvitations(); clearWorkspace(); await refreshSession();
    } finally { setRevision(value => value + 1); busy.current = false; setPending(null); }
  }
  return <main className="merchant-setup-shell"><section className="merchant-setup" aria-labelledby="invitations-title">
    <header className="merchant-setup-heading"><h1 id="invitations-title">Davetler</h1><p>Yalnızca giriş yaptığınız doğrulanmış e-posta adresine gönderilmiş davetler gösterilir. Başka bir adrese gelen davet için çıkış yapıp o adresle giriş yapın.</p></header>
    <div className="merchant-setup-actions"><Button variant="outline" disabled={pending !== null} onClick={() => setRevision(value => value + 1)}>Davetleri yenile</Button><Button variant="outline" disabled={pending !== null} onClick={onContinue}>Devam et</Button></div><ErrorNotice message={error} />
    <div className="merchant-settings">{state.kind === "loading" ? <Loading /> : state.kind === "error" ? <ErrorNotice message={state.message} /> : state.data.invitations.length === 0 ? <p>Bekleyen davetiniz yok. Yeni bir davet aldıysanız listeyi yenileyin.</p> : state.data.invitations.map(invite => <article className="merchant-panel" key={invite.id}>
      <header className="merchant-section-heading"><h2>{invite.merchantName}</h2><p>{invite.websiteUrl}</p><p>{invite.email} · Son tarih: {new Date(invite.expiresAt).toLocaleString("tr-TR")}</p></header>
      <div className="merchant-state"><p>Personel olarak günlük operasyonları görüntüleyebilir, taslak ürünleri düzenleyebilir ve uygun siparişleri tamamlayabilirsiniz. Ekip, mağaza ayarları, site düzenleyici, yayın ve ödeme yönetimi mağaza sahibine aittir.</p><p>Giriş yapmak erişim vermez. Kabul et düğmesi bu mağazaya personel erişimi verir.</p></div>
      <div className="merchant-actions"><form onSubmit={event => { event.preventDefault(); void decide(invite.id, "accept"); }}><Button type="submit" disabled={pending !== null}>{pending === invite.id ? "İşleniyor…" : "Kabul et"}</Button></form><form onSubmit={event => { event.preventDefault(); void decide(invite.id, "decline"); }}><Button type="submit" variant="outline" disabled={pending !== null}>Reddet</Button></form></div>
    </article>)}</div>
  </section></main>;
}
