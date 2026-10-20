import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { FormEvent, PropsWithChildren } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HugeiconsIcon } from "@hugeicons/react";
import { Loading03Icon, Mail01Icon } from "@hugeicons/core-free-icons";
import { useLocalDevelopment } from "./development";
import brandLogo from "./assets/brand-logo.webp";
const PatternWaves = lazy(() => import("./components/PatternWaves/PatternWaves"));
const AuthCodeInput = lazy(() => import("./auth-code-input").then(module => ({ default: module.AuthCodeInput })));

export function AuthLayout({ children, labelledBy, demoSpace = false }: PropsWithChildren<{ labelledBy?: string; demoSpace?: boolean }>) {
  const reduced = useReducedMotion();
  return (
    <main className={demoSpace ? "auth-shell auth-shell-demo" : "auth-shell"}>
      <div className="auth-layout">
        <aside className="auth-intro">
          <div className="auth-pattern" aria-hidden="true">
            <Suspense fallback={null}><PatternWaves preset="silk" color={getComputedStyle(document.documentElement).getPropertyValue("--merchant-accent").trim()} backgroundColor="transparent" fade="edges" interactive={false} opacity={0.35} /></Suspense>
          </div>
          <a href="/login" className="merchant-brand" aria-label="SepetKit ana sayfa"><img className="merchant-logo" src={brandLogo} alt="" width={600} height={200} /></a>
        </aside>
        <motion.section layout={reduced ? false : "position"} transition={{ layout: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } }} className="auth-card" aria-labelledby={labelledBy}>{children}</motion.section>
      </div>
    </main>
  );
}

type Challenge = { email: string; resendAt: number; expiresAt: number };
type DemoPhase =
  | { kind: "idle" }
  | { kind: "typing-email" }
  | { kind: "requesting-code" }
  | { kind: "retrieving-code" }
  | { kind: "verifying" };

