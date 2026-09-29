import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { authClient } from "./auth-client";
import "./style.css";

type AuthPage = "login" | "register";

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

function Home({ username }: { username: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setError("Çıkış yapılamadı. Lütfen tekrar deneyin.");
        return;
      }
      window.location.assign("/login");
    } catch {
      setError("Çıkış yapılamadı. Lütfen tekrar deneyin.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-neutral-950 px-6 text-neutral-100">
      <div className="space-y-5 text-center">
        <h1 className="text-4xl font-semibold tracking-tight">Sepet</h1>
        <p className="text-neutral-300">Hoş geldin, {username}.</p>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <button
          type="button"
          onClick={logout}
          disabled={pending}
          className="rounded-lg border border-neutral-600 px-5 py-2 text-sm font-medium hover:border-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-wait disabled:opacity-60"
        >
          {pending ? "Bekleyin…" : "Çıkış yap"}
        </button>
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
