import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { authClient } from "./auth-client";
import { StatusBadge } from "./ui/StatusBadge";
import type { Currency, MerchantResponse, MerchantView, PreviewResponse } from "./merchant";
import { createEditorRelay, type EditorRelay, type RelayState } from "./editor-relay";
import "./style.css";

type AuthPage = "login" | "register";
type ActionError = "failed" | "stale" | "setup";
type PreviewState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "ready"; data: PreviewResponse }
  | { kind: "expired" }
  | { kind: "error"; reason: "failed" | "stale" };
type PublicationState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "error"; reason: ActionError };
type MerchantState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; data: MerchantResponse };
type Verification = "idle" | "checking" | "verified" | "missing" | "error";

function isMerchant(value: unknown): value is MerchantView {
  return value !== null && typeof value === "object" &&
    "id" in value && typeof value.id === "string" &&
    "name" in value && typeof value.name === "string" &&
    "websiteUrl" in value && typeof value.websiteUrl === "string" &&
    "currency" in value && (value.currency === "TRY" || value.currency === "USD" || value.currency === "EUR") &&
    "lastSeenAt" in value && (value.lastSeenAt === null || typeof value.lastSeenAt === "number") &&
    "verifiedAt" in value && (value.verifiedAt === null || typeof value.verifiedAt === "number") &&
    "status" in value && (value.status === "draft" || value.status === "live") &&
    "publishedAt" in value && (value.publishedAt === null ||
      (typeof value.publishedAt === "number" && Number.isSafeInteger(value.publishedAt) &&
        value.publishedAt > 0 && value.publishedAt <= 8640000000000000)) &&
    "siteRevision" in value && typeof value.siteRevision === "number" &&
    Number.isSafeInteger(value.siteRevision) && value.siteRevision > 0;
}

function isMerchantResponse(value: unknown): value is MerchantResponse {
  return value !== null && typeof value === "object" &&
    "merchant" in value && (value.merchant === null || isMerchant(value.merchant)) &&
    "embedCode" in value && (value.embedCode === null || typeof value.embedCode === "string") &&
    (value.merchant === null ? value.embedCode === null : typeof value.embedCode === "string");
}

async function readMerchantResponse(response: Response): Promise<MerchantResponse> {
  if (!response.ok) throw new Error("Merchant request failed");
  const data: unknown = await response.json();
  if (!isMerchantResponse(data)) throw new Error("Invalid merchant response");
  return data;
}

function isPreviewResponse(value: unknown, merchant: MerchantView): value is PreviewResponse {
  if (value === null || typeof value !== "object" ||
    !("previewUrl" in value) || typeof value.previewUrl !== "string" ||
    !("expiresAt" in value) || typeof value.expiresAt !== "number" ||
    !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= Date.now() ||
    value.expiresAt > Date.now() + 30 * 60 * 1000) return false;
  try {
    const previewUrl = new URL(value.previewUrl);
    const websiteUrl = new URL(merchant.websiteUrl);
    const tokens = previewUrl.searchParams.getAll("commerce_preview");
    const token = tokens[0];
    if ((previewUrl.protocol !== "https:" && previewUrl.protocol !== "http:") ||
      previewUrl.username || previewUrl.password || tokens.length !== 1 || typeof token !== "string" ||
      !new RegExp(`^sp1\\.${merchant.siteRevision}\\.${value.expiresAt}\\.[a-f0-9]{64}$`).test(token)) return false;
    previewUrl.searchParams.delete("commerce_preview");
    websiteUrl.searchParams.delete("commerce_preview");
    return previewUrl.href === websiteUrl.href;
  } catch {
    return false;
  }
}

async function readActionError(response: Response): Promise<ActionError> {
  if (response.status !== 409) return "failed";
  const data: unknown = await response.json();
  return data !== null && typeof data === "object" && "error" in data &&
    data.error === "setup_not_verified" ? "setup" : "stale";
}

