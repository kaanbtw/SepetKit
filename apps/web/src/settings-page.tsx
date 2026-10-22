import { useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { EMBED_SCRIPT_VERSION, type MerchantResponse, type MerchantView, type OnboardingFinishResponse, type PreviewResponse } from "@sepetkit/contracts/merchant";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Field, FieldLabel } from "./components/ui/field";
import { Choice, Confirmation, useDirty } from "./ui/application";
import { ErrorNotice } from "./ui/loading";
import { api, errorText, storePath } from "./ui/remote";
import { DEFAULT_TIME_ZONE, formatDateTime } from "@sepetkit/contracts/date-time";
import { HugeiconsIcon } from "@hugeicons/react";
import { CheckmarkCircle01Icon, CircleIcon, Globe02Icon, Settings01Icon, PackageIcon } from "@hugeicons/core-free-icons";
import "./management-pages.css";

const policyFields = [{ key: "privacyUrl", label: "Gizlilik politikası" }, { key: "termsUrl", label: "Satış / kullanım koşulları" }, { key: "refundPolicyUrl", label: "İptal ve iade koşulları" }] as const;

function timeZoneLabel(zone: string): string {
  if (zone === DEFAULT_TIME_ZONE) return "İstanbul · Türkiye saati";
  if (zone === "UTC") return "UTC · Evrensel saat";
  return zone.split("/").reverse().join(" · ").replaceAll("_", " ");
}

const availableTimeZones = [DEFAULT_TIME_ZONE, "UTC", ...Intl.supportedValuesOf("timeZone").filter(zone => zone !== DEFAULT_TIME_ZONE)]
  .map(id => ({ id, label: timeZoneLabel(id) }));

