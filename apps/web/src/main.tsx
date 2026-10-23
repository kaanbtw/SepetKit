import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PropsWithChildren } from "react";
import { createRoot } from "react-dom/client";
import type { WorkspaceResponse } from "@sepetkit/contracts/workspace";
import type { MerchantsResponse } from "@sepetkit/contracts/merchant";
import { Button } from "./components/ui/button";
import { ErrorNotice, Loading } from "./ui/loading";
import { RemoteScope, storePath, useRemote } from "./ui/remote";
import { readWorkspace, refreshWorkspace } from "./workspace-request";
import { parseWorkspaceResponse } from "./workspace-response";
import { initializeDevelopment } from "./development";
import "./style.css";
import "./dashboard.css";

import { hasPendingChanges } from "./ui/application";
const AuthScreen = lazy(() => import("./auth-page").then(module => ({ default: module.AuthScreen })));
const loadWorkspace = () => import("./workspace");
const Workspace = lazy(() => loadWorkspace().then(module => ({ default: module.Workspace })));
const EmailAttachmentGate = lazy(() => loadWorkspace().then(module => ({ default: module.EmailAttachmentGate })));
const InvitationInbox = lazy(() => import("./invitation-inbox").then(module => ({ default: module.InvitationInbox })));
const CheckoutPage = lazy(() => import("./checkout-page").then(module => ({ default: module.CheckoutPage })));
const prefetchWorkspace = () => { void loadWorkspace().then(module => module.preloadWorkspace("dashboard")).catch(() => {}); };
type AuthenticatedWorkspace = Extract<WorkspaceResponse, { kind: "authenticated" }>;
type BootstrapState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; data: WorkspaceResponse; refreshFailed: boolean };

class ApplicationBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <main className="session-state"><ErrorNotice message="Ekran yüklenemedi. Kaydedilmiş bilgileriniz korunur. Sayfayı yeniden açın." /><Button onClick={() => location.reload()}>Yeniden yükle</Button></main> : this.props.children; }
}

function AuthenticatedSession({ workspace, refreshSession }: { workspace: AuthenticatedWorkspace; refreshSession: () => Promise<void> }) {
  const [storesReload, setStoresReload] = useState(0);
  const [inboxOpen, setInboxOpen] = useState(workspace.invitations.length > 0);
  const [acceptedStore, setAcceptedStore] = useState("");
  const stores = useRemote<MerchantsResponse>("/api/merchants", storesReload);
  if (workspace.account.user.requiresEmailAttachment) return <Suspense fallback={<main className="session-state"><Loading /></main>}><EmailAttachmentGate refreshSession={refreshSession} /></Suspense>;
  return <Suspense fallback={<main className="session-state"><Loading /></main>}>{inboxOpen
    ? <InvitationInbox refreshSession={refreshSession} onContinue={() => setInboxOpen(false)} onAccepted={merchantId => { history.replaceState(null, "", `/?merchant=${encodeURIComponent(merchantId)}&panel=dashboard`); setAcceptedStore(merchantId); setStoresReload(value => value + 1); setInboxOpen(false); }} />
    : <Workspace key={`${acceptedStore}:${workspace.stores.merchants.map(store => `${store.id}:${store.role}`).join(",")}`} onOpenInvitations={() => { if (!hasPendingChanges() && document.documentElement.dataset.unsaved !== "true") setInboxOpen(true); }} username={workspace.session.user.name} email={workspace.session.user.email} avatarSrc={workspace.session.user.image} refreshSession={refreshSession} stores={stores} reload={storesReload} setReload={setStoresReload} />}</Suspense>;
}

function WorkspaceScope({ workspace, refreshSession }: { workspace: AuthenticatedWorkspace; refreshSession: () => Promise<void> }) {
  const seeds = useMemo(() => {
    const entries: [string, unknown][] = [["/api/account", workspace.account], ["/api/merchants", workspace.stores]];
    if (workspace.initial) {
      entries.push([storePath(workspace.initial.merchantId, "/overview"), workspace.initial.overview]);
      if (workspace.initial.role === "owner") entries.push([storePath(workspace.initial.merchantId, "/payments"), workspace.initial.payments]);
    }
    return entries;
  }, [workspace]);
  return <RemoteScope seeds={seeds}><AuthenticatedSession workspace={workspace} refreshSession={refreshSession} /></RemoteScope>;
}

