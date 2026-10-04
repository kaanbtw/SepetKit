import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Choice, Confirmation, storePath, useDirty } from './ui/application';
import { Field, FieldLabel, FieldDescription } from '@/components/ui/field';
import { Skeleton } from '@/components/ui/skeleton';
import { DEFAULT_CART_APPEARANCE, parseCartAppearance, parseAppearanceSnapshot, canonicalCartAppearance } from './cart-appearance.js';
import type { CartAppearance, AppearanceSnapshot } from './cart-appearance.js';
import { mountCart } from './cart-view.js';
import type { CartController } from './cart-view.js';

const example = { storeName: 'Örnek mağaza', currency: 'TRY', products: [{ id: 'example', name: 'Örnek ürün', priceMinor: 12500 }] } satisfies Parameters<typeof mountCart>[0]['document'];
const previewDocument = '<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:24px;background:#eceef2;color:#171a21;font:14px system-ui}button{min-height:44px;padding:10px 16px;border:0;border-radius:12px;background:#171a21;color:white;cursor:pointer}button:focus-visible{outline:3px solid #0485f7;outline-offset:3px}</style><h2>Örnek mağaza</h2><p>Örnek ürün · 125,00 ₺</p><button id="add" type="button">Örnek ürünü ekle</button><div id="cart"></div></html>';

function CartPreview({ appearance }: { appearance: CartAppearance }) {
  const renderer = useRef<CartController | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(appearance); latest.current = appearance;
  function load() {
    renderer.current?.dispose(); renderer.current = null;
    const doc = frame.current?.contentDocument; const host = doc?.getElementById('cart'); const add = doc?.getElementById('add');
    if (!host || !add) return;
    const cart = mountCart({ container: host, document: example, appearance: latest.current, active: () => true });
    renderer.current = cart; add.onclick = () => cart.addProduct('example');
  }
  useEffect(() => { renderer.current?.setAppearance(appearance); }, [appearance]);
  useEffect(() => () => renderer.current?.dispose(), []);
  return <aside className="cart-preview"><h3>Canlı görünüm önizlemesi</h3><p>Bu etkileşimli örnek gerçek kataloğunuz değildir. Ürün ekleyip sepeti açabilirsiniz; ödeme alınmaz.</p><iframe ref={frame} title="Örnek sepet görünümü" srcDoc={previewDocument} onLoad={load} /></aside>;
}

