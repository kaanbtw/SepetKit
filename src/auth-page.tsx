import { useEffect, useState } from "react";
import type { FormEvent, PropsWithChildren } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HugeiconsIcon } from "@hugeicons/react";
import { Loading03Icon } from "@hugeicons/core-free-icons";
import PatternWaves from "./components/PatternWaves/PatternWaves";

export function AuthLayout({ children, labelledBy }: PropsWithChildren<{ labelledBy?: string }>) {
  return (
    <main className="auth-shell">
      <div className="auth-layout">
        <aside className="auth-intro">
          <div className="auth-pattern" aria-hidden="true">
            <PatternWaves preset="silk" color={getComputedStyle(document.documentElement).getPropertyValue("--merchant-accent").trim()} backgroundColor="transparent" fade="edges" interactive={false} opacity={0.35} />
          </div>
          <a href="/login" className="merchant-brand" aria-label="SepetKit ana sayfa">SepetKit<span>.</span></a>
        </aside>
        <section className="auth-card" aria-labelledby={labelledBy}>{children}</section>
      </div>
    </main>
  );
}

type Challenge = { email: string; name: string; proof: string | null; resendAt: number; expiresAt: number };
const storageKey = "sepetkit:auth-challenge:v1";
function restoreChallenge(): Challenge | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (!value || typeof value !== "object" || !("email" in value) || typeof value.email !== "string" || !("name" in value) || typeof value.name !== "string" ||
      !("proof" in value) || (value.proof !== null && typeof value.proof !== "string") || !("resendAt" in value) || typeof value.resendAt !== "number" ||
      !("expiresAt" in value) || typeof value.expiresAt !== "number" || value.expiresAt < Date.now()) return null;
    return { email: value.email, name: value.name, proof: value.proof, resendAt: value.resendAt, expiresAt: value.expiresAt };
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

