import { useEffect, useRef, useState } from "react";
import { Checkbox, Label } from "@heroui/react";
import type { FormEvent } from "react";
import type { BuyerOrderStatus, CheckoutContext, CheckoutCustomer, CheckoutRequest, CheckoutResponse } from "@sepetkit/contracts/commerce";
import { Button } from "./components/ui/button";
import { CheckoutCustomerFields, checkoutCustomerErrors, isCheckoutValidationRejection, money } from "./ui/application";
import { ErrorNotice } from "./ui/loading";
import { api, errorText } from "./ui/remote";
import type { CustomerErrors } from "./ui/application";
import { parseCheckoutHandoff, trustedPaymentUrl, verifiedPaidMessage } from "./ui/checkout-handoff";
import type { CheckoutHandoff, BuyerCapability } from "./ui/checkout-handoff";
import { developmentPaymentFrame, useDevelopmentReady, useLocalDevelopment } from "./development";
import brandLogo from "./assets/brand-logo.webp";

type Entry = { kind: "cart"; handoff: CheckoutHandoff } | { kind: "result"; capability: BuyerCapability } | { kind: "test"; checkout: CheckoutResponse } | { kind: "invalid"; message: string };
type LocalFrame = { paymentUrl: string; kind: "loading" } | { paymentUrl: string; kind: "ready"; frameUrl: string } | { paymentUrl: string; kind: "error"; message: string };
function entry(): Entry {
  try {
    const decoded: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(location.hash.slice(1).replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))));
    if (location.pathname === '/checkout/result') {
      if (!decoded || typeof decoded !== 'object' || !('orderPublicId' in decoded) || typeof decoded.orderPublicId !== 'string' || !('orderAccessToken' in decoded) || typeof decoded.orderAccessToken !== 'string') throw new Error('Geçersiz ödeme sonuç bağlantısı.');
      return { kind: 'result', capability: { orderPublicId: decoded.orderPublicId, orderAccessToken: decoded.orderAccessToken, statusUrl: `/api/public/orders/${encodeURIComponent(decoded.orderPublicId)}/status` } };
    }
    return { kind: 'cart', handoff: parseCheckoutHandoff(decoded) };
  } catch { return { kind: 'invalid', message: 'Sepet bağlantısı eksik veya geçersiz. Mağazanızdaki sepetten yeniden açın; sepetiniz korunur.' }; }
}
export function CheckoutPage({ testCheckout }: { testCheckout?: CheckoutResponse }) {
  const development = useLocalDevelopment();
  const developmentReady = useDevelopmentReady();
  const [initial] = useState<Entry>(() => testCheckout ? { kind: 'test', checkout: testCheckout } : entry());
  const [checkout, setCheckout] = useState<CheckoutResponse | null>(testCheckout ?? null);
  const [status, setStatus] = useState<BuyerOrderStatus | null>(testCheckout ?? null);
  const [customer, setCustomer] = useState<CheckoutCustomer>(() => development ? { name: 'Demo Alıcı', email: 'demo.buyer@example.test', phone: '+90 555 000 00 00', address: 'Demo Sokak 1, Kurgusal Mahalle, İstanbul' } : { name: '', email: '', phone: '', address: '' });
  const [consent, setConsent] = useState(Boolean(development)); const [pending, setPending] = useState(false); const [error, setError] = useState(''); const [pollError, setPollError] = useState(''); const [pollRevision, setPollRevision] = useState(0); const [retryNonce, setRetryNonce] = useState<string | null>(null);
  const frozen = useRef<CheckoutRequest | null>(null);
  const [fieldErrors, setFieldErrors] = useState<CustomerErrors>({});
  const [frameHelpUrl, setFrameHelpUrl] = useState<string | null>(null);
  const [localFrame, setLocalFrame] = useState<LocalFrame | null>(null);
  const [context, setContext] = useState<CheckoutContext | null>(null);
  const [contextError, setContextError] = useState("");
  const [contextRevision, setContextRevision] = useState(0);
  useEffect(() => {
    if (!development || frozen.current || pending || Object.values(customer).some(value => value !== '')) return;
    setCustomer({ name: 'Demo Alıcı', email: 'demo.buyer@example.test', phone: '+90 555 000 00 00', address: 'Demo Sokak 1, Kurgusal Mahalle, İstanbul' });
    setConsent(true);
  }, [development]);
  useEffect(() => {
    if (initial.kind !== "cart") return;
    const controller = new AbortController();
    setContext(null); setContextError("");
    const { merchantId, installationToken, siteRevision, publicationRevision } = initial.handoff;
    void api<CheckoutContext>("/api/public/checkout/context", { method: "POST", body: JSON.stringify({ merchantId, installationToken, siteRevision, publicationRevision }), signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setContext(value); })
      .catch(cause => { if (!controller.signal.aborted) setContextError(errorText(cause)); });
    return () => controller.abort();
  }, [initial, contextRevision]);
  const capability = checkout ?? (initial.kind === 'result' ? initial.capability : null);
  const buyerStatus = status?.status;
  let paymentUrl: string | null = null;
  if (!status?.paymentRestriction && status?.paymentUrl && status.status === 'pending') { try { paymentUrl = trustedPaymentUrl(status.paymentUrl); } catch { paymentUrl = null; } }
  useEffect(() => {
    if (!development || !paymentUrl) return;
    const controller = new AbortController();
    const source = paymentUrl;
    setLocalFrame({ paymentUrl: source, kind: 'loading' });
    void developmentPaymentFrame(source, controller.signal)
      .then(frameUrl => { if (!controller.signal.aborted) setLocalFrame({ paymentUrl: source, kind: 'ready', frameUrl }); })
      .catch(cause => { if (!controller.signal.aborted) setLocalFrame({ paymentUrl: source, kind: 'error', message: errorText(cause) }); });
    return () => controller.abort();
  }, [development, paymentUrl]);
  const frameUrl = !developmentReady ? null : development ? localFrame?.paymentUrl === paymentUrl && localFrame.kind === 'ready' ? localFrame.frameUrl : null : paymentUrl;
  useEffect(() => {
    setFrameHelpUrl(null);
    if (!frameUrl) return;
    const timer = window.setTimeout(() => setFrameHelpUrl(frameUrl), 10000);
    return () => window.clearTimeout(timer);
  }, [frameUrl]);
  useEffect(() => {
    if (!capability) return;
    const controller = new AbortController(); let timer: number | undefined; let failures = 0;
    async function poll() {
      if (!capability || controller.signal.aborted) return;
      try {
        const next = await api<BuyerOrderStatus>(capability.statusUrl, { signal: controller.signal, headers: { Authorization: `Bearer ${capability.orderAccessToken}` } });
        if (controller.signal.aborted) return;
        if (next.orderPublicId !== capability.orderPublicId || !['pending', 'paid', 'failed', 'expired'].includes(next.status)) throw new Error('Ödeme durumu doğrulanamadı.');
        setStatus(next); setPollError(''); failures = 0;
        if (next.status === 'paid' && initial.kind === 'cart') {
          const message = verifiedPaidMessage(initial.handoff, capability, next.status);
          if (message && window.opener) window.opener.postMessage(message, initial.handoff.returnUrl);
        }
        if (next.status === 'pending') timer = window.setTimeout(() => void poll(), document.hidden ? 10000 : 3000);
      } catch (error) { if (controller.signal.aborted) return; setPollError(errorText(error)); failures += 1; timer = window.setTimeout(() => void poll(), Math.min(30000, 3000 * failures)); }
    }
    void poll(); const wake = () => { if (!document.hidden && !controller.signal.aborted) { window.clearTimeout(timer); void poll(); } }; document.addEventListener('visibilitychange', wake);
    return () => { controller.abort(); window.clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [capability?.orderPublicId, capability?.orderAccessToken, pollRevision, initial]);
  useEffect(() => {
    if (buyerStatus !== 'paid' || initial.kind !== 'cart' || !capability || !window.opener) return;
    const message = verifiedPaidMessage(initial.handoff, capability, 'paid');
    const timer = window.setInterval(() => { if (message) window.opener?.postMessage(message, initial.handoff.returnUrl); }, 3000);
    const acknowledge = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (event.origin !== initial.handoff.returnUrl || event.source !== window.opener || !data || typeof data !== 'object' || !('type' in data) || data.type !== 'sepet-checkout' || !('version' in data) || data.version !== 1 || !('action' in data) || data.action !== 'cleared' || !('merchantId' in data) || data.merchantId !== initial.handoff.merchantId || !('idempotencyKey' in data) || data.idempotencyKey !== initial.handoff.idempotencyKey) return;
      window.clearInterval(timer);
    };
    window.addEventListener('message', acknowledge);
    return () => { window.clearInterval(timer); window.removeEventListener('message', acknowledge); };
  }, [buyerStatus, initial, capability?.orderPublicId]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (initial.kind !== 'cart' || !context || pending || !consent || checkout) return;
    if (!frozen.current) {
      const errors = checkoutCustomerErrors(customer); setFieldErrors(errors);
      if (Object.keys(errors).length) { setError('İşaretli alanları düzeltin. Sipariş henüz oluşturulmadı.'); document.getElementById(`buyer-${Object.keys(errors)[0]}`)?.focus(); return; }
      const { returnUrl: _returnUrl, ...handoff } = initial.handoff; frozen.current = { ...handoff, customer, consent: true };
    }
    setPending(true); setError('');
    try { const response = await api<CheckoutResponse>('/api/public/checkout', { method: 'POST', body: JSON.stringify(frozen.current) }); setCheckout(response); setStatus(response); }
    catch (error) {
      if (isCheckoutValidationRejection(error)) {
        frozen.current = null; setFieldErrors(checkoutCustomerErrors(customer, error));
        setError(error.code === 'invalid_amount' || error.code === 'invalid_items' || error.code === 'invalid_checkout' ? 'Sepet bilgileri kabul edilmedi. Sepetiniz korunuyor; mağazadan sepeti yeniden açın.' : 'Müşteri bilgileri kabul edilmedi. İşaretli alanları kontrol edip düzeltin; sipariş henüz oluşturulmadı.');
      } else setError(`${errorText(error)} Sipariş oluşturulmuş olabilir; bilgileriniz ve sepet isteğiniz değiştirilmeden korunur. Tekrar denemek aynı siparişi kullanır.`);
    }
    finally { setPending(false); }
  }
  async function retry() {
    if (!capability || !status?.canRetry || status.paymentRestriction || pending) return;
    const nonce = retryNonce ?? crypto.randomUUID(); setRetryNonce(nonce); setPending(true); setError('');
    try { const next = await api<CheckoutResponse>(`/api/public/orders/${encodeURIComponent(capability.orderPublicId)}/retry`, { method: 'POST', headers: { Authorization: `Bearer ${capability.orderAccessToken}` }, body: JSON.stringify({ idempotencyKey: nonce }) }); setCheckout(next); setStatus(next); setRetryNonce(null); setPollRevision(value => value + 1); }
    catch (error) { setError(errorText(error)); } finally { setPending(false); }
  }
  return <main className="checkout-shell"><section className="merchant-panel checkout-card"><header className="merchant-section-heading"><a className="merchant-brand" href="/" aria-label="SepetKit ana sayfa"><img className="merchant-logo" src={brandLogo} alt="" width={600} height={200} /></a><h1>{development ? 'Yerel demo ödemesi' : 'Güvenli ödeme'}</h1><p>{development ? 'Yalnızca yerel ödeme simülatörü kullanılır. Gerçek kart bilgisi girmeyin; ödeme sonucu normal sunucu bildirimiyle doğrulanır.' : 'Kart bilgileriniz yalnızca PayTR’nin güvenli ödeme ekranında girilir.'}</p></header>
    {initial.kind === 'invalid' ? <ErrorNotice message={initial.message} /> : !capability && initial.kind === 'cart' ? <form noValidate onSubmit={submit} className="merchant-form">
      {!context && !contextError && <p role="status">Mağaza bilgileri doğrulanıyor…</p>}
      <ErrorNotice message={contextError} />{contextError && <Button variant="outline" onClick={() => setContextRevision(value => value + 1)}>Mağaza bilgilerini yeniden yükle</Button>}
      {context && <p>Satıcı: {context.storeName}.</p>}
      <p>{initial.handoff.items.reduce((total, item) => total + item.quantity, 0)} ürün. Fiyatlar ve uygunluk mağazanın yayındaki kataloğundan ödeme öncesinde doğrulanır.</p>
      {development && <p className="ui-test-badge">Kurgusal demo alıcı bilgileri ve demo onayı önceden dolduruldu. Bu bir gerçek satış veya gerçek kişi onayı değildir.</p>}
      <CheckoutCustomerFields prefix="buyer" customer={customer} errors={fieldErrors} disabled={!context || pending || Boolean(frozen.current)} onChange={(field, value) => { setCustomer(customer => ({ ...customer, [field]: value })); setFieldErrors(errors => ({ ...errors, [field]: undefined })); }} />
      <details className="ui-legal"><summary>Ödeme ve kişisel veri bilgilendirmesi</summary><p>Siparişin satıcısı, sepeti açtığınız mağazadır. Adınız, iletişim ve adres bilgileriniz sipariş ve ödeme işlemleri için mağaza ve ödeme sağlayıcısıyla paylaşılır. Satış, teslimat, iptal ve iade koşullarını mağazanın sitesinden kontrol edin. SepetKit kart bilgilerini almaz veya saklamaz. Ödeme dönüş sayfası ödendi anlamına gelmez; sonuç yalnızca doğrulanmış sağlayıcı bildirimiyle kesinleşir.</p></details>
      {context && <nav className="merchant-actions" aria-label="Satıcının hukuki metinleri">
        {context.privacyUrl && <a href={context.privacyUrl} target="_blank" rel="noopener noreferrer">Gizlilik politikası</a>}
        {context.termsUrl && <a href={context.termsUrl} target="_blank" rel="noopener noreferrer">Satış / kullanım koşulları</a>}
        {context.refundPolicyUrl && <a href={context.refundPolicyUrl} target="_blank" rel="noopener noreferrer">İptal ve iade koşulları</a>}
      </nav>}
      <Checkbox isSelected={consent} isDisabled={!context || pending || Boolean(frozen.current)} onChange={setConsent}><Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control><Label>Bilgilendirmeyi ve varsa satıcının bağlantılı koşullarını okudum; sipariş ve ödeme için bilgilerimin işlenmesini onaylıyorum.</Label></Checkbox.Content></Checkbox>
      <ErrorNotice message={error} /><Button type="submit" disabled={!context || pending || !consent}>{pending ? 'Sipariş hazırlanıyor…' : frozen.current ? 'Aynı siparişi yeniden al' : development ? 'Demo ödemeye devam et' : 'PayTR ile ödemeye devam et'}</Button><p>Ödeme tamamlanmadan sepetiniz temizlenmez.</p>
    </form> : <>
      <div role="status" aria-live="polite"><h2>{status?.paymentRestriction ? 'Canlı ödeme bu ortamda kapalı' : buyerStatus === 'paid' ? 'Ödemeniz doğrulandı' : buyerStatus === 'failed' ? 'Ödeme başarısız' : buyerStatus === 'expired' ? 'Ödeme süresi doldu' : 'Ödeme sonucu bekleniyor'}</h2>{status?.paymentRestriction && <p>Bu sipariş canlı ödeme olarak oluşturulmuş. Geliştirme ortamında ödeme ekranı açılamaz veya ödeme yeniden denenemez. Siparişin kayıtlı durumu değiştirilmedi.</p>}{status?.isTest && <p className="ui-test-badge">TEST ÖDEMESİ · Gerçek satış değildir.</p>}{status && <p>{money(status.amountMinor, status.currency)} · Sipariş {status.orderPublicId}</p>}{buyerStatus === 'paid' ? <p>Siparişiniz kaydedildi. Mağaza sepeti yalnızca bu doğrulanmış sonuçla güncellenir.</p> : <p>Başarısız, bekleyen veya süresi dolan ödemede sepetiniz korunur. Aynı ödeme sürerken yeni ödeme başlatmayın.</p>}</div>
      {checkout && <ul className="ui-checkout-items">{checkout.items.map(item => <li key={item.productId}><span>{item.name} × {item.quantity}</span><strong>{money(item.unitPriceMinor * item.quantity, checkout.currency)}</strong></li>)}</ul>}
      {development && paymentUrl && localFrame?.paymentUrl === paymentUrl && localFrame.kind === 'loading' && <p role="status">Yerel ödeme ekranı hazırlanıyor…</p>}
      {development && paymentUrl && localFrame?.paymentUrl === paymentUrl && localFrame.kind === 'error' && <ErrorNotice message={localFrame.message} />}
      {frameUrl && <><iframe key={frameUrl} title={development ? "Yerel demo ödeme ekranı" : "PayTR güvenli ödeme ekranı"} className="checkout-payment-frame" src={frameUrl} allow="payment" referrerPolicy="no-referrer" onError={() => setFrameHelpUrl(frameUrl)} />{frameHelpUrl === frameUrl && <div role="status"><p>{development ? 'Yerel demo çerçevesi yüklenmediyse aynı yerel ödeme ekranını yeni sekmede açabilirsiniz. Gerçek ödeme sağlayıcısına yönlendirilmezsiniz.' : 'Ödeme ekranı boş kaldıysa tarayıcı veya ağınız çerçeveyi engelliyor olabilir. Aynı PayTR ödeme ekranını yeni sekmede açabilirsiniz. Bu işlem yeni sipariş veya ödeme denemesi oluşturmaz.'}</p><a href={frameUrl} target="_blank" rel="noopener noreferrer" className="ui-return-link">{development ? 'Aynı yerel demo ödeme ekranını yeni sekmede aç' : 'Aynı PayTR ödeme ekranını yeni sekmede aç'}</a><p>Ödeme sonucu bu sayfada sunucudan doğrulanmaya devam eder.</p></div>}</>}
      {status?.paymentUrl && !paymentUrl && !status.paymentRestriction && buyerStatus === 'pending' && <ErrorNotice message="Güvenli ödeme adresi doğrulanamadı. Kart bilgilerinizi başka bir sayfaya girmeyin." />}
      <ErrorNotice message={error || pollError} />{pollError && <Button variant="outline" onClick={() => setPollRevision(value => value + 1)}>Ödeme durumunu tekrar kontrol et</Button>}{status?.canRetry && !status.paymentRestriction && <Button disabled={pending} onClick={() => void retry()}>Başarısız ödemeyi yeniden dene</Button>}{initial.kind === 'cart' && <a href={initial.handoff.returnUrl} rel="noopener noreferrer" className="ui-return-link">Mağazaya dön</a>}
    </>}
  </section></main>;
}