export function CartCustomization({ merchantId, disabled, onPendingChange }: { merchantId: string; disabled: boolean; onPendingChange: (pending: boolean) => void }) {
  const [snapshot, setSnapshot] = useState<AppearanceSnapshot | null>(null);
  const [working, setWorking] = useState<CartAppearance>(DEFAULT_CART_APPEARANCE);
  const [hex, setHex] = useState(DEFAULT_CART_APPEARANCE.accent);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [confirmReload, setConfirmReload] = useState(false);
  const alive = useRef(true);
  const busy = useRef(false);
  const readGeneration = useRef(0);
  const lastValid = useRef<CartAppearance>(DEFAULT_CART_APPEARANCE);
  async function read() {
    if (busy.current) return; busy.current = true; setLoading(true); onPendingChange(true); setError('');
    const generation = ++readGeneration.current;
    try {
      const response = await fetch(storePath(merchantId, '/cart-appearance'), { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('read');
      const current = parseAppearanceSnapshot(await response.json()); if (current.merchantId !== merchantId) throw new Error('merchant');
      if (!alive.current || generation !== readGeneration.current) return;
      setSnapshot(current); setWorking(current.appearance); setHex(current.appearance.accent); setBlocked(false); setStatus(''); setConfirmReload(false);
    } catch { if (alive.current && generation === readGeneration.current) setError('Sepet görünümü alınamadı. Bağlantınızı kontrol edip yeniden yükleyin.'); }
    finally { if (generation === readGeneration.current) { busy.current = false; if (alive.current) setLoading(false); onPendingChange(false); } }
  }
  useEffect(() => { alive.current = true; void read(); return () => { alive.current = false; ++readGeneration.current; busy.current = false; onPendingChange(false); }; }, [merchantId]);
  let parsed: CartAppearance | null = null;
  try { parsed = parseCartAppearance({ ...working, accent: hex }); } catch { parsed = null; }
  if (parsed) lastValid.current = parsed;
  const validation = parsed ? '' : 'Altı basamaklı bir HEX renk ve 1–40 karakterlik, tek satırlı düğme metni girin.';
  const dirty = snapshot !== null && (!parsed || canonicalCartAppearance(parsed) !== canonicalCartAppearance(snapshot.appearance));
  useDirty(dirty, loading || saving);
  const controlsDisabled = disabled || loading || saving;
  function update(values: Partial<CartAppearance>) { setWorking(current => ({ ...current, ...values })); setStatus(''); }
  async function save() {
    if (!snapshot || busy.current || disabled || confirmReload || blocked || !parsed || !dirty) return;
    const appearance = parsed;
    busy.current = true; setSaving(true); onPendingChange(true); setError(''); setStatus('Kaydediliyor…');
    try {
      const response = await fetch(storePath(merchantId, '/cart-appearance'), { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: snapshot.revision, appearance }) });
      if (response.status === 409) {
        const data: unknown = await response.json();
        if (typeof data !== 'object' || data === null || !('current' in data) || parseAppearanceSnapshot(data.current).merchantId !== merchantId) throw new Error('response');
        setBlocked(true); setError('Görünüm başka bir oturumda değişti. Girdileriniz korundu. Sunucu görünümünü yüklemek için açıkça vazgeçin.'); setStatus(''); return;
      }
      if (!response.ok) throw new Error('save');
      const current = parseAppearanceSnapshot(await response.json()); if (current.merchantId !== merchantId || canonicalCartAppearance(current.appearance) !== canonicalCartAppearance(appearance)) throw new Error('response');
      if (!alive.current) return;
      setSnapshot(current); setWorking(current.appearance); setHex(current.appearance.accent); setStatus('Görünüm kaydedildi. Ziyaretçiler sonraki sayfa yüklemesinde görür. Ürün taslağı yayınlanmadı.');
    } catch { if (alive.current) { setBlocked(true); setError('Kaydın sonucu doğrulanamadı. Girdileriniz korundu. Yeniden kaydetmeden önce kaydedilmiş görünümü yükleyin.'); setStatus(''); } }
    finally { busy.current = false; if (alive.current) setSaving(false); onPendingChange(false); }
  }
  function reload() { if (busy.current || disabled || confirmReload) return; if (dirty) { setConfirmReload(true); return; } void read(); }
  return <section className="merchant-panel" aria-labelledby="cart-customization-title">
    <h2 id="cart-customization-title">Sepet görünümü</h2><p>Yalnızca ziyaretçi sepetinin görünümünü değiştirir. Ürünler ve site düğmeleri ayrı taslakta kalır.</p>
    {loading && !snapshot ? <Skeleton className="h-48 w-full" aria-label="Sepet görünümü yükleniyor" /> : snapshot && <div className="cart-customization-layout"><div className="cart-customization-controls">
      <Choice id="cart-theme" label="Tema" value={working.theme} disabled={controlsDisabled} onChange={value => update({ theme: value === 'light' ? 'light' : 'dark' })} options={[{ id: 'dark', label: 'Koyu' }, { id: 'light', label: 'Açık' }]} />
      <Field><FieldLabel htmlFor="cart-hex">Vurgu rengi</FieldLabel><div className="cart-color-controls"><Input type="color" aria-label="Vurgu rengini seç" value={lastValid.current.accent} disabled={controlsDisabled} onChange={event => { setHex(event.target.value); update({ accent: event.target.value }); }} /><Input id="cart-hex" value={hex} maxLength={7} disabled={controlsDisabled} spellCheck={false} aria-describedby={validation ? 'cart-validation' : undefined} onChange={event => { setHex(event.target.value); setStatus(''); }} /></div><FieldDescription>Örneğin #0485f7. Düğme yazısı okunabilir kontrastla otomatik seçilir.</FieldDescription></Field>
      <Field><FieldLabel htmlFor="cart-radius">Köşe yuvarlaklığı · {working.radius} px</FieldLabel><Input id="cart-radius" type="range" min={0} max={24} step={1} value={working.radius} disabled={controlsDisabled} onChange={event => update({ radius: Number(event.target.value) })} /></Field>
      <Choice id="cart-position" label="Ekrandaki konum" value={working.position} disabled={controlsDisabled} onChange={value => update({ position: value === 'bottom-left' ? 'bottom-left' : 'bottom-right' })} options={[{ id: 'bottom-right', label: 'Sağ alt' }, { id: 'bottom-left', label: 'Sol alt' }]} />
      <Field><FieldLabel htmlFor="cart-label">Sepet düğmesi metni</FieldLabel><Input id="cart-label" value={working.launcherLabel} disabled={controlsDisabled} onChange={event => update({ launcherLabel: event.target.value })} /><FieldDescription>1–40 karakter; ürün sayısı metnin yanına eklenir.</FieldDescription></Field>
      {validation && <p id="cart-validation" role="alert" className="merchant-error">{validation}</p>}
      <div className="merchant-actions"><Button disabled={controlsDisabled || blocked || !dirty || !parsed} aria-describedby={validation ? 'cart-validation' : undefined} aria-busy={saving} onClick={() => void save()}>{saving ? 'Kaydediliyor…' : 'Görünümü kaydet'}</Button><Button variant="outline" disabled={controlsDisabled} onClick={() => { setWorking(DEFAULT_CART_APPEARANCE); setHex(DEFAULT_CART_APPEARANCE.accent); setStatus('Varsayılan görünüm seçildi; kaydetmeniz gerekir.'); }}>Varsayılana sıfırla</Button></div>
    </div><CartPreview appearance={lastValid.current} /></div>}
    <p role="status" aria-live="polite">{status || (dirty ? 'Kaydedilmemiş değişiklikler.' : '')}</p>{error && <p role="alert" className="merchant-error">{error}</p>}
    <Button variant="link" className="h-auto min-h-11 max-w-full whitespace-normal text-left" disabled={loading || saving || disabled} onClick={reload}>{dirty || blocked ? 'Değişikliklerden vazgeç ve yeniden yükle' : 'Kaydedilmiş görünümü yeniden yükle'}</Button>
    <Confirmation open={confirmReload} title="Kaydedilmiş görünüm yüklensin mi?" onClose={() => { if (!busy.current) setConfirmReload(false); }} onConfirm={() => { if (!busy.current && !disabled) void read(); }} busy={loading || saving} confirmLabel="Vazgeç ve yeniden yükle"><p>Sunucu görünümü yüklendiğinde kaydedilmemiş görünüm değişikliklerinizden vazgeçilir. Ürünler ve site düğmeleri değişmez.</p>{error && <p role="alert" className="merchant-error">{error}</p>}</Confirmation>
  </section>;
}
