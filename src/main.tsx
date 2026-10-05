import { Component, lazy, Suspense, useEffect, useRef, useState } from "react";
import type { PropsWithChildren } from "react";
import type { Account } from "./account-page";
import { createRoot } from "react-dom/client";
import { Modal, Tooltip } from "@heroui/react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowDown01Icon, Cancel01Icon, CreditCardIcon, Globe02Icon, Home01Icon, Logout01Icon, Menu01Icon, Moon02Icon, PackageIcon, Settings01Icon, ShoppingBag01Icon, SidebarLeftIcon, Sun03Icon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { authClient } from "./auth-client";
import type { MerchantResponse, MerchantsResponse, OnboardingFinishResponse } from "./merchant";
import { Button } from "./components/ui/button";
import { StatusBadge } from "./ui/StatusBadge";
import { HookSidebar } from "./ui/HookSidebar";
import { Choice, Confirmation, ErrorNotice, Loading, clearDirtyChanges, errorText, hasPendingChanges, storePath, usePendingChanges, useRemote } from "./ui/application";
import { createEditorRelay, type RelayState } from "./editor-relay";
import { EditorPage } from "./editor-page";
import { initializeDevelopment, localDevelopment, rememberDevelopmentLogout, shouldStartDevelopmentSession, startDevelopmentSession } from "./development";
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
const navigationIcons = { dashboard: Home01Icon, store: PackageIcon, editor: Globe02Icon, orders: ShoppingBag01Icon, general: Settings01Icon, site: Globe02Icon, payments: CreditCardIcon, account: UserCircleIcon, create: PackageIcon } satisfies Record<Panel, typeof Home01Icon>;
const settingsNavigation = ['general', 'editor', 'site', 'payments'].flatMap(panel => navigation.filter(item => item.panel === panel));
const primaryNavigation = navigation.filter(item => ['dashboard', 'store', 'orders'].includes(item.panel));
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
  const [settingsOpen, setSettingsOpen] = useState(() => settingsNavigation.some(item => item.panel === new URLSearchParams(location.search).get('panel')));
  useEffect(() => { if (settingsNavigation.some(item => item.panel === panel)) setSettingsOpen(true); }, [panel]);
  const [drawer, setDrawer] = useState(false); const [pending, setPending] = useState(false); const [loggingOut, setLoggingOut] = useState(false); const [error, setError] = useState('');
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(`sepet-sidebar:${username}`) === 'collapsed'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem(`sepet-sidebar:${username}`, collapsed ? 'collapsed' : 'expanded'); } catch {} }, [collapsed, username]);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== '[' || event.ctrlKey || event.metaKey || event.altKey || event.repeat || !matchMedia('(min-width: 841px)').matches) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="menu"], [role="dialog"]')) return;
      event.preventDefault(); setCollapsed(value => !value);
    }
    function onResize() { if (matchMedia('(min-width: 841px)').matches) setDrawer(false); }
    window.addEventListener('keydown', onKeyDown); window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('resize', onResize); };
  }, []);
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
      if (localDevelopment()) clearDirtyChanges();
      else {
        const nextIntent: WorkspaceIntent = { kind: 'navigate', panel: target, merchantId: id, fromPanel: panel, fromMerchantId: selected };
        queuedIntent.current = nextIntent; setIntent(nextIntent); return;
      }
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
    try { const result = await authClient.signOut(); if (result.error) throw new Error('Çıkış yapılamadı. Tekrar deneyin.'); rememberDevelopmentLogout(); clearDirtyChanges(); location.assign('/login'); }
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
  const sidebar = (mobile = false) => <div className="merchant-sidebar-content">
    <a className="merchant-brand merchant-sidebar-brand" href="/" aria-label="SepetKit ana sayfa" onClick={event => { event.preventDefault(); navigate('dashboard'); }}>
      <img src="/basket.png" alt="" width="32" height="32" /><span className="merchant-sidebar-label">SepetKit<small>Satış paneli</small></span>
    </a>
    <nav className="merchant-sidebar-navigation" aria-label="Ana menü">
      <div className="merchant-sidebar-group">
        {primaryNavigation.map(item => <Tooltip key={item.panel}>
          <Button variant="ghost" className="merchant-sidebar-link" aria-label={item.label} aria-current={panel === item.panel ? 'page' : undefined} disabled={navigationDisabled || !merchant} onClick={() => { if (item.panel === panel) setDrawer(false); else navigate(item.panel); }}>
            <HugeiconsIcon icon={navigationIcons[item.panel]} size={18} strokeWidth={1.5} aria-hidden="true" /><span className="merchant-sidebar-label">{item.label}</span>
          </Button><Tooltip.Content placement="right">{item.label}</Tooltip.Content>
        </Tooltip>)}
        <Tooltip>
          <Button variant="ghost" className="merchant-sidebar-link merchant-sidebar-settings" aria-label="Ayarlar" aria-expanded={settingsOpen && (mobile || !collapsed)} aria-controls={mobile ? 'merchant-mobile-settings' : 'merchant-settings'} data-active={settingsNavigation.some(item => item.panel === panel)} onClick={() => { if (!mobile && collapsed) { setCollapsed(false); setSettingsOpen(true); } else setSettingsOpen(value => !value); }}>
            <HugeiconsIcon icon={Settings01Icon} size={18} strokeWidth={1.5} aria-hidden="true" /><span className="merchant-sidebar-label">Ayarlar</span><HugeiconsIcon className="merchant-sidebar-settings-chevron" icon={ArrowDown01Icon} size={14} aria-hidden="true" />
          </Button><Tooltip.Content placement="right">Ayarlar</Tooltip.Content>
        </Tooltip>
        <div id={mobile ? 'merchant-mobile-settings' : 'merchant-settings'} className="merchant-sidebar-submenu" hidden={!settingsOpen || (!mobile && collapsed)}>
          {settingsOpen && (mobile || !collapsed) && <HookSidebar label="Ayarlar alt menüsü" items={settingsNavigation.map(item => ({ label: item.label, disabled: navigationDisabled || !merchant }))} value={settingsNavigation.findIndex(item => item.panel === panel)} onChange={index => { const item = settingsNavigation[index]; if (!item) return; if (item.panel === panel && item.panel !== 'editor') setDrawer(false); else navigate(item.panel); }} />}
        </div>
        <Tooltip><Button variant="ghost" className="merchant-sidebar-link" aria-label="Hesabım" aria-current={panel === 'account' ? 'page' : undefined} disabled={navigationDisabled} onClick={() => { if (panel === 'account') setDrawer(false); else navigate('account'); }}><HugeiconsIcon icon={UserCircleIcon} size={18} strokeWidth={1.5} aria-hidden="true" /><span className="merchant-sidebar-label">Hesabım</span></Button><Tooltip.Content placement="right">Hesabım</Tooltip.Content></Tooltip>
      </div>
    </nav>
    <div className="ui-sidebar-footer">
      <div className="merchant-sidebar-profile"><span className="merchant-sidebar-avatar" aria-hidden="true">{username.slice(0, 1).toLocaleUpperCase('tr')}</span><div className="merchant-sidebar-label"><strong>{username}</strong><small>Mağaza sahibi</small></div></div>
      <div className="merchant-sidebar-footer-actions">
        <Tooltip><Button variant="ghost" className="merchant-sidebar-icon" aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><HugeiconsIcon icon={theme === 'dark' ? Sun03Icon : Moon02Icon} size={18} aria-hidden="true" /></Button><Tooltip.Content>{theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}</Tooltip.Content></Tooltip>
        <Tooltip><Button variant="ghost" className="merchant-sidebar-icon" aria-label={loggingOut ? 'Çıkılıyor…' : 'Çıkış yap'} disabled={navigationDisabled} onClick={requestLogout}><HugeiconsIcon icon={Logout01Icon} size={18} aria-hidden="true" /></Button><Tooltip.Content>Çıkış yap</Tooltip.Content></Tooltip>
      </div>
    </div>
  </div>;
  return <div className="merchant-shell"><a className="ui-skip-link" href="#merchant-workspace">İçeriğe geç</a><div className="merchant-layout" data-collapsed={collapsed}><aside className="merchant-sidebar merchant-sidebar--desktop" id="merchant-desktop-navigation">{sidebar()}</aside><main id="merchant-workspace" tabIndex={-1} className="merchant-content merchant-content--management">
    <header className="merchant-workspace-bar">
      <Tooltip><Button className="merchant-sidebar-toggle" variant="ghost" aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'} aria-expanded={!collapsed} aria-controls="merchant-desktop-navigation" onClick={() => setCollapsed(value => !value)}><HugeiconsIcon icon={SidebarLeftIcon} size={20} aria-hidden="true" /></Button><Tooltip.Content>{collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'} [</Tooltip.Content></Tooltip>
      <Button className="merchant-sidebar-launcher" variant="ghost" disabled={intent !== null || loggingOut} onClick={() => setDrawer(true)} aria-label="Ana menüyü aç"><HugeiconsIcon icon={Menu01Icon} size={20} aria-hidden="true" /></Button>
      <span className="merchant-workspace-breadcrumb"><span>{activeMerchant?.name ?? 'SepetKit'}</span><span aria-hidden="true">/</span><strong>{navigation.find(item => item.panel === panel)?.label ?? 'Yeni mağaza'}</strong></span>
    </header>
    <div className="merchant-workspace"><ErrorNotice message={error} /><header className="ui-store-header"><Choice label="Mağaza" value={selected} disabled={navigationDisabled} options={stores.data.merchants.map(store => ({ id: store.id, label: store.name }))} onChange={id => navigate('dashboard', id)} /><Button variant="outline" disabled={navigationDisabled} onClick={() => navigate('create')}>Yeni mağaza</Button>{activeMerchant && <StatusBadge verified={activeMerchant.status === 'live'} label={activeMerchant.status === 'live' ? 'Yayında' : 'Taslak'} />}</header><Suspense fallback={<Loading />}><fieldset key={`${selected}:${panel}`} className="contents" disabled={intent !== null || loggingOut}>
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
  </fieldset></Suspense>{activeMerchant && <EditorPage merchant={activeMerchant} relay={relay} state={editorState} published={published} hidden={panel !== 'editor'} disabled={intent !== null || loggingOut || pending || hasPending} />}</div></main></div><Modal isOpen={drawer} onOpenChange={value => { if (intent === null && !loggingOut) setDrawer(value); }}><Modal.Backdrop isDismissable={intent === null && !loggingOut} isKeyboardDismissDisabled={intent !== null || loggingOut}><Modal.Container placement="center" className="ui-drawer-container"><Modal.Dialog className="merchant-sidebar merchant-sidebar--drawer"><Modal.Heading className="sr-only">Ana menü</Modal.Heading><Tooltip><Modal.CloseTrigger aria-label="Menüyü kapat" isDisabled={intent !== null || loggingOut}><HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" size={20} /></Modal.CloseTrigger><Tooltip.Content>Menüyü kapat</Tooltip.Content></Tooltip>{sidebar(true)}</Modal.Dialog></Modal.Container></Modal.Backdrop></Modal>{intentConfirmation}{publicationConfirmation}</div>;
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
    try { const result = await authClient.signOut(); if (result.error) throw new Error('Çıkış yapılamadı. Tekrar deneyin.'); rememberDevelopmentLogout(); clearDirtyChanges(); location.assign('/login'); }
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
function DevelopmentNotice({ initialError }: { initialError: string }) {
  const development = localDevelopment();
  const [error, setError] = useState(initialError);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  if (!development) return null;
  async function signIn() {
    if (busy.current) return;
    busy.current = true; setPending(true); setError('');
    try { await startDevelopmentSession(); location.assign('/'); }
    catch (cause) { setError(errorText(cause)); }
    finally { busy.current = false; setPending(false); }
  }
  return <aside className="merchant-panel" aria-label="Yerel geliştirme ortamı"><strong className="ui-test-badge">YEREL DEMO · Gerçek ödeme veya e-posta gönderilmez.</strong><p>Onaylar otomatik geçilir; oturum, kayıt ve ödeme sonucu sunucuda doğrulanır.</p><nav className="merchant-actions" aria-label="Demo bağlantıları"><a href={development.storeUrl} target="_blank" rel="noopener noreferrer">Demo mağaza</a><a href={development.inboxUrl} target="_blank" rel="noopener noreferrer">Demo gelen kutusu</a>{['/', '/login', '/register'].includes(location.pathname) && <Button variant="outline" disabled={pending} onClick={() => void signIn()}>{pending ? 'Demo oturumu açılıyor…' : 'Demo hesaba gir'}</Button>}</nav><ErrorNotice message={error} /></aside>;
}
function App({ developmentError }: { developmentError: string }) { return <ApplicationBoundary><DevelopmentNotice initialError={developmentError} /><Suspense fallback={<main className="session-state"><Loading /></main>}>{location.pathname === '/checkout' || location.pathname === '/checkout/result' ? <CheckoutPage /> : developmentError ? null : <SessionApp />}</Suspense></ApplicationBoundary>; }
const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');
async function initializeApplication(root: HTMLElement) {
  await initializeDevelopment();
  let developmentError = '';
  if (shouldStartDevelopmentSession()) {
    try { await startDevelopmentSession(); }
    catch (cause) { developmentError = errorText(cause); }
  }
  createRoot(root).render(<App developmentError={developmentError} />);
}
void initializeApplication(root);
