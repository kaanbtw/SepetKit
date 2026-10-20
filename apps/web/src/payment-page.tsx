import { HugeiconsIcon } from "@hugeicons/react";
import { CreditCardIcon, PackageIcon, ShoppingBag01Icon } from "@hugeicons/core-free-icons";
import { Button } from "./components/ui/button";
import "./management-pages.css";

export function PaymentPage({ onNavigate }: { onNavigate: (panel: string) => void }) {
  return <section className="merchant-panel dashboard-page dashboard-payment-page">
    <section className="dashboard-payment-summary" aria-labelledby="payment-unavailable-title">
      <div className="dashboard-payment-heading"><span className="dashboard-payment-icon"><HugeiconsIcon icon={CreditCardIcon} size={28} strokeWidth={1.5} aria-hidden="true" /></span><span className="dashboard-payment-badge">Kullanım dışı</span></div>
      <h2 id="payment-unavailable-title">Ödemeler şu anda kullanım dışı.</h2>
      <p className="dashboard-payment-intro">Ödeme işlemleri bu sürümde kullanıma açık değil. Yeni ödeme veya test işlemi başlatılamaz. Ürünlerinizi, site bağlantınızı ve sepetinizi kullanmaya devam edebilirsiniz.</p>
      <dl className="dashboard-payment-status"><div><dt>Ödeme hizmeti</dt><dd>Tahsilata kapalı</dd></div><div><dt>Kurulum</dt><dd>Ödeme bağlantısı gerektirmez</dd></div></dl>
    </section>
    <div className="dashboard-payment-grid">
      <section aria-labelledby="payment-capability-title">
        <h3 id="payment-capability-title">Ödeme akışı</h3>
        <p>Sipariş oluşturma, güvenli ödeme ve ödeme sonucunun doğrulanması tek akışta yönetilir. Ödeme hizmeti kullanım dışı olduğu için şu anda bu adımlar başlatılamaz.</p>
        <ol className="dashboard-payment-flow" aria-label="Ödeme akışı">
          <li><span aria-hidden="true">01</span>Sepetteki ürünlerden sipariş oluşturma</li>
          <li><span aria-hidden="true">02</span>Ödeme sağlayıcısına yönlendirme</li>
          <li><span aria-hidden="true">03</span>Doğrulanmış ödeme sonucunu siparişe işleme</li>
        </ol>
        <p>Ödeme hesabı veya kart bilgisi girmenize gerek yok.</p>
      </section>
      <section aria-labelledby="payment-explore-title">
        <h3 id="payment-explore-title">Ürünlerinizi yönetmeye devam edin</h3>
        <p>Ürünlerinizi düzenleyebilir, sitenizdeki düğmeleri eşleyebilir ve sepeti inceleyebilirsiniz. Katalog yayını ödemeleri etkinleştirmez.</p>
        <div className="merchant-actions dashboard-payment-actions"><Button variant="outline" onClick={() => onNavigate("store")}><HugeiconsIcon icon={PackageIcon} size={17} aria-hidden="true" />Ürünlere git</Button><Button variant="outline" onClick={() => onNavigate("orders")}><HugeiconsIcon icon={ShoppingBag01Icon} size={17} aria-hidden="true" />Sipariş geçmişi</Button></div>
        <div className="dashboard-payment-history"><h4>Geçmiş kayıtlar korunur</h4><p>Mevcut siparişler ve ödeme durumları sipariş geçmişinde görüntülenebilir. Ödemelerin kapalı olması eski kayıtları değiştirmez.</p></div>
      </section>
    </div>
  </section>;
}
