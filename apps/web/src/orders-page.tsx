import { useEffect, useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { CreditCardIcon, PackageIcon, ShoppingBag01Icon, UserCircleIcon } from "@hugeicons/core-free-icons";
import type { EmailDeliveryStatus, OrderDetail, OrderNotification } from "@sepetkit/contracts/commerce";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Choice, Confirmation, money } from "./ui/application";
import { ErrorNotice, Loading } from "./ui/loading";
import { api, errorText, storePath } from "./ui/remote";
import { useCommerceResource } from "./commerce-resource";
import { parseOrderDetail, parseOrdersResponse } from "./commerce-response";
import { formatDateTime, localDayBoundary } from "@sepetkit/contracts/date-time";
import { initialOrdersMode, ordersPath } from "./panel-requests";
import type { OrdersFilter } from "./panel-requests";
import { SurfaceDialog } from "./ui/surface-dialog";
import "./order-detail.css";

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
function OrderNotifications({ items, timeZone, demoMode }: { items: readonly OrderNotification[]; timeZone: string; demoMode: boolean }) {
  return (
    <details className="dashboard-order-disclosure">
      <summary>E-posta bildirimleri <span>{items.length}</span></summary>
      <div className="dashboard-order-disclosure-body">
        <p className="dashboard-order-note">Sağlayıcının kabulü gelen kutusuna teslimat anlamına gelmez.{!demoMode && " Test siparişlerinin iletileri TEST olarak işaretlenir."}</p>
        {items.length === 0 ? <p className="dashboard-order-note">Bildirimler yalnızca doğrulanmış ödeme sonrasında oluşturulur.</p> : (
          <ul className="dashboard-order-history">
            {items.map(item => (
              <li key={item.kind}>
                <div className="dashboard-order-history-heading">
                  <h4>{item.kind === "customer_paid" ? "Müşteri ödeme onayı" : "Mağaza sipariş bildirimi"}</h4>
                  <span className="dashboard-order-status">{notificationLabels[item.status]}</span>
                </div>
                <dl className="dashboard-order-facts">
                  <div><dt>Teslimat</dt><dd>{item.deliveryStatus ? deliveryLabels[item.deliveryStatus] : "Henüz teslimat bilgisi yok"}</dd></div>
                  <div><dt>Gönderim denemesi</dt><dd>{item.attempts}</dd></div>
                  <div><dt>Sağlayıcı kabul zamanı</dt><dd>{formatDateTime(item.sentAt, timeZone)}</dd></div>
                  {item.errorCode && <div><dt>Hata kodu</dt><dd>{item.errorCode}</dd></div>}
                </dl>
                {(item.status === "held" || item.deliveryStatus === "bounced" || item.deliveryStatus === "suppressed" ||
                  item.deliveryStatus === "complained" || item.deliveryStatus === "failed") && (
                  <p className="dashboard-order-warning">Platform desteğine başvurun. Gönderici alan adı doğrulaması ve Resend engellenen alıcı listesi kontrol edilmeli; otomatik yeniden gönderim zorlanmaz.</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

export function OrdersPage({ merchantId, timeZone, initialFilter = '' }: { merchantId: string; timeZone: string; initialFilter?: OrdersFilter }) {
  const [query, setQuery] = useState(''); const [search, setSearch] = useState(''); const [status, setStatus] = useState<string>(initialFilter); const [mode, setMode] = useState<string>(() => initialOrdersMode(initialFilter)); const [cursor, setCursor] = useState(''); const [history, setHistory] = useState<string[]>([]); const [reload, setReload] = useState(0); const [selected, setSelected] = useState(''); const [confirm, setConfirm] = useState(false); const [pending, setPending] = useState(false); const [error, setError] = useState('');
  useEffect(() => { setStatus(initialFilter); if (initialFilter === 'paid' || initialFilter === 'awaiting_fulfillment') setMode('live'); setCursor(''); setHistory([]); setSelected(''); setConfirm(false); }, [initialFilter, merchantId]);
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [demoMerchant, setDemoMerchant] = useState<string | null>(null);
  useEffect(() => { const timer = window.setTimeout(() => { setSearch(query); setCursor(''); setHistory([]); }, 300); return () => window.clearTimeout(timer); }, [query]);
  const dateRange = useMemo(() => {
    try {
      if (from && to && from > to) throw new TypeError("invalid_date_range");
      return { from: from ? String(localDayBoundary(from, timeZone)) : "", to: to ? String(localDayBoundary(to, timeZone, true)) : "", error: "" };
    } catch { return { from: "", to: "", error: "Geçerli bir tarih aralığı seçin; başlangıç günü bitişten sonra olamaz." }; }
  }, [from, to, timeZone]);
  const dateError = dateRange.error;
  const state = useCommerceResource(dateError ? null : ordersPath(merchantId, { search, status, mode: demoMerchant === merchantId ? "" : mode, cursor, from: dateRange.from, to: dateRange.to }), parseOrdersResponse, reload);
  const detail = useCommerceResource(selected ? storePath(merchantId, `/orders/${encodeURIComponent(selected)}`) : null, parseOrderDetail, reload);
  useEffect(() => { if (state.kind === "ready") setDemoMerchant(state.data.demoMode ? merchantId : null); }, [state, merchantId]);
  const liveOnly = state.kind === "ready" && !state.data.demoMode;
  const selectionLocked = confirm || pending;
  const canFulfill = detail.kind === "ready" && detail.data.id === selected && (!detail.data.isTest || detail.data.demoMode) && detail.data.paymentStatus === "paid" && detail.data.fulfillmentStatus !== "fulfilled";
  function openOrder(id: string) {
    if (selectionLocked) return;
    setSelected(id);
    setConfirm(false);
    setError("");
  }
  function closeOrder() {
    if (selectionLocked) return;
    setSelected("");
    setConfirm(false);
    setError("");
  }
  async function fulfill() {
    if (!selected || !confirm || pending || !canFulfill) return;
    setPending(true);
    setError("");
    try {
      await api<{ order: OrderDetail }>(storePath(merchantId, `/orders/${encodeURIComponent(selected)}/fulfill`), { method: "POST", body: "{}" });
      setConfirm(false);
      setReload(value => value + 1);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }
  return <section className="merchant-panel dashboard-page"><div className="merchant-section-heading"><p>Ödemeyi sağlayıcı doğrular; tamamlama ürünün teslimini veya hizmetin bitişini belirtir. Tarihler: {timeZone}.</p></div>
    {status === 'awaiting_fulfillment' && <div className="dashboard-orders-queue"><p>{liveOnly ? "Yalnızca ödenmiş, canlı ve henüz tamamlanmamış siparişler gösterilir." : "Yalnızca ödenmiş ve henüz tamamlanmamış siparişler gösterilir."}</p><Button variant="outline" onClick={() => { setStatus(''); setCursor(''); setHistory([]); }}>İş kuyruğunu kapat</Button></div>}
    <div className="ui-toolbar"><Input aria-label="Sipariş adı, e-posta veya numarası ara" type="search" value={query} onChange={event => setQuery(event.target.value)} /><Choice label="Sipariş durumu" value={status} options={[{ id: '', label: 'Tüm durumlar' }, { id: 'awaiting_fulfillment', label: liveOnly ? 'Tamamlanmayı bekleyen canlı ödemeler' : 'Tamamlanmayı bekleyen ödemeler' }, ...Object.entries(paymentLabels).map(([id, label]) => ({ id, label })), { id: 'fulfilled', label: 'Tamamlandı' }, { id: 'unfulfilled', label: 'Tamamlanmadı · tüm ödemeler' }]} onChange={value => { setStatus(value); setCursor(''); setHistory([]); }} />{liveOnly && <Choice label="Ödeme modu" value={mode} options={[{ id: '', label: 'Tümü' }, { id: 'live', label: 'Canlı' }, { id: 'test', label: 'Test' }]} onChange={value => { setMode(value); setCursor(''); setHistory([]); }} />}
      <label>Başlangıç günü<Input type="date" aria-label="Başlangıç günü" min="1970-01-01" value={from} onChange={event => { setFrom(event.target.value); setCursor(''); setHistory([]); }} /></label>
      <label>Bitiş günü<Input type="date" aria-label="Bitiş günü" min="1970-01-01" value={to} onChange={event => { setTo(event.target.value); setCursor(''); setHistory([]); }} /></label>
      <Button variant="outline" onClick={() => setReload(value => value + 1)}>Yenile</Button></div><ErrorNotice message={dateError} />
    {dateError ? null : state.kind === 'loading' ? <Loading /> : state.kind === 'error' ? <ErrorNotice message={state.message} /> : <><div className="ui-table-wrap"><table className="ui-table"><thead><tr><th>Sipariş</th><th>Müşteri</th><th>Tutar</th><th>Ödeme</th><th>Tamamlama</th><th>Detay</th></tr></thead><tbody>{state.data.items.map(order => <tr key={order.id}><th scope="row">{order.orderPublicId}<small>{formatDateTime(order.createdAt, timeZone)}</small></th><td>{order.customerName}<small>{order.customerEmail}</small></td><td>{money(order.amountMinor, order.currency)}{order.isTest && !state.data.demoMode && <small className="ui-test-badge">TEST</small>}</td><td>{paymentLabels[order.paymentStatus]}</td><td>{order.fulfillmentStatus === 'fulfilled' ? 'Tamamlandı' : 'Bekliyor'}</td><td><Button variant="ghost" disabled={selectionLocked} aria-label={`${order.orderPublicId} siparişini aç`} onClick={() => openOrder(order.id)}>Aç</Button></td></tr>)}</tbody></table></div>{state.data.items.length === 0 && <p className="ui-empty">{status === 'awaiting_fulfillment' ? state.data.demoMode ? 'Tamamlanmayı bekleyen sipariş yok.' : 'Tamamlanmayı bekleyen canlı sipariş yok.' : status || (!state.data.demoMode && mode) || search || from || to ? 'Bu filtrelerle sipariş bulunamadı.' : state.data.demoMode ? 'Henüz sipariş yok.' : 'Henüz sipariş yok. İlk test siparişinizi Ödemeler ekranından başlatabilirsiniz.'}</p>}<nav className="merchant-actions" aria-label="Sipariş sayfaları"><Button disabled={history.length === 0} variant="outline" onClick={() => { setCursor(history.at(-1) ?? ''); setHistory(value => value.slice(0, -1)); }}>Önceki</Button><span>Sayfa {history.length + 1}</span><Button disabled={!state.data.nextCursor} variant="outline" onClick={() => { if (state.data.nextCursor) { setHistory(value => [...value, cursor]); setCursor(state.data.nextCursor); } }}>Sonraki</Button></nav></>}
    <SurfaceDialog
      open={Boolean(selected)}
      onClose={closeOrder}
      title="Sipariş ayrıntısı"
      description="Ödeme, müşteri ve teslimat bilgileri"
      icon={<HugeiconsIcon icon={ShoppingBag01Icon} size={22} aria-hidden="true" />}
      kind="drawer"
      className="dashboard-order-drawer"
      busy={selectionLocked}
      footer={detail.kind === "ready" ? <div className="dashboard-order-fulfillment">
        <p>{detail.data.isTest && !detail.data.demoMode ? "Test siparişleri tamamlandı işaretlenemez." : detail.data.fulfillmentStatus === "fulfilled" ? "Bu sipariş tamamlandı." : detail.data.paymentStatus !== "paid" ? detail.data.demoMode ? "Tamamlama için doğrulanmış ödeme gerekir." : "Tamamlama için doğrulanmış gerçek ödeme gerekir." : "Ürün teslim edildiğinde veya hizmet tamamlandığında işaretleyin."}</p>
        <Button disabled={selectionLocked || !canFulfill} onClick={() => { if (canFulfill && !selectionLocked) { setError(""); setConfirm(true); } }}>
          <HugeiconsIcon icon={PackageIcon} size={18} aria-hidden="true" />
          {pending ? "İşleniyor…" : "Tamamlandı işaretle"}
        </Button>
      </div> : undefined}
    >
      {!confirm && <ErrorNotice message={error} />}
      {detail.kind === "loading" ? <Loading /> : detail.kind === "error" ? <div className="dashboard-order-load-error">
        <ErrorNotice message={detail.message} />
        <Button variant="outline" onClick={() => setReload(value => value + 1)}>Tekrar dene</Button>
      </div> : <div className="dashboard-order-content">
        <section className="dashboard-order-identity" aria-label="Sipariş özeti">
          <div className="dashboard-order-badges">
            {detail.data.isTest && !detail.data.demoMode && <span className="dashboard-order-status">TEST SİPARİŞİ</span>}
            <span className="dashboard-order-status">{paymentLabels[detail.data.paymentStatus]}</span>
            <span className="dashboard-order-status">{detail.data.fulfillmentStatus === "fulfilled" ? "Tamamlandı" : "Tamamlama bekliyor"}</span>
          </div>
          <h3>{detail.data.orderPublicId}</h3>
          <p>{formatDateTime(detail.data.createdAt, timeZone)} · {timeZone}</p>
          <dl className="dashboard-order-total"><div><dt>Sipariş toplamı</dt><dd>{money(detail.data.amountMinor, detail.data.currency)}</dd></div></dl>
        </section>
        <section className="dashboard-order-section" aria-labelledby="order-items-title">
          <h3 id="order-items-title"><HugeiconsIcon icon={PackageIcon} size={18} aria-hidden="true" />Ürünler <span>{detail.data.items.length}</span></h3>
          {detail.data.items.length === 0 ? <p className="dashboard-order-note">Siparişe ait ürün bulunamadı.</p> : <ul className="dashboard-order-items">
            {detail.data.items.map(item => <li key={item.productId}>
              <div><strong>{item.name}</strong><span>{item.quantity} adet × {money(item.unitPriceMinor, detail.data.currency)}</span></div>
              <strong>{money(item.unitPriceMinor * item.quantity, detail.data.currency)}</strong>
            </li>)}
          </ul>}
          <div className="dashboard-order-items-total"><span>Toplam</span><strong>{money(detail.data.amountMinor, detail.data.currency)}</strong></div>
        </section>
        <section className="dashboard-order-section" aria-labelledby="order-customer-title">
          <h3 id="order-customer-title"><HugeiconsIcon icon={UserCircleIcon} size={18} aria-hidden="true" />Müşteri ve adres</h3>
          <dl className="dashboard-order-facts">
            <div><dt>Ad soyad</dt><dd>{detail.data.customer.name}</dd></div>
            <div><dt>E-posta</dt><dd>{detail.data.customer.email}</dd></div>
            <div><dt>Telefon</dt><dd>{detail.data.customer.phone}</dd></div>
            <div className="dashboard-order-fact-wide"><dt>Fatura / teslimat adresi</dt><dd>{detail.data.customer.address}</dd></div>
          </dl>
        </section>
        <section className="dashboard-order-section" aria-labelledby="order-payment-title">
          <h3 id="order-payment-title"><HugeiconsIcon icon={CreditCardIcon} size={18} aria-hidden="true" />Ödeme ve tamamlama</h3>
          <dl className="dashboard-order-facts">
            <div><dt>Ödeme</dt><dd>{paymentLabels[detail.data.paymentStatus]}</dd></div>
            <div><dt>Tamamlama</dt><dd>{detail.data.fulfillmentStatus === "fulfilled" ? "Tamamlandı" : "Bekliyor"}</dd></div>
            <div><dt>Ödeme doğrulaması</dt><dd>{formatDateTime(detail.data.paidAt, timeZone)}</dd></div>
            <div><dt>Tamamlanma zamanı</dt><dd>{formatDateTime(detail.data.fulfilledAt, timeZone)}</dd></div>
          </dl>
        </section>
        <details className="dashboard-order-disclosure">
          <summary>Sipariş kayıt bilgileri</summary>
          <div className="dashboard-order-disclosure-body"><dl className="dashboard-order-facts">
            <div><dt>Onay zamanı</dt><dd>{formatDateTime(detail.data.consentAt, timeZone)}</dd></div>
            <div><dt>Mağaza</dt><dd>{detail.data.storeName}</dd></div>
            <div><dt>Yayın sürümü</dt><dd>{detail.data.publicationRevision}</dd></div>
            <div><dt>Site sürümü</dt><dd>{detail.data.siteRevision}</dd></div>
          </dl></div>
        </details>
        <details className="dashboard-order-disclosure">
          <summary>Ödeme denemeleri <span>{detail.data.attempts.length}</span></summary>
          <div className="dashboard-order-disclosure-body">
            {detail.data.attempts.length === 0 ? <p className="dashboard-order-note">Henüz ödeme denemesi yok.</p> : <ol className="dashboard-order-history">
              {detail.data.attempts.map(attempt => <li key={attempt.attemptNumber}>
                <div className="dashboard-order-history-heading"><h4>Deneme {attempt.attemptNumber}</h4><span className="dashboard-order-status">{attempt.status}</span></div>
                <dl className="dashboard-order-facts">
                  <div className="dashboard-order-fact-wide"><dt>Sağlayıcı referansı</dt><dd>{attempt.merchantOid}</dd></div>
                  <div><dt>Oluşturulma</dt><dd>{formatDateTime(attempt.createdAt, timeZone)}</dd></div>
                  <div><dt>Sonuç</dt><dd>{formatDateTime(attempt.settledAt, timeZone)}</dd></div>
                  <div><dt>Serbest bırakılma</dt><dd>{formatDateTime(attempt.releasedAt, timeZone)}</dd></div>
                </dl>
              </li>)}
            </ol>}
          </div>
        </details>
        <OrderNotifications items={detail.data.notifications} timeZone={timeZone} demoMode={detail.data.demoMode} />
      </div>}
      <Confirmation open={confirm} title="Sipariş tamamlansın mı?" onClose={() => { if (!pending) { setConfirm(false); setError(""); } }} onConfirm={() => void fulfill()} busy={pending} autoConfirm={false} confirmLabel="Tamamlandı işaretle">
        {detail.kind === "ready" && <p className="dashboard-order-confirm-id">{detail.data.orderPublicId}</p>}
        <p>Bu elle tamamlama işlemi ürünlerin teslim edildiğini / hizmetin tamamlandığını belirtir. Ödeme durumunu değiştirmez.</p>
        <ErrorNotice message={error} />
      </Confirmation>
    </SurfaceDialog>
  </section>;
}
