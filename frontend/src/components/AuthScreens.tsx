import React, { useState } from "react";
import {
  ArrowRight,
  Cloud,
  Cpu,
  Eye,
  EyeOff,
  FileKey2,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { ApiError, apiFetch } from "../lib/api";

const BrandShowcase: React.FC = () => (
  <div className="relative hidden flex-col justify-between overflow-hidden border-r border-zinc-200/80 bg-zinc-950 p-10 text-zinc-100 dark:border-white/[0.06] lg:flex lg:w-[52%]">
    {/* Subtle Linear dot-grid + drifting ambient aurora glow */}
    <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:24px_24px] opacity-40" />
    <div className="anim-aurora-1 pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-indigo-600/25 blur-[110px]" />
    <div className="anim-aurora-2 pointer-events-none absolute -bottom-24 right-0 h-96 w-96 rounded-full bg-emerald-500/20 blur-[110px]" />

    <div className="relative flex items-center gap-2.5">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/25">
        <Cloud className="h-4 w-4" />
      </div>
      <span className="text-sm font-semibold tracking-tight">ObjectKloud</span>
      <span className="ml-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
        Zero-Knowledge S3
      </span>
    </div>

    <div className="relative max-w-lg space-y-6">
      <div className="anim-fade-up inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-300">
        <span className="anim-vault-pulse h-1.5 w-1.5 rounded-full bg-emerald-400" />
        End-to-end client-side encrypted storage
      </div>
      <h2 className="anim-fade-up anim-delay-1 text-4xl font-semibold leading-[1.12] tracking-tight text-white">
        Your private cloud.
        <br />
        <span className="anim-gradient-text bg-gradient-to-r from-indigo-400 via-fuchsia-300 to-emerald-300 bg-clip-text text-transparent">
          Unreadable to us.
        </span>
      </h2>
      <p className="anim-fade-up anim-delay-2 text-sm leading-relaxed text-zinc-400">
        Every photo, video, and document is encrypted in your browser before a single byte touches
        the network. Fast, dense, keyboard-first file management meets a private photo gallery.
      </p>

      {/* Floating bouncy encryption pipeline cards */}
      <div className="grid grid-cols-3 gap-2.5 pt-2">
        <div className="card-spring anim-float rounded-xl border border-white/[0.1] bg-white/[0.04] p-3.5 backdrop-blur-sm hover:border-indigo-400/50">
          <FileKey2 className="mb-2 h-4 w-4 text-indigo-400" />
          <div className="text-xs font-medium text-zinc-100">PBKDF2-SHA256</div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">200,000 rounds</div>
        </div>
        <div className="card-spring anim-float-reverse rounded-xl border border-white/[0.1] bg-white/[0.04] p-3.5 backdrop-blur-sm hover:border-violet-400/50">
          <Cpu className="mb-2 h-4 w-4 text-violet-400" />
          <div className="text-xs font-medium text-zinc-100">AES-256-GCM</div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">128-bit auth tag</div>
        </div>
        <div className="card-spring anim-float rounded-xl border border-white/[0.1] bg-white/[0.04] p-3.5 backdrop-blur-sm hover:border-emerald-400/50" style={{ animationDelay: "0.9s" }}>
          <Sparkles className="mb-2 h-4 w-4 text-emerald-400" />
          <div className="text-xs font-medium text-zinc-100">RAM-Only Keys</div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">Never persisted</div>
        </div>
      </div>
    </div>

    <div className="relative flex items-center justify-between text-[11px] text-zinc-500">
      <span>AES-256-GCM-CHUNKED-V1 · Python SDK compatible</span>
      <a href="/docs" target="_blank" rel="noreferrer" className="transition hover:text-zinc-300">
        OpenAPI Docs ↗
      </a>
    </div>
  </div>
);

