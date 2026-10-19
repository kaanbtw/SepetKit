import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, CheckmarkCircle02Icon, CreditCardIcon, PackageIcon, RefreshIcon, ShoppingBag01Icon } from "@hugeicons/core-free-icons";
import type { CommerceCurrency, PaymentSettingsResponse, SalesOverviewResponse } from "@sepetkit/contracts/commerce";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import type { OrdersFilter } from "./panel-requests";
import type { Remote } from "./ui/remote";
import { formatDateTime } from "@sepetkit/contracts/date-time";
import { Button } from "./components/ui/button";
import { DonutChart } from "./components/arc/donut-chart/donut-chart";
import { LineChart } from "./components/arc/line-chart/line-chart";
import { money } from "./ui/application";
import { ErrorNotice } from "./ui/loading";
import { storePath } from "./ui/remote";
import { useCommerceResource } from "./commerce-resource";
import { parseOverviewResponse, parseSalesOverviewResponse } from "./commerce-response";
import "./components/arc/foundation.css";
import "./overview.css";

const checklistPanels: Readonly<Record<string, string>> = { site: "site", products: "store", bindings: "editor", publish: "site", payment: "payments" };
const paymentLabels = { pending: "Bekliyor", paid: "Ödendi", failed: "Başarısız", expired: "Süresi doldu" };
const count = new Intl.NumberFormat("tr-TR");
const dateLabel = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDateLabel = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const compact = new Intl.NumberFormat("tr-TR", { notation: "compact", maximumFractionDigits: 1 });
const liveSalesSeries = [{ key: "revenue", label: "Gerçek ödeme geliri", color: "var(--overview-positive)", area: true }];
const demoSalesSeries = [{ key: "revenue", label: "Ödeme geliri", color: "var(--overview-positive)", area: true }];

function OverviewSkeleton() {
  return <div className="overview-skeleton" role="status" aria-label="Mağaza özeti yükleniyor">
    <span className="sr-only">Mağaza özeti yükleniyor.</span>
    <div className="overview-skeleton-metrics" aria-hidden="true">{[0, 1, 2, 3].map(item => <span key={item} />)}</div>
    <div className="overview-skeleton-chart" aria-hidden="true" />
  </div>;
}

