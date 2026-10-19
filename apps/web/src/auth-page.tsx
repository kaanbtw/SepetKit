import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { FormEvent, PropsWithChildren } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HugeiconsIcon } from "@hugeicons/react";
import { Loading03Icon } from "@hugeicons/core-free-icons";
import { useLocalDevelopment } from "./development";
import brandLogo from "./assets/brand-logo.webp";
const PatternWaves = lazy(() => import("./components/PatternWaves/PatternWaves"));
const AuthCodeInput = lazy(() => import("./auth-code-input").then(module => ({ default: module.AuthCodeInput })));

export function AuthLayout({ children, labelledBy }: PropsWithChildren<{ labelledBy?: string }>) {
  return (
    <main className="auth-shell">
      <div className="auth-layout">
        <aside className="auth-intro">
          <div className="auth-pattern" aria-hidden="true">
            <Suspense fallback={null}><PatternWaves preset="silk" color={getComputedStyle(document.documentElement).getPropertyValue("--merchant-accent").trim()} backgroundColor="transparent" fade="edges" interactive={false} opacity={0.35} /></Suspense>
          </div>
          <a href="/login" className="merchant-brand" aria-label="SepetKit ana sayfa"><img className="merchant-logo" src={brandLogo} alt="" width={600} height={200} /></a>
        </aside>
        <section className="auth-card" aria-labelledby={labelledBy}>{children}</section>
      </div>
    </main>
  );
}

type Challenge = { email: string; name: string; resendAt: number; expiresAt: number };
type DemoPhase =
  | { kind: "idle" }
  | { kind: "requesting-code" }
  | { kind: "retrieving-code" }
  | { kind: "verifying" };

function demoStatus(phase: DemoPhase): string {
  switch (phase.kind) {
    case "idle": return "";
    case "requesting-code": return "Doğrulama kodu isteniyor…";
    case "retrieving-code": return "Yerel demo kodu alınıyor…";
    case "verifying": return "Hesaba giriş yapılıyor…";
    default: { const exhaustive: never = phase; return exhaustive; }
  }
}

const storageKey = "sepetkit:auth-challenge:v2";
function restoreChallenge(): Challenge | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (!value || typeof value !== "object" || !("email" in value) || typeof value.email !== "string" || !("name" in value) || typeof value.name !== "string" ||
      !("resendAt" in value) || typeof value.resendAt !== "number" ||
      !("expiresAt" in value) || typeof value.expiresAt !== "number" || value.expiresAt < Date.now()) return null;
    return { email: value.email, name: value.name, resendAt: value.resendAt, expiresAt: value.expiresAt };
  } catch { return null; }
}
function explainError(code: unknown): string {
  switch (code) {
    case "OTP_EXPIRED": return "Kodun süresi doldu. Yeni bir kod isteyin.";
    case "TOO_MANY_ATTEMPTS": return "Üç deneme hakkınız doldu. Yeni bir kod isteyin.";
    case "INVALID_OTP": return "Kod geçersiz. E-postanızdaki son altı haneli kodu kontrol edin.";
    case "NAME_REQUIRED": return "Yeni hesap için adınızı ve soyadınızı girin.";
    case "RATE_LIMITED": return "Çok fazla deneme yapıldı. Bir dakika sonra tekrar deneyin.";
    case "EMAIL_UNAVAILABLE": return "E-posta eklenemedi. Farklı bir adresle işlemi yeniden başlatın.";
    default: return "İşlem tamamlanamadı. Lütfen tekrar deneyin.";
  }
}

type SessionCheck = { kind: "checking" } | { kind: "error"; retry: () => void } | { kind: "ready" };

