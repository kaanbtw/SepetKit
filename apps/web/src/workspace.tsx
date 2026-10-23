import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Modal, Tooltip } from "@heroui/react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Activity01Icon, AddTeamIcon, Cancel01Icon, CreditCardIcon, Globe02Icon, Home01Icon, Menu01Icon, PackageIcon, Settings01Icon, ShoppingBag01Icon, SidebarLeftIcon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { authClient } from "./auth-client";
import type { MerchantResponse, MerchantsResponse, OnboardingFinishResponse } from "@sepetkit/contracts/merchant";
import { Button } from "./components/ui/button";
import { StoreSwitcher } from "./ui/StoreSwitcher";
import { UserMenu } from "./ui/UserMenu";
import { Confirmation, clearDirtyChanges, hasPendingChanges, usePendingChanges } from "./ui/application";
import { ErrorNotice, Loading } from "./ui/loading";
import { disposeRemoteScopes, errorText, invalidateMerchantReads, storePath, useRemote, useRemotePrefetch } from "./ui/remote";
import type { Remote } from "./ui/remote";
import { activitiesPath, createPanelModule, initialOrdersMode, ordersPath, productsPath, teamPath } from "./panel-requests";
import type { OrdersFilter } from "./panel-requests";
import type { RelayState } from "./editor-relay";
import { createLazyEditorRelay } from "./lazy-editor-relay";
import { localDevelopment } from "./development";
import { clearWorkspace } from "./workspace-request";
import brandLogo from "./assets/brand-logo.webp";
import brandMark from "./assets/brand-mark.webp";
import { canOpenPanel, type Panel } from "./workspace-permissions";

const catalogModule = createPanelModule(() => import('./product-catalog'));
const ordersModule = createPanelModule(() => import('./orders-page'));
const activitiesModule = createPanelModule(() => import('./activities-page'));
const overviewModule = createPanelModule(() => import('./overview-page'));
const paymentModule = createPanelModule(() => import('./payment-page'));
const accountModule = createPanelModule(() => import('./account-page'));
const settingsModule = createPanelModule(() => import('./settings-page'));
const editorModule = createPanelModule(() => import('./editor-page'));
const teamModule = createPanelModule(() => import('./team-page'));
const TeamPage = teamModule.component(module => module.TeamPage);
const ProductCatalog = catalogModule.component(module => module.ProductCatalog);
const OrdersPage = ordersModule.component(module => module.OrdersPage);
const ActivitiesPage = activitiesModule.component(module => module.ActivitiesPage);
const Overview = overviewModule.component(module => module.Overview);
const PaymentPage = paymentModule.component(module => module.PaymentPage);
const AccountPage = accountModule.component(module => module.AccountPage);
const MerchantSettings = settingsModule.component(module => module.MerchantSettings);
const SiteSettings = settingsModule.component(module => module.SiteSettings);
const EditorPage = editorModule.component(module => module.EditorPage);

export function preloadWorkspace(panel = new URLSearchParams(location.search).get('panel') ?? 'dashboard'): Promise<unknown> | undefined {
  switch (panel) {
    case 'dashboard': return overviewModule.load();
    case 'orders': return ordersModule.load();
    case 'activities': return activitiesModule.load();
    case 'store': return catalogModule.load();
    case 'team': return teamModule.load();
    case 'general': case 'site': case 'create': return settingsModule.load();
    case 'payments': return paymentModule.load();
    case 'account': return accountModule.load();
    case 'editor': return editorModule.load();
  }
}