function AuthForm({
  page,
  refreshSession,
}: {
  page: AuthPage;
  refreshSession: () => Promise<unknown>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const isRegister = page === "register";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");

    try {
      if (isRegister) {
        const response = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ username, password }),
        });
        if (!response.ok) {
          setError("Kayıt tamamlanamadı. Bilgilerinizi kontrol edip tekrar deneyin.");
          return;
        }
        await refreshSession();
      } else {
        const result = await authClient.signIn.username({ username, password });
        if (result.error) {
          setError("Giriş yapılamadı. Bilgilerinizi kontrol edip tekrar deneyin.");
          return;
        }
      }
      window.location.assign("/");
    } catch {
      setError("İşlem tamamlanamadı. Lütfen tekrar deneyin.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-neutral-950 px-6 py-12 text-neutral-100">
      <div className="w-full max-w-sm space-y-8">
        <header className="space-y-2 text-center">
          <p className="text-sm font-medium tracking-wide text-emerald-400">Sepet</p>
          <h1 className="text-3xl font-semibold tracking-tight">
            {isRegister ? "Hesap oluştur" : "Giriş yap"}
          </h1>
        </header>
        <form onSubmit={submit} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="username" className="block text-sm font-medium">Kullanıcı adı</label>
            <input
              id="username"
              name="username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-3 text-white outline-none focus-visible:border-emerald-400"
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="password" className="block text-sm font-medium">Şifre</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete={isRegister ? "new-password" : "current-password"}
              minLength={isRegister ? 8 : undefined}
              aria-describedby={isRegister ? "password-hint" : undefined}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-3 text-white outline-none focus-visible:border-emerald-400"
            />
            {isRegister && <p id="password-hint" className="text-xs text-neutral-400">En az 8 karakter.</p>}
          </div>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-lg bg-emerald-400 px-4 py-3 font-semibold text-neutral-950 hover:bg-emerald-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-wait disabled:opacity-60"
          >
            {pending ? "Bekleyin…" : isRegister ? "Kaydol" : "Giriş yap"}
          </button>
        </form>
        <p className="text-center text-sm text-neutral-400">
          {isRegister ? "Zaten hesabınız var mı? " : "Hesabınız yok mu? "}
          <a className="font-medium text-emerald-400 underline-offset-4 hover:underline" href={isRegister ? "/login" : "/register"}>
            {isRegister ? "Giriş yap" : "Kaydol"}
          </a>
        </p>
      </div>
    </main>
  );
}

function MerchantForm({
  merchant,
  onSaved,
  onCancel,
}: {
  merchant: MerchantView | null;
  onSaved: (data: MerchantResponse) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(merchant?.name ?? "");
  const [websiteUrl, setWebsiteUrl] = useState(merchant?.websiteUrl ?? "");
  const [currency, setCurrency] = useState<Currency>(merchant?.currency ?? "TRY");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/merchant", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), websiteUrl: websiteUrl.trim(), currency }),
      });
      if (!response.ok) {
        setError(response.status === 400
          ? "Mağaza bilgilerini kontrol edin. Geçerli bir site adresi girin."
          : "Mağaza kaydedilemedi. Lütfen tekrar deneyin.");
        return;
      }
      onSaved(await readMerchantResponse(response));
    } catch {
      setError("Mağaza kaydedilemedi. Bağlantınızı kontrol edip tekrar deneyin.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="merchant-panel" aria-labelledby="store-title">
      <div className="merchant-section-heading">
        <span className="merchant-eyebrow">01 / Mağaza bilgileri</span>
        <h2 id="store-title">{merchant ? "Mağazanı düzenle" : "Önce mağazanı tanıyalım."}</h2>
        <p>Sepet’i kullanacağın siteyi ve müşterilerine göstereceğin para birimini belirle.</p>
      </div>
      <form className="merchant-form" onSubmit={save}>
        <fieldset disabled={pending}>
          <div className="merchant-field">
            <label htmlFor="merchant-name">Mağaza adı</label>
            <input id="merchant-name" name="name" autoComplete="organization" required maxLength={100}
              placeholder="Örn. Kuzey Atölye" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="merchant-field">
            <label htmlFor="merchant-website">Web sitesi adresi</label>
            <input id="merchant-website" name="websiteUrl" type="url" inputMode="url" autoComplete="url" required
              placeholder="https://magazaniz.com" aria-describedby="merchant-website-hint"
              value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} />
            <p id="merchant-website-hint">Kodun çalışacağı sitenin tam adresini yazın.</p>
          </div>
          <div className="merchant-field">
            <label htmlFor="merchant-currency">Para birimi</label>
            <select id="merchant-currency" name="currency" value={currency}
              onChange={(event) => setCurrency(event.target.value === "USD" ? "USD" : event.target.value === "EUR" ? "EUR" : "TRY")}>
              <option value="TRY">Türk lirası · TRY</option>
              <option value="USD">ABD doları · USD</option>
              <option value="EUR">Euro · EUR</option>
            </select>
          </div>
          {error && <p role="alert" className="merchant-error">{error}</p>}
          <div className="merchant-actions">
            <button type="submit" className="merchant-button merchant-button--primary">
              {pending ? "Kaydediliyor…" : merchant ? "Değişiklikleri kaydet" : "Mağazayı kaydet ve devam et"}
            </button>
            {onCancel && <button type="button" onClick={onCancel} className="merchant-button merchant-button--quiet">Vazgeç</button>}
          </div>
        </fieldset>
      </form>
    </section>
  );
}

