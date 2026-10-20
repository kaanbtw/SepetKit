import { useEffect, useId, useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Activity01Icon, ArrowLeft01Icon, ArrowRight01Icon, CreditCardIcon, Globe02Icon, PackageIcon, RefreshIcon, ShoppingBag01Icon, Store01Icon } from "@hugeicons/core-free-icons";
import { activityCategories } from "@sepetkit/contracts/activity";
import type { ActivityCategory, ActivityEntry, ActivityKind } from "@sepetkit/contracts/activity";
import { formatDateTime } from "@sepetkit/contracts/date-time";
import { Button } from "./components/ui/button";
import { ErrorNotice } from "./ui/loading";
import { useCommerceResource } from "./commerce-resource";
import { parseActivitiesResponse } from "./activities-response";
import { activitiesPath } from "./panel-requests";
import "./activities-page.css";

const categoryLabels = {
  catalog: "Katalog", site: "Site", store: "Mağaza", payments: "Ödemeler", orders: "Siparişler",
} satisfies Record<ActivityCategory, string>;
const categoryIcons = {
  catalog: PackageIcon, site: Globe02Icon, store: Store01Icon, payments: CreditCardIcon, orders: ShoppingBag01Icon,
} satisfies Record<ActivityCategory, typeof PackageIcon>;
const eventLabels = {
  "merchant.created": "Mağaza oluşturuldu",
  "merchant.updated": "Mağaza bilgileri güncellendi",
  "site.verified": "Site bağlantısı doğrulandı",
  "product.created": "Ürün eklendi",
  "product.updated": "Ürün güncellendi",
  "product.archived": "Ürün arşivlendi",
  "bindings.updated": "Düğme eşlemeleri güncellendi",
  "catalog.published": "Katalog yayınlandı",
  "catalog.rolled_back": "Önceki katalog sürümüne dönüldü",
  "payment.settings_updated": "Ödeme ayarları güncellendi",
  "payment.paid": "Ödeme doğrulandı",
  "payment.failed": "Ödeme başarısız",
  "order.fulfilled": "Sipariş tamamlandı",
} satisfies Record<ActivityKind, string>;

