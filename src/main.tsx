import { Component, lazy, Suspense, useEffect, useRef, useState } from "react";
import type { PropsWithChildren } from "react";
import type { Account } from "./account-page";
import { createRoot } from "react-dom/client";
import { Modal, Tooltip } from "@heroui/react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { authClient } from "./auth-client";
import type { MerchantResponse, MerchantsResponse, OnboardingFinishResponse } from "./merchant";
import { Button } from "./components/ui/button";
import { StatusBadge } from "./ui/StatusBadge";
import { Choice, Confirmation, ErrorNotice, Loading, clearDirtyChanges, errorText, hasPendingChanges, storePath, usePendingChanges, useRemote } from "./ui/application";
import { createEditorRelay, type RelayState } from "./editor-relay";
import { EditorPage } from "./editor-page";
import "./style.css";

const AuthScreen = lazy(() => import('./auth-page').then(module => ({ default: module.AuthScreen })));
const ProductCatalog = lazy(() => import('./product-catalog').then(module => ({ default: module.ProductCatalog })));
const OrdersPage = lazy(() => import('./orders-page').then(module => ({ default: module.OrdersPage })));
const Overview = lazy(() => import('./orders-page').then(module => ({ default: module.Overview })));
const PaymentPage = lazy(() => import('./payment-page').then(module => ({ default: module.PaymentPage })));
const AccountPage = lazy(() => import('./account-page').then(module => ({ default: module.AccountPage })));
const MerchantSettings = lazy(() => import('./settings-page').then(module => ({ default: module.MerchantSettings })));
const SiteSettings = lazy(() => import('./settings-page').then(module => ({ default: module.SiteSettings })));
const CheckoutPage = lazy(() => import('./checkout-page').then(module => ({ default: module.CheckoutPage })));