function EditorSection({
  merchant,
  relay,
  state,
  publishedRevision,
  disabled,
}: {
  merchant: MerchantView;
  relay: EditorRelay;
  state: RelayState;
  publishedRevision: number | null;
  disabled: boolean;
}) {
  const guidance: Record<string, string> = {
    framed_dashboard: "Siteyi düzenlemek ve değişiklikleri yayımlamak için Sepet panelini doğrudan ayrı bir sekmede açın. Başka bir sayfanın içindeki panelden düzenleme başlatılamaz.",
    popup_blocked: "Tarayıcı yeni pencereyi engelledi. Bu panel için açılır pencerelere izin verin, sonra Siteyi düzenle düğmesine yeniden basın.",
    popup_unavailable: "Editör penceresi açılamadı. Tarayıcı ayarlarınızı kontrol edip yeniden deneyin.",
    popup_closed: "Editör penceresi kapandı veya site güvenlik ilkesi pencere bağlantısını ayırdı. Kaydedilmemiş değişiklikler kaybolabilir. Siteyi düzenle ile yeniden açın.",
    opener_unavailable: "Site ile bu panel arasındaki pencere bağlantısı kurulamadı. İki pencereyi açık tutun. Sitenizin Cross-Origin-Opener-Policy ayarı bu bağlantıya izin vermelidir.",
    connection_timeout: "Editör bağlantısı zaman aşımına uğradı. Sepet kodunun kayıtlı sitenizde yüklendiğini kontrol edin. İki pencereyi açık tutun; sitenizin pencere güvenlik ilkesi bağlantıyı engelliyorsa düzeltip yeniden açın.",
    connection_lost: "Editör sunucuya ulaşamadı. Bağlantınızı kontrol edin ve Siteyi düzenle ile yeniden açın. Önceden kaydedilmiş taslak korunur.",
    expired: "15 dakikalık düzenleme oturumunun süresi doldu. Siteyi düzenle ile yeni bir oturum açın.",
    unauthenticated: "Oturumunuz sona erdi. Yeniden giriş yaptıktan sonra editörü bu panelden açın.",
    editor_forbidden: "Düzenleme yetkisi artık geçerli değil. Doğru mağaza hesabıyla giriş yapıp editörü yeniden açın.",
    stale_site: "Kayıtlı site bilgileri değişti. Güncel mağaza bilgileri için bu paneli yenileyin, sonra editörü yeniden açın.",
    invalid_response: "Sunucudan güvenli bir editör yanıtı alınamadı. Paneli yenileyip tekrar deneyin.",
    request_limit: "Editör bağlantısı çok fazla istek gönderdiği için kapatıldı. Siteyi düzenle ile yeniden açın.",
  };
  const bindingCounts = new Map<string, number>();
  if (state.kind === "publication-requested") {
    for (const binding of state.document.bindings) {
      bindingCounts.set(binding.productId, (bindingCounts.get(binding.productId) ?? 0) + 1);
    }
  }

  return (
    <section className="merchant-panel merchant-editor-panel" aria-labelledby="editor-title">
      <div className="merchant-section-heading">
        <span className="merchant-eyebrow">04 / Ürünleri ve düğmeleri düzenle</span>
        <h2 id="editor-title">Siteyi düzenle.</h2>
        <p>Sitenizde ürünleri tanımlayın, mevcut düğmeleri ürünlere bağlayın veya yeni Sepete ekle düğmeleri yerleştirin. Taslağı kaydetmek ziyaretçilerin gördüğü sürümü değiştirmez.</p>
      </div>
      <p className="merchant-editor-hint">Bu paneli açık tutun. Düzenleme yetkisi yalnızca giriş yaptığınız bu oturuma bağlıdır ve en fazla 15 dakika sürer. Editör bağlantısını kopyalamak düzenleme yetkisini paylaşmaz.</p>
      <div className="merchant-verify-actions">
        <button type="button" className="merchant-button merchant-button--primary"
          disabled={disabled || state.kind === "connecting" || state.kind === "publishing"} onClick={() => relay.open({ merchant })}>
          {state.kind === "connecting" ? "Editör açılıyor…" : state.kind === "connected" || state.kind === "publication-requested" ? "Editörü yeniden aç" : "Siteyi düzenle"}
        </button>
        {(state.kind === "connecting" || state.kind === "connected" || state.kind === "publication-requested" || state.kind === "publishing") &&
          <button type="button" className="merchant-button merchant-button--outline" onClick={() => relay.stop()}>
            Düzenlemeyi bitir
          </button>}
      </div>
      <div className="merchant-editor-status" aria-live="polite">
        {state.kind === "idle" && <p>Editör yeni pencerede açılır. Önce yukarıdaki Sepet kodunu sitenize ekleyin. Paylaşılabilir kurulum önizlemesi özel taslağınızı göstermez.</p>}
        {state.kind === "connecting" && <p>Site penceresi açılıyor ve mağaza sahibinin oturumu doğrulanıyor. Editör görünmezse Sepet kodunu, açılır pencere iznini ve sitenizin pencere güvenlik ayarlarını kontrol edin.</p>}
        {state.kind === "connected" && <p>Editör bağlantısı açık. Taslağı sitenizde kaydedin. Yayınlamak için editörde Publish Changes düğmesine basın ve bu panelde ilgili sürümü ayrıca onaylayın. Yayın sonucunu editör penceresinde görebilirsiniz.</p>}
        {state.kind === "publishing" && <p>Kaydedilmiş sürüm {state.revision} yayınlanıyor…</p>}
        {publishedRevision !== null && <p>Sürüm {publishedRevision} yayınlandı. Ziyaretçiler sonraki sayfa yüklemesinde bu sürümü görür.</p>}
        {state.kind === "error" && <p role="alert" className="merchant-error">{guidance[state.reason] ?? "Editör açılamadı. Oturumunuzu ve site bağlantısını kontrol edip bu panelden yeniden açın."}</p>}
      </div>
      {state.kind === "publication-requested" && (
        <div className="merchant-editor-confirmation" role="region" aria-labelledby="editor-confirm-title">
          <span className="merchant-detail-label">YAYIN ONAYI BEKLİYOR</span>
          <h3 id="editor-confirm-title">Taslak sürüm {state.revision} yayınlansın mı?</h3>
          <p>Bu onay yalnızca aşağıdaki kaydedilmiş sürümü yayınlar. Daha sonra kaydedilen başka bir taslak otomatik olarak yayınlanmaz. Ziyaretçiler yayınlandığında bu ürünleri ve düğme eşlemelerini görür.</p>
          <dl className="merchant-editor-summary">
            <div><dt>Mağaza</dt><dd>{state.document.storeName}</dd></div>
            <div><dt>Para birimi</dt><dd>{state.document.currency}</dd></div>
            <div><dt>Ürün</dt><dd>{state.document.products.length}</dd></div>
            <div><dt>Düğme eşlemesi</dt><dd>{state.document.bindings.length}</dd></div>
          </dl>
          {state.document.products.length > 0 ? (
            <ul className="merchant-editor-products" aria-label="Yayınlanacak ürünler ve düğme sayıları">
              {state.document.products.map((product) => (
                <li key={product.id}>
                  <strong>{product.name}</strong>
                  <span>{new Intl.NumberFormat("tr-TR", { style: "currency", currency: state.document.currency }).format(product.priceMinor / 100)}</span>
                  <small>{bindingCounts.get(product.id) ?? 0} düğme</small>
                </li>
              ))}
            </ul>
          ) : <p>Bu sürümde ürün yok. Önceki ürünler ve düğme eşlemeleri ziyaretçilerden kaldırılır.</p>}
          <p className="merchant-editor-hint">Editör penceresinden gelen istek yayın onayı değildir. Yayın yalnızca aşağıdaki onay düğmesine siz bastığınızda yapılır.</p>
          <div className="merchant-verify-actions">
            <button type="button" className="merchant-button merchant-button--primary" disabled={disabled}
              onClick={(event) => { if (event.isTrusted) relay.confirmPublication(); }}>
              Publish Changes · Sürüm {state.revision} yayınla
            </button>
            <button type="button" className="merchant-button merchant-button--outline"
              onClick={() => relay.cancelPublication()}>Yayını iptal et</button>
          </div>
        </div>
      )}
    </section>
  );
}

