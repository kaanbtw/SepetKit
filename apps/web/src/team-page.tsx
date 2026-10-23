import { useEffect, useRef, useState } from "react";
import type { WorkspaceMerchant } from "@sepetkit/contracts/merchant";
import type { TeamMember } from "@sepetkit/contracts/team";
import { formatDateTime } from "@sepetkit/contracts/date-time";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Field, FieldLabel } from "./components/ui/field";
import { Confirmation, useDirty } from "./ui/application";
import { SurfaceDialog } from "./ui/surface-dialog";
import { ErrorNotice, Loading } from "./ui/loading";
import { api, ApiError, errorText } from "./ui/remote";
import { useCommerceResource } from "./commerce-resource";
import { teamPath } from "./panel-requests";
import { parseInvitationCommandResponse, parseTeamResponse } from "./team-response";

type ConfirmationTarget = { kind: "remove"; member: TeamMember } | { kind: "cancel"; id: string; email: string };
export function TeamPage({ merchant, disabled, onPendingChange }: { merchant: WorkspaceMerchant; disabled: boolean; onPendingChange: (pending: boolean) => void }) {
  const [revision, setRevision] = useState(0), [open, setOpen] = useState(false), [email, setEmail] = useState("");
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<ConfirmationTarget | null>(null), [discard, setDiscard] = useState(false), [now, setNow] = useState(Date.now);
  const busy = useRef(false);
  useDirty(open && email.length > 0, pending);
  const path = teamPath(merchant.id);
  const state = useCommerceResource(path, parseTeamResponse, revision);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  function close() { if (busy.current || disabled) return; if (email) setDiscard(true); else setOpen(false); }
  async function mutate(kind: "invite" | "resend" | "remove" | "cancel", id = "") {
    if (busy.current || disabled) return;
    busy.current = true; setPending(true); onPendingChange(true); setError(""); setNotice("");
    try {
      if (kind === "invite" || kind === "resend") {
        const result = parseInvitationCommandResponse(await api<unknown>(`${path}/invitations${kind === "resend" ? `/${encodeURIComponent(id)}/resend` : ""}`, { method: "POST", body: kind === "invite" ? JSON.stringify({ email }) : "{}" }));
        setNotice(result.invitation.delivery.kind === "sent" ? "Davet e-posta sağlayıcısına iletildi. Erişim, alıcının açık kabulünden sonra başlar." : "Davet oluşturuldu, e-posta gönderilemedi. Alıcı Davetler bölümünden kabul edebilir; e-postayı yeniden gönderebilirsiniz.");
        setEmail(""); setOpen(false);
      } else {
        await api<void>(`${path}/${kind === "remove" ? "members" : "invitations"}/${encodeURIComponent(id)}`, { method: "DELETE" });
        setConfirm(null); setNotice(kind === "remove" ? "Personelin mağaza erişimi kaldırıldı." : "Davet iptal edildi.");
      }
    } catch (cause) {
      setError(cause instanceof ApiError && cause.code === "invite_pending" ? "Bu adres için bekleyen bir davet var. Listeyi yenileyip yeniden gönderebilirsiniz." : cause instanceof ApiError && cause.code === "already_member" ? "Bu kişi mağaza ekibinde zaten yer alıyor." : cause instanceof ApiError && cause.code === "invite_cooldown" ? "Yeniden göndermek için en az 60 saniye bekleyin." : errorText(cause));
    } finally { setRevision(value => value + 1); busy.current = false; setPending(false); onPendingChange(false); }
  }
  const blocked = disabled || pending;
  return <section className="merchant-panel dashboard-page" aria-label="Ekip">
    <div className="merchant-section-heading"><p>Personel günlük operasyonları görüntüleyebilir, taslak ürünleri düzenleyebilir ve uygun siparişleri tamamlayabilir. Ekip, ayarlar, site düzenleyici, yayın ve ödemeler yalnızca mağaza sahibine açıktır.</p></div>
    <div className="merchant-actions"><Button disabled={blocked} onClick={() => { setError(""); setOpen(true); }}>Personel davet et</Button><Button variant="outline" disabled={blocked} onClick={() => setRevision(value => value + 1)}>Yenile</Button></div>
    <ErrorNotice message={error} />{notice && <p className="team-notice" role="status">{notice}</p>}
    {state.kind === "loading" ? <Loading /> : state.kind === "error" ? <ErrorNotice message={state.message} /> : <>
      <section className="dashboard-section">
      <h2>Ekip üyeleri</h2><div className="ui-table-wrap"><table className="ui-table"><caption className="sr-only">Mağaza ekibi</caption><thead><tr><th scope="col">Ad</th><th scope="col">E-posta</th><th scope="col">Rol</th><th scope="col">Katılma</th><th scope="col">İşlem</th></tr></thead><tbody>{state.data.members.map(member => <tr key={member.userId}><th scope="row">{member.name}</th><td>{member.email}</td><td>{member.role === "owner" ? "Mağaza sahibi" : "Personel"}</td><td>{formatDateTime(member.joinedAt, merchant.timeZone)}</td><td>{member.role === "staff" && <Button variant="outline" disabled={blocked} onClick={() => setConfirm({ kind: "remove", member })}>Erişimi kaldır</Button>}</td></tr>)}</tbody></table></div>
      </section><section className="dashboard-section">
      <h2>Davetler</h2>{state.data.invitations.length === 0 ? <p>Bekleyen davet yok.</p> : <div className="ui-table-wrap"><table className="ui-table"><caption className="sr-only">Personel davetleri</caption><thead><tr><th scope="col">E-posta</th><th scope="col">Durum</th><th scope="col">Son tarih</th><th scope="col">İşlemler</th></tr></thead><tbody>{state.data.invitations.map(invite => {
        const expired = invite.state === "expired" || invite.expiresAt <= now;
        const delivery = invite.delivery.kind === "sent" ? "E-posta sağlayıcısına iletildi" : invite.delivery.kind === "failed" ? "E-posta gönderilemedi" : invite.delivery.kind === "unknown" || invite.delivery.retryAt - 30_000 <= now ? "Gönderim sonucu bilinmiyor" : "E-posta gönderiliyor";
        return <tr key={invite.id}><th scope="row">{invite.email}</th><td>{expired ? "Süresi doldu" : `Kabul bekleniyor · ${delivery}`}</td><td>{formatDateTime(invite.expiresAt, merchant.timeZone)}</td><td><div className="merchant-actions">{expired ? <Button variant="outline" disabled={blocked} onClick={() => { setEmail(invite.email); setOpen(true); }}>Yeniden davet et</Button> : <><Button variant="outline" disabled={blocked || invite.delivery.retryAt > now} onClick={() => void mutate("resend", invite.id)}>{invite.delivery.retryAt > now ? `Yeniden gönder (${Math.ceil((invite.delivery.retryAt - now) / 1000)} sn)` : "Yeniden gönder"}</Button><Button variant="ghost" disabled={blocked} onClick={() => setConfirm({ kind: "cancel", id: invite.id, email: invite.email })}>İptal et</Button></>}</div></td></tr>;
      })}</tbody></table></div>}
      </section>
    </>}
    <SurfaceDialog open={open} onClose={close} title="Personel davet et" busy={blocked}>
      <form className="merchant-form" onSubmit={event => { event.preventDefault(); void mutate("invite"); }}><Field><FieldLabel htmlFor="team-email">E-posta</FieldLabel><Input id="team-email" type="email" required maxLength={254} autoComplete="email" value={email} disabled={blocked} onChange={event => setEmail(event.target.value)} /></Field><p>Rol: Personel. Davet yedi gün geçerlidir. Alıcı bu e-posta adresiyle giriş yapıp daveti kabul etmelidir. Giriş yapmak tek başına erişim vermez.</p><ErrorNotice message={error} /><Button type="submit" disabled={blocked || !email.trim()}>{pending ? "Gönderiliyor…" : "Davet gönder"}</Button><Button variant="outline" disabled={blocked} onClick={close}>Vazgeç</Button></form>
    </SurfaceDialog>
    <Confirmation open={discard} autoConfirm={false} title="Davet formundan vazgeçilsin mi?" onClose={() => setDiscard(false)} onConfirm={() => { setEmail(""); setDiscard(false); setOpen(false); }} busy={blocked} confirmLabel="Formu kapat"><p>Henüz gönderilmemiş e-posta adresi silinir.</p></Confirmation>
    <Confirmation open={confirm !== null} autoConfirm={false} title={confirm?.kind === "remove" ? "Personel erişimi kaldırılsın mı?" : "Davet iptal edilsin mi?"} onClose={() => { if (!busy.current) setConfirm(null); }} onConfirm={() => { if (confirm) void mutate(confirm.kind, confirm.kind === "remove" ? confirm.member.userId : confirm.id); }} busy={blocked} confirmLabel={confirm?.kind === "remove" ? "Erişimi kaldır" : "Daveti iptal et"}><p>{confirm?.kind === "remove" ? `${confirm.member.email} bu mağazaya yeni erişim sağlayamaz. Diğer mağazaları ve hesabı etkilenmez.` : confirm ? `${confirm.email} bu daveti artık kabul edemez.` : ""}</p><ErrorNotice message={error} /></Confirmation>
  </section>;
}