export function ActivitiesPage({ merchantId, timeZone, revision = 0 }: { merchantId: string; timeZone: string; revision?: number }) {
  const [category, setCategory] = useState<ActivityCategory | "">("");
  const [cursors, setCursors] = useState([""]);
  const [reload, setReload] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const headingId = useId();
  const cursor = cursors.at(-1) ?? "";
  const requestRevision = revision + reload;
  const state = useCommerceResource(activitiesPath(merchantId, { category, cursor }), parseActivitiesResponse, requestRevision);
  useEffect(() => { if (state.kind !== "loading") setRefreshing(false); }, [state]);
  const loading = refreshing || state.kind === "loading" || (state.kind === "ready" && state.requestRevision !== requestRevision);
  const formats = useMemo(() => ({
    day: new Intl.DateTimeFormat("tr-TR", { timeZone, day: "numeric", month: "long", year: "numeric", weekday: "long" }),
    time: new Intl.DateTimeFormat("tr-TR", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  }), [timeZone]);
  const groups = useMemo(() => {
    const days = new Map<string, ActivityEntry[]>();
    if (state.kind === "ready") {
      for (const item of state.data.items) {
        const day = formats.day.format(item.createdAt);
        const items = days.get(day);
        if (items) items.push(item);
        else days.set(day, [item]);
      }
    }
    return [...days];
  }, [state, formats]);
  function refresh() {
    if (loading) return;
    setRefreshing(true);
    setReload(value => value + 1);
  }
  function filter(value: ActivityCategory | "") {
    setCategory(value);
    setCursors([""]);
  }
  return <section className="merchant-panel dashboard-page activities-page" aria-label="Mağaza işlem geçmişi">
    <header className="activities-intro">
      <p>Mağazanızdaki değişiklikleri, yayınları ve ödeme hareketlerini buradan takip edin.</p>
      <Button variant="secondary" onClick={refresh} disabled={loading} aria-busy={loading} aria-label="İşlem geçmişini yenile">
        <HugeiconsIcon icon={RefreshIcon} size={16} className={loading ? "activities-refreshing" : undefined} aria-hidden="true" />
        {loading ? "Yükleniyor…" : "Yenile"}
      </Button>
    </header>
    <div className="activities-toolbar">
      <div className="activities-filters" role="group" aria-label="İşlem kategorisi">
        <button type="button" aria-pressed={category === ""} onClick={() => filter("")}>Tümü</button>
        {activityCategories.map(value => <button key={value} type="button" aria-pressed={category === value} onClick={() => filter(value)}>{categoryLabels[value]}</button>)}
      </div>
      <p className="activities-timezone">En yeni önce <span aria-hidden="true">·</span> {timeZone}</p>
    </div>
    <div className="activities-feed" aria-busy={loading}>
      {loading ? <div className="activities-loading" role="status">
        <span className="sr-only">İşlem geçmişi yükleniyor.</span>
        <div aria-hidden="true" className="activities-loading-date" />
        {[0, 1, 2, 3].map(item => <div key={item} className="activities-loading-row" aria-hidden="true"><span /><div><span /><span /></div></div>)}
      </div> : state.kind === "error" ? <div className="activities-state">
        <span className="activities-state-icon"><HugeiconsIcon icon={Activity01Icon} size={26} strokeWidth={1.5} aria-hidden="true" /></span>
        <h2>İşlem geçmişi yüklenemedi</h2>
        <ErrorNotice message={state.message} />
        <Button variant="outline" onClick={refresh}>Tekrar dene</Button>
      </div> : state.kind === "ready" && (state.data.items.length === 0 ? <div className="activities-state">
        <span className="activities-state-icon"><HugeiconsIcon icon={Activity01Icon} size={26} strokeWidth={1.5} aria-hidden="true" /></span>
        <h2>{cursor ? "Bu sayfada kayıt yok" : category ? "Bu kategoride kayıt yok" : "Henüz kayıtlı işlem yok"}</h2>
        <p>{cursor ? "Önceki sayfaya dönebilir veya listeyi yenileyebilirsiniz." : category ? "Başka bir kategori seçin veya yeni işlemler için listeyi yenileyin." : "Mağaza, katalog ve sipariş işlemleri kaydedildikçe burada görünecek."}</p>
        {category && !cursor && <Button variant="outline" onClick={() => filter("")}>Tüm işlemleri göster</Button>}
      </div> : groups.map(([day, items], index) => <section key={day} className="activities-day" aria-labelledby={`${headingId}-${index}`}>
        <h2 id={`${headingId}-${index}`} className="activities-day-heading">{day}</h2>
        <ol className="activities-timeline">
          {items.map(item => <li key={item.id} className="activities-row">
            <span className="activities-event-icon" title={categoryLabels[item.category]}><HugeiconsIcon icon={categoryIcons[item.category]} size={19} strokeWidth={1.5} aria-hidden="true" /></span>
            <article className="activities-event">
              <div className="activities-event-heading">
                <h3>{eventLabels[item.kind]}</h3>
                <time dateTime={new Date(item.createdAt).toISOString()} title={formatDateTime(item.createdAt, timeZone)} aria-label={formatDateTime(item.createdAt, timeZone)}>{formats.time.format(item.createdAt)}</time>
              </div>
              {item.subject !== null && <p className="activities-subject"><bdi>{item.subject}</bdi></p>}
              <div className="activities-event-meta">
                <span className="activities-actor"><span className="sr-only">İşlemi yapan: </span><bdi>{item.actorName ?? "Sistem"}</bdi></span>
                <span className="activities-category">{categoryLabels[item.category]}</span>
                {item.revision !== null && <span>Sürüm {item.revision}</span>}
                {item.isTest && <span className="activities-test">TEST</span>}
              </div>
            </article>
          </li>)}
        </ol>
      </section>))}
    </div>
    <nav className="activities-pagination" aria-label="İşlem geçmişi sayfaları">
      <p role="status" aria-live="polite" aria-atomic="true">{loading ? "İşlemler yükleniyor…" : state.kind === "ready" ? `Sayfa ${cursors.length} · Bu sayfada ${state.data.items.length} kayıt` : "Kayıtlar gösterilemiyor"}</p>
      <div>
        <Button variant="outline" disabled={loading || cursors.length === 1} onClick={() => setCursors(value => value.slice(0, -1))} aria-label="Önceki işlem sayfası">
          <HugeiconsIcon icon={ArrowLeft01Icon} size={16} aria-hidden="true" />Önceki
        </Button>
        <Button variant="outline" disabled={loading || state.kind !== "ready" || state.data.nextCursor === null} onClick={() => {
          const nextCursor = state.kind === "ready" ? state.data.nextCursor : null;
          if (nextCursor !== null) setCursors(value => [...value, nextCursor]);
        }} aria-label="Sonraki işlem sayfası">
          Sonraki<HugeiconsIcon icon={ArrowRight01Icon} size={16} aria-hidden="true" />
        </Button>
      </div>
    </nav>
  </section>;
}