function Home({ username }: { username: string }) {
  const [state, setState] = useState<MerchantState>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const [verification, setVerification] = useState<Verification>("idle");
  const [preview, setPreview] = useState<PreviewState>({ kind: "idle" });
  const [publication, setPublication] = useState<PublicationState>({ kind: "idle" });
  const [editorState, setEditorState] = useState<RelayState>({ kind: "idle" });
  const [editorPublishedRevision, setEditorPublishedRevision] = useState<number | null>(null);
  const [editorRelay] = useState(() => createEditorRelay({
    onState: setEditorState,
    onPublished: (revision) => {
      setEditorPublishedRevision(revision);
      setReload((value) => value + 1);
    },
  }));
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const merchant = state.kind === "ready" ? state.data.merchant : null;
  const showForm = state.kind === "ready" && (merchant === null || editing);
  const actionPending = verification === "checking" || preview.kind === "pending" || publication.kind === "pending";
  const actionsDisabled = actionPending || editing || loggingOut;
  const staleRevision = (preview.kind === "error" && preview.reason === "stale") ||
    (publication.kind === "error" && publication.reason === "stale");

  useEffect(() => () => editorRelay.stop(), [editorRelay]);

  useEffect(() => {
    editorRelay.stop();
  }, [editorRelay, merchant?.id, merchant?.siteRevision, merchant?.websiteUrl]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/merchant", { credentials: "same-origin", cache: "no-store", signal: controller.signal });
        const data = await readMerchantResponse(response);
        if (!controller.signal.aborted) setState({ kind: "ready", data });
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error" });
      }
    })();
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (preview.kind !== "ready") return;
    const expiresAt = preview.data.expiresAt;
    const expire = () => {
      if (Date.now() >= expiresAt) setPreview({ kind: "expired" });
    };
    const timer = window.setTimeout(expire, Math.max(0, expiresAt - Date.now()));
    window.addEventListener("focus", expire);
    document.addEventListener("visibilitychange", expire);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", expire);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [preview]);

  function reloadMerchant() {
    if (actionsDisabled) return;
    editorRelay.stop();
    setPreview({ kind: "idle" });
    setPublication({ kind: "idle" });
    setVerification("idle");
    setState({ kind: "loading" });
    setReload((value) => value + 1);
  }

  async function createPreview() {
    if (!merchant || actionsDisabled || staleRevision) return;
    setPreview({ kind: "pending" });
    try {
      const response = await fetch("/api/merchant/preview", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteRevision: merchant.siteRevision }),
      });
      if (!response.ok) {
        setPreview({ kind: "error", reason: response.status === 409 ? "stale" : "failed" });
        return;
      }
      const data: unknown = await response.json();
      if (!isPreviewResponse(data, merchant)) throw new Error("Invalid preview response");
      setPreview({ kind: "ready", data });
    } catch {
      setPreview({ kind: "error", reason: "failed" });
    }
  }

  async function publish() {
    if (!merchant || merchant.status !== "draft" || merchant.verifiedAt === null ||
      actionsDisabled || staleRevision ||
      (publication.kind === "error" && publication.reason === "setup")) return;
    setPublication({ kind: "pending" });
    try {
      const response = await fetch("/api/merchant/publish", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteRevision: merchant.siteRevision }),
      });
      if (!response.ok) {
        setPublication({ kind: "error", reason: await readActionError(response) });
        return;
      }
      const data = await readMerchantResponse(response);
      if (!data.merchant || data.merchant.id !== merchant.id ||
        data.merchant.siteRevision !== merchant.siteRevision || data.merchant.status !== "live" ||
        data.merchant.publishedAt === null) throw new Error("Invalid publication response");
      setState({ kind: "ready", data });
      setPublication({ kind: "idle" });
    } catch {
      setPublication({ kind: "error", reason: "failed" });
    }
  }

  async function logout() {
    if (loggingOut || actionPending) return;
    editorRelay.stop();
    setLoggingOut(true);
    setLogoutError("");
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setLogoutError("Çıkış yapılamadı. Lütfen tekrar deneyin.");
        return;
      }
      window.location.assign("/login");
    } catch {
      setLogoutError("Çıkış yapılamadı. Lütfen tekrar deneyin.");
    } finally {
      setLoggingOut(false);
    }
  }

  async function verify() {
    if (state.kind !== "ready" || !merchant || actionsDisabled || staleRevision) return;
    setVerification("checking");
    try {
      const response = await fetch("/api/merchant/verify", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Verification failed");
      const result: unknown = await response.json();
      if (result === null || typeof result !== "object" || !("verified" in result) ||
        typeof result.verified !== "boolean" || !("merchant" in result) || !isMerchant(result.merchant)) {
        throw new Error("Invalid verification response");
      }
      if (result.merchant.id !== merchant.id || result.merchant.siteRevision !== merchant.siteRevision) {
        setPublication({ kind: "error", reason: "stale" });
        setPreview({ kind: "idle" });
        setVerification("idle");
        return;
      }
      setState({ kind: "ready", data: { ...state.data, merchant: result.merchant } });
      setVerification(result.verified ? "verified" : "missing");
      setPublication({ kind: "idle" });
    } catch {
      setVerification("error");
    }
  }

  async function copy(code: string) {
    setCopyError("");
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError("Kod kopyalanamadı. Metni seçip elle kopyalayın.");
    }
  }

  return (
    <main className="merchant-shell">
      <div className="merchant-layout">
        <header className="merchant-topbar">
          <a href="/" className="merchant-brand" aria-label="Sepet ana sayfa">sepet<span>.</span></a>
          <div className="merchant-account">
            <span>{username}</span>
            <button type="button" onClick={logout} disabled={loggingOut || actionPending} className="merchant-logout">
              {loggingOut ? "Çıkılıyor…" : "Çıkış yap"}
            </button>
          </div>
        </header>
        {logoutError && <p role="alert" className="merchant-error">{logoutError}</p>}
        <div className="merchant-content">
          <aside className="merchant-intro">
            <p className="merchant-overline">SEPET / BAŞLANGIÇ</p>
            <h1>Mağazanı<br /><em>hazırla.</em></h1>
            <p className="merchant-intro-copy">Birkaç küçük adımla siteni Sepet’e bağla. Kurulumun durumunu burada görebilirsin.</p>
            <ol className="merchant-steps" aria-label="Kurulum adımları">
              <li className={showForm || !merchant ? "merchant-step merchant-step--active" : "merchant-step merchant-step--done"}>
                <span className="merchant-step-number">01</span><span>Mağaza bilgileri</span>
              </li>
              <li className={merchant?.verifiedAt != null ? "merchant-step merchant-step--done" :
                !showForm && merchant ? "merchant-step merchant-step--active" : "merchant-step"}>
                <span className="merchant-step-number">02</span><span>Siteye bağla</span>
              </li>
              <li className={merchant?.status === "live" ? "merchant-step merchant-step--done" :
                !showForm && merchant?.verifiedAt != null ? "merchant-step merchant-step--active" : "merchant-step"}>
                <span className="merchant-step-number">03</span><span>Önizle ve yayınla</span>
              </li>
            </ol>
            <span className="merchant-rail-note">Kurulum / 03 adım</span>
          </aside>
          <div className="merchant-workspace">
            {state.kind === "loading" && <section className="merchant-panel merchant-state" role="status">Mağaza bilgileri yükleniyor…</section>}
            {state.kind === "error" && (
              <section className="merchant-panel merchant-state">
                <h2>Mağaza bilgileri alınamadı.</h2>
                <p>Bağlantınızı kontrol edip tekrar deneyin.</p>
                <button type="button" className="merchant-button merchant-button--primary"
                  onClick={reloadMerchant}>Tekrar dene</button>
              </section>
            )}
            {showForm && <MerchantForm key={merchant?.id ?? "new"} merchant={merchant}
              onCancel={merchant ? () => setEditing(false) : undefined}
              onSaved={(data) => {
                editorRelay.stop();
                setState({ kind: "ready", data }); setEditing(false); setVerification("idle");
                setPreview({ kind: "idle" }); setPublication({ kind: "idle" }); setCopied(false); setCopyError("");
              }} />}
            {state.kind === "ready" && merchant && !editing && (
              <section className="merchant-panel" aria-labelledby="integration-title">
                <div className="merchant-section-heading">
                  <span className="merchant-eyebrow">02 / Siteye bağla</span>
                  <div className="merchant-title-row">
                    <h2 id="integration-title">{merchant.name} hazır.</h2>
                    <span className={`merchant-status-badge merchant-status-badge--${merchant.status === "live" ? "verified" : "pending"}`}>
                      {merchant.status === "live" ? "Yayında" : "Taslak"}
                    </span>
                    <StatusBadge verified={merchant.verifiedAt !== null}
                      label={merchant.verifiedAt !== null ? "Bağlantı doğrulandı" : "Doğrulama bekleniyor"} />
                  </div>
                  <p>Sitenize tek satırlık kodu ekleyin, ardından gerçek bağlantıyı test edin.</p>
                </div>
                <div className="merchant-site-row">
                  <div><span className="merchant-detail-label">Mağaza sitesi</span><strong>{merchant.websiteUrl}</strong></div>
                  <div><span className="merchant-detail-label">Para birimi</span><strong>{merchant.currency}</strong></div>
                  <button type="button" className="merchant-text-button" disabled={actionsDisabled}
                    onClick={() => { editorRelay.stop(); setEditing(true); setCopied(false); setCopyError(""); }}>
                    Bilgileri düzenle
                  </button>
                </div>
                <div className="merchant-install">
                  <div className="merchant-install-heading">
                    <span className="merchant-detail-label">YERLEŞTİRME KODU</span>
                    <span>01 / Kopyala</span>
                  </div>
                  <p>Kodu sitenizin HTML dosyasında kapanış <code>&lt;/body&gt;</code> etiketinden hemen önce yerleştirin.</p>
                  {merchant.status === "draft" && <p>Taslakta kod arka planda bağlantı sinyali gönderir; ziyaretçilere Sepet’i göstermez. Kurulum önizlemesi yalnızca mevcut yayın sürümünü gösterir. Özel ürün ve düğme taslağınız Siteyi düzenle ile açılır.</p>}
                  <div className="merchant-code-wrap">
                    <pre><code>{state.data.embedCode}</code></pre>
                    <button type="button" className="merchant-button merchant-button--copy" disabled={!state.data.embedCode}
                      onClick={() => { if (state.data.embedCode) void copy(state.data.embedCode); }}>
                      {copied ? "Kopyalandı" : "Kodu kopyala"}
                    </button>
                  </div>
                  {copyError && <p role="alert" className="merchant-error">{copyError}</p>}
                </div>
                <div className="merchant-verify">
                  <div>
                    <span className="merchant-detail-label">02 / BAĞLANTIYI KONTROL ET</span>
                    <h3>Siteni aç, sonra test et.</h3>
                    <p>Yeni sekmede mağazanı açıp sayfayı yükle. Koddan gelen son sinyali kontrol edeceğiz. Bağlantıyı doğrulamak mağazanı yayına almaz.</p>
                  </div>
                  <div className="merchant-verify-actions">
                    <a className="merchant-button merchant-button--outline" href={merchant.websiteUrl} target="_blank" rel="noopener noreferrer">Siteyi aç ↗</a>
                    <button type="button" className="merchant-button merchant-button--primary" disabled={actionsDisabled || staleRevision}
                      onClick={() => void verify()}>{verification === "checking" ? "Kontrol ediliyor…" : "Bağlantıyı test et"}</button>
                  </div>
                  <div className="merchant-verification-message" aria-live="polite">
                    {verification === "verified" && <p>Bağlantı doğrulandı. Sitenizden yeni bir sinyal aldık.</p>}
                    {verification === "missing" && <p>Henüz yeni bir sinyal gelmedi. Kodu sitenize ekleyip sayfayı açın; ardından tekrar test edin.</p>}
                    {verification === "error" && <p role="alert">Kontrol tamamlanamadı. Biraz sonra tekrar deneyin.</p>}
                    {verification === "checking" && <p>Son site sinyali aranıyor…</p>}
                    {verification === "idle" && merchant.verifiedAt !== null && <p>Son doğrulama: {new Date(merchant.verifiedAt).toLocaleString("tr-TR")}. Güncel bağlantıyı tekrar test edebilirsiniz.</p>}
                    {verification === "idle" && merchant.verifiedAt === null && <p>Yalnızca sitenizden gelen yeni bir sinyal bağlantıyı doğrular.</p>}
                  </div>
                </div>
                <div className="merchant-publication" aria-labelledby="publication-title">
                  <span className="merchant-detail-label">03 / ÖNİZLE VE YAYINLA</span>
                  <h3 id="publication-title">{merchant.status === "live" ? "Mağazan yayında." : "Önce kendin gör, sonra yayınla."}</h3>
                  <p>Özel bağlantı Sepet’i kayıtlı sitende mevcut yayın sürümüyle açar; ürün ve düğme taslağını göstermez. Bağlantı 30 dakika geçerlidir; bağlantıya sahip herkes bu süre içinde önizlemeyi görebilir. Yalnızca güvendiğin kişilerle paylaş. Önizleme oluşturmak veya kurulumu yayına almak özel taslağı yayınlamaz.</p>
                  <div className="merchant-verify-actions">
                    <button type="button" className="merchant-button merchant-button--outline"
                      disabled={actionsDisabled || staleRevision} onClick={() => void createPreview()}>
                      {preview.kind === "pending" ? "Bağlantı oluşturuluyor…" : preview.kind === "ready" || preview.kind === "expired" ? "Yeni önizleme bağlantısı oluştur" : "Önizleme bağlantısı oluştur"}
                    </button>
                    {merchant.status === "draft" && <button type="button" className="merchant-button merchant-button--primary"
                      disabled={actionsDisabled || staleRevision || merchant.verifiedAt === null ||
                        (publication.kind === "error" && publication.reason === "setup")}
                      aria-describedby="publication-hint" onClick={() => void publish()}>
                      {publication.kind === "pending" ? "Yayına alınıyor…" : "Yayına al"}
                    </button>}
                  </div>
                  <div className="merchant-publication-message" aria-live="polite">
                    {preview.kind === "pending" && <p>Özel önizleme bağlantısı hazırlanıyor…</p>}
                    {preview.kind === "ready" && <div className="merchant-preview-link">
                      <a className="merchant-button merchant-button--outline" href={preview.data.previewUrl}
                        target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                        onClick={(event) => {
                          if (Date.now() >= preview.data.expiresAt) {
                            event.preventDefault();
                            setPreview({ kind: "expired" });
                          }
                        }}>Önizlemeyi aç</a>
                      <p>Yeni sekmede açılır. Son geçerlilik <time dateTime={new Date(preview.data.expiresAt).toISOString()}>{new Date(preview.data.expiresAt).toLocaleString("tr-TR")}</time>.</p>
                    </div>}
                    {preview.kind === "expired" && <p>Önizleme bağlantısının süresi doldu. Yukarıdan yeni bir bağlantı oluşturabilirsiniz.</p>}
                    {preview.kind === "error" && preview.reason === "failed" && <p role="alert" className="merchant-error">Önizleme bağlantısı oluşturulamadı. Bağlantınızı kontrol edip tekrar deneyin.</p>}
                    {publication.kind === "pending" && <p>Yayın durumu kaydediliyor…</p>}
                    {publication.kind === "error" && publication.reason === "failed" && <p role="alert" className="merchant-error">Mağaza yayına alınamadı. Tekrar deneyin veya durumu kontrol etmek için mağaza bilgilerini yenileyin.</p>}
                    {publication.kind === "error" && publication.reason === "setup" && <p role="alert" className="merchant-error">Sunucuda doğrulanmış bir kurulum bulunamadı. Mağaza bilgilerini yenileyin, sitenizi açın ve bağlantıyı tekrar test edin.</p>}
                    {staleRevision && <p role="alert" className="merchant-error">Site bilgileri başka bir işlemde değişti. Güncel mağaza bilgilerini yenileyip yeniden deneyin.</p>}
                    {(staleRevision || publication.kind === "error") && <button type="button"
                      className="merchant-text-button" disabled={actionsDisabled} onClick={reloadMerchant}>Mağaza bilgilerini yenile</button>}
                    {merchant.status === "draft" && <p id="publication-hint">
                      {merchant.verifiedAt === null ? "Yayınlamak için önce site bağlantısını doğrulayın." : "Yayına al düğmesine bastığınızda Sepet tüm ziyaretçilere görünür."}
                    </p>}
                    {merchant.status === "live" && <p className="merchant-live-confirmation">Sepet artık ziyaretçilerine görünür.
                      {merchant.publishedAt !== null && <> Yayına alınma <time dateTime={new Date(merchant.publishedAt).toISOString()}>{new Date(merchant.publishedAt).toLocaleString("tr-TR")}</time>.</>}
                      {" "}Daha önce açılmış taslak sayfaları Sepet’i görmek için yeniden yükleyin.</p>}
                  </div>
                </div>
              </section>
            )}
            {state.kind === "ready" && merchant && !editing && (
              <EditorSection merchant={merchant} relay={editorRelay} state={editorState} publishedRevision={editorPublishedRevision}
                disabled={actionsDisabled || staleRevision} />
            )}
          </div>
        </div>
        <footer className="merchant-footer"><span>Sepet</span><span>Mağazanız için sakin bir başlangıç.</span></footer>
      </div>
    </main>
  );
}

