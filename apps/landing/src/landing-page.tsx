import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, Moon02Icon, Sun03Icon, Link01Icon, ShoppingBag01Icon, CreditCardIcon } from "@hugeicons/core-free-icons";
import "./landing.css";

const setup = [
  { icon: ShoppingBag01Icon, title: "Ürünlerinizi ekleyin", text: "Ürünlerinizi, fiyatlarını ve açıklamalarını tek bir panelden düzenleyin." },
  { icon: Link01Icon, title: "Düğmelerinizi bağlayın", text: "Sitenizdeki mevcut satın alma düğmelerini satmak istediğiniz ürünlerle eşleştirin." },
  { icon: CreditCardIcon, title: "Ödeme durumunu görün", text: "Ürünlerinizi ve sepetinizi yönetmeye devam edin. Ödemeler şu anda kullanım dışı; ödeme bağlantısı kurmanız gerekmez." },
];
const questions = [
  { question: "Sitemi yeniden kurmam gerekiyor mu?", answer: "Hayır. SepetKit mevcut sitenizle çalışır. Küçük bir entegrasyon ekleyip sitenizdeki düğmeleri ürünlerinizle eşleştirmeniz yeterli." },
  { question: "SepetKit sitemin tasarımını değiştirir mi?", answer: "Ürün düğmeleriniz, sayfalarınız ve yerleşiminiz aynı kalır. SepetKit sepetini sitenizdeki mevcut düğmelerle açarsınız. Ödeme hizmeti şu anda kullanım dışıdır." },
  { question: "Panelden neleri yönetebilirim?", answer: "Ürünlerinizi ve düğme eşleştirmelerini yönetebilir, geçmiş siparişleri inceleyebilirsiniz. Değişiklikleri yayımlamadan önce önizleyebilirsiniz. Ödeme hesabı bağlama ve test ödemesi başlatma bu sürümde açık değildir." },
  { question: "Şu anda ödeme alabilir miyim?", answer: "Hayır. Ödemeler şu anda kullanım dışı. Ödeme işlemleri bu sürümde kullanıma açık değil. Yeni ödeme veya test işlemi başlatılamaz; kart ya da ödeme sağlayıcısı bilgisi girmeniz istenmez. Ürünleri, site bağlantısını ve sepeti inceleyebilirsiniz." },
  { question: "SepetKit tam kapsamlı bir e-ticaret platformu mu?", answer: "SepetKit mevcut sitenize ürün ve sepet ekler. Site kurma aracı, stok yönetim sistemi veya kargo hizmeti değildir. Ödeme hizmeti şu anda kullanım dışıdır." },
];

