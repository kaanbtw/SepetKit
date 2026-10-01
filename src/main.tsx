import { useEffect, useRef, useState } from "react";
import type { FormEvent, PropsWithChildren } from "react";
import { createRoot } from "react-dom/client";
import { authClient } from "./auth-client";
import { StatusBadge } from "./ui/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ThemeControl, ThemeProvider } from "./theme";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { ArrowUpRight01Icon, Copy01Icon, Link02Icon, Loading03Icon, PencilEdit01Icon, Store01Icon, Tick01Icon } from "@hugeicons/core-free-icons";
import type { Currency, MerchantResponse, MerchantView, PreviewResponse } from "./merchant";
import { createEditorRelay, type EditorRelay, type RelayState } from "./editor-relay";
import { summarizeDraft, type DraftSummary } from "./editor-document";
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
type MerchantPanel = "details" | "connection" | "editor" | "settings" | "dashboard";
type PanelSelection = {
  merchantId: string | null;
  siteRevision: number | null;
  workspace: "onboarding" | "management";
  panel: MerchantPanel;
} | null;

function managementReady(merchant: MerchantView | null): boolean {
  return merchant !== null && (merchant.status === "live" || merchant.verifiedAt !== null);
}

function selectedPanel(merchant: MerchantView | null, selection: PanelSelection): MerchantPanel {
  const workspace = managementReady(merchant) ? "management" : "onboarding";
  if (selection?.merchantId === (merchant?.id ?? null) &&
    selection?.siteRevision === (merchant?.siteRevision ?? null) && selection?.workspace === workspace) {
    if (workspace === "management") return selection.panel === "settings" || selection.panel === "editor" ? selection.panel : "dashboard";
    if (selection.panel === "details" || (selection.panel === "connection" && merchant)) return selection.panel;
  }
  return workspace === "management" ? "dashboard" : merchant ? "connection" : "details";
}

const onboardingSteps = [
  { panel: "details", title: "Mağaza bilgileri", icon: Store01Icon },
  { panel: "connection", title: "Siteye bağla", icon: Link02Icon },
] satisfies readonly { panel: MerchantPanel; title: string; icon: IconSvgElement }[];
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
function isDraftSummary(value: unknown): value is DraftSummary {
  return value !== null && typeof value === "object" &&
    "draftRevision" in value && typeof value.draftRevision === "number" &&
    Number.isSafeInteger(value.draftRevision) && value.draftRevision > 0 &&
    "productCount" in value && typeof value.productCount === "number" &&
    Number.isSafeInteger(value.productCount) && value.productCount >= 0 &&
    "bindingCount" in value && typeof value.bindingCount === "number" &&
    Number.isSafeInteger(value.bindingCount) && value.bindingCount >= 0 &&
    "hasSavedMapping" in value && typeof value.hasSavedMapping === "boolean" &&
    value.hasSavedMapping === (value.productCount > 0 && value.bindingCount > 0);
}


function isMerchantResponse(value: unknown): value is MerchantResponse {
  return value !== null && typeof value === "object" &&
    "merchant" in value && (value.merchant === null || isMerchant(value.merchant)) &&
    "embedCode" in value && (value.embedCode === null || typeof value.embedCode === "string") &&
    "draftSummary" in value &&
    (value.merchant === null ? value.embedCode === null && value.draftSummary === null :
      typeof value.embedCode === "string" && isDraftSummary(value.draftSummary));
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

function AuthLayout({ children, labelledBy }: PropsWithChildren<{ labelledBy?: string }>) {
  return (
    <main className="auth-shell">
      <div className="auth-layout">
        <aside className="auth-intro">
          <a href="/login" className="merchant-brand" aria-label="Sepet ana sayfa">sepet<span>.</span></a>
          <div>
            <p className="auth-kicker">MEVCUT SİTEN. KENDİ MAĞAZAN.</p>
            <h2>Siteni değiştirme.<br />Satışa yer aç.</h2>
            <p className="auth-description">Ürünlerini tanımla, sitendeki düğmelere bağla ve ziyaretçilerin için bir sepet ekle. Her şey kendi sitende kalır.</p>
          </div>
          <ThemeControl />
          <p className="auth-note">Sepet / Mağaza yönetimi</p>
        </aside>
        <section className="auth-card" aria-labelledby={labelledBy}>{children}</section>
      </div>
    </main>
  );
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
        return;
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
    <AuthLayout labelledBy="auth-title">
          <header className="merchant-section-heading">
            <p className="auth-kicker">{isRegister ? "SEPET’E BAŞLA" : "MAĞAZANA DÖN"}</p>
            <h1 id="auth-title">{isRegister ? "Hesap oluştur" : "Giriş yap"}</h1>
            <p>{isRegister ? "Mağazanı kurmak için bir kullanıcı adı ve şifre belirle." : "Mağazanı yönetmek için hesabına giriş yap."}</p>
          </header>
          <form onSubmit={submit} className="merchant-form">
            <fieldset disabled={pending}>
              <FieldGroup className="gap-2">
              <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="username">Kullanıcı adı</FieldLabel>
                <Input className="min-h-11" id="username" name="username" autoComplete="username" required
                  value={username} onChange={(event) => setUsername(event.target.value)} />
              </Field>
              <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="password">Şifre</FieldLabel>
                <Input className="min-h-11" id="password" name="password" type="password"
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  minLength={isRegister ? 8 : undefined} aria-describedby={isRegister ? "password-hint" : undefined}
                  required value={password} onChange={(event) => setPassword(event.target.value)} />
                {isRegister && <FieldDescription id="password-hint">En az 8 karakter.</FieldDescription>}
              </Field>
              {error && <p role="alert" className="merchant-error">{error}</p>}
              <Button type="submit" disabled={pending} aria-busy={pending} variant="default" className="merchant-button w-full">
                {pending && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}
                {pending ? "Bekleyin…" : isRegister ? "Kaydol" : "Giriş yap"}
              </Button>
              </FieldGroup>
            </fieldset>
          </form>
          <p className="auth-footer">
            {isRegister ? "Zaten hesabın var mı? " : "Hesabın yok mu? "}
            <a href={isRegister ? "/login" : "/register"}>{isRegister ? "Giriş yap" : "Hesap oluştur"}</a>
          </p>
    </AuthLayout>
  );
}