function App() {
  const { data: session, isPending, error, refetch } = authClient.useSession();
  const page = window.location.pathname === "/register" ? "register" : "login";
  const isHome = window.location.pathname === "/";

  useEffect(() => {
    if (isPending || error) return;
    if (isHome && !session) window.location.replace("/login");
    if (!isHome && session) window.location.replace("/");
  }, [error, isHome, isPending, session]);

  if (isPending || (isHome && !session && !error) || (!isHome && session)) {
    return (
      <main className="grid min-h-screen place-items-center bg-neutral-950 text-neutral-300" role="status">
        Oturum kontrol ediliyor…
      </main>
    );
  }

  if (error) {
    return (
      <main className="grid min-h-screen place-items-center bg-neutral-950 px-6 text-center text-neutral-100">
        <div className="space-y-4">
          <p role="alert">Oturum kontrol edilemedi. Lütfen tekrar deneyin.</p>
          <button type="button" onClick={() => void refetch()} className="rounded-lg bg-emerald-400 px-5 py-2 font-medium text-neutral-950">
            Tekrar dene
          </button>
        </div>
      </main>
    );
  }

  if (isHome && session) return <Home key={session.session.id} username={session.user.name} />;
  return <AuthForm page={page} refreshSession={refetch} />;
}

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");
createRoot(root).render(<App />);