function demoStatus(phase: DemoPhase): string {
  switch (phase.kind) {
    case "idle": return "";
    case "typing-email": return "Demo e-postası yazılıyor…";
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
    if (!value || typeof value !== "object" || !("email" in value) || typeof value.email !== "string" ||
      !("resendAt" in value) || typeof value.resendAt !== "number" ||
      !("expiresAt" in value) || typeof value.expiresAt !== "number" || value.expiresAt < Date.now()) return null;
    return { email: value.email, resendAt: value.resendAt, expiresAt: value.expiresAt };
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

export function AuthScreen({ refreshSession, prefetchWorkspace, sessionCheck }: { refreshSession: () => Promise<unknown>; prefetchWorkspace: () => void; sessionCheck: SessionCheck }) {
  const [challenge, setChallenge] = useState<Challenge | null>(restoreChallenge);
  const [email, setEmail] = useState(challenge?.email ?? "");
  const [name, setName] = useState("");
  const [verification, setVerification] = useState<{ kind: "code" } | { kind: "name"; otp: string }>({ kind: "code" });
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [demoPhase, setDemoPhase] = useState<DemoPhase>({ kind: "idle" });
  const operation = useRef<AbortController | null>(null);
  const reduced = useReducedMotion();
  const switched = useRef(false);
  const runtime = useLocalDevelopment();
  const development = runtime;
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
  }, []);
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

  async function requestCode(values: Pick<Challenge, "email">, signal: AbortSignal): Promise<Challenge> {
    prefetchWorkspace();
    void import("./auth-code-input").catch(() => {});
    const response = await fetch("/api/account/otp/request", {
      method: "POST", credentials: "same-origin", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: values.email }),
    });
    const body: unknown = await response.json();
    signal.throwIfAborted();
    if (!response.ok) throw new Error(explainError(body && typeof body === "object" && "error" in body ? body.error : null));
    const nextChallenge = { email: values.email.trim().toLowerCase(), resendAt: Date.now() + 60_000, expiresAt: Date.now() + 300_000 };
    return nextChallenge;
  }

  async function verify(values: { challenge: Challenge; name: string; otp: string }, signal: AbortSignal) {
    const response = await fetch("/api/account/otp/verify", {
      method: "POST", credentials: "same-origin", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: values.challenge.email, name: values.name, otp: values.otp }),
    });
    const body: unknown = await response.json();
    signal.throwIfAborted();
    if (!response.ok && body && typeof body === "object" && "error" in body && body.error === "NAME_REQUIRED") {
      if (verification.kind === "name") throw new Error(explainError("NAME_REQUIRED"));
      setVerification({ kind: "name", otp: values.otp });
      switched.current = true;
      return;
    }
    if (!response.ok) throw new Error(explainError(body && typeof body === "object" && "error" in body ? body.error : null));
    try { sessionStorage.removeItem(storageKey); } catch {}
    setChallenge(null);
    await refreshSession();
  }

  function resendCode() {
    if (challenge && challenge.resendAt > Date.now()) return;
    void runOperation(async signal => {
      const nextChallenge = await requestCode({ email }, signal);
      setChallenge(nextChallenge); setOtp(""); setVerification({ kind: "code" }); setName("");
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.current) return;
    if (!challenge) { resendCode(); return; }
    if (challenge.expiresAt <= Date.now()) return;
    const values = { challenge, name: verification.kind === "name" ? name : "", otp: verification.kind === "name" ? verification.otp : otp };
    void runOperation(signal => verify(values, signal));
  }

  function startDemo() {
    if (!development || operation.current || (challenge && challenge.resendAt > Date.now())) return;
    const demo = development;
    void runOperation(async signal => {
      setChallenge(null); setEmail(""); setName(""); setOtp(""); setVerification({ kind: "code" });
      setDemoPhase({ kind: "typing-email" });
      if (reduced) setEmail(demo.demoEmail);
      else {
        for (let length = 1; length <= demo.demoEmail.length; length++) {
          await new Promise<void>((resolve, reject) => {
            signal.throwIfAborted();
            const abort = () => { window.clearTimeout(timer); reject(signal.reason); };
            const timer = window.setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 30 + (length % 3) * 12);
            signal.addEventListener("abort", abort, { once: true });
          });
          signal.throwIfAborted();
          setEmail(demo.demoEmail.slice(0, length));
        }
      }
      const loadingStarted = performance.now();
      setDemoPhase({ kind: "requesting-code" });
      const nextChallenge = await requestCode({ email: demo.demoEmail }, signal);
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
      setDemoPhase({ kind: "verifying" });
      await new Promise<void>((resolve, reject) => {
        signal.throwIfAborted();
        const abort = () => { window.clearTimeout(timer); reject(signal.reason); };
        const timer = window.setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, Math.max(0, 1000 - (performance.now() - loadingStarted)));
        signal.addEventListener("abort", abort, { once: true });
      });
      await verify({ challenge: nextChallenge, name: "", otp: demoOtp }, signal);
    });
  }

  return (
    <AuthLayout labelledBy="auth-title" demoSpace={runtime !== null && !challenge}>
      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={challenge ? verification.kind : "email"} className={challenge && verification.kind === "code" ? "auth-step auth-code-step" : "auth-step"}
        initial="enter" animate="visible" exit="exit"
        variants={{ enter: { opacity: reduced ? 1 : 0, y: reduced ? 0 : 8 }, visible: { opacity: 1, y: 0 }, exit: { opacity: reduced ? 1 : 0, y: reduced ? 0 : -6 } }}
        transition={{ duration: reduced ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
        onAnimationComplete={phase => { if (phase === "visible" && switched.current) { document.getElementById("auth-title")?.focus({ preventScroll: true }); switched.current = false; } }}>
      {challenge && verification.kind === "code" && <motion.div className="auth-code-emblem" aria-hidden="true"
        initial={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : 160, scale: reduced ? 1 : 0.9 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ opacity: { duration: reduced ? 0 : 0.4 }, scale: { duration: reduced ? 0 : 0.5 }, y: { delay: reduced ? 0 : 0.45, duration: reduced ? 0 : 0.85, ease: [0.22, 1, 0.36, 1] } }}>
        <HugeiconsIcon icon={Mail01Icon} size={36} strokeWidth={1.5} />
      </motion.div>}
      <motion.div className="auth-step-content"
        initial={{ opacity: reduced || !challenge || verification.kind !== "code" ? 1 : 0, y: reduced || !challenge || verification.kind !== "code" ? 0 : 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: reduced || !challenge || verification.kind !== "code" ? 0 : 0.65, duration: reduced ? 0 : 0.7, ease: [0.22, 1, 0.36, 1] }}
        onAnimationComplete={() => { if (challenge && verification.kind === "code") document.getElementById("otp")?.focus({ preventScroll: true }); }}>
      <header className={challenge ? "merchant-section-heading" : "merchant-section-heading auth-welcome-heading"}>
        {!challenge && <img className="auth-welcome-logo" src="/basket.png" alt="" width={96} height={96} />}
        <h1 id="auth-title" tabIndex={-1}>{challenge ? verification.kind === "name" ? "Seni nasıl tanıyalım?" : "Doğrulama kodu" : "SepetKit’e Hoş Geldin"}</h1>
        <p>{challenge ? verification.kind === "name" ? "E-postan doğrulandı. Hesabını tamamlamak için adını ve soyadını gir." : challenge.email : "Başlamak için e-posta adresini gir."}</p>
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
            </>}
            {challenge && verification.kind === "code" && <>
              <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="otp" className="sr-only">Doğrulama kodu</FieldLabel>
                <Suspense fallback={<p role="status">Kod alanı yükleniyor…</p>}><AuthCodeInput pending={pending} value={otp} onChange={setOtp} /></Suspense>
                <FieldDescription id="otp-hint">{expired ? "Kodun süresi doldu. Yeni bir kod isteyin." : "E-postandaki 6 haneli kodu gir."}</FieldDescription>
              </Field>
            </>}
            {challenge && verification.kind === "name" && <Field className="merchant-field gap-2" data-disabled={pending}>
              <FieldLabel htmlFor="verified-name">Ad soyad</FieldLabel>
              <Input id="verified-name" name="name" className="min-h-11" autoComplete="name" required minLength={2} maxLength={80} value={name} onChange={event => setName(event.target.value)} />
              {expired && <FieldDescription>Kodun süresi doldu. Yeni bir kod isteyip tekrar doğrula.</FieldDescription>}
            </Field>}
            {error && <p role="alert" className="merchant-error">{error}</p>}
            <Button type="submit" disabled={!sessionReady || busy || expired || (challenge !== null && verification.kind === "code" && otp.length !== 6)} isPending={busy} variant="default" className="merchant-button w-full">
              {busy && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}
              {busy ? <span className="sr-only">Bekleyin…</span> : challenge ? verification.kind === "name" ? "Hesabı oluştur" : "Kodu doğrula" : "Devam Et"}
            </Button>
            {challenge && (verification.kind === "code" || expired) && <div className="auth-code-actions">
              <Button type="button" variant="link" disabled={!sessionReady || pending || remaining > 0} onClick={resendCode} className="auth-code-action">{remaining > 0 ? `Yeniden gönder (${remaining} sn)` : "Yeni kod gönder"}</Button>
              <Button type="button" variant="link" disabled={pending} onClick={() => { if (operation.current) return; setChallenge(null); setOtp(""); setName(""); setVerification({ kind: "code" }); setError(""); }} className="auth-code-action">E-postayı değiştir</Button>
            </div>}
          </FieldGroup>
        </fieldset>
      </form>
      </motion.div>
      </motion.div>
      </AnimatePresence>
      {development && !challenge && <aside className="auth-demo-card" aria-label="Yerel demo">
        <span className="auth-demo-label">Yerel demo</span>
        <span className="auth-demo-email">{development.demoEmail}</span>
        <p>Gerçek e-posta gönderilmez, ödeme alınmaz.</p>
        <Button type="button" variant="outline" className="auth-demo-button" disabled={!sessionReady || pending || remaining > 0} aria-busy={demoPhase.kind !== "idle"} onClick={startDemo}>Demoyu dene</Button>
        <p className="auth-demo-status" role="status" aria-live="polite">{demoStatus(demoPhase)}</p>
      </aside>}
    </AuthLayout>
  );
}
