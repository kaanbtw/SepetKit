import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Checkbox, Label } from "@heroui/react";
import type { FormEvent } from "react";
import type { CheckoutCustomer, CheckoutRequest, CheckoutResponse, PaymentReadinessReason, PaymentSettingsResponse } from "@sepetkit/contracts/commerce";
import type { ProductPage } from "@sepetkit/contracts/catalog";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Field, FieldLabel } from "./components/ui/field";
import { CheckoutCustomerFields, checkoutCustomerErrors, Choice, Confirmation, isCheckoutValidationRejection, money, useDirty } from "./ui/application";
import { ErrorNotice, Loading } from "./ui/loading";
import { api, errorText, storePath, useRemote } from "./ui/remote";
import type { CustomerErrors } from "./ui/application";
import { useLocalDevelopment } from "./development";
import { SurfaceDialog } from "./ui/surface-dialog";
import { HugeiconsIcon } from "@hugeicons/react";
import { CreditCardIcon } from "@hugeicons/core-free-icons";
import "./management-pages.css";
const CheckoutPage = lazy(() => import('./checkout-page').then(module => ({ default: module.CheckoutPage })));

const readinessLabels: Record<PaymentReadinessReason, string> = {
  payment_credentials: 'PayTR mağaza numarası, Merchant Key ve Merchant Salt kaydedilmeli.',
  checkout_disabled: 'Ziyaretçi ödemesi etkinleştirilmeli.',
  site_unverified: 'Site bağlantısı doğrulanmalı.',
  owner_email_unverified: 'Mağaza sahibinin e-posta adresi doğrulanmalı.',
  publication_required: 'Güncel site için ürün ve düğme eşlemeleri yayınlanmalı.',
  live_payments_disabled: 'Bu geliştirme ortamında canlı ödeme kapalı. Kayıtlı modu Test olarak değiştirip kaydedin.',
};
export function PaymentPage({ merchantId, onSaved }: { merchantId: string; onSaved?: () => void }) {
  const development = useLocalDevelopment();
  const [reload, setReload] = useState(0); const state = useRemote<PaymentSettingsResponse>(storePath(merchantId, '/payments'), reload);
  const [mode, setMode] = useState<'test' | 'live'>('test'); const [enabled, setEnabled] = useState(false); const [replace, setReplace] = useState(false); const [providerId, setProviderId] = useState(''); const [key, setKey] = useState(''); const [salt, setSalt] = useState(''); const [pending, setPending] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [confirm, setConfirm] = useState(false);
  const [testing, setTesting] = useState(false); const [search, setSearch] = useState(''); const [cursor, setCursor] = useState(''); const [productId, setProductId] = useState(''); const [customer, setCustomer] = useState<CheckoutCustomer>(() => development ? { name: 'Demo Alıcı', email: 'demo.buyer@example.test', phone: '+90 555 000 00 00', address: 'Demo Sokak 1, Kurgusal Mahalle, İstanbul' } : { name: '', email: '', phone: '', address: '' }); const [consent, setConsent] = useState(Boolean(development)); const [nonce] = useState(() => crypto.randomUUID()); const [checkout, setCheckout] = useState<CheckoutResponse | null>(null);
  const [fieldErrors, setFieldErrors] = useState<CustomerErrors>({});
  const frozenTest = useRef<(Pick<CheckoutRequest, 'customer' | 'idempotencyKey' | 'consent'> & { productId: string }) | null>(null);
  const checkoutSurface = useRef<HTMLDivElement>(null);
  useEffect(() => { if (checkout) { checkoutSurface.current?.focus({ preventScroll: true }); checkoutSurface.current?.scrollIntoView({ block: "start" }); } }, [checkout]);
  useEffect(() => {
    if (!development || frozenTest.current || pending || Object.values(customer).some(value => value !== '')) return;
    setCustomer({ name: 'Demo Alıcı', email: 'demo.buyer@example.test', phone: '+90 555 000 00 00', address: 'Demo Sokak 1, Kurgusal Mahalle, İstanbul' });
    setConsent(true);
  }, [development]);
  const testLocked = pending || Boolean(frozenTest.current);
  const products = useRemote<ProductPage>(testing ? storePath(merchantId, `/products?channel=live&limit=25&q=${encodeURIComponent(search)}&cursor=${encodeURIComponent(cursor)}`) : null);
  useEffect(() => { if (state.kind === 'ready') { setMode(state.data.livePaymentsAllowed ? state.data.mode : 'test'); setEnabled(state.data.checkoutEnabled); setReplace(!state.data.configured); } }, [state]);
  const dirty = state.kind === 'ready' && (mode !== state.data.mode || enabled !== state.data.checkoutEnabled || Boolean(providerId || key || salt)); useDirty(dirty || (testing && !checkout && Boolean(frozenTest.current)), pending);
  async function save() {
    if (pending || state.kind !== 'ready') return; setPending(true); setError('');
    try { await api<PaymentSettingsResponse>(storePath(merchantId, '/payments'), { method: 'PUT', body: JSON.stringify({ mode, checkoutEnabled: enabled, ...(replace ? { merchantId: providerId.trim(), merchantKey: key.trim(), merchantSalt: salt.trim() } : {}) }) }); setKey(''); setSalt(''); setProviderId(''); setReplace(false); setConfirm(false); setNotice('Ödeme ayarları kaydedildi. Gizli anahtarlar tekrar gösterilmez.'); setReload(value => value + 1); onSaved?.(); }
    catch (error) { setError(errorText(error)); } finally { setPending(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); if (mode === 'live' && enabled) setConfirm(true); else void save(); }
  async function test(event: FormEvent) {
    event.preventDefault(); if (!productId || pending || !consent || checkout) return;
    if (!frozenTest.current) {
      const errors = checkoutCustomerErrors(customer); setFieldErrors(errors);
      if (Object.keys(errors).length) { setError('İşaretli alanları düzeltin. Test siparişi henüz oluşturulmadı.'); document.getElementById(`test-${Object.keys(errors)[0]}`)?.focus(); return; }
      frozenTest.current = { productId, customer, idempotencyKey: nonce, consent: true };
    }
    setPending(true); setError('');
    try { setCheckout(await api<CheckoutResponse>(storePath(merchantId, '/payments/test'), { method: 'POST', body: JSON.stringify(frozenTest.current) })); }
    catch (error) {
      if (isCheckoutValidationRejection(error)) { frozenTest.current = null; setFieldErrors(checkoutCustomerErrors(customer, error)); setError('Test siparişi bilgileri kabul edilmedi. Alanları kontrol edip düzeltin; sipariş henüz oluşturulmadı.'); }
      else setError(`${errorText(error)} Test siparişi oluşturulmuş olabilir; tekrar deneme aynı ürün ve müşteri bilgileriyle aynı siparişi kullanır.`);
    } finally { setPending(false); }
  }
  if (checkout) return <div ref={checkoutSurface} tabIndex={-1} className="dashboard-payment-checkout"><Suspense fallback={<Loading />}><CheckoutPage testCheckout={checkout} /></Suspense></div>;
  return <section className="merchant-panel dashboard-page dashboard-payment-page">
    {!testing && <ErrorNotice message={error} />}{notice && <p role="status">{notice}</p>}
    {state.kind === 'loading' ? <Loading /> : state.kind === 'error' ? <><ErrorNotice message={state.message} /><Button onClick={() => setReload(value => value + 1)}>Tekrar dene</Button></> : <>
      <section className="dashboard-payment-summary"><div className="dashboard-payment-heading"><HugeiconsIcon icon={CreditCardIcon} size={20} strokeWidth={1.75} aria-hidden="true" /><h2>PayTR bağlantısı</h2></div>
      <dl className="ui-detail-grid">
        <div><dt>PayTR mağaza numarası</dt><dd>{state.data.merchantId ?? 'Kayıtlı değil'}</dd></div>
        <div><dt>Merchant Key</dt><dd>{state.data.merchantKey ?? 'Kayıtlı değil'}</dd></div>
        <div><dt>Merchant Salt</dt><dd>{state.data.merchantSalt ?? 'Kayıtlı değil'}</dd></div>
        <div><dt>Kayıtlı ödeme modu</dt><dd>{state.data.mode === 'test' ? 'Test' : 'Canlı'}</dd></div>
        <div><dt>{state.data.livePaymentsAllowed ? 'Ödeme hazır mı?' : 'Test ödemesi hazır mı?'}</dt><dd>{state.data.readiness ? 'Hazır' : 'Kurulum eksik'}</dd></div>
      </dl>
      </section>
      <div className="dashboard-payment-guidance">
      {!state.data.livePaymentsAllowed && state.data.mode === 'live' && <p>Kayıtlı mod Canlı. Aşağıdaki ayarları kaydetmek modu Test olarak değiştirir; eski canlı siparişler burada yeniden ödenemez.</p>}
      {!state.data.readiness && <ul>{state.data.readinessReasons.map(reason => <li key={reason}>{readinessLabels[reason]}</li>)}</ul>}
      </div>
      <div className="dashboard-payment-grid"><section className="dashboard-payment-connection" aria-labelledby="payment-connection-title">
      <h3 id="payment-connection-title">Bildirim bağlantısı</h3>
      <Field><FieldLabel htmlFor="callback-url">PayTR bildirim (callback) adresi</FieldLabel><Input id="callback-url" value={state.data.callbackUrl} readOnly /><Button variant="outline" onClick={() => { void navigator.clipboard.writeText(state.data.callbackUrl).then(() => { setError(''); setNotice('Bildirim adresi aynen kopyalandı.'); }).catch(() => { setNotice(''); setError('Adres kopyalanamadı; alanı seçip elle kopyalayın.'); }); }}>Callback adresini kopyala</Button><p>PayTR panelindeki bildirim URL alanına bu adresi değiştirmeden yapıştırın. Başarı dönüş adresi ödeme kanıtı değildir.</p></Field>
      </section>
      <form onSubmit={submit} className="merchant-form dashboard-payment-settings" aria-labelledby="payment-settings-title">
        <h3 id="payment-settings-title">Ödeme ayarları</h3>
        <Choice label="Ödeme modu" value={mode} disabled={pending || !state.data.livePaymentsAllowed} onChange={value => setMode(value === 'live' ? 'live' : 'test')} options={state.data.livePaymentsAllowed ? [{ id: 'test', label: 'Test' }, { id: 'live', label: 'Canlı' }] : [{ id: 'test', label: 'Test' }]} />
        <Checkbox isSelected={enabled} isDisabled={pending} onChange={setEnabled}><Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control><Label>{state.data.livePaymentsAllowed ? 'Ziyaretçi ödemesini etkinleştir' : 'Ziyaretçi test ödemesini etkinleştir'}</Label></Checkbox.Content></Checkbox>
        <Checkbox isSelected={replace} isDisabled={pending || !state.data.configured} onChange={setReplace}><Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control><Label>PayTR bilgilerini yeni değerlerle değiştir</Label></Checkbox.Content></Checkbox>
        {replace && <>
          <Field><FieldLabel htmlFor="paytr-id">Yeni PayTR mağaza numarası</FieldLabel><Input id="paytr-id" required autoComplete="off" value={providerId} onChange={event => setProviderId(event.target.value)} disabled={pending} /></Field>
          <Field><FieldLabel htmlFor="paytr-key">Yeni Merchant Key</FieldLabel><Input id="paytr-key" type="password" required autoComplete="new-password" value={key} onChange={event => setKey(event.target.value)} disabled={pending} /></Field>
          <Field><FieldLabel htmlFor="paytr-salt">Yeni Merchant Salt</FieldLabel><Input id="paytr-salt" type="password" required autoComplete="new-password" value={salt} onChange={event => setSalt(event.target.value)} disabled={pending} /></Field>
          <p>Maskelenmiş metni yapıştırmayın. Yeni değerler yalnızca bu kayıt isteğinde sunucuya gönderilir; mevcut ödeme denemeleri eski güvenli sürümü kullanmaya devam eder.</p>
        </>}
        <Button type="submit" disabled={pending || !dirty || (replace && (!providerId.trim() || !key.trim() || !salt.trim()))}>{pending ? 'Kaydediliyor…' : 'Ödeme ayarlarını kaydet'}</Button>
      </form></div>
      <div className="dashboard-payment-test"><div><h3>Ödeme akışını deneyin</h3><p>Test siparişleri gerçek satış ve gelir hesaplarına dahil edilmez.</p></div><Button variant="outline" disabled={pending || dirty || !state.data.configured || Boolean(checkout)} onClick={() => { setError(""); setTesting(true); }}>{development ? 'Yerel demo ödemesi başlat' : 'Gerçek PayTR test ödemesi başlat'}</Button></div>
    </>}
    {testing && !checkout && state.kind === 'ready' && <SurfaceDialog open onClose={() => { if (!testLocked) { setTesting(false); setError(""); } }} busy={testLocked} title={development ? 'Yerel demo siparişi' : 'Test siparişi'} icon={<HugeiconsIcon icon={CreditCardIcon} size={22} aria-hidden="true" />} description="Yayındaki bir ürünle ödeme akışını kontrol edin." footer={<><Button variant="outline" disabled={testLocked} onClick={() => { setTesting(false); setError(""); }}>Vazgeç</Button><Button type="submit" form="test-order-form" disabled={pending || !productId || !consent}>{pending ? 'Hazırlanıyor…' : frozenTest.current ? 'Aynı siparişi yeniden al' : 'Test ödeme ekranını aç'}</Button></>}>
      <form id="test-order-form" noValidate className="merchant-form" onSubmit={test}>
      <p className="dashboard-order-note">{development ? 'Yayındaki bir ürün normal sipariş API’sinden alınır; ödeme ve e-posta yerel simülatörde kalır. Kurgusal alıcı bilgileri ve demo onayı önceden dolduruldu. Gerçek kart veya gerçek kişi bilgisi kullanmayın.' : 'Yayındaki bir ürün ve PayTR test modu kullanılır. Test siparişi gelir hesabına girmez. Ödeme doğrulandığında müşteriye ve mağaza sahibine TEST etiketli e-posta gönderilir.'}</p><ErrorNotice message={error} />
      <Input aria-label="Test ürünü ara" type="search" value={search} disabled={testLocked} onChange={event => { setSearch(event.target.value); setCursor(''); }} />
      {products.kind === 'loading' ? <Loading /> : products.kind === 'error' ? <ErrorNotice message={products.message} /> : <><Choice label="Yayındaki ürün" value={productId} disabled={testLocked} onChange={setProductId} options={products.data.items.filter(item => (item.status ?? 'active') === 'active').map(item => ({ id: item.id, label: `${item.name} · ${money(item.priceMinor, state.data.currency)}` }))} />{products.data.items.length === 0 && <p>Yayındaki ürün yok. Önce ürün ve eşlemeleri yayınlayın.</p>}<div className="merchant-actions"><Button variant="outline" disabled={testLocked || !cursor} onClick={() => setCursor('')}>İlk sayfa</Button><Button variant="outline" disabled={testLocked || !products.data.nextCursor} onClick={() => setCursor(products.data.nextCursor ?? '')}>Sonraki ürünler</Button></div></>}
      <CheckoutCustomerFields prefix="test" customer={customer} errors={fieldErrors} disabled={testLocked} onChange={(field, value) => { setCustomer(customer => ({ ...customer, [field]: value })); setFieldErrors(errors => ({ ...errors, [field]: undefined })); }} />
      <Checkbox isSelected={consent} isDisabled={testLocked} onChange={setConsent}><Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control><Label>Bu bilgilerin test siparişi için işlenmesini onaylıyorum.</Label></Checkbox.Content></Checkbox>
    </form></SurfaceDialog>}
    {state.kind === 'ready' && state.data.livePaymentsAllowed && <Confirmation autoConfirm={false} open={confirm} title="Canlı ödeme etkinleştirilsin mi?" onClose={() => setConfirm(false)} onConfirm={() => void save()} busy={pending} confirmLabel="Canlı ayarları kaydet"><p>Bu mağazada ziyaretçiler gerçek ödeme yapabilir. PayTR callback adresinin doğru kaydedildiğini ve test ödemesinin doğrulandığını kontrol edin.</p></Confirmation>}
  </section>;
}