type WorkspaceIntent = { kind: 'navigate'; panel: Panel; merchantId: string; fromPanel: Panel; fromMerchantId: string; ordersFilter: OrdersFilter } | { kind: 'logout' };
const navigation: readonly { panel: Panel; label: string }[] = [{ panel: 'dashboard', label: 'Genel bakış' }, { panel: 'store', label: 'Ürünler' }, { panel: 'editor', label: 'Siteyi düzenle' }, { panel: 'orders', label: 'Siparişler' }, { panel: 'team', label: 'Ekip' }, { panel: 'activities', label: 'Activities' }, { panel: 'general', label: 'Mağaza ayarları' }, { panel: 'site', label: 'Bağlantı ve yayın' }, { panel: 'payments', label: 'Ödemeler' }, { panel: 'account', label: 'Hesabım' }];
const navigationIcons = { dashboard: Home01Icon, store: PackageIcon, editor: Globe02Icon, orders: ShoppingBag01Icon, team: AddTeamIcon, activities: Activity01Icon, general: Settings01Icon, site: Globe02Icon, payments: CreditCardIcon, account: UserCircleIcon, create: PackageIcon } satisfies Record<Panel, typeof Home01Icon>;
const siteNavigation = navigation.filter(item => ['editor', 'site', 'payments'].includes(item.panel));
function readOrdersFilter(): OrdersFilter {
  const value = new URLSearchParams(location.search).get('orderStatus');
  return value === 'pending' || value === 'paid' || value === 'failed' || value === 'expired' || value === 'awaiting_fulfillment' ? value : '';
}
const primaryNavigation = navigation.filter(item => ['dashboard', 'store', 'orders', 'team', 'activities'].includes(item.panel));
function SidebarContent({ panel, collapsed, children }: { panel: Panel; collapsed: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  function place() {
    const root = ref.current;
    if (!root) return;
    const selected = root.querySelector<HTMLElement>('[aria-current="page"]');
    root.style.setProperty('--sidebar-selection-visible', selected ? '1' : '0');
    if (!selected) return;
    root.style.setProperty('--sidebar-selection-x', `${selected.offsetLeft}px`);
    root.style.setProperty('--sidebar-selection-y', `${selected.offsetTop}px`);
    root.style.setProperty('--sidebar-selection-width', `${selected.offsetWidth}px`);
    root.style.setProperty('--sidebar-selection-height', `${selected.offsetHeight}px`);
  }
  useLayoutEffect(place, [panel, collapsed]);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const observer = new ResizeObserver(place);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} className="merchant-sidebar-content">{children}</div>;
}