function MerchantForm({
  merchant,
  disabled,
  onSaved,
  onCancel,
  onPendingChange,
}: {
  merchant: MerchantView | null;
  disabled: boolean;
  onSaved: (data: MerchantResponse) => void;
  onCancel?: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [name, setName] = useState(merchant?.name ?? "");
  const [websiteUrl, setWebsiteUrl] = useState(merchant?.websiteUrl ?? "");
  const [currency, setCurrency] = useState<Currency>(merchant?.currency ?? "TRY");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  let changesOrigin = false;
  if (merchant) {
    try { changesOrigin = new URL(websiteUrl).origin !== new URL(merchant.websiteUrl).origin; } catch {}
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || disabled) return;
    setPending(true);
    onPendingChange(true);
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
      onPendingChange(false);
    }
  }

  return (
    <section className="merchant-panel" aria-labelledby="store-title">
      <div className="merchant-section-heading">
        <span className="merchant-eyebrow">Mağaza bilgileri</span>
        <h2 id="store-title">{merchant ? "Mağazanı düzenle" : "Önce mağazanı tanıyalım."}</h2>
        <p>Sepet’i kullanacağın siteyi ve müşterilerine göstereceğin para birimini belirle.</p>
      </div>
      <form className="merchant-form" onSubmit={save}>
        <fieldset disabled={pending || disabled}>
          <FieldGroup className="gap-2">
          <Field className="merchant-field gap-2" data-disabled={pending}>
            <FieldLabel htmlFor="merchant-name">Mağaza adı</FieldLabel>
            <Input className="min-h-11" id="merchant-name" name="name" autoComplete="organization" required maxLength={100}
              placeholder="Örn. Kuzey Atölye" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field className="merchant-field gap-2" data-disabled={pending}>
            <FieldLabel htmlFor="merchant-website">Web sitesi adresi</FieldLabel>
            <Input className="min-h-11" id="merchant-website" name="websiteUrl" type="url" inputMode="url" autoComplete="url" required
              placeholder="https://magazaniz.com" aria-describedby="merchant-website-hint"
              value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} />
            <FieldDescription id="merchant-website-hint">Kodun çalışacağı sitenin tam adresini yazın.</FieldDescription>
            {changesOrigin && <p role="status">Site adresinin kaynağı değişiyor. Kaydedince bağlantı doğrulaması ve yayın durumu sıfırlanır. Ürünler korunur; düğme eşlemelerini yeni sitede yeniden yapmanız gerekir.</p>}
          </Field>
          <Field className="merchant-field gap-2" data-disabled={pending}>
            <FieldLabel htmlFor="merchant-currency">Para birimi</FieldLabel>
            <NativeSelect className="min-h-11" id="merchant-currency" name="currency" value={currency}
              onChange={(event) => setCurrency(event.target.value === "USD" ? "USD" : event.target.value === "EUR" ? "EUR" : "TRY")}><NativeSelectOption value="TRY">Türk lirası · TRY</NativeSelectOption>
            <NativeSelectOption value="USD">ABD doları · USD</NativeSelectOption>
            <NativeSelectOption value="EUR">Euro · EUR</NativeSelectOption></NativeSelect>
          </Field>
          {error && <p role="alert" className="merchant-error">{error}</p>}
          <div className="merchant-actions">
            <Button type="submit" disabled={pending} aria-busy={pending} variant="default" className="merchant-button">{pending && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}{pending ? "Kaydediliyor…" : merchant ? "Değişiklikleri kaydet" : "Mağazayı kaydet ve devam et"}</Button>
            {onCancel && <Button type="button" onClick={onCancel} variant="ghost" className="merchant-button">Vazgeç</Button>}
          </div>
          </FieldGroup>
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
        <span className="merchant-eyebrow">Ürünler ve düğmeler</span>
        <h2 id="editor-title">Siteyi düzenle.</h2>
        <p>Sitenizde ürünleri tanımlayın, mevcut düğmeleri ürünlere bağlayın veya yeni Sepete ekle düğmeleri yerleştirin. Taslağı kaydetmek ziyaretçilerin gördüğü sürümü değiştirmez.</p>
      </div>
      <p className="merchant-editor-hint">Bu paneli açık tutun. Düzenleme yetkisi yalnızca giriş yaptığınız bu oturuma bağlıdır ve en fazla 15 dakika sürer. Editör bağlantısını kopyalamak düzenleme yetkisini paylaşmaz.</p>
      <div className="merchant-verify-actions">
        <Button type="button" variant="default" className="merchant-button"
          aria-busy={state.kind === "connecting"}
          disabled={disabled || state.kind === "connecting" || state.kind === "publishing"} onClick={() => relay.open({ merchant })}>{state.kind === "connecting" && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}{state.kind === "connecting" ? "Editör açılıyor…" : state.kind === "connected" || state.kind === "publication-requested" ? "Editörü yeniden aç" : "Siteyi düzenle"}</Button>
        {(state.kind === "connecting" || state.kind === "connected" || state.kind === "publication-requested" || state.kind === "publishing") &&
          <Button type="button" variant="outline" className="merchant-button" onClick={() => relay.stop()}>
            Düzenlemeyi bitir
          </Button>}
      </div>
      <div className="merchant-editor-status" aria-live="polite">
        {state.kind === "idle" && <p>Editör yeni pencerede açılır. Sepet kodu sitenizde kurulu olmalıdır. Bağlantı bilgilerini Mağaza ayarları bölümünde bulabilirsiniz. Paylaşılabilir kurulum önizlemesi özel taslağınızı göstermez.</p>}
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
            <Button type="button" variant="default" className="merchant-button" disabled={disabled}
              onClick={(event) => { if (event.isTrusted) relay.confirmPublication(); }}>
              Publish Changes · Sürüm {state.revision} yayınla
            </Button>
            <Button type="button" variant="outline" className="merchant-button"
              onClick={() => relay.cancelPublication()}>Yayını iptal et</Button>
          </div>
        </div>
      )}
    </section>
  );
}