export function AuthScreen({ page = "login", refreshSession }: { page?: "login" | "register"; refreshSession: () => Promise<unknown> }) {
  const [challenge, setChallenge] = useState<Challenge | null>(restoreChallenge);
  const [email, setEmail] = useState(challenge?.email ?? "");
  const [name, setName] = useState(challenge?.name ?? "");
  const [otp, setOtp] = useState("");
  const [legacy, setLegacy] = useState(challenge?.proof !== null && challenge?.proof !== undefined);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const isRegister = page === "register";
  const remaining = challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0;
  const expired = challenge !== null && challenge.expiresAt <= now;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    try {
      if (challenge) sessionStorage.setItem(storageKey, JSON.stringify(challenge));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Storage denial does not prevent authentication. */ }
  }, [challenge]);

  async function requestCode() {
    if (pending || remaining > 0) return;
    if (legacy && (!username || !password)) { setChallenge(null); setError("Eski hesabınızın kullanıcı adı ve şifresini yeniden girin."); return; }
    setPending(true); setError("");
    try {
      const response = await fetch(legacy ? "/api/account/legacy/request" : "/api/account/otp/request", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(legacy ? { username, password, email, name } : { email }),
      });
      const body: unknown = await response.json();
      if (!response.ok) { setError(explainError(body && typeof body === "object" && "error" in body ? body.error : null)); return; }
      const proof = body && typeof body === "object" && "proof" in body && typeof body.proof === "string" ? body.proof : null;
      setChallenge({ email: email.trim().toLowerCase(), name: name.trim(), proof, resendAt: Date.now() + 60_000, expiresAt: Date.now() + 300_000 });
      setOtp("");
      setPassword("");
    } catch { setError(explainError(null)); } finally { setPending(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) { await requestCode(); return; }
    if (pending || expired) return;
    setPending(true); setError("");
    try {
      const response = await fetch(challenge.proof ? "/api/account/legacy/verify" : "/api/account/otp/verify", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(challenge.proof ? { proof: challenge.proof, otp } : { email: challenge.email, name, otp }),
      });
      const body: unknown = await response.json();
      if (!response.ok) { setError(explainError(body && typeof body === "object" && "error" in body ? body.error : null)); return; }
      try { sessionStorage.removeItem(storageKey); } catch {}
      setChallenge(null);
      await refreshSession();
      window.location.assign("/");
    } catch { setError(explainError(null)); } finally { setPending(false); }
  }

  return (
    <AuthLayout labelledBy="auth-title">
      <header className={isRegister ? "merchant-section-heading auth-register-heading" : "merchant-section-heading"}>
        {isRegister ? <img className="auth-basket" src="/basket.png" alt="" width={96} height={96} /> : <p className="auth-kicker">MAĞAZANA DÖN</p>}
        <h1 id="auth-title">{isRegister ? "SepetKit’e Hoş Geldin" : "Giriş yap"}</h1>
        <p>{challenge ? `${challenge.email} adresine kod gönderilebildiyse gelen kutunuzda bulabilirsiniz.` : legacy ? "Eski hesabınızı doğrulanmış bir e-posta adresine taşıyın. Şifre yalnızca sahiplik doğrulaması içindir." : isRegister ? "Başlamak için bilgilerini gir." : "Mağazanı yönetmek için hesabına giriş yap."}</p>
      </header>
      <form onSubmit={submit} className="merchant-form">
        <fieldset disabled={pending}>
          <FieldGroup className="gap-2">
            {!challenge && <>
              <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="email">E-posta</FieldLabel>
                <Input className="min-h-11" id="email" name="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
              </Field>
              <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="name">Ad soyad{!isRegister && !legacy ? " (yeni hesap için)" : ""}</FieldLabel>
                <Input className="min-h-11" id="name" name="name" autoComplete="name" required={isRegister || legacy} minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
              </Field>
              {legacy && <>
                <Field className="merchant-field gap-2"><FieldLabel htmlFor="legacy-username">Eski kullanıcı adı</FieldLabel><Input className="min-h-11" id="legacy-username" name="username" autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} /></Field>
                <Field className="merchant-field gap-2"><FieldLabel htmlFor="legacy-password">Sahiplik doğrulama şifresi</FieldLabel><Input className="min-h-11" id="legacy-password" name="password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /><FieldDescription>Bu işlem şifreyle giriş yapmaz. Hesap yalnızca e-posta kodunu doğruladıktan sonra taşınır.</FieldDescription></Field>
              </>}
            </>}
            {challenge && <>
              <Field className="merchant-field gap-2" data-disabled={pending}>
                <FieldLabel htmlFor="otp">Doğrulama kodu</FieldLabel>
                <Input className="min-h-11" id="otp" name="otp" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoFocus value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} aria-describedby="otp-hint" />
                <FieldDescription id="otp-hint">{expired ? "Kodun süresi doldu. Yeni bir kod isteyin." : "Kod 5 dakika geçerli. En fazla 3 kez deneyebilirsiniz."}</FieldDescription>
              </Field>
              {!legacy && <Field className="merchant-field gap-2"><FieldLabel htmlFor="verified-name">Ad soyad (yeni hesap için)</FieldLabel><Input id="verified-name" className="min-h-11" autoComplete="name" minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></Field>}
            </>}
            {error && <p role="alert" className="merchant-error">{error}</p>}
            <Button type="submit" disabled={pending || expired} aria-busy={pending} variant="default" className="merchant-button w-full">
              {pending && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin" aria-hidden="true" />}
              {pending ? "Bekleyin…" : challenge ? "Kodu doğrula" : "Kod gönder"}
            </Button>
            {challenge && <>
              <Button type="button" variant="outline" disabled={pending || remaining > 0} onClick={() => void requestCode()} className="merchant-button w-full">{remaining > 0 ? `Yeniden gönder (${remaining} sn)` : "Yeni kod gönder"}</Button>
              <Button type="button" variant="link" disabled={pending} onClick={() => { setChallenge(null); setOtp(""); setError(""); }} className="w-full">Yanlış e-posta mı? Değiştir</Button>
            </>}
            {!challenge && <Button type="button" variant="link" onClick={() => { setLegacy(!legacy); setPassword(""); setError(""); }} className="w-full">{legacy ? "E-posta koduyla girişe dön" : "Eski kullanıcı adı hesabımı taşı"}</Button>}
          </FieldGroup>
        </fieldset>
      </form>
      <p className="auth-footer">{isRegister ? "Zaten hesabın var mı? " : "Hesabın yok mu? "}<a href={isRegister ? "/login" : "/register"}>{isRegister ? "Giriş yap" : "Hesap oluştur"}</a></p>
    </AuthLayout>
  );
}