export function LandingPage() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    document.documentElement.classList.toggle('dark', next === 'dark');
    document.documentElement.style.colorScheme = next;
    try { localStorage.setItem('sepet-theme', next); } catch {}
  }
  return <div className="landing" lang="tr">
    <a className="landing-skip" href="#main-content">İçeriğe geç</a>
    <header className="landing-nav landing-container">
      <a className="landing-brand" href="/landing/" aria-label="SepetKit ana sayfa"><img src="/landing/landing-logo.png" width={450} height={150} alt="SepetKit" /></a>
      <nav aria-label="Ana menü"><a className="landing-nav-link" href="#how-it-works">Nasıl çalışır?</a><a className="landing-nav-link" href="#questions">Sık sorulan sorular</a></nav>
      <div className="landing-nav-actions"><button className="landing-theme" type="button" aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'} onClick={toggleTheme}><HugeiconsIcon icon={theme === 'dark' ? Sun03Icon : Moon02Icon} size={19} strokeWidth={1.5} aria-hidden="true" /></button><a className="landing-login" href="/login">Giriş yap</a><a className="landing-button landing-nav-cta" href="/login">Paneli keşfet<HugeiconsIcon icon={ArrowRight01Icon} size={17} strokeWidth={1.5} aria-hidden="true" /></a></div>
    </header>
    <main id="main-content">
      <section className="landing-hero landing-container" aria-labelledby="landing-title">
        <div className="landing-hero-copy"><span className="landing-eyebrow">Mevcut sitenize uyumlu sepet</span><h1 id="landing-title">Siteniz aynı.<br /><span>Sepetiniz hazır.</span></h1><p>Sitenizdeki mevcut düğmeleri ürünlerinizle eşleştirin. Tasarımınızı değiştirmeden ürünlerinizi ve sepetinizi tek panelden yönetin.</p><p>Ödemeler şu anda kullanım dışı. Ödeme işlemleri bu sürümde kullanıma açık değil.</p><div className="landing-hero-actions"><a className="landing-button" href="/login">Paneli aç<HugeiconsIcon icon={ArrowRight01Icon} size={19} strokeWidth={1.5} aria-hidden="true" /></a><a className="landing-text-link" href="#how-it-works">Nasıl çalışır?</a></div></div>
        <figure className="landing-hero-visual"><img src="/landing/landing-studio.jpg" width={1000} height={1100} fetchPriority="high" alt="Ahşap bir yüzey üzerindeki eski fotoğraf makinesi" /></figure>
      </section>
      <section className="landing-workflow landing-container" id="how-it-works" aria-labelledby="workflow-title">
        <div className="landing-section-heading"><h2 id="workflow-title">Siteniz kalsın.<br />Sepeti keşfedin.</h2><p>Ürün yönetimini, düğme eşlemelerini ve sepeti inceleyin. Ödeme bağlantısı kurmanız gerekmez.</p></div>
        <ol className="landing-steps">{setup.map(item => <li key={item.title}><div className="landing-step-icon"><HugeiconsIcon icon={item.icon} size={24} strokeWidth={1.5} aria-hidden="true" /></div><div><h3>{item.title}</h3><p>{item.text}</p></div><HugeiconsIcon className="landing-step-arrow" icon={ArrowRight01Icon} size={22} strokeWidth={1.5} aria-hidden="true" /></li>)}</ol>
      </section>
      <section className="landing-benefits landing-container" aria-labelledby="benefits-title">
        <div className="landing-section-heading"><h2 id="benefits-title">Siteniz aynı.<br />Markanız önde.</h2><p>Ürün ve sepet akışı sitenize uyum sağlar. Ödeme adımı bu sürümde kullanıma açık değildir.</p></div>
        <div className="landing-feature-grid">
          <article className="landing-feature landing-feature-wide"><img src="/landing/landing-shop.jpg" width={900} height={650} loading="lazy" alt="Fincanda hazırlanmış kahve" /><div><h3>Tasarımınız size ait kalsın.</h3><p>Sayfalarınızı ve satın alma düğmelerinizi koruyun. Sitenizi değiştirmeden düğmelerinizi ürünlerinizle eşleştirin.</p></div></article>
          <article className="landing-feature landing-feature-narrow"><img src="/landing/landing-detail.jpg" width={700} height={800} loading="lazy" alt="Masa üzerindeki küçük cam kaplar ve bir bitki" /><div><h3>Sitenize uyumlu bir sepet.</h3><p>Müşterileriniz ürünleri sepete ekleyebilir, adetleri değiştirebilir ve toplamı görebilir. Ödemeler şu anda kullanım dışıdır.</p></div></article>
        </div>
      </section>
      <section className="landing-faq landing-container" id="questions" aria-labelledby="questions-title"><h2 id="questions-title">Aklınıza takılan<br />sorular.</h2><div className="landing-faq-list">{questions.map(item => <details key={item.question}><summary>{item.question}<span aria-hidden="true">+</span></summary><p>{item.answer}</p></details>)}</div></section>
      <section className="landing-closing landing-container" aria-labelledby="closing-title"><h2 id="closing-title">Siteniz aynı.<br />Sepeti keşfedin.</h2><a className="landing-button" href="/login">Paneli aç<HugeiconsIcon icon={ArrowRight01Icon} size={19} strokeWidth={1.5} aria-hidden="true" /></a></section>
    </main>
    <footer className="landing-footer landing-container"><a className="landing-brand" href="/landing/" aria-label="SepetKit ana sayfa"><img src="/landing/landing-logo.png" width={450} height={150} alt="SepetKit" loading="lazy" /></a><p>Ödemeler şu anda kullanım dışı.</p><a href="/login">Giriş yap<HugeiconsIcon icon={ArrowRight01Icon} size={16} strokeWidth={1.5} aria-hidden="true" /></a></footer>
  </div>;
}
