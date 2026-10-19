import { useEffect, useMemo, useState } from "react";
import type { EmailDeliveryStatus, OrderDetail, OrderNotification, OrdersResponse, OverviewResponse, PaymentSettingsResponse } from "@sepetkit/contracts/commerce";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import type { Remote } from "./ui/remote";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Choice, Confirmation, money } from "./ui/application";
import { ErrorNotice, Loading } from "./ui/loading";
import { api, errorText, storePath, useRemote } from "./ui/remote";
import { formatDateTime, localDayBoundary } from "@sepetkit/contracts/date-time";

const paymentLabels = { pending: 'Bekliyor', paid: 'Ödendi', failed: 'Başarısız', expired: 'Süresi doldu' };
const deliveryLabels: Readonly<Record<EmailDeliveryStatus, string>> = {
  sent: "Sağlayıcı kabul etti; teslimat bekleniyor",
  delivered: "Alıcı sunucusuna teslim edildi",
  delayed: "Teslimat gecikti",
  bounced: "Alıcı sunucusu kalıcı olarak reddetti",
  complained: "Alıcı spam olarak bildirdi",
  failed: "Sağlayıcı gönderimi tamamlayamadı",
  suppressed: "Resend alıcıyı engelledi",
};
const notificationLabels = {
  pending: "Gönderim kuyruğunda",
  leased: "Gönderiliyor",
  sent: "Sağlayıcı kabul etti; teslimat henüz doğrulanmadı",
  held: "Otomatik gönderim durduruldu",
};
function OrderNotifications({ items }: { items: readonly OrderNotification[] }) {
  return (
    <section aria-label="E-posta bildirimleri">
      <h4>E-posta bildirimleri</h4>
      <p>Sağlayıcının kabulü gelen kutusuna teslimat anlamına gelmez. Test siparişlerinin iletileri TEST olarak işaretlenir.</p>
      {items.length === 0 ? <p>Bildirimler yalnızca doğrulanmış ödeme sonrasında oluşturulur.</p> : (
        <ul>
          {items.map(item => (
            <li key={item.kind}>
              <strong>{item.kind === "customer_paid" ? "Müşteri ödeme onayı" : "Mağaza sipariş bildirimi"}</strong>
              <p>{item.deliveryStatus ? deliveryLabels[item.deliveryStatus] : notificationLabels[item.status]}</p>
              <small>Gönderim denemesi: {item.attempts}</small>
              {(item.status === "held" || item.deliveryStatus === "bounced" || item.deliveryStatus === "suppressed" ||
                item.deliveryStatus === "complained" || item.deliveryStatus === "failed") && (
                <p>Platform desteğine başvurun. Gönderici alan adı doğrulaması ve Resend engellenen alıcı listesi kontrol edilmeli; otomatik yeniden gönderim zorlanmaz.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
export type OrdersFilter = '' | 'pending' | 'paid' | 'failed' | 'expired' | 'awaiting_fulfillment';

const checklistPanels: Readonly<Record<string, string>> = { site: "site", products: "store", bindings: "editor", publish: "site", payment: "payments" };

export function Overview({ merchant, payments, revision, onNavigate, onOpenOrders }: { merchant: MerchantView; payments: Remote<PaymentSettingsResponse>; revision: number; onNavigate: (panel: string) => void; onOpenOrders: (filter: OrdersFilter) => void }) {
  const [reload, setReload] = useState(0);
  const state = useRemote<OverviewResponse>(storePath(merchant.id, '/overview'), reload + revision);
  const paymentSettings = payments.kind === "ready" ? payments.data : null;
  const testReady = paymentSettings?.configured && paymentSettings.readiness;
  const liveReady = testReady && paymentSettings?.mode === "live" && paymentSettings.livePaymentsAllowed;
  const pendingPublication = merchant.status !== "live" || merchant.draftRevision !== merchant.liveRevision;
  return (
    <section className="merchant-panel dashboard-page dashboard-overview">
      <div className="merchant-section-heading">
        <p>Gelir ve ödenmiş sipariş sayısı yalnızca gerçek ödemeleri içerir. Test ödemeleri bu toplamlara dahil değildir.</p>
      </div>
      {state.kind === "loading" ? <Loading /> : state.kind === "error" ? <ErrorNotice message={state.message} /> : (
        <>
          <dl className="merchant-dashboard-summary ui-metrics dashboard-metrics">
            <div>
              <dt>Toplam canlı gelir</dt>
              <dd><button type="button" className="dashboard-metric-link" aria-label="Canlı gelirle ilgili ödenmiş siparişleri gör" onClick={() => onOpenOrders('paid')}>
                {state.data.revenue.length === 0 ? "Henüz ödeme yok" : state.data.revenue.map(item => <span key={item.currency}>{money(item.amountMinor, item.currency)}</span>)}
              </button></dd>
            </div>
            <div><dt>Ödenmiş sipariş</dt><dd><button type="button" className="dashboard-metric-link" aria-label={`${state.data.paidOrders} ödenmiş canlı siparişi gör`} onClick={() => onOpenOrders('paid')}>{state.data.paidOrders}</button></dd></div>
            <div><dt>Tamamlanmayı bekleyen</dt><dd><button type="button" className="dashboard-metric-link" aria-label={`${state.data.unfulfilledOrders} tamamlanmayı bekleyen siparişi gör`} onClick={() => onOpenOrders('awaiting_fulfillment')}>{state.data.unfulfilledOrders}</button></dd></div>
          </dl>
          <div className="dashboard-overview-sections">
            <section className="dashboard-section" aria-labelledby="overview-orders-title">
              <h2 id="overview-orders-title">Son siparişler</h2>
              {state.data.recentOrders.length === 0 ? (
                <div className="ui-empty">
                  <p>{payments.kind !== "ready" ? "Henüz sipariş yok. Ödeme durumunu ödeme ayarlarından kontrol edebilirsiniz." : liveReady ? "Henüz sipariş yok. Siteniz gerçek ödeme almaya hazır; isterseniz önce test ödemesiyle akışı kontrol edin." : testReady ? "Henüz sipariş yok. Ödeme akışını test edebilirsiniz; test ödemeleri gerçek satış sayılmaz." : paymentSettings?.configured ? "Henüz sipariş yok. İlk ödemeden önce ödeme ayarlarındaki eksik adımları kontrol edin." : "Henüz sipariş yok. İlk test ödemesi için ödeme bilgilerinizi ekleyin."}</p>
                  <Button variant="outline" onClick={() => onNavigate("payments")}>{testReady ? "Test ödemesi ekranını aç" : "Ödeme ayarlarını aç"}</Button>
                </div>
              ) : (
                <ul className="ui-checkout-items dashboard-recent-orders">
                  {state.data.recentOrders.map(order => (
                    <li key={order.id}>
                      <span>{order.customerName} · {order.isTest ? "Test · " : ""}{paymentLabels[order.paymentStatus]}</span>
                      <strong>{money(order.amountMinor, order.currency)}</strong>
                    </li>
                  ))}
                </ul>
              )}
              <Button onClick={() => onOpenOrders('')}>Tüm siparişler</Button>
            </section>
            <dl className="dashboard-store-summary">
              <div><dt>Bekleyen ödeme · test dahil</dt><dd><button type="button" className="dashboard-metric-link" aria-label={`${state.data.pendingOrders} bekleyen ödemeyi gör, test dahil`} onClick={() => onOpenOrders('pending')}>{state.data.pendingOrders}</button></dd></div>
              <div><dt>Taslak / canlı ürün</dt><dd>{state.data.products} / {state.data.liveProducts}</dd></div>
              <div><dt>Düğme eşlemesi</dt><dd>{state.data.bindings}</dd></div>
              <div><dt>Yayın durumu</dt><dd>{merchant.liveRevision === 0 ? "Henüz yayınlanmadı" : pendingPublication ? "Yayınlanmamış değişiklikler var" : "Değişiklikler yayında"}</dd></div>
              <div><dt>Ödeme durumu</dt><dd>{payments.kind === "loading" ? "Yükleniyor…" : payments.kind === "error" ? "Ödeme durumu alınamadı" : liveReady ? "Gerçek ödemelere hazır" : testReady ? "Test ödemesine hazır · gerçek satış kapalı" : "Ödeme için hazırlık gerekiyor"}</dd></div>
            </dl>
          </div>
          <details key={`${merchant.id}:${state.data.checklist.every(item => item.complete)}`} className="dashboard-section dashboard-setup" open={state.data.checklist.some(item => !item.complete) ? true : undefined}>
            <summary>{state.data.checklist.every(item => item.complete) ? "Kurulum tamamlandı" : "Kurulumu tamamlayın"} · {state.data.checklist.filter(item => item.complete).length}/{state.data.checklist.length} adım</summary>
            <p>{payments.kind !== "ready" ? "Kurulum adımlarınızı buradan inceleyebilirsiniz. Güncel ödeme durumu ödeme ayarlarında gösterilir." : liveReady ? "Mağazanız gerçek ödemelere hazır." : testReady ? "Test ödemesine hazırsınız. Gerçek satış için canlı ödeme ayarları gerekir." : "Ödeme almadan önce eksik adımları tamamlayın."}</p>
            <ul className="ui-checklist dashboard-checklist">
              {state.data.checklist.map(item => (
                <li key={item.id}>
                  <span aria-label={item.complete ? "Tamamlandı" : "Bekliyor"}>{item.complete ? "✓" : "○"}</span>
                  <span>{item.label}</span>
                  {checklistPanels[item.id] && <Button variant="ghost" onClick={() => onNavigate(checklistPanels[item.id] ?? "site")}>Aç</Button>}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      <Button variant="link" onClick={() => setReload(value => value + 1)}>Güncel bilgileri yükle</Button>
    </section>
  );
}
export function OrdersPage({ merchantId, timeZone, initialFilter = '' }: { merchantId: string; timeZone: string; initialFilter?: OrdersFilter }) {
  const [query, setQuery] = useState(''); const [search, setSearch] = useState(''); const [status, setStatus] = useState<string>(initialFilter); const [mode, setMode] = useState(initialFilter === 'paid' || initialFilter === 'awaiting_fulfillment' ? 'live' : ''); const [cursor, setCursor] = useState(''); const [history, setHistory] = useState<string[]>([]); const [reload, setReload] = useState(0); const [selected, setSelected] = useState(''); const [confirm, setConfirm] = useState(false); const [pending, setPending] = useState(false); const [error, setError] = useState('');
  useEffect(() => { setStatus(initialFilter); if (initialFilter === 'paid' || initialFilter === 'awaiting_fulfillment') setMode('live'); setCursor(''); setHistory([]); setSelected(''); setConfirm(false); }, [initialFilter, merchantId]);
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  useEffect(() => { const timer = window.setTimeout(() => { setSearch(query); setCursor(''); setHistory([]); }, 300); return () => window.clearTimeout(timer); }, [query]);
  const dateRange = useMemo(() => {
    try {
      if (from && to && from > to) throw new TypeError("invalid_date_range");
      return { from: from ? String(localDayBoundary(from, timeZone)) : "", to: to ? String(localDayBoundary(to, timeZone, true)) : "", error: "" };
    } catch { return { from: "", to: "", error: "Geçerli bir tarih aralığı seçin; başlangıç günü bitişten sonra olamaz." }; }
  }, [from, to, timeZone]);
  const dateError = dateRange.error;
  const params = new URLSearchParams({ limit: '25', q: search, status, mode, cursor });
  if (dateRange.from) params.set("from", dateRange.from);
  if (dateRange.to) params.set("to", dateRange.to);
  const state = useRemote<OrdersResponse>(dateError ? null : storePath(merchantId, `/orders?${params}`), reload);
  const detail = useRemote<OrderDetail>(selected ? storePath(merchantId, `/orders/${encodeURIComponent(selected)}`) : null, reload);
  async function fulfill() { if (!selected || pending) return; setPending(true); setError(''); try { await api<{ order: OrderDetail }>(storePath(merchantId, `/orders/${encodeURIComponent(selected)}/fulfill`), { method: 'POST', body: '{}' }); setConfirm(false); setReload(value => value + 1); } catch (error) { setError(errorText(error)); } finally { setPending(false); } }
  return <section className="merchant-panel dashboard-page"><div className="merchant-section-heading"><p>Ödemeyi sağlayıcı doğrular; tamamlama ürünün teslimini veya hizmetin bitişini belirtir. Tarihler: {timeZone}.</p></div>
    {status === 'awaiting_fulfillment' && <div className="dashboard-orders-queue"><p>Yalnızca ödenmiş, canlı ve henüz tamamlanmamış siparişler gösterilir.</p><Button variant="outline" onClick={() => { setStatus(''); setCursor(''); setHistory([]); }}>İş kuyruğunu kapat</Button></div>}
    <div className="ui-toolbar"><Input aria-label="Sipariş adı, e-posta veya numarası ara" type="search" value={query} onChange={event => setQuery(event.target.value)} /><Choice label="Sipariş durumu" value={status} options={[{ id: '', label: 'Tüm durumlar' }, { id: 'awaiting_fulfillment', label: 'Tamamlanmayı bekleyen canlı ödemeler' }, ...Object.entries(paymentLabels).map(([id, label]) => ({ id, label })), { id: 'fulfilled', label: 'Tamamlandı' }, { id: 'unfulfilled', label: 'Tamamlanmadı · tüm ödemeler' }]} onChange={value => { setStatus(value); setCursor(''); setHistory([]); }} /><Choice label="Ödeme modu" value={mode} options={[{ id: '', label: 'Tümü' }, { id: 'live', label: 'Canlı' }, { id: 'test', label: 'Test' }]} onChange={value => { setMode(value); setCursor(''); setHistory([]); }} />
      <label>Başlangıç günü<Input type="date" aria-label="Başlangıç günü" min="1970-01-01" value={from} onChange={event => { setFrom(event.target.value); setCursor(''); setHistory([]); }} /></label>
      <label>Bitiş günü<Input type="date" aria-label="Bitiş günü" min="1970-01-01" value={to} onChange={event => { setTo(event.target.value); setCursor(''); setHistory([]); }} /></label>
      <Button variant="outline" onClick={() => setReload(value => value + 1)}>Yenile</Button></div><ErrorNotice message={dateError || error} />
    {dateError ? null : state.kind === 'loading' ? <Loading /> : state.kind === 'error' ? <ErrorNotice message={state.message} /> : <><div className="ui-table-wrap"><table className="ui-table"><thead><tr><th>Sipariş</th><th>Müşteri</th><th>Tutar</th><th>Ödeme</th><th>Tamamlama</th><th>Detay</th></tr></thead><tbody>{state.data.items.map(order => <tr key={order.id}><th scope="row">{order.orderPublicId}<small>{formatDateTime(order.createdAt, timeZone)}</small></th><td>{order.customerName}<small>{order.customerEmail}</small></td><td>{money(order.amountMinor, order.currency)}{order.isTest && <small className="ui-test-badge">TEST</small>}</td><td>{paymentLabels[order.paymentStatus]}</td><td>{order.fulfillmentStatus === 'fulfilled' ? 'Tamamlandı' : 'Bekliyor'}</td><td><Button variant="ghost" onClick={() => { setSelected(order.id); setError(''); }}>Aç</Button></td></tr>)}</tbody></table></div>{state.data.items.length === 0 && <p className="ui-empty">{status === 'awaiting_fulfillment' ? 'Tamamlanmayı bekleyen canlı sipariş yok.' : status || mode || search || from || to ? 'Bu filtrelerle sipariş bulunamadı.' : 'Henüz sipariş yok. İlk test siparişinizi Ödemeler ekranından başlatabilirsiniz.'}</p>}<nav className="merchant-actions" aria-label="Sipariş sayfaları"><Button disabled={history.length === 0} variant="outline" onClick={() => { setCursor(history.at(-1) ?? ''); setHistory(value => value.slice(0, -1)); }}>Önceki</Button><span>Sayfa {history.length + 1}</span><Button disabled={!state.data.nextCursor} variant="outline" onClick={() => { if (state.data.nextCursor) { setHistory(value => [...value, cursor]); setCursor(state.data.nextCursor); } }}>Sonraki</Button></nav></>}
    {selected && <section className="ui-order-detail dashboard-section" aria-label="Sipariş ayrıntısı">
      <Button variant="outline" onClick={() => setSelected('')}>Detayı kapat</Button>
      {detail.kind === 'loading' ? <Loading /> : detail.kind === 'error' ? <ErrorNotice message={detail.message} /> : <>
        <h3>Sipariş {detail.data.orderPublicId}</h3>
        {detail.data.isTest && <p className="ui-test-badge">TEST SİPARİŞİ</p>}
        <dl className="ui-detail-grid">
          <div><dt>Ödeme</dt><dd>{paymentLabels[detail.data.paymentStatus]}</dd></div>
          <div><dt>Tamamlama</dt><dd>{detail.data.fulfillmentStatus === 'fulfilled' ? 'Tamamlandı' : 'Bekliyor'}</dd></div>
          <div><dt>Müşteri</dt><dd>{detail.data.customer.name}<br />{detail.data.customer.email}<br />{detail.data.customer.phone}</dd></div>
          <div><dt>Adres</dt><dd>{detail.data.customer.address}</dd></div>
          <div><dt>Yayın sürümü</dt><dd>{detail.data.publicationRevision}</dd></div>
          <div><dt>Oluşturulma</dt><dd>{formatDateTime(detail.data.createdAt, timeZone)}</dd></div>
          <div><dt>Ödeme doğrulaması</dt><dd>{formatDateTime(detail.data.paidAt, timeZone)}</dd></div>
          <div><dt>Tamamlama</dt><dd>{formatDateTime(detail.data.fulfilledAt, timeZone)}</dd></div>
          <div><dt>Onay zamanı</dt><dd>{formatDateTime(detail.data.consentAt, timeZone)}</dd></div>
        </dl>
        <ul className="ui-checkout-items">{detail.data.items.map(item => <li key={item.productId}><span>{item.name} × {item.quantity}</span><strong>{money(item.unitPriceMinor * item.quantity, detail.data.currency)}</strong></li>)}</ul>
        <strong>Toplam {money(detail.data.amountMinor, detail.data.currency)}</strong>
        <h4>Ödeme denemeleri</h4>
        <ul>{detail.data.attempts.map(attempt => <li key={attempt.attemptNumber}>Deneme {attempt.attemptNumber} · {attempt.status} · Sağlayıcı referansı {attempt.merchantOid} · Oluşturulma {formatDateTime(attempt.createdAt, timeZone)} · Sonuç {formatDateTime(attempt.settledAt, timeZone)}</li>)}</ul>
        <OrderNotifications items={detail.data.notifications} />
        <Button disabled={pending || detail.data.isTest || detail.data.paymentStatus !== 'paid' || detail.data.fulfillmentStatus === 'fulfilled'} onClick={() => setConfirm(true)}>Siparişi tamamlandı işaretle</Button>
      </>}
    </section>}
    <Confirmation open={confirm} title="Sipariş tamamlansın mı?" onClose={() => setConfirm(false)} onConfirm={() => void fulfill()} busy={pending} confirmLabel="Tamamlandı işaretle"><p>Bu elle tamamlama işlemi ürünlerin teslim edildiğini / hizmetin tamamlandığını belirtir. Ödeme durumunu değiştirmez.</p></Confirmation>
  </section>;
}