export function AuthScreen({ page = "login", refreshSession, prefetchWorkspace, sessionCheck }: { page?: "login" | "register"; refreshSession: () => Promise<unknown>; prefetchWorkspace: () => void; sessionCheck: SessionCheck }) {
  const [challenge, setChallenge] = useState<Challenge | null>(restoreChallenge);
  const [email, setEmail] = useState(challenge?.email ?? "");
  const [name, setName] = useState(challenge?.name ?? "");
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [demoPhase, setDemoPhase] = useState<DemoPhase>({ kind: "idle" });
  const operation = useRef<AbortController | null>(null);
  const isRegister = page === "register";
  const runtime = useLocalDevelopment();
  const development = !isRegister && location.pathname === "/login" ? runtime : null;
  const sessionReady = sessionCheck.kind === "ready";
  const remaining = challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0;
  const expired = challenge !== null && challenge.expiresAt <= now;
  const busy = pending;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const cancel = () => operation.current?.abort();
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      operation.current = null;
      setPending(false);
      setDemoPhase({ kind: "idle" });
    };
    window.addEventListener("pagehide", cancel);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("pageshow", restore);
      cancel();
    };
  }, [page]);
  useEffect(() => {
    try {
      if (challenge) sessionStorage.setItem(storageKey, JSON.stringify(challenge));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Storage denial does not prevent authentication. */ }
  }, [challenge]);
  useEffect(() => { if (challenge) prefetchWorkspace(); }, [challenge, prefetchWorkspace]);

  async function runOperation(work: (signal: AbortSignal) => Promise<void>) {
    if (operation.current || !sessionReady) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true); setError("");
    try {
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : explainError(null));
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) { setPending(false); setDemoPhase({ kind: "idle" }); }
    }
  }

  async function requestCode(values: Pick<Challenge, "email" | "name">, signal: AbortSignal): Promise<Challenge> {
    prefetchWorkspace();
    void import("./auth-code-input").catch(() => {});
    const response = await fetch("/api/account/otp/request", {
      method: "POST", credentials: "same-origin", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: values.email }),
    });
    const body: unknown = await response.json();
    signal.throwIfAborted();
    if (!response.ok) throw new Error(explainError(body && typeof body === "object" && "error" in body ? body.error : null));
    const nextChallenge = { email: values.email.trim().toLowerCase(), name: values.name.trim(), resendAt: Date.now() + 60_000, expiresAt: Date.now() + 300_000 };
    setChallenge(nextChallenge); setOtp("");
    return nextChallenge;
  }

  async function verify(values: { challenge: Challenge; name: string; otp: string }, signal: AbortSignal) {
    const response = await fetch("/api/account/otp/verify", {
      method: "POST", credentials: "same-origin", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: values.challenge.email, name: values.name, otp: values.otp }),
    });
    const body: unknown = await response.json();
    signal.throwIfAborted();
    if (!response.ok) throw new Error(explainError(body && typeof body === "object" && "error" in body ? body.error : null));
    try { sessionStorage.removeItem(storageKey); } catch {}
    setChallenge(null);
    await refreshSession();
  }

  function resendCode() {
    if (challenge && challenge.resendAt > Date.now()) return;
    void runOperation(async signal => { await requestCode({ email, name }, signal); });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.current) return;
    if (!challenge) { resendCode(); return; }
    if (challenge.expiresAt <= Date.now()) return;
    const values = { challenge, name, otp };
    void runOperation(signal => verify(values, signal));
  }

  function startDemo() {
    if (!development || operation.current || (challenge && challenge.resendAt > Date.now())) return;
    const demo = development;
    void runOperation(async signal => {
      setChallenge(null); setEmail(demo.demoEmail); setName(""); setOtp("");
      setDemoPhase({ kind: "requesting-code" });
      const nextChallenge = await requestCode({ email: demo.demoEmail, name: "" }, signal);
      setDemoPhase({ kind: "retrieving-code" });
      const response = await fetch("/api/dev/demo-code", {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
        headers: { "Content-Type": "application/json", "X-Development-Capability": demo.capability },
        body: "{}",
      });
      if (!response.ok || response.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") {
        throw new Error("Yerel demo kodu alınamadı. Yerel sunucuyu kontrol edin.");
      }
      const body: unknown = await response.json();
      signal.throwIfAborted();
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 ||
        !("otp" in body) || typeof body.otp !== "string" || body.otp.length !== 6 || !/^[0-9]{6}$/.test(body.otp)) {
        throw new Error("Yerel demo kodu doğrulanamadı.");
      }
      const demoOtp = body.otp;
      setOtp(demoOtp);
      setDemoPhase({ kind: "verifying" });
      await verify({ challenge: nextChallenge, name: "", otp: demoOtp }, signal);
    });
  }

  return (
    <AuthLayout labelledBy="auth-title">
      <div key={challenge ? "code" : "email"} className={challenge ? "auth-step auth-step-code" : "auth-step"}>
      <header className={isRegister ? "merchant-section-heading auth-register-heading" : "merchant-section-heading"}>
        {isRegister && <img className="auth-basket" src="/basket.png" alt="" width={96} height={96} />}
        <h1 id="auth-title">{challenge ? "Doğrulama kodu" : isRegister ? "SepetKit’e Hoş Geldin" : "Giriş yap"}</h1>
        <p>{challenge ? challenge.email : isRegister ? "Başlamak için bilgilerini gir." : "Mağazanı yönetmek için hesabına giriş yap."}</p>
      </header>
      {sessionCheck.kind === "checking" && <p role="status">Oturum kontrol ediliyor…</p>}
      {sessionCheck.kind === "error" && <div><p role="alert" className="merchant-error">Oturum kontrol edilemedi. Lütfen tekrar deneyin.</p><Button type="button" variant="outline" onClick={sessionCheck.retry}>Tekrar dene</Button></div>}
      <form onSubmit={submit} className="merchant-form">
        <fieldset disabled={busy}>
          <FieldGroup className="gap-2">
            {!challenge && <>
              <Field className="merchant-field gap-2" data-disabled={busy}>
                <FieldLabel htmlFor="email">E-posta</FieldLabel>
                <Input className="min-h-11" id="email" name="email" type="email" autoComplete="email" required maxLength={254} readOnly={pending} value={email} onChange={(event) => setEmail(event.target.value)} />
              </Field>
              {isRegister && <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="name">Ad soyad</FieldLabel>
                <Input className="min-h-11" id="name" name="name" autoComplete="name" required={isRegister} minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
              </Field>}
            </>}
            {challenge && <>
              <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="otp" className="sr-only">Doğrulama kodu</FieldLabel>
                <Suspense fallback={<p role="status">Kod alanı yükleniyor…</p>}><AuthCodeInput pending={pending} value={otp} onChange={setOtp} /></Suspense>
                <FieldDescription id="otp-hint">{expired ? "Kodun süresi doldu. Yeni bir kod isteyin." : "E-postandaki 6 haneli kodu gir."}</FieldDescription>
              </Field>
              {isRegister && <Field className="merchant-field gap-2"><FieldLabel htmlFor="verified-name">Ad soyad</FieldLabel><Input id="verified-name" className="min-h-11" autoComplete="name" required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></Field>}
            </>}
            {error && <p role="alert" className="merchant-error">{error}</p>}
            <Button type="submit" disabled={!sessionReady || busy || expired || (challenge !== null && otp.length !== 6)} isPending={busy} variant="default" className="merchant-button w-full">
              {busy && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}
              {busy ? "Bekleyin…" : challenge ? "Kodu doğrula" : isRegister ? "Kod gönder" : "Giriş Yap"}
            </Button>
            {challenge && <div className="auth-code-actions">
              <Button type="button" variant="link" disabled={!sessionReady || pending || remaining > 0} onClick={resendCode} className="auth-code-action">{remaining > 0 ? `Yeniden gönder (${remaining} sn)` : "Yeni kod gönder"}</Button>
              <Button type="button" variant="link" disabled={pending} onClick={() => { if (operation.current) return; setChallenge(null); setOtp(""); setError(""); }} className="auth-code-action">E-postayı değiştir</Button>
            </div>}
          </FieldGroup>
        </fieldset>
      </form>
      {!challenge && <p className="auth-footer">{isRegister ? "Zaten hesabın var mı? " : "Hesabın yok mu? "}<a href={isRegister ? "/login" : "/register"}>{isRegister ? "Giriş yap" : "Hesap oluştur"}</a></p>}
      </div>
      {development && <aside className="auth-demo-card" aria-label="Yerel demo">
        <span className="auth-demo-label">Yerel demo</span>
        <span className="auth-demo-email">{development.demoEmail}</span>
        <p>Gerçek e-posta gönderilmez, ödeme alınmaz.</p>
        <Button type="button" variant="outline" className="auth-demo-button" disabled={!sessionReady || pending || remaining > 0} aria-busy={demoPhase.kind !== "idle"} onClick={startDemo}>Demoyu dene</Button>
        <p className="auth-demo-status" role="status" aria-live="polite">{demoStatus(demoPhase)}</p>
      </aside>}
    </AuthLayout>
  );
}