function SalesChart({ state, currency, onRetry }: { state: Remote<SalesOverviewResponse>; currency: CommerceCurrency; onRetry: () => void }) {
  const [range, setRange] = useState<7 | 30>(30);
  const [selectedCurrency, setSelectedCurrency] = useState<CommerceCurrency>(currency);
  const rangesRef = useRef<HTMLDivElement>(null);
  function placeRangeBackground() {
    const root = rangesRef.current;
    const selected = root?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!root || !selected) return;
    root.style.setProperty("--range-x", `${selected.offsetLeft}px`);
    root.style.setProperty("--range-y", `${selected.offsetTop}px`);
    root.style.setProperty("--range-width", `${selected.offsetWidth}px`);
    root.style.setProperty("--range-height", `${selected.offsetHeight}px`);
  }
  useLayoutEffect(placeRangeBackground, [range]);
  useLayoutEffect(() => {
    const root = rangesRef.current;
    if (!root) return;
    const observer = new ResizeObserver(placeRangeBackground);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const currencies = useMemo(() => state.kind === "ready"
    ? [...new Set([currency, ...state.data.days.flatMap(day => day.revenue.map(item => item.currency))])]
    : [currency], [currency, state]);
  const currentCurrency = currencies.includes(selectedCurrency) ? selectedCurrency : currency;
  const days = state.kind === "ready" ? state.data.days.slice(-range) : [];
  const points = days.map(day => ({ key: day.date, label: fullDateLabel.format(new Date(`${day.date}T12:00:00Z`)), axisLabel: dateLabel.format(new Date(`${day.date}T12:00:00Z`)), values: { revenue: (day.revenue.find(item => item.currency === currentCurrency)?.amountMinor ?? 0) / 100 } }));
  const total = days.reduce((sum, day) => sum + (day.revenue.find(item => item.currency === currentCurrency)?.amountMinor ?? 0), 0);
  const hasSales = days.some(day => day.revenue.some(item => item.currency === currentCurrency));
  const liveOnly = state.kind === "ready" && !state.data.demoMode;
  return <section className="overview-card overview-sales" aria-labelledby="overview-sales-title">
    <header className="overview-card-heading">
      <div><h2 id="overview-sales-title">Satışlara bakış</h2><p>{liveOnly ? "Yalnızca doğrulanmış gerçek ödemeler" : "Doğrulanmış ödemeler"}</p></div>
      <div ref={rangesRef} className="overview-ranges" role="group" aria-label="Satış grafiği dönemi">
        <button type="button" aria-pressed={range === 7} onClick={() => setRange(7)}>7 gün</button>
        <button type="button" aria-pressed={range === 30} onClick={() => setRange(30)}>30 gün</button>
      </div>
    </header>
    {state.kind === "error" ? <div className="overview-chart-error"><ErrorNotice message={state.message} /><Button variant="outline" onClick={onRetry}>Grafiği yeniden yükle</Button></div> : <>
      <div className="overview-sales-reading">
        <div>{state.kind === "loading" ? <span className="overview-number-skeleton" aria-label="Gelir yükleniyor" /> : <strong>{money(total, currentCurrency)}</strong>}<span>Son {range} günün geliri</span></div>
        {currencies.length > 1 && <label className="overview-currency">Para birimi<select value={currentCurrency} onChange={event => { const next = currencies.find(item => item === event.target.value); if (next) setSelectedCurrency(next); }}>{currencies.map(item => <option key={item} value={item}>{item}</option>)}</select></label>}
      </div>
      <LineChart data={state.kind === "loading" || !hasSales ? [] : points} series={liveOnly ? liveSalesSeries : demoSalesSeries} label={`${currentCurrency} günlük ${liveOnly ? "gerçek ödeme" : "ödeme"} geliri`} categoryLabel="Tarih" height={224} loading={state.kind === "loading"} emptyLabel={liveOnly ? "Bu dönemde henüz gerçek ödeme yok" : "Bu dönemde henüz ödeme yok"} formatValue={value => money(Math.round(value * 100), currentCurrency)} formatTick={value => compact.format(value)} />
      <p className="overview-chart-note">{state.kind === "ready" ? `${dateLabel.format(new Date(`${days[0]?.date ?? state.data.from}T12:00:00Z`))} - ${dateLabel.format(new Date(`${state.data.through}T12:00:00Z`))} · ${state.data.timeZone}` : "Satış geçmişi yükleniyor…"}{liveOnly && <span>Test ödemeleri hariç</span>}</p>
    </>}
  </section>;
}

export function Overview({ merchant, payments, revision, onNavigate, onOpenOrders }: { merchant: MerchantView; payments: Remote<PaymentSettingsResponse>; revision: number; onNavigate: (panel: string) => void; onOpenOrders: (filter: OrdersFilter) => void }) {
  const [reload, setReload] = useState(0);
  const [minimumRefreshing, setMinimumRefreshing] = useState(false);
  useEffect(() => {
    if (!minimumRefreshing) return;
    const timer = window.setTimeout(() => setMinimumRefreshing(false), 700);
    return () => window.clearTimeout(timer);
  }, [minimumRefreshing]);
  const requestRevision = reload + revision;
  const state = useCommerceResource(storePath(merchant.id, "/overview"), parseOverviewResponse, requestRevision);
  const sales = useCommerceResource(storePath(merchant.id, "/overview/sales"), parseSalesOverviewResponse, requestRevision);
  const paymentSettings = payments.kind === "ready" ? payments.data : null;
  const testReady = paymentSettings?.configured && paymentSettings.readiness;
  const liveReady = testReady && paymentSettings?.mode === "live" && paymentSettings.livePaymentsAllowed;
  const pendingPublication = merchant.status !== "live" || merchant.draftRevision !== merchant.liveRevision;
  const refreshing = minimumRefreshing || state.kind === "loading" || sales.kind === "loading" || (state.kind === "ready" && state.requestRevision !== requestRevision) || (sales.kind === "ready" && sales.requestRevision !== requestRevision);
  const refresh = () => {
    if (refreshing) return;
    setMinimumRefreshing(true);
    setReload(value => value + 1);
  };
  return <section className="merchant-panel dashboard-page dashboard-overview">
    <div className="overview-intro"><p>Mağazanızın satışları ve sıradaki işler, bir arada.</p><Button variant="ghost" onClick={refresh} disabled={refreshing} aria-busy={refreshing} aria-label="Genel bakış bilgilerini yenile"><HugeiconsIcon icon={RefreshIcon} size={16} className={refreshing ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden="true" />{refreshing ? "Yükleniyor…" : "Yenile"}</Button></div>
    {state.kind === "loading" ? <OverviewSkeleton /> : state.kind === "error" ? <div className="overview-card"><ErrorNotice message={state.message} /><Button variant="outline" onClick={refresh}>Yeniden dene</Button></div> : <>
      <div className="overview-metrics-heading"><span>Mağaza özeti</span><span>Tüm zamanlar</span></div>
      <dl className="overview-metrics">
        <div><dt><HugeiconsIcon icon={CreditCardIcon} size={17} aria-hidden="true" />{state.data.demoMode ? "Toplam gelir" : "Toplam canlı gelir"}</dt><dd><button type="button" className="overview-metric-link" aria-label={state.data.demoMode ? "Gelirle ilgili ödenmiş siparişleri gör" : "Canlı gelirle ilgili ödenmiş siparişleri gör"} onClick={() => onOpenOrders("paid")}>{state.data.revenue.length === 0 ? money(0, merchant.currency) : state.data.revenue.map(item => <span key={item.currency}>{money(item.amountMinor, item.currency)}</span>)}</button></dd><p>{state.data.demoMode ? "Doğrulanmış ödemeler" : "Test ödemeleri hariç"}</p></div>
        <div><dt><HugeiconsIcon icon={ShoppingBag01Icon} size={17} aria-hidden="true" />Ödenmiş sipariş</dt><dd><button type="button" className="overview-metric-link" aria-label={`${state.data.paidOrders} ödenmiş ${state.data.demoMode ? "" : "canlı "}siparişi gör`} onClick={() => onOpenOrders("paid")}>{count.format(state.data.paidOrders)}</button></dd><p>{state.data.demoMode ? "Doğrulanmış ödemeler" : "Gerçek ödemeler"}</p></div>
        <div><dt><HugeiconsIcon icon={PackageIcon} size={17} aria-hidden="true" />Tamamlanmayı bekleyen</dt><dd><button type="button" className="overview-metric-link" aria-label={`${state.data.unfulfilledOrders} tamamlanmayı bekleyen siparişi gör`} onClick={() => onOpenOrders("awaiting_fulfillment")}>{count.format(state.data.unfulfilledOrders)}</button></dd><p>{state.data.demoMode ? "Ödenmiş siparişler" : "Ödenmiş canlı siparişler"}</p></div>
        <div><dt><HugeiconsIcon icon={RefreshIcon} size={17} aria-hidden="true" />Bekleyen ödeme</dt><dd><button type="button" className="overview-metric-link" aria-label={`${state.data.pendingOrders} bekleyen ödemeyi gör${state.data.demoMode ? "" : ", test dahil"}`} onClick={() => onOpenOrders("pending")}>{count.format(state.data.pendingOrders)}</button></dd><p>{state.data.demoMode ? "Ödeme bekleyen siparişler" : "Test ödemeleri dahil"}</p></div>
      </dl>
      <div className="overview-chart-grid">
        <SalesChart key={merchant.id} state={sales} currency={merchant.currency} onRetry={refresh} />
        <section className="overview-card overview-fulfillment" aria-labelledby="overview-fulfillment-title">
          <header className="overview-card-heading"><div><h2 id="overview-fulfillment-title">Siparişlerin durumu</h2><p>{state.data.demoMode ? "Ödenmiş siparişler · tüm zamanlar" : "Ödenmiş canlı siparişler · tüm zamanlar"}</p></div></header>
          <DonutChart data={[{ key: "fulfilled", label: "Tamamlandı", value: state.data.paidOrders - state.data.unfulfilledOrders, color: "var(--overview-positive)" }, { key: "unfulfilled", label: "Tamamlanmayı bekliyor", value: state.data.unfulfilledOrders, color: "var(--overview-pending)" }]} label={state.data.demoMode ? "Ödenmiş siparişlerin tamamlanma dağılımı" : "Ödenmiş canlı siparişlerin tamamlanma dağılımı"} totalLabel="Ödenmiş sipariş" unit="sipariş" emptyLabel="Henüz sipariş yok" legendAction="select" groupBelow={0} size={184} thickness={18} formatValue={value => count.format(value)} />
          <Button variant="ghost" className="overview-card-action" onClick={() => onOpenOrders("awaiting_fulfillment")}>Bekleyenleri gör<HugeiconsIcon icon={ArrowRight01Icon} size={16} aria-hidden="true" /></Button>
        </section>
      </div>
      <div className="overview-bottom-grid">
        <section className="overview-card overview-orders" aria-labelledby="overview-orders-title">
          <header className="overview-card-heading"><div><h2 id="overview-orders-title">Son siparişler</h2><p>{state.data.demoMode ? "En yeni beş sipariş" : "En yeni beş sipariş · test dahil"}</p></div><Button variant="ghost" onClick={() => onOpenOrders("")}>Tümünü gör<HugeiconsIcon icon={ArrowRight01Icon} size={16} aria-hidden="true" /></Button></header>
          {state.data.recentOrders.length === 0 ? <div className="overview-empty"><HugeiconsIcon icon={ShoppingBag01Icon} size={28} strokeWidth={1.3} aria-hidden="true" /><h3>İlk siparişiniz burada görünecek</h3><p>{payments.kind !== "ready" ? "Ödeme durumunu ayarlardan kontrol edebilirsiniz." : state.data.demoMode ? testReady ? "Siteniz ödeme almaya hazır." : "İlk ödemeden önce ödeme ayarlarınızı tamamlayın." : liveReady ? "Siteniz gerçek ödeme almaya hazır." : testReady ? "Ödeme akışını test edebilirsiniz. Test ödemeleri gerçek satış sayılmaz." : "İlk ödemeden önce ödeme ayarlarınızı tamamlayın."}</p><Button variant="outline" onClick={() => onNavigate("payments")}>{testReady && !state.data.demoMode ? "Test ödemesini aç" : "Ödeme ayarlarını aç"}</Button></div> : <div className="overview-orders-scroll"><table className="overview-orders-table"><caption className="sr-only">{state.data.demoMode ? "Son beş sipariş" : "Son beş sipariş, test ödemeleri dahil"}</caption><thead><tr><th scope="col">Müşteri</th><th scope="col">Durum</th><th scope="col">Tutar</th><th scope="col">Tarih</th></tr></thead><tbody>{state.data.recentOrders.map(order => <tr key={order.id}><th scope="row"><span>{order.customerName}</span>{order.isTest && !state.data.demoMode && <small>Test siparişi</small>}</th><td><span className="overview-order-status" data-status={order.paymentStatus}>{paymentLabels[order.paymentStatus]}</span></td><td>{money(order.amountMinor, order.currency)}</td><td><time dateTime={new Date(order.createdAt).toISOString()}>{formatDateTime(order.createdAt, merchant.timeZone)}</time></td></tr>)}</tbody></table></div>}
        </section>
        <section className="overview-card overview-readiness" aria-labelledby="overview-readiness-title">
          <header className="overview-card-heading"><div><h2 id="overview-readiness-title">Mağaza durumu</h2><p>Yayın, ödeme ve kurulum</p></div></header>
          <dl className="overview-store-status"><div><dt>Yayın</dt><dd>{merchant.liveRevision === 0 ? "Henüz yayınlanmadı" : pendingPublication ? "Değişiklikler bekliyor" : "Değişiklikler yayında"}</dd></div><div><dt>Ödemeler</dt><dd>{payments.kind === "loading" ? "Yükleniyor…" : payments.kind === "error" ? "Durum alınamadı" : state.data.demoMode && testReady ? "Ödemelere hazır" : liveReady ? "Gerçek ödemelere hazır" : testReady ? "Test ödemesine hazır" : "Hazırlık gerekiyor"}</dd></div></dl>
          {testReady && !liveReady && !state.data.demoMode && <p className="overview-test-note">Gerçek satış kapalı. Test ödemeleriyle akışı kontrol edebilirsiniz.</p>}
          <details key={`${merchant.id}:${state.data.checklist.every(item => item.complete)}`} className="overview-setup" open={state.data.checklist.some(item => !item.complete) ? true : undefined}>
            <summary><HugeiconsIcon icon={CheckmarkCircle02Icon} size={17} aria-hidden="true" /><span>{state.data.checklist.every(item => item.complete) ? "Kurulum tamamlandı" : "Kurulumu tamamlayın"}</span><span>{state.data.checklist.filter(item => item.complete).length}/{state.data.checklist.length}</span></summary>
            <ul>{state.data.checklist.map(item => <li key={item.id}><span className="overview-step-status" aria-label={item.complete ? "Tamamlandı" : "Bekliyor"}>{item.complete ? "✓" : "○"}</span><span>{item.label}</span>{checklistPanels[item.id] && <Button variant="ghost" aria-label={`${item.label} adımını aç`} onClick={() => onNavigate(checklistPanels[item.id] ?? "site")}>Aç</Button>}</li>)}</ul>
          </details>
          <dl className="overview-catalog"><div><dt>Taslak ürün</dt><dd>{count.format(state.data.products)}</dd></div><div><dt>Canlı ürün</dt><dd>{count.format(state.data.liveProducts)}</dd></div><div><dt>Düğme eşlemesi</dt><dd>{count.format(state.data.bindings)}</dd></div></dl>
        </section>
      </div>
    </>}
  </section>;
}
