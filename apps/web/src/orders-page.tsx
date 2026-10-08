import { useEffect, useMemo, useState } from "react";
import type { EmailDeliveryStatus, OrderDetail, OrderNotification, OrdersResponse, OverviewResponse } from "@sepetkit/contracts/commerce";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { api, Choice, Confirmation, ErrorNotice, Loading, errorText, money, storePath, useRemote } from "./ui/application";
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
export function Overview({ merchantId, onNavigate }: { merchantId: string; onNavigate: (panel: string) => void }) {
  const [reload, setReload] = useState(0); const state = useRemote<OverviewResponse>(storePath(merchantId, '/overview'), reload);
  return (
    <section className="merchant-panel dashboard-page dashboard-overview">
      <div className="merchant-section-heading">
        <p>Gelir yalnızca doğrulanmış, canlı ve ödenmiş siparişlerden hesaplanır. Test ödemeleri dahil değildir.</p>
      </div>
      {state.kind === "loading" ? <Loading /> : state.kind === "error" ? <ErrorNotice message={state.message} /> : (
        <>
          <dl className="merchant-dashboard-summary ui-metrics dashboard-metrics">
            {state.data.revenue.map(item => (
              <div key={item.currency}>
                <dt>Canlı gelir · {item.currency}</dt>
                <dd>{money(item.amountMinor, item.currency)}</dd>
              </div>
            ))}
            {state.data.revenue.length === 0 && <div><dt>Canlı gelir</dt><dd>Henüz ödeme yok</dd></div>}
            <div><dt>Ödenmiş sipariş</dt><dd>{state.data.paidOrders}</dd></div>
            <div><dt>Bekleyen ödeme</dt><dd>{state.data.pendingOrders}</dd></div>
            <div><dt>Tamamlanmayı bekleyen</dt><dd>{state.data.unfulfilledOrders}</dd></div>
            <div><dt>Taslak / canlı ürün</dt><dd>{state.data.products} / {state.data.liveProducts}</dd></div>
            <div><dt>Düğme eşlemesi</dt><dd>{state.data.bindings}</dd></div>
          </dl>
          <div className="dashboard-overview-sections">
            <section className="dashboard-section" aria-labelledby="overview-setup-title">
              <h2 id="overview-setup-title">Kurulum kontrol listesi</h2>
              <ul className="ui-checklist dashboard-checklist">
                {state.data.checklist.map(item => (
                  <li key={item.id}>
                    <span aria-label={item.complete ? "Tamamlandı" : "Bekliyor"}>{item.complete ? "✓" : "○"}</span>
                    <span>{item.label}</span>
                    <Button variant="ghost" onClick={() => onNavigate(item.id.includes("product") ? "store" : item.id.includes("payment") ? "payments" : item.id.includes("binding") ? "editor" : "site")}>Aç</Button>
                  </li>
                ))}
              </ul>
            </section>
            <section className="dashboard-section" aria-labelledby="overview-orders-title">
              <h2 id="overview-orders-title">Son siparişler</h2>
              {state.data.recentOrders.length === 0 ? (
                <p className="ui-empty">Henüz sipariş yok. Ödeme kurulumunu tamamlayıp test siparişi başlatın.</p>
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
              <Button onClick={() => onNavigate("orders")}>Tüm siparişler</Button>
            </section>
          </div>
        </>
      )}
      <Button variant="link" onClick={() => setReload(value => value + 1)}>Güncel bilgileri yükle</Button>
    </section>
  );
}
export function OrdersPage({ merchantId, timeZone }: { merchantId: string; timeZone: string }) {
  const [query, setQuery] = useState(''); const [search, setSearch] = useState(''); const [status, setStatus] = useState(''); const [mode, setMode] = useState(''); const [cursor, setCursor] = useState(''); const [history, setHistory] = useState<string[]>([]); const [reload, setReload] = useState(0); const [selected, setSelected] = useState(''); const [confirm, setConfirm] = useState(false); const [pending, setPending] = useState(false); const [error, setError] = useState('');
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
  return <section className="merchant-panel dashboard-page"><div className="merchant-section-heading"><h2>Sipariş listesi</h2><p>Ödeme durumu sağlayıcı tarafından doğrulanır. Siparişi tamamlamak ödeme durumunu değiştirmez. Tarihler ve gün filtreleri: {timeZone}.</p></div>
    <div className="ui-toolbar"><Input aria-label="Sipariş adı, e-posta veya numarası ara" type="search" value={query} onChange={event => setQuery(event.target.value)} /><Choice label="Ödeme durumu" value={status} options={[{ id: '', label: 'Tüm durumlar' }, ...Object.entries(paymentLabels).map(([id, label]) => ({ id, label }))]} onChange={value => { setStatus(value); setCursor(''); setHistory([]); }} /><Choice label="Ödeme modu" value={mode} options={[{ id: '', label: 'Tümü' }, { id: 'live', label: 'Canlı' }, { id: 'test', label: 'Test' }]} onChange={value => { setMode(value); setCursor(''); setHistory([]); }} />
      <label>Başlangıç günü<Input type="date" aria-label="Başlangıç günü" min="1970-01-01" value={from} onChange={event => { setFrom(event.target.value); setCursor(''); setHistory([]); }} /></label>
      <label>Bitiş günü<Input type="date" aria-label="Bitiş günü" min="1970-01-01" value={to} onChange={event => { setTo(event.target.value); setCursor(''); setHistory([]); }} /></label>
      <Button variant="outline" onClick={() => setReload(value => value + 1)}>Yenile</Button></div><ErrorNotice message={dateError || error} />
    {dateError ? null : state.kind === 'loading' ? <Loading /> : state.kind === 'error' ? <ErrorNotice message={state.message} /> : <><div className="ui-table-wrap"><table className="ui-table"><thead><tr><th>Sipariş</th><th>Müşteri</th><th>Tutar</th><th>Ödeme</th><th>Tamamlama</th><th>Detay</th></tr></thead><tbody>{state.data.items.map(order => <tr key={order.id}><th scope="row">{order.orderPublicId}<small>{formatDateTime(order.createdAt, timeZone)}</small></th><td>{order.customerName}<small>{order.customerEmail}</small></td><td>{money(order.amountMinor, order.currency)}{order.isTest && <small className="ui-test-badge">TEST</small>}</td><td>{paymentLabels[order.paymentStatus]}</td><td>{order.fulfillmentStatus === 'fulfilled' ? 'Tamamlandı' : 'Bekliyor'}</td><td><Button variant="ghost" onClick={() => { setSelected(order.id); setError(''); }}>Aç</Button></td></tr>)}</tbody></table></div>{state.data.items.length === 0 && <p className="ui-empty">Bu filtrelerle sipariş bulunamadı. İlk test siparişinizi Ödeme ayarları bölümünden başlatabilirsiniz.</p>}<nav className="merchant-actions" aria-label="Sipariş sayfaları"><Button disabled={history.length === 0} variant="outline" onClick={() => { setCursor(history.at(-1) ?? ''); setHistory(value => value.slice(0, -1)); }}>Önceki</Button><span>Sayfa {history.length + 1}</span><Button disabled={!state.data.nextCursor} variant="outline" onClick={() => { if (state.data.nextCursor) { setHistory(value => [...value, cursor]); setCursor(state.data.nextCursor); } }}>Sonraki</Button></nav></>}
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