export function Workspace({ username, email, avatarSrc, refreshSession, onOpenInvitations, stores, reload, setReload }: { username: string; email: string; avatarSrc: string | null; refreshSession: () => Promise<void>; onOpenInvitations: () => void; stores: Remote<MerchantsResponse>; reload: number; setReload: Dispatch<SetStateAction<number>> }) {
  const [completedAt, setCompletedAt] = useState<number | null>(null);
  const [editingSetupStore, setEditingSetupStore] = useState(false);
  const [selected, setSelected] = useState(() => stores.kind === 'ready' ? (stores.data.merchants.find(item => item.id === new URLSearchParams(location.search).get('merchant')) ?? stores.data.merchants[0])?.id ?? '' : '');
  const [requestedPanel, setPanel] = useState<Panel>(() => navigation.find(item => item.panel === new URLSearchParams(location.search).get('panel'))?.panel ?? 'dashboard');
  const merchant = stores.kind === 'ready' ? stores.data.merchants.find(item => item.id === selected) ?? null : null;
  const panel = merchant && !canOpenPanel(merchant.role, requestedPanel) ? 'dashboard' : requestedPanel;
  useEffect(() => { if (panel !== requestedPanel) setPanel(panel); }, [panel, requestedPanel]);
  useEffect(() => { void preloadWorkspace(panel)?.catch(() => {}); }, [panel]);
  const [ordersFilter, setOrdersFilter] = useState<OrdersFilter>(readOrdersFilter);
  const pageTransition = useRef<ViewTransition | null>(null);
  useEffect(() => () => pageTransition.current?.skipTransition(), []);
  function transitionPage(update: () => void) {
    pageTransition.current?.skipTransition();
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { update(); return; }
    const transition = document.startViewTransition(() => flushSync(update));
    pageTransition.current = transition;
    void transition.finished.catch(() => {}).finally(() => { if (pageTransition.current === transition) pageTransition.current = null; });
  }
  const [helpOpen, setHelpOpen] = useState(false);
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
  const [relay] = useState(() => createLazyEditorRelay({ onState: setEditorState, onDraft: (_draft, merchant) => { invalidateMerchantReads(merchant.id); setReload(value => value + 1); }, onPublished: revision => { setPublished(revision); setReload(value => value + 1); } }));
  useEffect(() => () => relay.stop(), [relay]);
  useEffect(() => { relay.stop(); setPublished(null); }, [relay, selected]);
  const hasPending = usePendingChanges();
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  useEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle('dark', theme === 'dark'); document.documentElement.style.colorScheme = theme; try { localStorage.setItem('sepet-theme', theme); } catch {} }, [theme]);
  useEffect(() => {
    if (stores.kind !== 'ready' || stores.requestRevision !== reload || intent !== null || pending || loggingOut || hasPending) return;
    if (stores.data.merchants.length === 0) {
      setSelected('');
      setPanel('create');
    } else if (!stores.data.merchants.some(item => item.id === selected)) {
      setSelected(stores.data.merchants[0]?.id ?? '');
    }
  }, [stores, selected, reload, intent, pending, loggingOut, hasPending, completedAt]);
  const needsDetail = merchant?.role === 'owner' && (panel === 'site' || (stores.kind === 'ready' && stores.data.onboardingCompletedAt === null && completedAt === null));
  const detail = useRemote<MerchantResponse>(merchant && needsDetail ? storePath(merchant.id) : null, reload);
  const activeMerchant = merchant && detail.kind === 'ready' && detail.data.merchant?.id === merchant.id ? { ...detail.data.merchant, role: merchant.role } : merchant;
  useEffect(() => { const params = new URLSearchParams(); if (selected) params.set('merchant', selected); params.set('panel', panel); if (panel === 'orders' && ordersFilter) params.set('orderStatus', ordersFilter); history.replaceState(null, '', `/?${params}`); }, [selected, panel, ordersFilter]);
  const prefetch = useRemotePrefetch();
  function warmPanel(target: Panel) { if (merchant && !canOpenPanel(merchant.role, target)) return; void preloadWorkspace(target)?.catch(() => {}); }
  function prepareNavigation(target: Panel, id: string, filter: OrdersFilter) {
    const targetMerchant = stores.kind === 'ready' ? stores.data.merchants.find(store => store.id === id) : null;
    if (targetMerchant && !canOpenPanel(targetMerchant.role, target)) return;
    if (target === 'account') void prefetch('/api/account');
    if (id && stores.kind === 'ready' && stores.data.merchants.some(store => store.id === id)) {
      switch (target) {
        case 'dashboard': void prefetch(storePath(id, '/overview')); void prefetch(storePath(id, '/overview/sales')); break;
        case 'store': void prefetch(productsPath(id)); break;
        case 'orders': void prefetch(ordersPath(id, { status: filter, mode: initialOrdersMode(filter) })); break;
        case 'activities': void prefetch(activitiesPath(id)); break;
        case 'team': void prefetch(teamPath(id)); break;
        case 'site': void prefetch(storePath(id)); break;
      }
    }
    warmPanel(target);
  }
  function navigate(next: string, id = selected, filter: OrdersFilter = '') {
    const requested = navigation.find(item => item.panel === next)?.panel ?? (next === 'create' ? 'create' : 'dashboard');
    const role = stores.kind === 'ready' ? stores.data.merchants.find(store => store.id === id)?.role : undefined;
    const target = role && !canOpenPanel(role, requested) ? 'dashboard' : requested;
    if (pending || loggingOut || busy.current || hasPendingChanges() || queuedIntent.current !== null || (target === panel && id === selected && (target !== 'orders' || filter === ordersFilter))) return;
    if (document.documentElement.dataset.unsaved === 'true') {
      if (localDevelopment()) clearDirtyChanges();
      else {
        const nextIntent: WorkspaceIntent = { kind: 'navigate', panel: target, merchantId: id, fromPanel: panel, fromMerchantId: selected, ordersFilter: filter };
        queuedIntent.current = nextIntent; setIntent(nextIntent); return;
      }
    }
    prepareNavigation(target, id, filter);
    transitionPage(() => { setSelected(id); setPanel(target); setOrdersFilter(filter); setDrawer(false); setHelpOpen(false); });
    document.getElementById('merchant-workspace')?.focus();
  }
  function closeIntent() { if (busy.current || pending || hasPendingChanges()) return; queuedIntent.current = null; setIntent(null); }
  function confirmIntent() {
    const current = queuedIntent.current;
    if (!current || busy.current || pending || hasPendingChanges()) return;
    if (current.kind === 'logout') { void logout(); return; }
    if (current.fromPanel !== panel || current.fromMerchantId !== selected || (current.merchantId !== '' && (stores.kind !== 'ready' || !stores.data.merchants.some(store => store.id === current.merchantId)))) {
      setError('Mağaza bilgileri değişti. Girdileriniz korundu; gitmek istediğiniz ekranı yeniden seçin.'); closeIntent(); return;
    }
    prepareNavigation(current.panel, current.merchantId, current.ordersFilter);
    queuedIntent.current = null;
    transitionPage(() => { setIntent(null); setSelected(current.merchantId); setPanel(current.panel); setOrdersFilter(current.ordersFilter); setDrawer(false); setHelpOpen(false); });
    document.getElementById('merchant-workspace')?.focus();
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
    try { await new Promise<void>(resolve => window.setTimeout(resolve, 750)); const result = await authClient.signOut(); if (result.error) throw new Error('Çıkış yapılamadı. Tekrar deneyin.'); clearDirtyChanges(); disposeRemoteScopes(); clearWorkspace(); location.assign('/login'); }
    catch (error) { setError(errorText(error)); busy.current = false; setLoggingOut(false); }
  }
  function requestLogout() {
    if (busy.current || pending || hasPendingChanges() || queuedIntent.current !== null) return;
    const nextIntent: WorkspaceIntent = { kind: 'logout' };
    queuedIntent.current = nextIntent; setIntent(nextIntent);
  }
  const intentConfirmation = <Confirmation open={intent !== null} autoConfirm={intent?.kind !== 'logout'} title={intent?.kind === 'logout' ? "Hesaptan çıkılsın mı?" : intent?.kind === 'navigate' && intent.merchantId !== selected ? "Mağaza değiştirilsin mi?" : "Kaydedilmemiş değişikliklerden vazgeçilsin mi?"} onClose={closeIntent} onConfirm={confirmIntent} busy={loggingOut || pending || hasPending} confirmLabel={intent?.kind === 'logout' ? "Çıkış yap" : "Vazgeç ve devam et"}><p>{intent?.kind === 'logout' && document.documentElement.dataset.unsaved !== 'true' ? 'Kaydedilmiş değişiklikleriniz korunur.' : 'Kaydedilmemiş değişiklikleriniz kaybolur. Kaydedilmiş bilgiler korunur.'}</p><ErrorNotice message={error} /></Confirmation>;
  const navigationDisabled = pending || loggingOut || hasPending;
  const publicationConfirmation = <Confirmation open={editorState.kind === 'publication-requested'} title={editorState.kind === 'publication-requested' ? `Taslak sürüm ${editorState.revision} yayınlansın mı?` : 'Yayın onayı'} onClose={() => relay.cancelPublication()} onConfirm={() => relay.confirmPublication()} busy={intent !== null || navigationDisabled} confirmLabel="Bu sürümü yayınla">{editorState.kind === 'publication-requested' && <><p>{editorState.document.storeName} · {editorState.document.currency}. Bu onay yalnızca kaydedilmiş sürüm {editorState.revision} içindir. Ziyaretçiler yeni fiyatları, ürün durumlarını ve düğme eşlemelerini görür.</p><p>Bu sayfada eşlenmiş {editorState.document.bindings.length} düğme var. Tam katalog sunucuda atomik olarak yayınlanır.</p></>}</Confirmation>;
  if (stores.kind === 'loading' || stores.kind === 'error') {
    return <main className="merchant-setup-shell">{stores.kind === 'loading' ? <Loading /> : <div className="merchant-setup"><ErrorNotice message={stores.message} /><Button onClick={() => setReload(value => value + 1)}>Tekrar dene</Button></div>}{publicationConfirmation}</main>;
  }
  if (merchant?.role !== 'staff' && stores.data.onboardingCompletedAt === null && completedAt === null) {
    const hasStore = stores.data.merchants.length > 0;
    const step = !hasStore || editingSetupStore ? 'store' : 'integration';
    const current = stores.requestRevision === reload;
    const integration = current && detail.kind === 'ready' && detail.requestRevision === reload && detail.data.merchant?.id === selected ? detail.data : null;
    return <main id="merchant-workspace" tabIndex={-1} className="merchant-setup-shell">
      <div className="merchant-setup">
        <header className="merchant-setup-heading"><span className="merchant-brand" role="img" aria-label="SepetKit"><img className="merchant-logo" src={brandLogo} alt="" width={600} height={200} /></span><h1>Mağazanızı hazırlayalım.</h1><p>İki adımı tamamlayın, satış panelinize geçin.</p></header>
        <div className="merchant-setup-actions">
          <Button variant="outline" disabled={navigationDisabled || intent !== null || document.documentElement.dataset.unsaved === 'true'} onClick={onOpenInvitations}>Davetler</Button>
          {hasStore && <StoreSwitcher stores={stores.data.merchants} selected={selected} allowCreate={false} disabled={navigationDisabled || intent !== null} onSelect={id => navigate('dashboard', id)} onCreate={() => navigate('create')} compact={false} />}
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
  const switcherProps = { stores: stores.data.merchants, selected, allowCreate: merchant?.role !== 'staff', disabled: navigationDisabled || intent !== null, onSelect: (id: string) => navigate('dashboard', id), onCreate: () => navigate('create') };
  const sidebarLink = (item: typeof navigation[number]) => merchant && canOpenPanel(merchant.role, item.panel) ? <Tooltip key={item.panel}><Button variant="ghost" className="merchant-sidebar-link" aria-label={item.label} aria-current={panel === item.panel ? 'page' : undefined} disabled={navigationDisabled || intent !== null} onPointerEnter={() => warmPanel(item.panel)} onFocus={() => warmPanel(item.panel)} onClick={() => navigate(item.panel)}><HugeiconsIcon icon={navigationIcons[item.panel]} size={20} strokeWidth={1.5} aria-hidden="true" /><span className="merchant-sidebar-label">{item.label}</span></Button><Tooltip.Content placement="right">{item.label}</Tooltip.Content></Tooltip> : null;
  const sidebar = (mobile = false) => <SidebarContent panel={panel} collapsed={collapsed}>
    <a className="merchant-brand merchant-sidebar-brand" href="/" aria-label="SepetKit ana sayfa" onPointerEnter={() => warmPanel('dashboard')} onFocus={() => warmPanel('dashboard')} onPointerDown={event => { if (event.pointerType === 'touch') warmPanel('dashboard'); }} onClick={event => { event.preventDefault(); navigate('dashboard'); }}><img className="merchant-logo" src={brandLogo} alt="" width={600} height={200} /><img className="merchant-logo-mark" src={brandMark} alt="" width={128} height={128} /></a>
    <nav className="merchant-sidebar-navigation" aria-label="Ana menü"><div className="merchant-sidebar-group">{primaryNavigation.map(sidebarLink)}</div>{merchant?.role === 'owner' && <div className="merchant-sidebar-group"><p className="merchant-sidebar-group-label">Site ve satış</p>{siteNavigation.map(sidebarLink)}</div>}</nav>
    <div className="merchant-sidebar-footer">{navigation.filter(item => item.panel === 'general').map(sidebarLink)}<Tooltip><Button variant="ghost" className="merchant-sidebar-link" aria-label="Yardım ve kurulum" disabled={navigationDisabled || intent !== null} onClick={() => { setDrawer(false); setHelpOpen(true); }}><HugeiconsIcon icon={Globe02Icon} size={20} aria-hidden="true" /><span className="merchant-sidebar-label">Yardım ve kurulum</span></Button><Tooltip.Content placement="right">Yardım ve kurulum</Tooltip.Content></Tooltip>{!mobile && <div className="merchant-sidebar-store"><StoreSwitcher {...switcherProps} compact={collapsed} /></div>}</div>
  </SidebarContent>;
  const help = <Modal isOpen={helpOpen} onOpenChange={setHelpOpen}><Modal.Backdrop><Modal.Container placement="center"><Modal.Dialog className="ui-dialog dashboard-help-dialog"><Modal.CloseTrigger aria-label="Yardımı kapat"><HugeiconsIcon icon={Cancel01Icon} size={20} aria-hidden="true" /></Modal.CloseTrigger><Modal.Heading>Yardım ve kurulum</Modal.Heading><p>Ürün değişiklikleri önce taslağa kaydedilir. Mevcut siparişler değişmez. Ödemeler şu anda kullanım dışı.</p>{merchant?.role === 'staff' ? <p>Personel günlük operasyonlara erişebilir. Site düzenleme, yayın, ekip ve mağaza yönetimi için mağaza sahibine başvurun.</p> : <p>SepetKit mevcut sitenize bağlanır. Yerleştirme kodunu sitenize ekleyip bağlantıyı doğrulayın, satış düğmelerini ürünlerle eşleyin ve hazır taslağı yayınlayın.</p>}<div className="merchant-actions">{navigation.filter(item => ['store', 'editor', 'site', 'payments'].includes(item.panel) && merchant && canOpenPanel(merchant.role, item.panel)).map(item => <Button key={item.panel} variant="outline" disabled={navigationDisabled || intent !== null} onClick={() => { setHelpOpen(false); navigate(item.panel); }}>{item.label}</Button>)}</div></Modal.Dialog></Modal.Container></Modal.Backdrop></Modal>;
  return <div className="merchant-shell"><a className="ui-skip-link" href="#merchant-workspace">İçeriğe geç</a><div className="merchant-layout" data-collapsed={collapsed}><aside className="merchant-sidebar merchant-sidebar--desktop" id="merchant-desktop-navigation">{sidebar()}</aside><main id="merchant-workspace" tabIndex={-1} className="merchant-content merchant-content--management">
    <header className="merchant-workspace-bar">
      <Tooltip><Button className="merchant-sidebar-toggle" variant="ghost" aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'} aria-expanded={!collapsed} aria-controls="merchant-desktop-navigation" onClick={() => setCollapsed(value => !value)}><HugeiconsIcon icon={SidebarLeftIcon} size={20} aria-hidden="true" /></Button><Tooltip.Content>{collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}</Tooltip.Content></Tooltip>
      <Button className="merchant-sidebar-launcher" variant="ghost" disabled={intent !== null || loggingOut} onClick={() => setDrawer(true)} aria-label="Ana menüyü aç"><HugeiconsIcon icon={Menu01Icon} size={20} aria-hidden="true" /></Button>
      <div className="dashboard-store-context"><StoreSwitcher {...switcherProps} compact={false} /></div>
      <Button className="merchant-invitations" variant="ghost" disabled={navigationDisabled || intent !== null || document.documentElement.dataset.unsaved === 'true'} onClick={onOpenInvitations}>Davetler</Button>
      <div className="merchant-workspace-user" onPointerEnter={() => { if (!navigationDisabled) warmPanel('account'); }} onFocus={() => { if (!navigationDisabled) warmPanel('account'); }} onPointerDown={event => { if (!navigationDisabled && event.pointerType === 'touch') warmPanel('account'); }}><UserMenu name={username} email={email} avatarSrc={avatarSrc} disabled={navigationDisabled} theme={theme} onThemeChange={setTheme} onSettings={() => navigate('account')} onSignOut={requestLogout} /></div>
    </header>
    <div className="merchant-workspace"><header className="dashboard-page-header"><h1>{navigation.find(item => item.panel === panel)?.label ?? 'Yeni mağaza'}</h1></header><ErrorNotice message={error} /><Suspense fallback={<Loading />}><fieldset key={`${selected}:${panel}`} className="contents" disabled={intent !== null || loggingOut}>
    {panel === 'create' && <MerchantSettings merchant={null} onSaved={saved} disabled={loggingOut || intent !== null} onPendingChange={setPending} />}
    {panel === 'account' && <AccountPage refreshSession={refreshSession} />}
    {panel !== 'create' && panel !== 'account' && activeMerchant && <>
      {merchant?.role === 'staff' && <p role="status">Personel · Günlük operasyonlar. Yayın ve mağaza yönetimi mağaza sahibine aittir.</p>}
      {panel === 'dashboard' && <Overview merchant={activeMerchant} role={activeMerchant.role} revision={reload} onNavigate={navigate} onOpenOrders={filter => navigate('orders', selected, filter)} />}
      {panel === 'store' && <ProductCatalog merchant={activeMerchant} role={activeMerchant.role} disabled={loggingOut || intent !== null} onPendingChange={setPending} onSaved={() => setReload(value => value + 1)} />}
      {panel === 'orders' && <OrdersPage key={`${selected}:${ordersFilter}`} merchantId={selected} timeZone={activeMerchant.timeZone} initialFilter={ordersFilter} />}
      {panel === 'activities' && <ActivitiesPage key={selected} merchantId={selected} timeZone={activeMerchant.timeZone} revision={reload} />}
      {panel === 'team' && activeMerchant.role === 'owner' && <TeamPage merchant={activeMerchant} disabled={loggingOut || intent !== null} onPendingChange={setPending} />}
      {panel === 'payments' && <PaymentPage onNavigate={navigate} />}
      {panel === 'general' && <MerchantSettings key={activeMerchant.siteRevision} merchant={activeMerchant} onSaved={saved} disabled={loggingOut || intent !== null} onPendingChange={setPending} />}
      {panel === 'site' && (detail.kind === 'ready' ? <SiteSettings data={detail.data} onRefresh={() => setReload(value => value + 1)} /> : detail.kind === 'error' ? <><ErrorNotice message={detail.message} /><Button onClick={() => setReload(value => value + 1)}>Mağazayı yeniden yükle</Button></> : <Loading />)}
    </>}
  </fieldset>{activeMerchant?.role === 'owner' && (panel === 'editor' || editorState.kind !== 'idle') && <EditorPage merchant={activeMerchant} relay={relay} state={editorState} published={published} hidden={panel !== 'editor'} disabled={intent !== null || loggingOut || pending || hasPending} />}</Suspense></div></main></div><Modal isOpen={drawer} onOpenChange={value => { if (intent === null && !loggingOut) setDrawer(value); }}><Modal.Backdrop isDismissable={intent === null && !loggingOut} isKeyboardDismissDisabled={intent !== null || loggingOut}><Modal.Container placement="center" className="ui-drawer-container"><Modal.Dialog className="merchant-sidebar merchant-sidebar--drawer"><Modal.Heading className="sr-only">Ana menü</Modal.Heading><Tooltip><Modal.CloseTrigger aria-label="Menüyü kapat" isDisabled={intent !== null || loggingOut}><HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" size={20} /></Modal.CloseTrigger><Tooltip.Content>Menüyü kapat</Tooltip.Content></Tooltip>{sidebar(true)}</Modal.Dialog></Modal.Container></Modal.Backdrop></Modal>{help}{intentConfirmation}{publicationConfirmation}</div>;
}
export function EmailAttachmentGate({ refreshSession }: { refreshSession: () => Promise<void> }) {
  const hasPending = usePendingChanges();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  async function logout() {
    if (busy.current || hasPendingChanges()) return;
    busy.current = true; setLoggingOut(true); setError('');
    try { await new Promise<void>(resolve => window.setTimeout(resolve, 750)); const result = await authClient.signOut(); if (result.error) throw new Error('Çıkış yapılamadı. Tekrar deneyin.'); clearDirtyChanges(); disposeRemoteScopes(); clearWorkspace(); location.assign('/login'); }
    catch (error) { setError(errorText(error)); busy.current = false; setLoggingOut(false); }
  }
  return <main className="session-state"><p>Mağazalarınıza devam etmek için mevcut hesabınıza doğrulanmış e-posta bağlayın. Eski hesabınız ve mağazalarınız korunur.</p><fieldset className="contents" disabled={confirmLogout || loggingOut}><Suspense fallback={<Loading />}><AccountPage refreshSession={refreshSession} /></Suspense></fieldset><ErrorNotice message={error} /><Button variant="outline" disabled={loggingOut || hasPending} onClick={() => { if (busy.current || confirmLogout || hasPendingChanges()) return; if (document.documentElement.dataset.unsaved === 'true') { setConfirmLogout(true); return; } void logout(); }}>{loggingOut ? 'Çıkılıyor…' : 'Çıkış yap'}</Button><Confirmation open={confirmLogout} title="Kaydedilmemiş değişikliklerden vazgeçip çıkılsın mı?" onClose={() => { if (!busy.current && !hasPendingChanges()) setConfirmLogout(false); }} onConfirm={() => void logout()} busy={loggingOut || hasPending} confirmLabel="Çıkış yap"><p>Kaydedilmemiş hesap değişiklikleriniz kaybolur. Eski hesabınız ve mağazalarınız korunur.</p><ErrorNotice message={error} /></Confirmation></main>;
}