export function MerchantSettings({ merchant, onSaved, disabled = false, onPendingChange, onboarding = false }: { merchant: MerchantView | null; onSaved: (data: MerchantResponse) => void; disabled?: boolean; onPendingChange: (pending: boolean) => void; onboarding?: boolean }) {
  const [name, setName] = useState(merchant?.name ?? ''); const [website, setWebsite] = useState(merchant?.websiteUrl ?? ''); const [currency, setCurrency] = useState(merchant?.currency ?? 'TRY'); const [pending, setPending] = useState(false); const [error, setError] = useState('');
  const [timeZone, setTimeZone] = useState(merchant?.timeZone ?? DEFAULT_TIME_ZONE);
  const timeZoneOptions = useMemo(() => availableTimeZones.some(option => option.id === timeZone)
    ? availableTimeZones
    : [...availableTimeZones, { id: timeZone, label: timeZoneLabel(timeZone) }], [timeZone]);
  const [policies, setPolicies] = useState({ privacyUrl: merchant?.privacyUrl ?? "", termsUrl: merchant?.termsUrl ?? "", refundPolicyUrl: merchant?.refundPolicyUrl ?? "" });
  const [confirmOrigin, setConfirmOrigin] = useState(false);
  const busy = useRef(false);
  const dirty = name !== (merchant?.name ?? '') || website !== (merchant?.websiteUrl ?? '') || currency !== (merchant?.currency ?? 'TRY') || timeZone !== (merchant?.timeZone ?? DEFAULT_TIME_ZONE) || policyFields.some(({ key }) => policies[key] !== (merchant?.[key] ?? "")); useDirty(dirty, pending);
  const controlsDisabled = disabled || pending;
  let originChanged = false; try { originChanged = merchant !== null && new URL(website).origin !== new URL(merchant.websiteUrl).origin; } catch {}
  async function save() {
    if (busy.current || disabled || !dirty && !onboarding) return;
    busy.current = true; setPending(true); onPendingChange(true); setError('');
    try { const result = await api<MerchantResponse>(merchant ? storePath(merchant.id) : '/api/merchants', { method: merchant ? 'PATCH' : 'POST', body: JSON.stringify({ name: name.trim(), websiteUrl: website.trim(), currency, timeZone, ...policies, ...(merchant ? { expectedDraftRevision: merchant.draftRevision } : {}) }) }); setConfirmOrigin(false); onSaved(result); }
    catch (error) { setError(errorText(error)); } finally { busy.current = false; setPending(false); onPendingChange(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault(); if (busy.current || disabled || confirmOrigin || !dirty && !onboarding) return;
    if (originChanged) { setConfirmOrigin(true); return; }
    void save();
  }
  return <section className="merchant-panel dashboard-page dashboard-settings-page">
    <div className="merchant-section-heading">{onboarding && <h2>Mağaza bilgileri</h2>}<p>{onboarding ? 'Mağazanızı tanımlayın. Diğer ayarları kurulumdan sonra düzenleyebilirsiniz.' : 'Mağaza bilgilerinizi, saat dilimini ve müşterilerinize gösterilecek hukuki bağlantıları düzenleyin.'}</p></div>
    <form className="merchant-form dashboard-settings-form" onSubmit={submit}>
      <fieldset className="dashboard-settings-group">
        <legend><HugeiconsIcon icon={Globe02Icon} size={20} strokeWidth={1.5} aria-hidden="true" />Mağaza ve web sitesi</legend>
        <div className="dashboard-settings-fields">
          <Field><FieldLabel htmlFor="merchant-name">Mağaza adı</FieldLabel><Input id="merchant-name" required maxLength={100} autoComplete="organization" value={name} disabled={controlsDisabled} onChange={event => setName(event.target.value)} /></Field>
          <Field><FieldLabel htmlFor="merchant-website">Web sitesi</FieldLabel><Input id="merchant-website" required type="url" autoComplete="url" value={website} disabled={controlsDisabled} onChange={event => setWebsite(event.target.value)} />{originChanged && <p role="status">Site kaynağı değişiyor; bağlantı doğrulaması sıfırlanır.</p>}</Field>
        </div>
      </fieldset>
      <fieldset className="dashboard-settings-group">
        <legend><HugeiconsIcon icon={Settings01Icon} size={20} strokeWidth={1.5} aria-hidden="true" />Bölgesel ayarlar</legend>
        <div className="dashboard-settings-fields">
          <Choice label="Para birimi" value={currency} disabled={controlsDisabled} onChange={value => setCurrency(value === 'USD' ? 'USD' : value === 'EUR' ? 'EUR' : 'TRY')} options={[{ id: 'TRY', label: 'Türk lirası · TRY' }, { id: 'USD', label: 'ABD doları · USD' }, { id: 'EUR', label: 'Euro · EUR' }]} />
          {!onboarding && <div className="dashboard-time-zone-field"><Choice id="merchant-time-zone" label="Mağazanın saat dilimi" value={timeZone} disabled={controlsDisabled} onChange={setTimeZone} options={timeZoneOptions} /><p>Sipariş saatleri, tarih filtreleri ve günlük satışlar bu saate göre gösterilir.</p></div>}
        </div>
      </fieldset>
      {!onboarding && <fieldset className="dashboard-settings-group">
        <legend><HugeiconsIcon icon={PackageIcon} size={20} strokeWidth={1.5} aria-hidden="true" />Müşterilere açık hukuki bağlantılar</legend>
        <p>Kendi metinlerinizi HTTPS adresleriyle bağlayın. SepetKit hukuki metin üretmez; gizli veya kişisel içerik bağlantısı kullanmayın. Boş alanlar checkoutta gösterilmez.</p>
        <div className="dashboard-settings-fields">
          {policyFields.map(({ key, label }) => <Field key={key}><FieldLabel htmlFor={`merchant-${key}`}>{label}</FieldLabel><Input id={`merchant-${key}`} type="url" maxLength={2048} value={policies[key]} disabled={controlsDisabled} onChange={event => { const value = event.target.value; setPolicies(previous => ({ ...previous, [key]: value })); }} /></Field>)}
        </div>
      </fieldset>}
      <div className="dashboard-settings-save"><ErrorNotice message={error} /><Button type="submit" disabled={disabled || pending || !dirty && !onboarding}>{pending ? 'Kaydediliyor…' : onboarding ? 'Kaydet ve devam et' : merchant ? 'Değişiklikleri kaydet' : 'Mağazayı oluştur'}</Button></div>
    </form>
    <Confirmation open={confirmOrigin} title="Site kaynağı değiştirilsin mi?" onClose={() => { if (!busy.current) setConfirmOrigin(false); }} onConfirm={() => void save()} busy={pending} confirmLabel="Site kaynağını değiştir"><p>Site kaynağı değişince bağlantı doğrulaması ve yayın durumu sıfırlanır. Ürünler korunur, eşlemeleri yeni sitede yeniden yapmanız gerekir.</p><ErrorNotice message={error} /></Confirmation>
  </section>;
}
export function SiteSettings({ data, onRefresh, onComplete }: { data: MerchantResponse; onRefresh: () => void; onComplete?: (data: OnboardingFinishResponse) => void }) {
  const [pending, setPending] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [preview, setPreview] = useState<PreviewResponse | null>(null); const [confirm, setConfirm] = useState<{ merchant: MerchantView; summary: NonNullable<MerchantResponse["draftSummary"]> } | null>(null);
  useDirty(false, pending);
  const busy = useRef(false);
  const [verificationFailed, setVerificationFailed] = useState(false);
  const merchant = data.merchant;
  async function action(kind: 'verify' | 'preview' | 'publish' | 'finish') {
    if (!merchant || busy.current || kind === 'publish' && confirm === null || onComplete && (kind === 'preview' || kind === 'publish') || kind === 'finish' && (!onComplete || merchant.verifiedAt === null || verificationFailed)) return;
    busy.current = true; setPending(true); setError(''); setNotice('');
    try {
      if (kind === 'verify') { const response = await api<{ verified: boolean }>(storePath(merchant.id, '/verify'), { method: 'POST', body: '{}' }); setVerificationFailed(!response.verified); setNotice(response.verified ? 'Site bağlantısı doğrulandı.' : 'Güncel bağlantı sinyali yok. Kodu ekleyip sitenizi açın, ardından tekrar kontrol edin.'); onRefresh(); }
      if (kind === 'finish' && onComplete) { const response = await api<OnboardingFinishResponse>(storePath(merchant.id, '/onboarding/finish'), { method: 'POST', body: JSON.stringify({ siteRevision: merchant.siteRevision }) }); onComplete(response); }
      if (kind === 'preview') { const response = await api<PreviewResponse>(storePath(merchant.id, '/preview'), { method: 'POST', body: JSON.stringify({ siteRevision: merchant.siteRevision }) }); const url = new URL(response.previewUrl); if (url.origin !== new URL(merchant.websiteUrl).origin || response.expiresAt <= Date.now()) throw new Error('Önizleme adresi doğrulanamadı.'); setPreview(response); }
      if (kind === 'publish' && confirm) { await api<MerchantResponse>(storePath(merchant.id, '/publish'), { method: 'POST', body: JSON.stringify({ siteRevision: confirm.merchant.siteRevision, expectedDraftRevision: confirm.merchant.draftRevision }) }); setConfirm(null); setNotice('Ürünler, düğme eşlemeleri, mağaza adı ve para birimi tek sürüm olarak yayına alındı.'); onRefresh(); }
    } catch (error) { if (kind === 'verify') setVerificationFailed(true); setError(onComplete && kind === 'verify' ? `${errorText(error)} Yerleştirme kodunu kontrol edip sitenizi açın, ardından bağlantıyı tekrar test edin.` : errorText(error)); } finally { busy.current = false; setPending(false); }
  }
  if (!merchant) return null;
  const outdated = merchant.lastSeenScriptVersion !== null && merchant.lastSeenScriptVersion < EMBED_SCRIPT_VERSION;
  const connected = merchant.verifiedAt !== null && !verificationFailed;
  return <section className="merchant-panel dashboard-page dashboard-install-page" data-onboarding={onComplete ? true : undefined}>
    <div className="merchant-section-heading">{onComplete && <h2>Siteye kurulum</h2>}<p>{onComplete ? 'Kodu sitenize ekleyin, sitenizi açın ve bağlantıyı test ederek kurulumu tamamlayın.' : 'Sitenizi bağlayın, bağlantıyı kontrol edin ve hazır olduğunuzda kataloğunuzu yayınlayın.'} Mevcut ürün düğmeleri ve site tasarımınız korunur.</p></div>
    <p className="dashboard-install-description">Ödemeler şu anda kullanım dışı. Kurulum için ödeme hesabı gerekmez; katalog yayını tahsilatı açmaz.</p>
    <div className="dashboard-install-grid">
    <section className="dashboard-install-connection" aria-labelledby="installation-connection-title">
      <div className="dashboard-install-heading"><span className="dashboard-install-icon"><HugeiconsIcon icon={connected ? CheckmarkCircle01Icon : CircleIcon} size={22} strokeWidth={1.5} aria-hidden="true" /></span><div><h3 id="installation-connection-title">{connected ? 'Site bağlantısı doğrulandı' : 'Bağlantı doğrulanmadı.'}</h3><p>{merchant.websiteUrl}</p></div></div>
      <dl className="dashboard-install-facts">
        <div><dt>Son doğrulama</dt><dd>{formatDateTime(merchant.verifiedAt, merchant.timeZone)}</dd></div>
        <div><dt>Saat dilimi</dt><dd>{merchant.timeZone}</dd></div>
      </dl>
      {outdated && <p role="alert" className="merchant-error">SepetKit script’iniz güncel değil. Son görülen sürüm {merchant.lastSeenScriptVersion}; gerekli sürüm {EMBED_SCRIPT_VERSION}. Yerleştirme kodunu güncelleyip sitenizi yeniden açın.</p>}
      <div className="merchant-actions dashboard-install-actions"><a className="ui-return-link" href={merchant.websiteUrl} target="_blank" rel="noopener noreferrer">Siteyi aç</a><Button variant="outline" disabled={pending} onClick={() => void action('verify')}>Bağlantıyı test et</Button></div>
    </section>
    <section className="dashboard-install-section" aria-labelledby="installation-code-title">
      <h3 id="installation-code-title"><HugeiconsIcon icon={Globe02Icon} size={20} strokeWidth={1.5} aria-hidden="true" />Siteye bağlantı</h3>
      <p className="dashboard-install-description">Kodu sitenizin kapanış <code>&lt;/body&gt;</code> etiketinden önce ekleyin. Ardından sitenizi açıp bağlantıyı test edin.</p>
      <Field><FieldLabel htmlFor="embed-code">Yerleştirme kodu</FieldLabel><textarea id="embed-code" className="dashboard-install-code" readOnly spellCheck={false} rows={5} value={data.embedCode ?? ''} /><Button variant="outline" disabled={pending || !data.embedCode} onClick={() => { void navigator.clipboard.writeText(data.embedCode ?? '').then(() => { setError(''); setNotice('Kod aynen kopyalandı.'); }).catch(() => { setNotice(''); setError('Kod kopyalanamadı; alanı seçip elle kopyalayın.'); }); }}>Kodu kopyala</Button></Field>
    </section>
    {!onComplete && <section className="dashboard-install-section" aria-labelledby="installation-publication-title">
      <h3 id="installation-publication-title"><HugeiconsIcon icon={PackageIcon} size={20} strokeWidth={1.5} aria-hidden="true" />Katalog yayını</h3>
      <p className="dashboard-install-description">Taslağınızı kontrol edin, ardından ürün ve düğme eşlemelerini tek sürüm olarak yayına alın.</p>
      {data.draftSummary && <dl className="dashboard-install-facts">
        <div><dt>Taslak sürüm {merchant.draftRevision}</dt><dd>{data.draftSummary.productCount} ürün, {data.draftSummary.bindingCount} düğme eşlemesi</dd></div>
        <div><dt>Yayındaki sürüm</dt><dd>{merchant.liveRevision}</dd></div>
        <div><dt>Son yayın</dt><dd>{formatDateTime(merchant.publishedAt, merchant.timeZone)}</dd></div>
      </dl>}
      <div className="merchant-actions dashboard-install-actions"><Button variant="outline" disabled={pending} onClick={() => void action('preview')}>Kurulum önizlemesi</Button><Button disabled={pending || merchant.verifiedAt === null || !data.draftSummary || merchant.status === 'live' && merchant.liveRevision === merchant.draftRevision} onClick={() => { if (data.draftSummary) setConfirm({ merchant, summary: data.draftSummary }); }}>Mağazayı yayına al</Button></div>
      {preview && <div className="dashboard-install-preview"><p>Önizleme yalnızca mevcut yayındaki kataloğu gösterir. Taslak ayrı editörde açılır. Son geçerlilik: {formatDateTime(preview.expiresAt, merchant.timeZone)}.</p><a className="ui-return-link" href={preview.previewUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={event => { if (Date.now() >= preview.expiresAt) { event.preventDefault(); setError('Önizleme süresi doldu. Yeni bağlantı oluşturun.'); } }}>Önizlemeyi aç</a></div>}
    </section>}
    </div>
    <div className="dashboard-install-feedback"><p role="status">{pending ? 'İşleniyor…' : notice}</p><ErrorNotice message={error} />{onComplete && <Button disabled={pending || merchant.verifiedAt === null || verificationFailed} onClick={() => void action('finish')}>Kurulumu tamamla</Button>}</div>
    <Confirmation open={confirm !== null} title="Katalog taslağı yayına alınsın mı?" onClose={() => { if (!pending) setConfirm(null); }} onConfirm={() => void action('publish')} busy={pending} confirmLabel="Taslağı yayına al">{confirm && <p>Taslak sürüm {confirm.merchant.draftRevision}: {confirm.summary.productCount} ürün ve {confirm.summary.bindingCount} düğme eşlemesi, {confirm.merchant.name} mağaza adı ve {confirm.merchant.currency} para birimiyle birlikte yayına alınır. Ziyaretçiler bu sürümü görür. Mevcut siparişler değişmez.</p>}<ErrorNotice message={error} /></Confirmation>
  </section>;
}