export const AuthScreen: React.FC = () => {
  const {
    setScreen,
    setToken,
    setUser,
    setPendingVerifyEmail,
    setPendingVerifyPassword,
    showToast,
  } = useApp();

  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [showTotp, setShowTotp] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const cleanUser = username.trim();
      const cleanEmail = email.trim().toLowerCase();

      if (mode === "register") {
        const regRes = await apiFetch("/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: cleanUser, email: cleanEmail, password }),
        });
        const created = await regRes.json();
        if (created.verification_required) {
          showToast("Verification code sent!", "success");
          setPendingVerifyEmail(created.email || cleanEmail);
          setPendingVerifyPassword(password);
          setScreen("verify");
          return;
        }
        showToast("Account created!", "success");
      }

      const loginRes = await apiFetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: cleanUser,
          password,
          totp_code: totpCode.trim(),
        }),
      });
      const data = await loginRes.json();
      setToken(data.access_token);
      setUser(data.user);
      setPassword("");
      setTotpCode("");
      setShowTotp(false);
      setScreen("vault");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "totp_required") {
          setShowTotp(true);
          showToast("Enter your 6-digit authenticator code to finish signing in.", "info");
          return;
        }
        if (err.code === "email_not_verified") {
          const fallbackEmail =
            (err.details?.email as string) || (username.includes("@") ? username.trim() : "");
          setPendingVerifyEmail(fallbackEmail);
          setPendingVerifyPassword(password);
          setScreen("verify");
          showToast("Please verify your email first.", "info");
          return;
        }
      }
      showToast(err instanceof Error ? err.message : "Authentication failed.", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh w-full bg-zinc-50 dark:bg-[#0A0A0C]">
      <BrandShowcase />

      <div className="relative flex flex-1 items-center justify-center p-5 sm:p-6">
        <div className="anim-fade-up w-full max-w-[390px]">
          <div className="mb-7 lg:hidden">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white">
                <Cloud className="h-5 w-5" />
              </div>
              <span className="text-lg font-semibold tracking-tight">ObjectKloud</span>
            </div>
          </div>

          <div className="mb-6">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
              {mode === "login" ? "Welcome back" : "Create your vault"}
            </h1>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {mode === "login"
                ? "Sign in to access your encrypted buckets and photo gallery."
                : "Get started with client-side AES-256-GCM storage."}
            </p>
          </div>

          <div className="relative mb-5 grid grid-cols-2 rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 dark:border-white/[0.06] dark:bg-white/[0.04]">
            <div
              className={`pointer-events-none absolute inset-y-1 w-[calc(50%-4px)] rounded-lg bg-white shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-zinc-800 ${
                mode === "register" ? "translate-x-[calc(100%+4px)]" : "translate-x-1"
              }`}
            />
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setShowTotp(false);
              }}
              className={`relative z-10 rounded-lg py-1.5 text-xs font-medium transition ${
                mode === "login"
                  ? "text-zinc-900 dark:text-white"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setShowTotp(false);
              }}
              className={`relative z-10 rounded-lg py-1.5 text-xs font-medium transition ${
                mode === "register"
                  ? "text-zinc-900 dark:text-white"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-username"
                className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                {mode === "login" ? "Username or email" : "Username"}
              </label>
              <input
                id="auth-username"
                name="username"
                type="text"
                minLength={3}
                maxLength={254}
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={mode === "login" ? "username or email" : "choose a username"}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100"
              />
            </div>

            {mode === "register" && (
              <div>
                <label
                  htmlFor="auth-email"
                  className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Email address
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  maxLength={254}
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Password
              </label>
              <input
                id="auth-password"
                name="password"
                type="password"
                minLength={8}
                maxLength={128}
                required
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100"
              />
            </div>

            {showTotp && (
              <div>
                <label
                  htmlFor="auth-totp"
                  className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  2FA Authenticator Code
                </label>
                <input
                  id="auth-totp"
                  name="totp_code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoFocus
                  autoComplete="one-time-code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-center font-mono text-base tracking-[0.35em] text-zinc-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-sheen flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
            >
              <span>{loading ? "Please wait…" : mode === "login" ? "Continue" : "Create account"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-6 flex items-center justify-between border-t border-zinc-200 pt-4 text-[11px] text-zinc-500 dark:border-white/[0.06] dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              Client-side AES-256-GCM
            </span>
            <a href="/docs" target="_blank" rel="noreferrer" className="hover:underline">
              API Docs ↗
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

export const VerifyEmailScreen: React.FC = () => {
  const {
    pendingVerifyEmail,
    pendingVerifyPassword,
    setPendingVerifyEmail,
    setPendingVerifyPassword,
    setScreen,
    setToken,
    setUser,
    showToast,
  } = useApp();

  const [emailInput, setEmailInput] = useState(pendingVerifyEmail);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);

  const activeEmail = (pendingVerifyEmail || emailInput).trim().toLowerCase();

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await apiFetch("/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: activeEmail, code: code.trim() }),
      });
      showToast("Email verified!", "success");
      if (pendingVerifyPassword) {
        const loginRes = await apiFetch("/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: activeEmail, password: pendingVerifyPassword }),
        });
        const data = await loginRes.json();
        setToken(data.access_token);
        setUser(data.user);
        setPendingVerifyPassword("");
        setScreen("vault");
      } else {
        setScreen("auth");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Verification failed.", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!activeEmail) return;
    try {
      await apiFetch("/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: activeEmail }),
      });
      showToast("Verification code resent.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not resend code.", "error");
    }
  };

  return (
    <div className="flex min-h-dvh w-full bg-zinc-50 dark:bg-[#0A0A0C]">
      <BrandShowcase />
      <div className="flex flex-1 items-center justify-center p-5 sm:p-6">
        <div className="anim-fade-up w-full max-w-[390px]">
          <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-500 ring-1 ring-indigo-500/25">
            <Mail className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
            Check your email
          </h1>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Enter the 6-digit code sent to{" "}
            <strong className="text-zinc-800 dark:text-zinc-200">
              {pendingVerifyEmail || "your email"}
            </strong>
          </p>

          <form onSubmit={handleVerify} className="mt-6 space-y-4">
            {!pendingVerifyEmail && (
              <div>
                <label
                  htmlFor="verify-email"
                  className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Email address
                </label>
                <input
                  id="verify-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="verify-code"
                className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                6-digit verification code
              </label>
              <input
                id="verify-code"
                name="code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                required
                autoFocus
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="000000"
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-center font-mono text-xl tracking-[0.4em] outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100"
              />
            </div>

            <div className="rounded-xl border border-zinc-200 bg-zinc-100/70 p-3 text-xs text-zinc-600 dark:border-white/[0.06] dark:bg-white/[0.03] dark:text-zinc-400">
              Running locally without SMTP? Check your server terminal for the 6-digit OTP code.
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/20 transition hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
            >
              {loading ? "Verifying…" : "Verify & Continue"}
            </button>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={handleResend}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
              >
                Resend code
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingVerifyEmail("");
                  setPendingVerifyPassword("");
                  setScreen("auth");
                }}
                className="text-xs text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                Back to Sign in
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export const VaultUnlockScreen: React.FC = () => {
  const { setVaultPassphrase, setScreen, refreshAll, signOut, prefs, setPage, showToast } =
    useApp();

  const [passphrase, setPassphrase] = useState("");
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.length < 4) {
      showToast("Passphrase must be at least 4 characters.", "error");
      return;
    }
    setLoading(true);
    try {
      setVaultPassphrase(passphrase);
      await refreshAll();
      setPage(prefs.defaultLanding || "dashboard");
      setScreen("app");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh w-full bg-zinc-50 dark:bg-[#0A0A0C]">
      <BrandShowcase />
      <div className="flex flex-1 items-center justify-center p-5 sm:p-6">
        <div className="anim-fade-up w-full max-w-[400px]">
          <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-500 ring-1 ring-emerald-500/25">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
            Unlock your vault
          </h1>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Entered once per session. Kept strictly in browser RAM — never saved to disk.
          </p>

          <form onSubmit={handleUnlock} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="vault-passphrase"
                className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Vault encryption passphrase
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-zinc-400" />
                <input
                  id="vault-passphrase"
                  name="vault_passphrase"
                  type={visible ? "text" : "password"}
                  minLength={4}
                  required
                  autoFocus
                  autoComplete="off"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter your encryption passphrase"
                  className="w-full rounded-xl border border-zinc-200 bg-white py-2.5 pl-10 pr-10 text-sm outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() => setVisible((v) => !v)}
                  className="absolute right-3 top-2.5 rounded p-0.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                  title={visible ? "Hide" : "Show"}
                >
                  {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
              Every upload encrypts locally with <strong>AES-256-GCM-CHUNKED-V1</strong> before
              leaving your device. Thumbnails, previews, and downloads decrypt right inside your
              browser.
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-sheen w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-emerald-500/25 transition hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50"
            >
              {loading ? "Opening workspace…" : "Unlock & Open Workspace"}
            </button>

            <button
              type="button"
              onClick={signOut}
              className="w-full rounded-xl py-2 text-xs font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              Sign out
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