function Home({ username, route }: { username: string; route: "register" | "home" }) {
  const [state, setState] = useState<MerchantState>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const merchantMutations = useRef(0);
  const [refreshError, setRefreshError] = useState(false);
  const [selection, setSelection] = useState<PanelSelection>(null);
  const [formPending, setFormPending] = useState(false);
  const [stepperOrientation, setStepperOrientation] = useState<"horizontal" | "vertical">(() =>
    window.matchMedia("(max-width: 640px)").matches ? "vertical" : "horizontal");
  const [verification, setVerification] = useState<Verification>("idle");
  const [preview, setPreview] = useState<PreviewState>({ kind: "idle" });
  const [publication, setPublication] = useState<PublicationState>({ kind: "idle" });
  const [editorState, setEditorState] = useState<RelayState>({ kind: "idle" });
  const [editorPublishedRevision, setEditorPublishedRevision] = useState<number | null>(null);
  const [editorRelay] = useState(() => createEditorRelay({
    onState: setEditorState,
    onDraft: (draft, sourceMerchant) => {
      setState((current) => {
        if (current.kind !== "ready" || current.data.merchant?.id !== sourceMerchant.id ||
          current.data.merchant.siteRevision !== draft.siteRevision ||
          current.data.merchant.websiteUrl !== sourceMerchant.websiteUrl ||
          (current.data.draftSummary && draft.revision < current.data.draftSummary.draftRevision)) return current;
        return { kind: "ready", data: { ...current.data, draftSummary: summarizeDraft(draft) } };
      });
    },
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
  const live = merchant?.status === "live";
  const draftSummary = state.kind === "ready" ? state.data.draftSummary : null;
  const management = managementReady(merchant);
  const redirecting = state.kind === "ready" && management !== (route === "home");
  const panel = selectedPanel(merchant, selection);
  const actionPending = formPending || verification === "checking" || preview.kind === "pending" || publication.kind === "pending" || editorState.kind === "publishing";
  const actionsDisabled = actionPending || loggingOut;
  const staleRevision = (preview.kind === "error" && preview.reason === "stale") ||
    (publication.kind === "error" && publication.reason === "stale");

  useEffect(() => () => editorRelay.stop(), [editorRelay]);

  useEffect(() => setSelection(null), [management]);

  useEffect(() => {
    if (redirecting) window.location.replace(management ? "/" : "/register");
  }, [management, redirecting]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 640px)");
    const update = () => setStepperOrientation(media.matches ? "vertical" : "horizontal");
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    editorRelay.stop();
  }, [editorRelay, merchant?.id, merchant?.siteRevision, merchant?.websiteUrl]);

  useEffect(() => {
    setPreview({ kind: "idle" });
    setPublication({ kind: "idle" });
    setVerification("idle");
    setCopied(false);
    setCopyError("");
    setEditorPublishedRevision(null);
  }, [merchant?.id, merchant?.siteRevision]);

  useEffect(() => {
    const controller = new AbortController();
    const mutation = merchantMutations.current;
    setRefreshError(false);
    void (async () => {
      try {
        const response = await fetch("/api/merchant", { credentials: "same-origin", cache: "no-store", signal: controller.signal });
        const data = await readMerchantResponse(response);
        if (!controller.signal.aborted && mutation === merchantMutations.current) {
          setState((current) => {
            const summary = current.kind === "ready" &&
              current.data.merchant?.id === data.merchant?.id &&
              current.data.merchant?.siteRevision === data.merchant?.siteRevision
              ? current.data.draftSummary : null;
            return { kind: "ready", data: { ...data,
              draftSummary: summary && data.draftSummary && summary.draftRevision > data.draftSummary.draftRevision
                ? summary : data.draftSummary } };
          });
        }
      } catch {
        if (!controller.signal.aborted) {
          setRefreshError(true);
          setState((current) => current.kind === "ready" ? current : { kind: "error" });
        }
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
    setRefreshError(false);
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
      merchantMutations.current += 1;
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
        typeof result.verified !== "boolean" || !("merchant" in result) || !isMerchant(result.merchant) ||
        !("draftSummary" in result) || !isDraftSummary(result.draftSummary) ||
        (result.verified && result.merchant.verifiedAt === null)) {
        throw new Error("Invalid verification response");
      }
      if (result.merchant.id !== merchant.id || result.merchant.siteRevision !== merchant.siteRevision) {
        setPublication({ kind: "error", reason: "stale" });
        setPreview({ kind: "idle" });
        setVerification("idle");
        return;
      }
      const verifiedMerchant = result.merchant;
      const verifiedSummary = result.draftSummary;
      merchantMutations.current += 1;
      setState((current) => {
        if (current.kind !== "ready" || !current.data.merchant || current.data.merchant.id !== verifiedMerchant.id ||
          current.data.merchant.siteRevision !== verifiedMerchant.siteRevision) return current;
        const summary = current.data.draftSummary;
        return { kind: "ready", data: { ...current.data, merchant: verifiedMerchant,
          draftSummary: summary && summary.draftRevision > verifiedSummary.draftRevision ? summary : verifiedSummary } };
      });
      setVerification(result.verified ? "verified" : "missing");
      setPublication({ kind: "idle" });
      setSelection(null);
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

  function selectPanel(next: MerchantPanel) {
    if (actionsDisabled) return;
    if (!management && ((next === "connection" && !merchant) ||
      next === "editor" || next === "dashboard" || next === "settings")) return;
    setSelection({
      merchantId: merchant?.id ?? null,
      siteRevision: merchant?.siteRevision ?? null,
      workspace: management ? "management" : "onboarding",
      panel: next,
    });
  }

  const detailsPanel = state.kind === "ready" && (
    <MerchantForm key={`${merchant?.id ?? "new"}:${merchant?.siteRevision ?? 0}`} merchant={merchant}
      disabled={actionsDisabled}
      onPendingChange={setFormPending}
      onCancel={merchant ? () => selectPanel(management ? "dashboard" : "connection") : undefined}
      onSaved={(data) => {
        editorRelay.stop();
        merchantMutations.current += 1;
        setState({ kind: "ready", data });
        setVerification("idle");
        setPreview({ kind: "idle" });
        setPublication({ kind: "idle" });
        setCopied(false);
        setCopyError("");
        setSelection(null);
      }} />
  );
  const editorPanel = merchant && (
    <EditorSection merchant={merchant} relay={editorRelay} state={editorState} publishedRevision={editorPublishedRevision}
      disabled={actionsDisabled || staleRevision} />
  );
  const connectionPanel = state.kind === "ready" && merchant && (
              <section className="merchant-panel" aria-labelledby="integration-title">
                <div className="merchant-section-heading">
                  <span className="merchant-eyebrow">Site bağlantısı</span>
                  <div className="merchant-title-row">
                    <h2 id="integration-title">Site bağlantısı</h2>
                    <StatusBadge verified={merchant.status === "live"} label={merchant.status === "live" ? "Yayında" : "Taslak"} />
                    <StatusBadge verified={merchant.verifiedAt !== null}
                      label={merchant.verifiedAt !== null ? "Bağlantı doğrulandı" : "Doğrulama bekleniyor"} />
                  </div>
                  <p>Sitenize tek satırlık kodu ekleyin, ardından gerçek bağlantıyı test edin.</p>
                </div>
                <div className="merchant-site-row">
                  <div><span className="merchant-detail-label">Mağaza sitesi</span><strong>{merchant.websiteUrl}</strong></div>
                  <div><span className="merchant-detail-label">Para birimi</span><strong>{merchant.currency}</strong></div>
                  {!live && <Button type="button" variant="link" disabled={actionsDisabled}
                    onClick={() => {
                      selectPanel(management ? "settings" : "details");
                      if (management) document.getElementById("merchant-name")?.focus();
                    }}>
                    Bilgileri düzenle
                  </Button>}
                </div>
                <div className="merchant-install">
                  <div className="merchant-install-heading">
                    <span className="merchant-detail-label">YERLEŞTİRME KODU</span>
                    <span>01 / Kopyala</span>
                  </div>
                  <p>Kodu sitenizin HTML dosyasında kapanış <code>&lt;/body&gt;</code> etiketinden hemen önce yerleştirin.</p>
                  {merchant.status === "draft" && <p>{management ? "Taslakta kod arka planda bağlantı sinyali gönderir; ziyaretçilere Sepet’i göstermez. Kurulum önizlemesi yalnızca mevcut yayın sürümünü gösterir. Özel ürün ve düğme taslağınız Siteyi düzenle ile açılır." : "Kod arka planda bağlantı sinyali gönderir. Bağlantıyı doğruladıktan sonra dashboard açılır. Ürünlerini oradan yönetebilirsin."}</p>}
                  <div className="merchant-code-wrap">
                    <pre><code>{state.data.embedCode}</code></pre>
                    <Button type="button" variant="outline" className="merchant-button" disabled={!state.data.embedCode}
                      onClick={() => { if (state.data.embedCode) void copy(state.data.embedCode); }}>
                      <HugeiconsIcon icon={copied ? Tick01Icon : Copy01Icon} data-icon="inline-start" strokeWidth={1.75} aria-hidden="true" />
                      {copied ? "Kopyalandı" : "Kodu kopyala"}
                    </Button>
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
                    <Button asChild variant="outline" className="merchant-button">
                      <a href={merchant.websiteUrl} target="_blank" rel="noopener noreferrer">Siteyi aç <HugeiconsIcon icon={ArrowUpRight01Icon} data-icon="inline-end" strokeWidth={1.75} aria-hidden="true" /></a>
                    </Button>
                    <Button type="button" variant="default" className="merchant-button" disabled={actionsDisabled || staleRevision}
                      aria-busy={verification === "checking"}
                      onClick={() => void verify()}>{verification === "checking" && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}{verification === "checking" ? "Kontrol ediliyor…" : "Bağlantıyı test et"}</Button>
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
                {staleRevision && <p role="alert" className="merchant-error">Site bilgileri değişti. Güncel bilgileri yükleyip bağlantıyı yeniden doğrulayın.</p>}
                {staleRevision && <Button onClick={reloadMerchant} disabled={actionsDisabled}>Mağaza bilgilerini yenile</Button>}
              </section>
  );
  const publicationPanel = merchant && (
                <section className="merchant-panel merchant-publication" aria-labelledby="publication-title">
                  <span className="merchant-detail-label">Kurulum önizlemesi</span>
                  <h3 id="publication-title">{merchant.status === "live" ? "Mağazan yayında." : "Kurulumu önizle ve yayına al."}</h3>
                  <p>Özel bağlantı Sepet’i kayıtlı sitende mevcut yayın sürümüyle açar; ürün ve düğme taslağını göstermez. Bağlantı 30 dakika geçerlidir; bağlantıya sahip herkes bu süre içinde önizlemeyi görebilir. Yalnızca güvendiğin kişilerle paylaş. Önizleme oluşturmak veya kurulumu yayına almak özel taslağı yayınlamaz.</p>
                  <div className="merchant-verify-actions">
                    <Button type="button" variant="outline" className="merchant-button"
                      aria-busy={preview.kind === "pending"}
                      disabled={actionsDisabled || staleRevision} onClick={() => void createPreview()}>{preview.kind === "pending" && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}{preview.kind === "pending" ? "Bağlantı oluşturuluyor…" : preview.kind === "ready" || preview.kind === "expired" ? "Yeni önizleme bağlantısı oluştur" : "Önizleme bağlantısı oluştur"}</Button>
                    {merchant.status === "draft" && <Button type="button" variant="default" className="merchant-button"
                      aria-busy={publication.kind === "pending"}
                      disabled={actionsDisabled || staleRevision || merchant.verifiedAt === null ||
                        (publication.kind === "error" && publication.reason === "setup")}
                      aria-describedby="publication-hint" onClick={() => void publish()}>{publication.kind === "pending" && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}{publication.kind === "pending" ? "Yayına alınıyor…" : "Yayına al"}</Button>}
                  </div>
                  <div className="merchant-publication-message" aria-live="polite">
                    {preview.kind === "pending" && <p>Özel önizleme bağlantısı hazırlanıyor…</p>}
                    {preview.kind === "ready" && <div className="merchant-preview-link">
                      <Button asChild variant="outline" className="merchant-button">
                        <a href={preview.data.previewUrl}
                          target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                          onClick={(event) => {
                            if (Date.now() >= preview.data.expiresAt) {
                              event.preventDefault();
                              setPreview({ kind: "expired" });
                            }
                          }}>Önizlemeyi aç</a>
                      </Button>
                      <p>Yeni sekmede açılır. Son geçerlilik <time dateTime={new Date(preview.data.expiresAt).toISOString()}>{new Date(preview.data.expiresAt).toLocaleString("tr-TR")}</time>.</p>
                    </div>}
                    {preview.kind === "expired" && <p>Önizleme bağlantısının süresi doldu. Yukarıdan yeni bir bağlantı oluşturabilirsiniz.</p>}
                    {preview.kind === "error" && preview.reason === "failed" && <p role="alert" className="merchant-error">Önizleme bağlantısı oluşturulamadı. Bağlantınızı kontrol edip tekrar deneyin.</p>}
                    {publication.kind === "pending" && <p>Yayın durumu kaydediliyor…</p>}
                    {publication.kind === "error" && publication.reason === "failed" && <p role="alert" className="merchant-error">Mağaza yayına alınamadı. Tekrar deneyin veya durumu kontrol etmek için mağaza bilgilerini yenileyin.</p>}
                    {publication.kind === "error" && publication.reason === "setup" && <p role="alert" className="merchant-error">Sunucuda doğrulanmış bir kurulum bulunamadı. Mağaza bilgilerini yenileyin, sitenizi açın ve bağlantıyı tekrar test edin.</p>}
                    {staleRevision && <p role="alert" className="merchant-error">Site bilgileri başka bir işlemde değişti. Güncel mağaza bilgilerini yenileyip yeniden deneyin.</p>}
                    {(staleRevision || publication.kind === "error") && <Button type="button"
                      variant="link" disabled={actionsDisabled} onClick={reloadMerchant}>Mağaza bilgilerini yenile</Button>}
                    {merchant.status === "draft" && <p id="publication-hint">
                      {merchant.verifiedAt === null ? "Yayınlamak için önce site bağlantısını doğrulayın." : "Yayına al düğmesine bastığınızda Sepet tüm ziyaretçilere görünür."}
                    </p>}
                    {merchant.status === "live" && <p className="merchant-live-confirmation">Sepet artık ziyaretçilerine görünür.
                      {merchant.publishedAt !== null && <> Yayına alınma <time dateTime={new Date(merchant.publishedAt).toISOString()}>{new Date(merchant.publishedAt).toLocaleString("tr-TR")}</time>.</>}
                      {" "}Daha önce açılmış taslak sayfaları Sepet’i görmek için yeniden yükleyin.</p>}
                  </div>
                </section>
  );
  const missingPanel = <section className="merchant-panel merchant-state">
    <h2>Önce mağaza bilgilerini kaydet.</h2>
    <p>Site bağlantısı ve düzenleyici, kaydettiğin mağaza üzerinden çalışır.</p>
    <Button onClick={() => selectPanel("details")}>Mağaza bilgilerine dön</Button>
  </section>;
  const currentStep = onboardingSteps.findIndex((step) => step.panel === panel) + 1;
  const loadingPanel = <section className="merchant-panel merchant-state" role="status" aria-label="Mağaza bilgileri yükleniyor">
    <Skeleton className="h-4 w-36" />
    <Skeleton className="h-9 w-3/4" />
    <Skeleton className="h-4 w-full" />
    <Skeleton className="h-12 w-full" />
    <Skeleton className="h-12 w-full" />
    <span className="sr-only">Mağaza bilgileri yükleniyor…</span>
  </section>;
  const errorPanel = <section className="merchant-panel merchant-state">
    <h2>Mağaza bilgileri alınamadı.</h2>
    <p>Bağlantınızı kontrol edip tekrar deneyin.</p>
    <Button type="button" variant="default" className="merchant-button" onClick={reloadMerchant}>Tekrar dene</Button>
  </section>;
  const refreshMessage = refreshError && state.kind === "ready" && <p role="alert" className="merchant-error">
    Güncel bilgiler alınamadı. Son kaydedilmiş bilgiler gösteriliyor.
    <Button variant="link" onClick={reloadMerchant} disabled={actionsDisabled}>Tekrar dene</Button>
  </p>;
  const logoutButton = <Button type="button" variant="outline" aria-busy={loggingOut} onClick={logout}
    disabled={loggingOut || actionPending} className="merchant-logout">
    {loggingOut && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}
    {loggingOut ? "Çıkılıyor…" : "Çıkış yap"}
  </Button>;

  if (route === "register" || redirecting) {
    return (
      <AuthLayout labelledBy={state.kind === "ready" && !redirecting ? "setup-title" : undefined}>
        {state.kind === "loading" || redirecting ? loadingPanel : state.kind === "error" ? errorPanel : <>
          {refreshMessage}
          <header className="merchant-onboarding-heading">
            <p className="auth-kicker">SEPET / KURULUM</p>
            <h1 id="setup-title">Mağazanı hazırla.</h1>
            <p>Mağaza bilgilerini kaydet ve siteni bağla. Sonra dashboard’da ürünlerini yönetebilirsin.</p>
          </header>
          <Tabs value={panel} orientation={stepperOrientation} activationMode="manual"
            onValueChange={(value) => { const next = onboardingSteps.find((step) => step.panel === value); if (next) selectPanel(next.panel); }}
            className="merchant-stepper flex-col">
            <TabsList className="merchant-stepper-nav" aria-label="Kurulum adımları">
              {onboardingSteps.map((step, index) => {
                const completed = index === 0 ? merchant !== null : merchant?.verifiedAt != null;
                const current = currentStep === index + 1;
                return <TabsTrigger key={step.panel} value={step.panel} className="merchant-step"
                  disabled={actionsDisabled || (index === 1 && !merchant)} aria-current={current ? "step" : undefined}>
                  <span className="merchant-step-indicator" data-state={current ? "active" : completed ? "completed" : "inactive"}>
                    <HugeiconsIcon icon={completed ? Tick01Icon : step.icon} size={20} strokeWidth={completed ? 2 : 1.75} aria-hidden="true" />
                  </span>
                  <span className="merchant-stepper-details">
                    <span className="merchant-stepper-number">Adım {index + 1}</span>
                    <span className="merchant-step-title">{step.title}</span>
                    <Badge variant="secondary" className={completed ? "bg-success-soft text-success-foreground" : undefined}>
                      {completed ? index === 0 ? "Kaydedildi" : "Doğrulandı" : current ? "Devam ediyor" : "Bekliyor"}
                    </Badge>
                  </span>
                </TabsTrigger>;
              })}
            </TabsList>
            <div className="merchant-stepper-panel">
              <TabsContent className="merchant-step-content" value="details">{detailsPanel}</TabsContent>
              <TabsContent className="merchant-step-content" value="connection">{merchant ? connectionPanel : missingPanel}</TabsContent>
            </div>
            <nav className="merchant-navigation" aria-label="Kurulumda ilerle">
              <Button variant="outline" disabled={actionsDisabled || currentStep === 1}
                onClick={() => { const previous = onboardingSteps[currentStep - 2]; if (previous) selectPanel(previous.panel); }}>Geri</Button>
              {currentStep < onboardingSteps.length && <Button variant="outline" disabled={actionsDisabled || !merchant}
                onClick={() => { const next = onboardingSteps[currentStep]; if (next) selectPanel(next.panel); }}>Devam et</Button>}
            </nav>
          </Tabs>
        </>}
        {logoutError && <p role="alert" className="merchant-error">{logoutError}</p>}
        <div className="auth-footer"><span>{username}</span>{logoutButton}</div>
      </AuthLayout>
    );
  }

  return (
    <main className="merchant-shell">
      <div className="merchant-layout">
        <header className="merchant-topbar">
          <a href="/" className="merchant-brand" aria-label="Sepet ana sayfa">sepet<span>.</span></a>
          <div className="merchant-account">
            <ThemeControl />
            <span>{username}</span>
            {logoutButton}
          </div>
        </header>
        {logoutError && <p role="alert" className="merchant-error">{logoutError}</p>}
        <div className="merchant-content merchant-content--management">
          <div className="merchant-workspace">
            {state.kind === "loading" && loadingPanel}
            {state.kind === "error" && errorPanel}
            {refreshMessage}
            {state.kind === "ready" && management && merchant && (<>
              <header className="merchant-onboarding-heading">
                <p className="merchant-overline">SEPET / MAĞAZA YÖNETİMİ</p>
                <div className="merchant-title-row"><h1>{merchant.name}</h1><StatusBadge verified={live} label={live ? "Yayında" : "Taslak"} /></div>
                <p>{live ? "Ürünlerini ve sitendeki düğmeleri yönet." : "Site bağlantın doğrulandı. Ürünlerini ekleyebilir, düğmeleri eşleştirebilir ve hazır olduğunda yayınlayabilirsin."}</p>
              </header>
              <nav className="merchant-navigation" aria-label="Mağaza yönetimi">
                <Button variant="ghost" className="merchant-navigation-button" aria-pressed={panel === "dashboard"} disabled={actionsDisabled} onClick={() => selectPanel("dashboard")}>Genel bakış</Button>
                <Button variant="ghost" className="merchant-navigation-button" aria-pressed={panel === "editor"} disabled={actionsDisabled} onClick={() => selectPanel("editor")}><HugeiconsIcon icon={PencilEdit01Icon} data-icon="inline-start" strokeWidth={1.75} aria-hidden="true" />Siteyi düzenle</Button>
                <Button variant="ghost" className="merchant-navigation-button" aria-pressed={panel === "settings"} disabled={actionsDisabled} onClick={() => selectPanel("settings")}>Mağaza ayarları</Button>
              </nav>
              {panel === "dashboard" && <section className="merchant-panel" aria-labelledby="dashboard-title">
                <div className="merchant-section-heading">
                  <h2 id="dashboard-title">Mağazana devam et.</h2>
                  <p>Kayıtlı taslağında {draftSummary?.productCount ?? 0} ürün ve {draftSummary?.bindingCount ?? 0} düğme eşlemesi var. Kaydetmek, ziyaretçilere yayınlamak değildir.</p>
                </div>
                <ul className="m-0 list-none divide-y divide-border p-0">
                  <li className="flex flex-wrap items-center justify-between gap-4 py-5">
                    <div><h3>Ürünler ve düğmeler</h3><p>{draftSummary?.hasSavedMapping ? "Ürün ve düğme eşleştirmen kayıtlı." : "Bir ürün ekleyip sitendeki bir düğmeye bağla."}</p></div>
                    <Button variant="outline" disabled={actionsDisabled} onClick={() => selectPanel("editor")}>Ürünleri yönet</Button>
                  </li>
                  <li className="flex flex-wrap items-center justify-between gap-4 py-5">
                    <div><h3>Panel görünümü</h3><p>Bu panel için sistem, açık veya koyu görünümü seç.</p></div>
                    <ThemeControl />
                  </li>
                  <li className="flex flex-wrap items-center justify-between gap-4 py-5">
                    <div><h3>{live ? "Yayınını güncelle" : "Hazır olduğunda yayınla"}</h3><p>Site editöründe Publish Changes ile kayıtlı sürümü seç, ardından bu panelde onayla.</p></div>
                    <Button variant="outline" disabled={actionsDisabled} onClick={() => selectPanel("editor")}>Yayını yönet</Button>
                  </li>
                </ul>
                <Button variant="link" disabled={actionsDisabled} onClick={reloadMerchant}>Kayıtlı bilgileri yenile</Button>
              </section>}
              {panel === "settings" && <div className="merchant-settings">{detailsPanel}{connectionPanel}{publicationPanel}</div>}
              {(panel === "editor" || editorState.kind === "publication-requested" || editorState.kind === "publishing") && editorPanel}
            </>)}
          </div>
        </div>
        <footer className="merchant-footer"><span>Sepet</span><span>Mevcut siten. Kendi mağazan.</span></footer>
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
    if (!isHome && page !== "register" && session) window.location.replace("/");
  }, [error, isHome, isPending, page, session]);

  if (isPending || (isHome && !session && !error) || (!isHome && page !== "register" && session)) {
    const pending = <div className="w-full max-w-sm space-y-5" role="status" aria-label="Oturum kontrol ediliyor">
      <Skeleton className="h-8 w-24" />
      <Skeleton className="h-10 w-3/4" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
      <span className="sr-only">Oturum kontrol ediliyor…</span>
    </div>;
    return isHome ? <main className="session-state">{pending}</main> : <AuthLayout>{pending}</AuthLayout>;
  }

  if (error) {
    const failure = <div className="space-y-4">
      <p role="alert">Oturum kontrol edilemedi. Lütfen tekrar deneyin.</p>
      <Button type="button" onClick={() => void refetch()} variant="default" className="merchant-button">Tekrar dene</Button>
    </div>;
    return isHome ? <main className="session-state">{failure}</main> : <AuthLayout>{failure}</AuthLayout>;
  }

  if (session) return <Home key={session.session.id} username={session.user.name} route={isHome ? "home" : "register"} />;
  return <AuthForm page={page} refreshSession={refetch} />;
}

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");
createRoot(root).render(<ThemeProvider><App /></ThemeProvider>);
