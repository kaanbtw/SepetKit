import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { WorkspaceAccount as Account } from "@sepetkit/contracts/workspace";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Field, FieldLabel } from "./components/ui/field";
import { useDirty } from "./ui/application";
import { ErrorNotice, Loading } from "./ui/loading";
import { api, errorText, useRemote } from "./ui/remote";

type EmailStep = 'current' | 'request' | 'verify';
export function AccountPage({ refreshSession }: { refreshSession: () => Promise<void> }) {
  const [reload, setReload] = useState(0); const account = useRemote<Account>('/api/account', reload); const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [currentOtp, setCurrentOtp] = useState(''); const [otp, setOtp] = useState(''); const [password, setPassword] = useState(''); const [username, setUsername] = useState(''); const [proof, setProof] = useState(''); const [step, setStep] = useState<EmailStep>('current'); const [pending, setPending] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [retryAt, setRetryAt] = useState(0); const [now, setNow] = useState(Date.now());
  const [currentRetryAt, setCurrentRetryAt] = useState(0);
  const loadedUser = useRef<Account["user"] | null>(null);
  useEffect(() => {
    if (account.kind !== 'ready') return;
    const previous = loadedUser.current;
    setName(current => !previous || current === previous.name ? account.data.user.name : current);
    if (!previous || previous.id !== account.data.user.id || previous.requiresEmailAttachment !== account.data.user.requiresEmailAttachment) setStep(account.data.user.requiresEmailAttachment ? 'request' : 'current');
    loadedUser.current = account.data.user;
  }, [account]);
  useEffect(() => {
    if (Math.max(retryAt, currentRetryAt) <= now) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [retryAt, currentRetryAt, now]);
  useDirty(account.kind === 'ready' && (name !== account.data.user.name || Boolean(email || currentOtp || otp || password)), pending);
  async function saveName(event: FormEvent) { event.preventDefault(); if (pending) return; setPending(true); setError(''); try { const saved = await api<Account>('/api/account', { method: 'PATCH', body: JSON.stringify({ name: name.trim() }) }); setName(saved.user.name); setNotice('Profil güncellendi.'); await refreshSession(); } catch (error) { setError(errorText(error)); } finally { setPending(false); } }
  async function currentCode() {
    if (pending || currentRetryAt > Date.now()) return;
    setPending(true);
    setError('');
    try {
      await api('/api/account/email/current-code', { method: 'POST', body: '{}' });
      setCurrentRetryAt(Date.now() + 60000);
      setNow(Date.now());
      setCurrentOtp('');
      setStep('request');
      setNotice('Mevcut e-posta adresinize doğrulama kodu gönderilebildiyse gelen kutunuzda bulabilirsiniz.');
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }
  async function request(event: FormEvent) {
    event.preventDefault(); if (pending || account.kind !== 'ready' || retryAt > Date.now()) return; setPending(true); setError('');
    try {
      if (account.data.user.requiresEmailAttachment) { const result = await api<{ proof: string }>('/api/account/legacy/request', { method: 'POST', body: JSON.stringify({ username, password, email, name }) }); setProof(result.proof); setPassword(''); }
      else await api('/api/account/email/request', { method: 'POST', body: JSON.stringify({ newEmail: email, currentOtp }) });
      setRetryAt(Date.now() + 60000); setNow(Date.now()); setStep('verify'); setNotice('Yeni e-posta adresi kullanılabiliyorsa doğrulama kodu gönderildi. Kod 5 dakika geçerlidir.');
    } catch (error) { setRetryAt(Date.now() + 60000); setNow(Date.now()); setError(errorText(error)); } finally { setPending(false); }
  }
  async function verify(event: FormEvent) {
    event.preventDefault(); if (pending || account.kind !== 'ready') return; setPending(true); setError('');
    try { await api(account.data.user.requiresEmailAttachment ? '/api/account/legacy/verify' : '/api/account/email/verify', { method: 'POST', body: JSON.stringify(account.data.user.requiresEmailAttachment ? { proof, otp } : { newEmail: email, otp }) }); setEmail(''); setOtp(''); setCurrentOtp(''); setProof(''); setStep('current'); setNotice('E-posta doğrulandı. Diğer oturumlar kapatıldı.'); await refreshSession(); }
    catch (error) { setError(errorText(error)); } finally { setPending(false); }
  }
  return (
    <section className="merchant-panel dashboard-page">
      <div className="merchant-section-heading"><h2>Hesap ayarları</h2><p>Hesabınız tüm sahip olduğunuz mağazalarda geçerlidir. E-posta değişikliğinde eski oturumlar iptal edilir.</p></div>
      <ErrorNotice message={error} /><p role="status">{notice}</p>
      {account.kind === 'loading' ? <Loading /> : account.kind === 'error' ? <>
        <ErrorNotice message={account.message} /><Button onClick={() => setReload(value => value + 1)}>Tekrar dene</Button>
      </> : <>
        <form className="merchant-form dashboard-section" onSubmit={saveName}>
          <Field><FieldLabel htmlFor="profile-name">Adınız</FieldLabel><Input id="profile-name" minLength={2} maxLength={80} required autoComplete="name" value={name} disabled={pending} onChange={event => setName(event.target.value)} /></Field>
          <Button type="submit" disabled={pending || name.trim() === account.data.user.name}>Profili kaydet</Button>
        </form>
        <section className="dashboard-section" aria-labelledby="account-email-title">
        <h3 id="account-email-title">{account.data.user.requiresEmailAttachment ? 'Mevcut hesabınıza e-posta bağlayın' : 'E-posta adresini değiştir'}</h3>
        <p>{account.data.user.requiresEmailAttachment ? 'Eski kullanıcı adı ve parolanızla hesap sahipliğini doğrulayın. Mağazalarınız korunur.' : `Mevcut e-posta: ${account.data.user.email}`}</p>
        {step === 'current' && <Button disabled={pending || currentRetryAt > now} onClick={() => void currentCode()}>{currentRetryAt > now ? `${Math.ceil((currentRetryAt - now) / 1000)} saniye bekleyin` : 'Mevcut e-postaya kod gönder'}</Button>}
        {step === 'request' && <form className="merchant-form" onSubmit={request}>
          {account.data.user.requiresEmailAttachment ? <>
            <Field><FieldLabel htmlFor="legacy-username">Eski kullanıcı adı</FieldLabel><Input id="legacy-username" required autoComplete="username" value={username} disabled={pending} onChange={event => setUsername(event.target.value)} /></Field>
            <Field><FieldLabel htmlFor="legacy-password">Eski parola (yalnızca sahiplik doğrulaması)</FieldLabel><Input id="legacy-password" required type="password" autoComplete="current-password" value={password} disabled={pending} onChange={event => setPassword(event.target.value)} /></Field>
          </> : <>
            <Field><FieldLabel htmlFor="current-email-otp">Mevcut e-postanın 6 haneli kodu</FieldLabel><Input id="current-email-otp" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" value={currentOtp} disabled={pending} onChange={event => setCurrentOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
            <Button type="button" variant="outline" disabled={pending || currentRetryAt > now} onClick={() => void currentCode()}>{currentRetryAt > now ? `Mevcut kodu yeniden gönder · ${Math.ceil((currentRetryAt - now) / 1000)} saniye` : 'Mevcut e-postanın kodunu yeniden gönder'}</Button>
          </>}
          <Field><FieldLabel htmlFor="new-email">Yeni e-posta</FieldLabel><Input id="new-email" type="email" required autoComplete="email" value={email} disabled={pending} onChange={event => setEmail(event.target.value)} /></Field>
          <Button type="submit" disabled={pending || retryAt > now}>{retryAt > now ? `${Math.ceil((retryAt - now) / 1000)} saniye bekleyin` : 'Yeni e-postaya kod gönder'}</Button>
        </form>}
        {step === 'verify' && <form className="merchant-form" onSubmit={verify}>
          <Field><FieldLabel htmlFor="new-email-otp">Yeni e-postanın 6 haneli kodu</FieldLabel><Input id="new-email-otp" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" value={otp} disabled={pending} onChange={event => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
          <div className="merchant-actions">
            <Button type="submit" disabled={pending}>E-postayı doğrula</Button>
            <Button variant="outline" disabled={pending || retryAt > now} onClick={() => { setOtp(''); setCurrentOtp(''); setProof(''); setStep(account.data.user.requiresEmailAttachment ? 'request' : 'current'); }}>Kodu yeniden gönder / adresi değiştir</Button>
          </div>
        </form>}
        </section>
      </>}
    </section>
  );
}