type Panel = 'dashboard' | 'store' | 'editor' | 'orders' | 'general' | 'site' | 'payments' | 'account' | 'create';
type WorkspaceIntent = { kind: 'navigate'; panel: Panel; merchantId: string; fromPanel: Panel; fromMerchantId: string } | { kind: 'logout' };
const navigation: readonly { panel: Panel; label: string }[] = [{ panel: 'dashboard', label: 'Genel bakış' }, { panel: 'store', label: 'Ürünler' }, { panel: 'editor', label: 'Siteyi düzenle' }, { panel: 'orders', label: 'Siparişler' }, { panel: 'general', label: 'Genel ayarlar' }, { panel: 'site', label: 'Site bağlantısı' }, { panel: 'payments', label: 'Ödeme ayarları' }, { panel: 'account', label: 'Hesabım' }];
class ApplicationBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <main className="session-state"><ErrorNotice message="Ekran yüklenemedi. Kaydedilmiş bilgileriniz korunur. Sayfayı yeniden açın." /><Button onClick={() => location.reload()}>Yeniden yükle</Button></main> : this.props.children; }
}
function Workspace({ username, refreshSession }: { username: string; refreshSession: () => unknown }) {
  const [reload, setReload] = useState(0); const stores = useRemote<MerchantsResponse>('/api/merchants', reload);
  const [completedAt, setCompletedAt] = useState<number | null>(null);
  const [editingSetupStore, setEditingSetupStore] = useState(false);
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('merchant') ?? '');
  const [panel, setPanel] = useState<Panel>(() => navigation.find(item => item.panel === new URLSearchParams(location.search).get('panel'))?.panel ?? 'dashboard');
  const [drawer, setDrawer] = useState(false); const [pending, setPending] = useState(false); const [loggingOut, setLoggingOut] = useState(false); const [error, setError] = useState('');
  const [intent, setIntent] = useState<WorkspaceIntent | null>(null);
  const queuedIntent = useRef<WorkspaceIntent | null>(null);
  const busy = useRef(false);
  const [editorState, setEditorState] = useState<RelayState>({ kind: 'idle' });
  const [published, setPublished] = useState<number | null>(null);
  const [relay] = useState(() => createEditorRelay({ onState: setEditorState, onDraft: () => setReload(value => value + 1), onPublished: revision => { setPublished(revision); setReload(value => value + 1); } }));
  useEffect(() => () => relay.stop(), [relay]);
  useEffect(() => { relay.stop(); setPublished(null); }, [relay, selected]);
  const hasPending = usePendingChanges();
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  useEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle('dark', theme === 'dark'); document.documentElement.style.colorScheme = theme; try { localStorage.setItem('sepet-theme', theme); } catch {} }, [theme]);
  useEffect(() => {
    if (stores.kind !== 'ready' || stores.requestRevision !== reload || intent !== null || pending || loggingOut || hasPending) return;
    if (stores.data.onboardingCompletedAt === null && completedAt === null) {
      setSelected(stores.data.merchants[0]?.id ?? '');
      setPanel('dashboard');
    } else if (stores.data.merchants.length === 0) {
      setSelected('');
      setPanel('create');
    } else if (!stores.data.merchants.some(item => item.id === selected)) {
      setSelected(stores.data.merchants[0]?.id ?? '');
    }
  }, [stores, selected, reload, intent, pending, loggingOut, hasPending, completedAt]);
  const merchant = stores.kind === 'ready' ? stores.data.merchants.find(item => item.id === selected) ?? null : null;
  const detail = useRemote<MerchantResponse>(merchant ? storePath(merchant.id) : null, reload);
  const activeMerchant = detail.kind === 'ready' ? detail.data.merchant : merchant;
  useEffect(() => { const params = new URLSearchParams(); if (selected) params.set('merchant', selected); params.set('panel', panel); history.replaceState(null, '', `/?${params}`); }, [selected, panel]);
  function navigate(next: string, id = selected) {
    const target = navigation.find(item => item.panel === next)?.panel ?? (next === 'create' ? 'create' : 'dashboard');
    if (pending || busy.current || hasPendingChanges() || queuedIntent.current !== null || (target === panel && id === selected && target !== 'editor')) return;
    if (target === 'editor' && (editorState.kind === 'connecting' || editorState.kind === 'publishing' || editorState.kind === 'publication-requested')) return;
    if (document.documentElement.dataset.unsaved === 'true') {
      const nextIntent: WorkspaceIntent = { kind: 'navigate', panel: target, merchantId: id, fromPanel: panel, fromMerchantId: selected };
      queuedIntent.current = nextIntent; setIntent(nextIntent); return;
    }
    if (target === 'editor' && activeMerchant?.id === id) { setPublished(null); relay.open({ merchant: activeMerchant }); }
    setSelected(id); setPanel(target); setDrawer(false); document.getElementById('merchant-workspace')?.focus();
  }
  function closeIntent() { if (busy.current || pending || hasPendingChanges()) return; queuedIntent.current = null; setIntent(null); }
  function confirmIntent() {
    const current = queuedIntent.current;
    if (!current || busy.current || pending || hasPendingChanges()) return;
    if (current.kind === 'logout') { void logout(); return; }
    if (current.fromPanel !== panel || current.fromMerchantId !== selected || (current.merchantId !== '' && (stores.kind !== 'ready' || !stores.data.merchants.some(store => store.id === current.merchantId)))) {
      setError('Mağaza bilgileri değişti. Girdileriniz korundu; gitmek istediğiniz ekranı yeniden seçin.'); closeIntent(); return;
    }
    if (current.panel === 'editor' && activeMerchant?.id === current.merchantId) { setPublished(null); relay.open({ merchant: activeMerchant }); }
    queuedIntent.current = null; setIntent(null); setSelected(current.merchantId); setPanel(current.panel); setDrawer(false); document.getElementById('merchant-workspace')?.focus();
  }
  function saved(data: MerchantResponse) { if (!data.merchant) return; setSelected(data.merchant.id); setPanel('site'); setReload(value => value + 1); }
  function onboardingSaved(data: MerchantResponse) {
    if (!data.merchant) return;
    setEditingSetupStore(false); setSelected(data.merchant.id); setPanel('dashboard'); setReload(value => value + 1);
  }
  function onboardingCompleted(data: OnboardingFinishResponse) {
    setCompletedAt(data.onboardingCompletedAt); setPanel('dashboard'); setDrawer(false); setReload(value => value + 1);
  }
  async function logout() {
    if (busy.current || pending || hasPendingChanges() || queuedIntent.current?.kind !== 'logout') return; busy.current = true; setLoggingOut(true); setError('');
    try { const result = await authClient.signOut(); if (result.error) throw new Error('Çıkış yapılamadı. Tekrar deneyin.'); clearDirtyChanges(); location.assign('/login'); }
    catch (error) { setError(errorText(error)); } finally { busy.current = false; setLoggingOut(false); }
  }
  function requestLogout() {
    if (busy.current || pending || hasPendingChanges() || queuedIntent.current !== null) return;
    const nextIntent: WorkspaceIntent = { kind: 'logout' };
    queuedIntent.current = nextIntent; setIntent(nextIntent);
  }
  const intentConfirmation = <Confirmation open={intent !== null} title={intent?.kind === 'logout' ? "Hesaptan çıkılsın mı?" : intent?.kind === 'navigate' && intent.merchantId !== selected ? "Mağaza değiştirilsin mi?" : "Kaydedilmemiş değişikliklerden vazgeçilsin mi?"} onClose={closeIntent} onConfirm={confirmIntent} busy={loggingOut || pending || hasPending} confirmLabel={intent?.kind === 'logout' ? "Çıkış yap" : "Vazgeç ve devam et"}><p>{intent?.kind === 'logout' && document.documentElement.dataset.unsaved !== 'true' ? 'Kaydedilmiş değişiklikleriniz korunur.' : 'Kaydedilmemiş değişiklikleriniz kaybolur. Kaydedilmiş bilgiler korunur.'}</p><ErrorNotice message={error} /></Confirmation>;
  const navigationDisabled = pending || loggingOut || hasPending;
  const publicationConfirmation = <Confirmation open={editorState.kind === 'publication-requested'} title={editorState.kind === 'publication-requested' ? `Taslak sürüm ${editorState.revision} yayınlansın mı?` : 'Yayın onayı'} onClose={() => relay.cancelPublication()} onConfirm={() => relay.confirmPublication()} busy={intent !== null || navigationDisabled} confirmLabel="Bu sürümü yayınla">{editorState.kind === 'publication-requested' && <><p>{editorState.document.storeName} · {editorState.document.currency}. Bu onay yalnızca kaydedilmiş sürüm {editorState.revision} içindir. Ziyaretçiler yeni fiyatları, ürün durumlarını ve düğme eşlemelerini görür.</p><p>Bu sayfada eşlenmiş {editorState.document.bindings.length} düğme var. Tam katalog sunucuda atomik olarak yayınlanır.</p></>}</Confirmation>;
  if (stores.kind === 'loading' || stores.kind === 'error') {
    return <main className="merchant-setup-shell">{stores.kind === 'loading' ? <Loading /> : <div className="merchant-setup"><ErrorNotice message={stores.message} /><Button onClick={() => setReload(value => value + 1)}>Tekrar dene</Button></div>}{publicationConfirmation}</main>;
  }
  if (stores.data.onboardingCompletedAt === null && completedAt === null) {
    const hasStore = stores.data.merchants.length > 0;
    const step = !hasStore || editingSetupStore ? 'store' : 'integration';
    const current = stores.requestRevision === reload;
    const integration = current && detail.kind === 'ready' && detail.requestRevision === reload && detail.data.merchant?.id === selected && selected === stores.data.merchants[0]?.id ? detail.data : null;
    return <main id="merchant-workspace" tabIndex={-1} className="merchant-setup-shell">
      <div className="merchant-setup">
        <header className="merchant-setup-heading"><span className="merchant-brand">SepetKit<span>.</span></span><h1>Mağazanızı hazırlayalım.</h1><p>İki adımı tamamlayın, satış panelinize geçin.</p></header>
        <div className="merchant-setup-actions">
          {step === 'integration' && <Button variant="outline" disabled={navigationDisabled || intent !== null} onClick={() => { if (busy.current || pending || hasPendingChanges() || queuedIntent.current !== null) return; setEditingSetupStore(true); }}>Mağaza bilgilerine dön</Button>}
          <Button variant="outline" disabled={navigationDisabled || intent !== null} onClick={requestLogout}>{loggingOut ? 'Çıkılıyor…' : 'Çıkış yap'}</Button>
        </div>
        <ErrorNotice message={error} />
        <ol className="merchant-setup-steps" aria-label="Kurulum adımları">
          <li aria-current={step === 'store' ? 'step' : undefined} data-complete={step === 'integration'}><span aria-hidden="true">1</span>Mağaza bilgileri</li>
          <li aria-current={step === 'integration' ? 'step' : undefined}><span aria-hidden="true">2</span>Site entegrasyonu</li>
        </ol>
        <Suspense fallback={<Loading />}><fieldset className="contents" disabled={loggingOut || intent !== null}>
          {hasStore && detail.kind === 'error' ? <><ErrorNotice message={detail.message} /><Button onClick={() => setReload(value => value + 1)}>Bağlantıyı yeniden yükle</Button></> :
            step === 'store' ? current && (!hasStore || integration) ? <MerchantSettings key={integration?.merchant?.id ?? 'new'} merchant={integration?.merchant ?? null} onboarding onSaved={onboardingSaved} onPendingChange={setPending} disabled={loggingOut || intent !== null} /> : <Loading /> :
            integration ? <SiteSettings key={`${selected}:${integration.merchant?.siteRevision}`} data={integration} onRefresh={() => setReload(value => value + 1)} onComplete={onboardingCompleted} /> : <Loading />}
        </fieldset></Suspense>
      </div>
      {intentConfirmation}
      {publicationConfirmation}
    </main>;
  }
  const sidebar = <div className="merchant-sidebar-content"><a className="merchant-brand merchant-sidebar-brand" href="/" aria-label="SepetKit ana sayfa" onClick={event => { event.preventDefault(); navigate('dashboard'); }}><img src="/basket.png" alt="" width="32" height="32" /><span>SepetKit</span></a><nav className="merchant-sidebar-navigation" aria-label="Ana menü">{navigation.map(item => <Button key={item.panel} variant="ghost" className="merchant-sidebar-link" aria-current={panel === item.panel ? 'page' : undefined} disabled={navigationDisabled || (!merchant && item.panel !== 'account')} onClick={() => navigate(item.panel)}>{item.label}</Button>)}</nav><div className="ui-sidebar-footer"><p>{username}</p><div className="merchant-actions"><Button variant="ghost" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Açık</Button><Button variant="ghost" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Koyu</Button></div><Button variant="outline" disabled={navigationDisabled} onClick={requestLogout}>{loggingOut ? 'Çıkılıyor…' : 'Çıkış yap'}</Button></div></div>;
  return <div className="merchant-shell"><a className="ui-skip-link" href="#merchant-workspace">İçeriğe geç</a><div className="merchant-layout"><aside className="merchant-sidebar merchant-sidebar--desktop">{sidebar}</aside><main id="merchant-workspace" tabIndex={-1} className="merchant-content merchant-content--management"><Button className="merchant-sidebar-launcher" variant="outline" disabled={intent !== null || loggingOut} onClick={() => setDrawer(true)} aria-label="Ana menüyü aç">Menü</Button><div className="merchant-workspace"><ErrorNotice message={error} /><header className="ui-store-header"><Choice label="Mağaza" value={selected} disabled={navigationDisabled} options={stores.data.merchants.map(store => ({ id: store.id, label: store.name }))} onChange={id => navigate('dashboard', id)} /><Button variant="outline" disabled={navigationDisabled} onClick={() => navigate('create')}>Yeni mağaza</Button>{activeMerchant && <StatusBadge verified={activeMerchant.status === 'live'} label={activeMerchant.status === 'live' ? 'Yayında' : 'Taslak'} />}</header><Suspense fallback={<Loading />}><fieldset key={`${selected}:${panel}`} className="contents" disabled={intent !== null || loggingOut}>
    {panel === 'create' && <MerchantSettings merchant={null} onSaved={saved} disabled={loggingOut || intent !== null} onPendingChange={setPending} />}
    {panel === 'account' && <AccountPage refreshSession={refreshSession} />}
    {panel !== 'create' && panel !== 'account' && (detail.kind === 'loading' ? <Loading /> : detail.kind === 'error' ? <><ErrorNotice message={detail.message} /><Button onClick={() => setReload(value => value + 1)}>Mağazayı yeniden yükle</Button></> : activeMerchant && <>
      <header className="merchant-onboarding-heading"><h1>{activeMerchant.name}</h1></header>
      {panel === 'dashboard' && <Overview merchantId={selected} onNavigate={navigate} />}
      {panel === 'store' && <ProductCatalog merchant={activeMerchant} disabled={loggingOut || intent !== null} onPendingChange={setPending} onSaved={() => setReload(value => value + 1)} />}
      {panel === 'orders' && <OrdersPage merchantId={selected} timeZone={activeMerchant.timeZone} />}
      {panel === 'payments' && <PaymentPage merchantId={selected} />}
      {panel === 'general' && <MerchantSettings key={activeMerchant.siteRevision} merchant={activeMerchant} onSaved={saved} disabled={loggingOut || intent !== null} onPendingChange={setPending} />}
      {panel === 'site' && <SiteSettings data={detail.data} onRefresh={() => setReload(value => value + 1)} />}
    </>)}
  </fieldset></Suspense>{activeMerchant && <EditorPage merchant={activeMerchant} relay={relay} state={editorState} published={published} hidden={panel !== 'editor'} disabled={intent !== null || loggingOut || pending || hasPending} />}</div></main></div><Modal isOpen={drawer} onOpenChange={value => { if (intent === null && !loggingOut) setDrawer(value); }}><Modal.Backdrop isDismissable={intent === null && !loggingOut} isKeyboardDismissDisabled={intent !== null || loggingOut}><Modal.Container placement="center" className="ui-drawer-container"><Modal.Dialog className="merchant-sidebar merchant-sidebar--drawer"><Modal.Heading className="sr-only">Ana menü</Modal.Heading><Tooltip><Modal.CloseTrigger aria-label="Menüyü kapat" isDisabled={intent !== null || loggingOut}><HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" size={20} /></Modal.CloseTrigger><Tooltip.Content>Menüyü kapat</Tooltip.Content></Tooltip>{sidebar}</Modal.Dialog></Modal.Container></Modal.Backdrop></Modal>{intentConfirmation}{publicationConfirmation}</div>;
}
function EmailAttachmentGate({ refreshSession }: { refreshSession: () => unknown }) {
  const hasPending = usePendingChanges();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  async function logout() {
    if (busy.current || hasPendingChanges()) return;
    busy.current = true; setLoggingOut(true); setError('');
    try { const result = await authClient.signOut(); if (result.error) throw new Error('Çıkış yapılamadı. Tekrar deneyin.'); clearDirtyChanges(); location.assign('/login'); }
    catch (error) { setError(errorText(error)); } finally { busy.current = false; setLoggingOut(false); }
  }
  return <main className="session-state"><p>Mağazalarınıza devam etmek için mevcut hesabınıza doğrulanmış e-posta bağlayın. Eski hesabınız ve mağazalarınız korunur.</p><fieldset className="contents" disabled={confirmLogout || loggingOut}><Suspense fallback={<Loading />}><AccountPage refreshSession={refreshSession} /></Suspense></fieldset><ErrorNotice message={error} /><Button variant="outline" disabled={loggingOut || hasPending} onClick={() => { if (busy.current || confirmLogout || hasPendingChanges()) return; if (document.documentElement.dataset.unsaved === 'true') { setConfirmLogout(true); return; } void logout(); }}>{loggingOut ? 'Çıkılıyor…' : 'Çıkış yap'}</Button><Confirmation open={confirmLogout} title="Kaydedilmemiş değişikliklerden vazgeçip çıkılsın mı?" onClose={() => { if (!busy.current && !hasPendingChanges()) setConfirmLogout(false); }} onConfirm={() => void logout()} busy={loggingOut || hasPending} confirmLabel="Çıkış yap"><p>Kaydedilmemiş hesap değişiklikleriniz kaybolur. Eski hesabınız ve mağazalarınız korunur.</p><ErrorNotice message={error} /></Confirmation></main>;
}
function SessionApp() {
  const { data: session, isPending, error, refetch } = authClient.useSession(); const authRoute = location.pathname === '/login' || location.pathname === '/register';
  const [accountReload, setAccountReload] = useState(0);
  const account = useRemote<Account>(session ? '/api/account' : null, accountReload);
  useEffect(() => { if (isPending || error) return; if (!session && !authRoute) location.replace('/login'); if (session && authRoute) location.replace('/'); }, [session, isPending, error, authRoute]);
  if (isPending || (!session && !authRoute) || (session && authRoute)) return <main className="session-state"><Loading /></main>;
  if (error) return <main className="session-state"><ErrorNotice message="Oturum kontrol edilemedi. Lütfen tekrar deneyin." /><Button onClick={() => void refetch()}>Tekrar dene</Button></main>;
  if (session && account.kind === 'loading') return <main className="session-state"><Loading /></main>;
  if (session && account.kind === 'error') return <main className="session-state"><ErrorNotice message={account.message} /><Button onClick={() => setAccountReload(value => value + 1)}>Hesabı yeniden yükle</Button></main>;
  if (session && account.kind === 'ready' && account.data.user.requiresEmailAttachment) return <EmailAttachmentGate refreshSession={() => { setAccountReload(value => value + 1); return refetch(); }} />;
  return session ? <Workspace key={session.session.id} username={session.user.name} refreshSession={refetch} /> : <Suspense fallback={<main className="session-state"><Loading /></main>}><AuthScreen page={location.pathname === '/register' ? 'register' : 'login'} refreshSession={refetch} /></Suspense>;
}
function App() { return <ApplicationBoundary><Suspense fallback={<main className="session-state"><Loading /></main>}>{location.pathname === '/checkout' || location.pathname === '/checkout/result' ? <CheckoutPage /> : <SessionApp />}</Suspense></ApplicationBoundary>; }
const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');
createRoot(root).render(<App />);
