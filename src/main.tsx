import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { authClient } from "./auth-client";
import { StatusBadge } from "./ui/StatusBadge";
import "./style.css";

type AuthPage = "login" | "register";
type Currency = "TRY" | "USD" | "EUR";
type MerchantView = {
  id: string;
  name: string;
  websiteUrl: string;
  currency: Currency;
  lastSeenAt: number | null;
  verifiedAt: number | null;
};
type MerchantResponse = { merchant: MerchantView | null; embedCode: string | null };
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
    "verifiedAt" in value && (value.verifiedAt === null || typeof value.verifiedAt === "number");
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

function Home({ username }: { username: string }) {
  const [state, setState] = useState<MerchantState>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const [verification, setVerification] = useState<Verification>("idle");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/merchant", { credentials: "same-origin", signal: controller.signal });
        const data = await readMerchantResponse(response);
        if (!controller.signal.aborted) setState({ kind: "ready", data });
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error" });
      }
    })();
    return () => controller.abort();
  }, [reload]);

  async function logout() {
    if (loggingOut) return;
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
    if (state.kind !== "ready" || !state.data.merchant || verification === "checking") return;
    setVerification("checking");
    try {
      const response = await fetch("/api/merchant/verify", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Verification failed");
      const result: unknown = await response.json();
      if (result === null || typeof result !== "object" || !("verified" in result) ||
        typeof result.verified !== "boolean" || !("merchant" in result) || !isMerchant(result.merchant)) {
        throw new Error("Invalid verification response");
      }
      setState({ kind: "ready", data: { ...state.data, merchant: result.merchant } });
      setVerification(result.verified ? "verified" : "missing");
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

  const merchant = state.kind === "ready" ? state.data.merchant : null;
  const showForm = state.kind === "ready" && (merchant === null || editing);

  return (
    <main className="merchant-shell">
      <div className="merchant-layout">
        <header className="merchant-topbar">
          <a href="/" className="merchant-brand" aria-label="Sepet ana sayfa">sepet<span>.</span></a>
          <div className="merchant-account">
            <span>{username}</span>
            <button type="button" onClick={logout} disabled={loggingOut} className="merchant-logout">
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
              <li className={!showForm && merchant ? "merchant-step merchant-step--active" : "merchant-step"}>
                <span className="merchant-step-number">02</span><span>Siteye bağla</span>
              </li>
            </ol>
            <span className="merchant-rail-note">Kurulum / 02 adım</span>
          </aside>
          <div className="merchant-workspace">
            {state.kind === "loading" && <section className="merchant-panel merchant-state" role="status">Mağaza bilgileri yükleniyor…</section>}
            {state.kind === "error" && (
              <section className="merchant-panel merchant-state">
                <h2>Mağaza bilgileri alınamadı.</h2>
                <p>Bağlantınızı kontrol edip tekrar deneyin.</p>
                <button type="button" className="merchant-button merchant-button--primary"
                  onClick={() => { setState({ kind: "loading" }); setReload((value) => value + 1); }}>Tekrar dene</button>
              </section>
            )}
            {showForm && <MerchantForm key={merchant?.id ?? "new"} merchant={merchant}
              onCancel={merchant ? () => setEditing(false) : undefined}
              onSaved={(data) => { setState({ kind: "ready", data }); setEditing(false); setVerification("idle"); setCopied(false); setCopyError(""); }} />}
            {state.kind === "ready" && merchant && !editing && (
              <section className="merchant-panel" aria-labelledby="integration-title">
                <div className="merchant-section-heading">
                  <span className="merchant-eyebrow">02 / Siteye bağla</span>
                  <div className="merchant-title-row">
                    <h2 id="integration-title">{merchant.name} hazır.</h2>
                    <StatusBadge verified={verification === "verified"}
                      label={verification === "verified" ? "Bağlantı doğrulandı" : "Doğrulama bekleniyor"} />
                  </div>
                  <p>Sitenize tek satırlık kodu ekleyin, ardından gerçek bağlantıyı test edin.</p>
                </div>
                <div className="merchant-site-row">
                  <div><span className="merchant-detail-label">Mağaza sitesi</span><strong>{merchant.websiteUrl}</strong></div>
                  <div><span className="merchant-detail-label">Para birimi</span><strong>{merchant.currency}</strong></div>
                  <button type="button" className="merchant-text-button" disabled={verification === "checking"}
                    onClick={() => { setEditing(true); setCopied(false); setCopyError(""); }}>
                    Bilgileri düzenle
                  </button>
                </div>
                <div className="merchant-install">
                  <div className="merchant-install-heading">
                    <span className="merchant-detail-label">YERLEŞTİRME KODU</span>
                    <span>01 / Kopyala</span>
                  </div>
                  <p>Kodu sitenizin HTML dosyasında kapanış <code>&lt;/body&gt;</code> etiketinden hemen önce yerleştirin.</p>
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
                    <p>Yeni sekmede mağazanı açıp sayfayı yükle. Koddan gelen son sinyali kontrol edeceğiz.</p>
                  </div>
                  <div className="merchant-verify-actions">
                    <a className="merchant-button merchant-button--outline" href={merchant.websiteUrl} target="_blank" rel="noopener noreferrer">Siteyi aç ↗</a>
                    <button type="button" className="merchant-button merchant-button--primary" disabled={verification === "checking"}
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
              </section>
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

  if (isHome && session) return <Home username={session.user.name} />;
  return <AuthForm page={page} refreshSession={refetch} />;
}

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");
createRoot(root).render(<App />);
