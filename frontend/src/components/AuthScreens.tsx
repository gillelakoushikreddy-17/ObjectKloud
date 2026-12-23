import React, { useState } from "react";
import { ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react";
import { useApp } from "../context/AppContext";
import { ApiError, apiFetch } from "../lib/api";

const VaultMark: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9.5" />
    <circle cx="12" cy="12" r="4.5" />
    <line x1="12" y1="2.5" x2="12" y2="7.5" />
    <line x1="12" y1="16.5" x2="12" y2="21.5" />
    <line x1="2.5" y1="12" x2="7.5" y2="12" />
    <line x1="16.5" y1="12" x2="21.5" y2="12" />
  </svg>
);

const DIAL_TICKS = Array.from({ length: 72 }, (_, i) => {
  const angle = (i / 72) * 360 - 90;
  const rad = (angle * Math.PI) / 180;
  const major = i % 9 === 0;
  const mid = i % 3 === 0;
  const inner = major ? 214 : mid ? 222 : 228;
  const outer = 238;
  return {
    x1: 280 + inner * Math.cos(rad),
    y1: 280 + inner * Math.sin(rad),
    x2: 280 + outer * Math.cos(rad),
    y2: 280 + outer * Math.sin(rad),
    major,
  };
});

const ArchivalMonograph: React.FC = () => (
  <aside className="ok-bg-recessed ok-rule relative hidden flex-col justify-between overflow-hidden border-r p-10 xl:p-14 lg:flex lg:w-[58%]">
    {/* Architectural hairline grid */}
    <div className="ok-arch-grid pointer-events-none absolute inset-0 opacity-50" />

    {/* Print-proof corner registration crosshairs */}
    <span className="ok-ink-muted font-mono-tech pointer-events-none absolute left-5 top-5 text-[11px] opacity-40">
      +
    </span>
    <span className="ok-ink-muted font-mono-tech pointer-events-none absolute bottom-5 left-5 text-[11px] opacity-40">
      +
    </span>

    {/* Leica / Braun Optical Instrument Dial */}
    <svg
      viewBox="0 0 560 560"
      className="pointer-events-none absolute -right-44 top-1/2 h-[600px] w-[600px] -translate-y-1/2 opacity-55"
      fill="none"
      aria-hidden="true"
    >
      <g className="ok-dial-slow">
        {DIAL_TICKS.map((t, i) => (
          <line
            key={i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? "var(--ink-secondary)" : "var(--rule-strong)"}
            strokeWidth={t.major ? "1.3" : "0.75"}
          />
        ))}
        <circle cx="280" cy="280" r="246" stroke="var(--rule)" strokeWidth="0.75" />
      </g>
      <circle
        cx="280"
        cy="280"
        r="192"
        stroke="var(--rule-strong)"
        strokeWidth="1"
        strokeDasharray="48 14 4 14"
        className="ok-dial-rev"
      />
      <circle cx="280" cy="280" r="142" stroke="var(--rule)" strokeWidth="0.75" />
      <circle cx="280" cy="280" r="78" stroke="var(--accent)" strokeWidth="1.2" strokeOpacity="0.65" />
      {/* Cardinal vermilion index ticks */}
      <line x1="280" y1="16" x2="280" y2="44" stroke="var(--accent)" strokeWidth="1.8" />
      <line x1="280" y1="10" x2="280" y2="550" stroke="var(--rule)" strokeWidth="0.5" />
      <line x1="10" y1="280" x2="550" y2="280" stroke="var(--rule)" strokeWidth="0.5" />
      <text x="280" y="12" textAnchor="middle" fill="var(--accent)" fontSize="9" fontFamily="JetBrains Mono, monospace">
        000°
      </text>
      <text x="280" y="556" textAnchor="middle" fill="var(--ink-muted)" fontSize="9" fontFamily="JetBrains Mono, monospace">
        180°
      </text>
    </svg>

    {/* Registration Header */}
    <div className="relative flex items-center justify-between">
      <div className="flex items-center gap-3">
        <span className="ok-accent-text">
          <VaultMark size={22} />
        </span>
        <span className="font-mono-tech text-[11px] font-medium uppercase tracking-[0.22em]">
          ObjectKloud
        </span>
      </div>
      <div className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.18em]">
        Edition 04 · Zero-Knowledge
      </div>
    </div>

    {/* Editorial Statement */}
    <div className="relative max-w-xl">
      <div className="ok-enter mb-5 flex items-center gap-3">
        <span className="ok-accent-bg inline-block h-[1px] w-8" />
        <span className="ok-accent-text font-mono-tech text-[11px] uppercase tracking-[0.2em]">
          Private Archival System
        </span>
      </div>

      <h2 className="ok-enter ok-d1 font-serif-display text-[clamp(3.1rem,5.2vw,4.9rem)] leading-[0.98] tracking-[-0.025em]">
        Your private archive,
        <br />
        <em className="ok-ink-2 italic">kept beyond reach.</em>
      </h2>

      <p className="ok-enter ok-d2 ok-ink-2 mt-6 max-w-md text-[14px] leading-relaxed">
        An intentional digital vault where every photograph, document, and recording is sealed
        inside your browser before transmission. No plaintext ever touches our storage layer.
      </p>

      {/* Swiss Technical Specification Ledger */}
      <dl className="ok-enter ok-d3 ok-rule mt-10 grid grid-cols-3 border-t pt-5">
        <div className="pr-4">
          <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            01 / Derivation
          </dt>
          <dd className="font-mono-tech mt-1.5 text-xs font-medium">PBKDF2-SHA256</dd>
          <dd className="ok-ink-muted font-mono-tech mt-0.5 text-[10px]">200,000 rounds</dd>
        </div>
        <div className="ok-rule border-l px-4">
          <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            02 / Cipher
          </dt>
          <dd className="font-mono-tech mt-1.5 text-xs font-medium">AES-256-GCM</dd>
          <dd className="ok-ink-muted font-mono-tech mt-0.5 text-[10px]">128-bit auth tag</dd>
        </div>
        <div className="ok-rule border-l pl-4">
          <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            03 / Residence
          </dt>
          <dd className="font-mono-tech mt-1.5 text-xs font-medium">Memory Only</dd>
          <dd className="ok-ink-muted font-mono-tech mt-0.5 text-[10px]">Zero disk cache</dd>
        </div>
      </dl>
    </div>

    {/* Footer Coordinates */}
    <div className="ok-ink-muted font-mono-tech relative flex items-center justify-between text-[10px] uppercase tracking-[0.16em]">
      <span>Protocol · AES-256-GCM-CHUNKED-V1</span>
      <a
        href="/docs"
        target="_blank"
        rel="noreferrer"
        className="transition hover:text-[var(--ink)]"
      >
        API Specification ↗
      </a>
    </div>
  </aside>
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
    <div className="ok-bg flex min-h-dvh w-full">
      <ArchivalMonograph />

      <main className="flex flex-1 flex-col justify-between p-6 sm:p-10 lg:px-14 lg:py-12">
        {/* Mobile Header */}
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="ok-accent-text">
              <VaultMark size={20} />
            </span>
            <span className="font-mono-tech text-[11px] font-medium uppercase tracking-[0.2em]">
              ObjectKloud
            </span>
          </div>
          <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.18em]">
            01 — Identify
          </span>
        </div>

        {/* Open Architectural Form */}
        <div className="ok-enter mx-auto my-10 w-full max-w-[360px]">
          <h1 className="font-serif-display text-4xl leading-none tracking-[-0.02em] sm:text-5xl">
            {mode === "login" ? "Enter vault" : "Open an archive"}
          </h1>
          <p className="ok-ink-2 mt-3 text-[13px]">
            {mode === "login"
              ? "Authenticate to retrieve your encrypted index."
              : "Provision a private S3-compatible namespace."}
          </p>

          {/* Editorial Underline Tabs */}
          <div className="ok-rule mt-8 flex gap-6 border-b">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setShowTotp(false);
              }}
              className={`relative pb-2.5 font-mono-tech text-[11px] uppercase tracking-[0.16em] transition ${
                mode === "login" ? "ok-ink font-medium" : "ok-ink-muted hover:text-[var(--ink)]"
              }`}
            >
              Sign in
              {mode === "login" && (
                <span className="ok-accent-bg absolute inset-x-0 -bottom-[1px] h-[2px]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setShowTotp(false);
              }}
              className={`relative pb-2.5 font-mono-tech text-[11px] uppercase tracking-[0.16em] transition ${
                mode === "register" ? "ok-ink font-medium" : "ok-ink-muted hover:text-[var(--ink)]"
              }`}
            >
              Create account
              {mode === "register" && (
                <span className="ok-accent-bg absolute inset-x-0 -bottom-[1px] h-[2px]" />
              )}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-7 space-y-6">
            <div>
              <label
                htmlFor="auth-username"
                className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]"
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
                placeholder={mode === "login" ? "name@domain.com" : "choose a handle"}
                className="ok-input mt-1"
              />
            </div>

            {mode === "register" && (
              <div>
                <label
                  htmlFor="auth-email"
                  className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]"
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
                  placeholder="you@domain.com"
                  className="ok-input mt-1"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-password"
                className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]"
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
                className="ok-input mt-1"
              />
            </div>

            {showTotp && (
              <div>
                <label
                  htmlFor="auth-totp"
                  className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]"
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
                  placeholder="000 000"
                  className="ok-input font-mono-tech mt-1 text-lg tracking-[0.3em]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="ok-btn-primary mt-2 w-full py-3 font-mono-tech text-[11px] uppercase tracking-[0.16em]"
            >
              <span>
                {loading
                  ? "Authenticating…"
                  : mode === "login"
                  ? "Proceed to Vault"
                  : "Register Account"}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>

        {/* Bottom Status Line */}
        <div className="ok-ink-muted font-mono-tech flex items-center justify-between text-[10px] uppercase tracking-[0.14em]">
          <span className="inline-flex items-center gap-2">
            <span
              className="inline-block h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: "var(--ok-green)" }}
            />
            End-to-End Sealed
          </span>
          <a href="/docs" target="_blank" rel="noreferrer" className="lg:hidden">
            API Docs ↗
          </a>
        </div>
      </main>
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
    <div className="ok-bg flex min-h-dvh w-full">
      <ArchivalMonograph />
      <main className="flex flex-1 flex-col justify-between p-6 sm:p-10 lg:px-14 lg:py-12">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="ok-accent-text">
              <VaultMark size={20} />
            </span>
            <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em]">ObjectKloud</span>
          </div>
          <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.18em]">
            Verification · OTP
          </span>
        </div>

        <div className="ok-enter mx-auto my-10 w-full max-w-[360px]">
          <Mail className="ok-accent-text mb-5 h-5 w-5" strokeWidth={1.5} />
          <h1 className="font-serif-display text-4xl leading-none sm:text-5xl">
            Confirm address
          </h1>
          <p className="ok-ink-2 mt-3 text-[13px]">
            Six-digit confirmation sent to{" "}
            <strong className="ok-ink font-medium">{pendingVerifyEmail || "your inbox"}</strong>.
          </p>

          <form onSubmit={handleVerify} className="mt-8 space-y-6">
            {!pendingVerifyEmail && (
              <div>
                <label
                  htmlFor="verify-email"
                  className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]"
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
                  placeholder="you@domain.com"
                  className="ok-input mt-1"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="verify-code"
                className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]"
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
                className="ok-input font-mono-tech mt-1 text-2xl tracking-[0.45em]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="ok-btn-primary w-full py-3 font-mono-tech text-[11px] uppercase tracking-[0.16em]"
            >
              {loading ? "Verifying…" : "Verify & Continue"}
            </button>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={handleResend}
                className="ok-accent-text font-mono-tech text-[10px] uppercase tracking-[0.16em] hover:underline"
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
                className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em] hover:text-[var(--ink)]"
              >
                Back to sign in
              </button>
            </div>
          </form>
        </div>

        <div className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.14em]">
          Local dev without SMTP prints OTP to server terminal.
        </div>
      </main>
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
    <div className="ok-bg flex min-h-dvh w-full">
      <ArchivalMonograph />
      <main className="flex flex-1 flex-col justify-between p-6 sm:p-10 lg:px-14 lg:py-12">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="ok-accent-text">
              <VaultMark size={20} />
            </span>
            <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em]">ObjectKloud</span>
          </div>
          <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.18em]">
            02 — Unseal
          </span>
        </div>

        <div className="ok-enter mx-auto my-10 w-full max-w-[360px]">
          <Lock className="ok-accent-text mb-5 h-5 w-5" strokeWidth={1.5} />
          <h1 className="font-serif-display text-4xl leading-none sm:text-5xl">
            Unseal passphrase
          </h1>
          <p className="ok-ink-2 mt-3 text-[13px] leading-relaxed">
            Held exclusively in volatile browser memory for this session. Closing or locking wipes
            it immediately.
          </p>

          <form onSubmit={handleUnlock} className="mt-8 space-y-6">
            <div>
              <label
                htmlFor="vault-passphrase"
                className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]"
              >
                Encryption passphrase
              </label>
              <div className="relative mt-1">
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
                  placeholder="Enter vault passphrase"
                  className="ok-input pr-9"
                />
                <button
                  type="button"
                  onClick={() => setVisible((v) => !v)}
                  className="ok-ink-muted absolute right-0 top-2.5 p-1 transition hover:text-[var(--ink)]"
                  title={visible ? "Hide" : "Show"}
                >
                  {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="ok-btn-primary w-full py-3 font-mono-tech text-[11px] uppercase tracking-[0.16em]"
            >
              <span>{loading ? "Unsealing…" : "Unseal & Enter Archive"}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={signOut}
              className="ok-ink-muted font-mono-tech block w-full pt-2 text-center text-[10px] uppercase tracking-[0.18em] transition hover:text-[var(--ink)]"
            >
              Terminate session
            </button>
          </form>
        </div>

        <div className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.14em]">
          Local AES-256-GCM · Never leaves device
        </div>
      </main>
    </div>
  );
};