function SessionApp() {
  const [bootstrap, setBootstrap] = useState<BootstrapState>({ kind: "loading" });
  const request = useRef<Promise<unknown> | null>(null);
  const load = useCallback(async (pending: Promise<unknown>): Promise<void> => {
    request.current = pending;
    try {
      const payload = await pending;
      if (request.current !== pending) return;
      const data = parseWorkspaceResponse(payload);
      if (data.kind === "authenticated" && location.pathname === "/login") history.replaceState(null, "", "/");
      if (data.kind === "authenticated") prefetchWorkspace();
      setBootstrap({ kind: "ready", data, refreshFailed: false });
    } catch {
      if (request.current !== pending) return;
      setBootstrap(previous => previous.kind === "ready" ? { ...previous, refreshFailed: true } : { kind: "error" });
    }
  }, []);
  const refreshSession = useCallback(() => load(refreshWorkspace()), [load]);
  useEffect(() => {
    if (location.search && location.pathname !== "/login") void loadWorkspace();
    void load(readWorkspace());
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void refreshSession(); };
    const refreshAuthority = () => { if (!hasPendingChanges() && document.documentElement.dataset.unsaved !== "true") void refreshSession(); };
    const authorityChanged = () => { void refreshSession(); };
    window.addEventListener("focus", refreshAuthority);
    window.addEventListener("workspace-authority-changed", authorityChanged);
    window.addEventListener("pageshow", restore);
    return () => { request.current = null; window.removeEventListener("pageshow", restore); window.removeEventListener("focus", refreshAuthority); window.removeEventListener("workspace-authority-changed", authorityChanged); };
  }, [load, refreshSession]);
  const authRoute = location.pathname === "/login";
  const anonymous = bootstrap.kind === "ready" && bootstrap.data.kind === "anonymous";
  useEffect(() => {
    if (anonymous && !authRoute) location.replace(location.pathname === "/" && !location.search ? "/landing/" : "/login");
  }, [anonymous, authRoute]);
  if (authRoute && (bootstrap.kind !== "ready" || bootstrap.data.kind === "anonymous")) return <Suspense fallback={<main className="auth-shell" role="status"><span className="sr-only">Giriş ekranı yükleniyor…</span></main>}><AuthScreen refreshSession={refreshSession} prefetchWorkspace={prefetchWorkspace} sessionCheck={bootstrap.kind === "loading" ? { kind: "checking" } : bootstrap.kind === "error" || bootstrap.refreshFailed ? { kind: "error", retry: () => void refreshSession() } : { kind: "ready" }} /></Suspense>;
  if (bootstrap.kind === "error") return <main className="session-state"><ErrorNotice message="Oturum kontrol edilemedi. Lütfen tekrar deneyin." /><Button onClick={() => void refreshSession()}>Tekrar dene</Button></main>;
  if (bootstrap.kind !== "ready" || bootstrap.data.kind === "anonymous") return <main className="session-state"><Loading /></main>;
  return <>{bootstrap.refreshFailed && <div role="alert"><ErrorNotice message="Oturum kontrol edilemedi. Girdileriniz korunur; tekrar deneyin." /><Button onClick={() => void refreshSession()}>Tekrar dene</Button></div>}<WorkspaceScope key={bootstrap.data.session.session.id} workspace={bootstrap.data} refreshSession={refreshSession} /></>;
}

function App() { return <ApplicationBoundary><Suspense fallback={<main className="session-state"><Loading /></main>}>{location.pathname === "/checkout" || location.pathname === "/checkout/result" ? <CheckoutPage /> : <SessionApp />}</Suspense></ApplicationBoundary>; }
const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");
void initializeDevelopment();
createRoot(root).render(<App />);
