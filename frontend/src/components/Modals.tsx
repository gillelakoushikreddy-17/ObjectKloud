import React, { useEffect, useState } from "react";
import {
  Code2,
  Copy,
  ExternalLink,
  HardDrive,
  Laptop,
  RefreshCw,
  Server,
  Share2,
  Shield,
  Sliders,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { apiFetch, getApiPrefix } from "../lib/api";
import { formatBytes, formatDateWithPrefs } from "../lib/format";
import type { AccentId, AdminSystemStatus, ShareLink, StorageStats, UserSession } from "../types";

const PIGMENTS: { id: AccentId; label: string; hex: string }[] = [
  { id: "vermilion", label: "Vermilion", hex: "#e85d2a" },
  { id: "chartreuse", label: "Chartreuse", hex: "#b8e03c" },
  { id: "cerulean", label: "Cerulean", hex: "#2e8bc0" },
  { id: "sage", label: "Sage", hex: "#4d8b74" },
  { id: "brass", label: "Brass", hex: "#c99736" },
];

export const CreateBucketModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { token, refreshAll, selectBucket, showToast } = useApp();
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<"private" | "public_read">("private");
  const [loading, setLoading] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await apiFetch("/buckets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), visibility }),
        token,
      });
      showToast(`Provisioned bucket '${name.trim()}'`, "success");
      await refreshAll();
      await selectBucket(name.trim(), true);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create bucket.", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ok-fade fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
      <div className="ok-dialog-in ok-surface ok-rule w-full max-w-md rounded-md border p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
              Namespace
            </span>
            <h3 className="font-serif-display text-3xl leading-tight">Provision Bucket</h3>
          </div>
          <button type="button" onClick={onClose} className="ok-ink-muted hover:text-[var(--ink)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleCreate} className="space-y-5">
          <div>
            <label className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]">
              Bucket Name (DNS-safe, 3–63 chars)
            </label>
            <input
              type="text"
              minLength={3}
              maxLength={63}
              pattern="[a-z0-9](?:[a-z0-9-]{1,61})[a-z0-9]"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. archival-plates"
              className="ok-input mt-1"
            />
          </div>
          <div>
            <label className="ok-ink-muted font-mono-tech mb-1.5 block text-[10px] uppercase tracking-[0.16em]">
              Visibility
            </label>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as "private" | "public_read")}
              className="ok-box-input"
            >
              <option value="private">Private (owner only)</option>
              <option value="public_read">Public read</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="ok-btn-ghost">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="ok-btn-primary">
              {loading ? "Provisioning…" : "Create Bucket"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const ShareModal: React.FC<{
  bucket: string;
  objectKey: string;
  onClose: () => void;
}> = ({ bucket, objectKey, onClose }) => {
  const { token, showToast, recordActivity } = useApp();
  const [hours, setHours] = useState(24);
  const [password, setPassword] = useState("");
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch(`/buckets/${encodeURIComponent(bucket)}/shares`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          object_key: objectKey,
          expires_in_hours: hours,
          password: password.trim() || null,
        }),
        token,
      });
      const share: ShareLink = await res.json();
      const url = `${window.location.origin}${getApiPrefix()}/public/shares/${share.share_id}/download`;
      setCreatedUrl(url);
      recordActivity("Created share link", objectKey, "", "success");
      showToast("Share link generated", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create share link.", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ok-fade fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
      <div className="ok-dialog-in ok-surface ok-rule w-full max-w-md rounded-md border p-6 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
              Public Dispatch
            </span>
            <h3 className="font-serif-display text-3xl leading-tight">Create Share Link</h3>
          </div>
          <button type="button" onClick={onClose} className="ok-ink-muted hover:text-[var(--ink)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="ok-ink-muted font-mono-tech mb-5 truncate text-[11px]">
          {bucket}/{objectKey}
        </p>

        {createdUrl ? (
          <div className="space-y-4">
            <p className="ok-ink-2 text-xs leading-relaxed">
              Share link active. Because objects are zero-knowledge sealed, recipients need the
              passphrase to decrypt the ciphertext stream.
            </p>
            <div className="flex items-center gap-2">
              <input type="text" readOnly value={createdUrl} className="ok-box-input font-mono-tech text-[11px]" />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(createdUrl);
                  showToast("Copied share URL", "success");
                }}
                className="ok-btn-primary shrink-0 px-3"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex justify-end pt-2">
              <button type="button" onClick={onClose} className="ok-btn-ghost">
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreate} className="space-y-5">
            <div>
              <label className="ok-ink-muted font-mono-tech mb-1.5 block text-[10px] uppercase tracking-[0.16em]">
                Expiration Window
              </label>
              <select
                value={hours}
                onChange={(e) => setHours(Number(e.target.value))}
                className="ok-box-input"
              >
                <option value={1}>1 hour</option>
                <option value={24}>24 hours</option>
                <option value={168}>7 days</option>
                <option value={720}>30 days</option>
              </select>
            </div>
            <div>
              <label className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]">
                Optional Password (min 4 chars)
              </label>
              <input
                type="password"
                minLength={4}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank for open link"
                className="ok-input mt-1"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="ok-btn-ghost">
                Cancel
              </button>
              <button type="submit" disabled={loading} className="ok-btn-primary">
                {loading ? "Generating…" : "Generate Link"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export const AdminStorageModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { token, showToast } = useApp();
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [compacting, setCompacting] = useState(false);

  const loadStats = async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/storage/stats", { token });
      setStats(await res.json());
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to load storage stats.", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStats();
  }, []);

  const runCompact = async () => {
    setCompacting(true);
    try {
      const res = await apiFetch("/storage/compact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
        token,
      });
      const result = await res.json();
      showToast(`Compacted: reclaimed ${formatBytes(result.reclaimed_bytes || 0)}`, "success");
      await loadStats();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Compaction failed.", "error");
    } finally {
      setCompacting(false);
    }
  };

  return (
    <div className="ok-fade fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-xs sm:p-4">
      <div className="ok-dialog-in ok-surface ok-rule flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-md border p-5 shadow-2xl sm:p-7">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
              Administrator Console
            </span>
            <h3 className="font-serif-display text-3xl leading-tight">Segment Compaction</h3>
          </div>
          <button type="button" onClick={onClose} className="ok-ink-muted hover:text-[var(--ink)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading || !stats ? (
          <div className="ok-ink-muted font-mono-tech py-12 text-center text-[11px] uppercase tracking-[0.16em]">
            Reading segment telemetry…
          </div>
        ) : (
          <>
            <dl className="ok-rule mb-5 grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-4">
              <div>
                <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase">Segments</dt>
                <dd className="font-serif-display mt-1 text-3xl">{stats.total_segments}</dd>
              </div>
              <div>
                <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase">On Disk</dt>
                <dd className="font-mono-tech mt-2 text-base">{formatBytes(stats.total_file_bytes)}</dd>
              </div>
              <div>
                <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase">Live</dt>
                <dd className="font-mono-tech mt-2 text-base" style={{ color: "var(--ok-green)" }}>
                  {formatBytes(stats.total_live_bytes)}
                </dd>
              </div>
              <div>
                <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase">Reclaimable</dt>
                <dd className="ok-accent-text font-mono-tech mt-2 text-base">
                  {formatBytes(stats.total_dead_bytes)}
                </dd>
              </div>
            </dl>

            <div className="max-h-64 overflow-x-auto overflow-y-auto">
              <table className="w-full text-left font-mono-tech text-[11px]">
                <thead className="ok-rule ok-ink-muted border-b text-[10px] uppercase">
                  <tr>
                    <th className="py-2 pr-3 font-normal">ID</th>
                    <th className="py-2 pr-3 font-normal">Size</th>
                    <th className="py-2 pr-3 font-normal">Live</th>
                    <th className="py-2 pr-3 font-normal">Dead</th>
                    <th className="py-2 pr-3 font-normal">Waste</th>
                    <th className="py-2 font-normal">Status</th>
                  </tr>
                </thead>
                <tbody className="ok-rule divide-y">
                  {stats.segments.map((seg) => (
                    <tr key={seg.segment_id}>
                      <td className="py-2.5 pr-3">#{seg.segment_id}</td>
                      <td className="py-2.5 pr-3">{formatBytes(seg.file_bytes)}</td>
                      <td className="py-2.5 pr-3">{formatBytes(seg.live_bytes)}</td>
                      <td className="py-2.5 pr-3">{formatBytes(seg.dead_bytes)}</td>
                      <td className="py-2.5 pr-3">{Math.round(seg.dead_ratio * 100)}%</td>
                      <td className="py-2.5">
                        {seg.needs_compaction ? (
                          <span className="ok-accent-text uppercase">Fragmented</span>
                        ) : (
                          <span className="uppercase" style={{ color: "var(--ok-green)" }}>
                            Healthy
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={loadStats} className="ok-btn-ghost">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button type="button" onClick={runCompact} disabled={compacting} className="ok-btn-primary">
            {compacting ? "Compacting…" : "Run Compaction"}
          </button>
        </div>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<{
  initialTab?: string;
  onClose: () => void;
}> = ({ initialTab = "account", onClose }) => {
  const { user, setUser, token, prefs, updatePrefs, ws, updateWs, signOut, showToast } = useApp();

  const [tab, setTab] = useState(initialTab);
  const [displayName, setDisplayName] = useState(ws.displayName || "");
  const [cpCurrent, setCpCurrent] = useState("");
  const [cpNew, setCpNew] = useState("");

  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpEnableCode, setTotpEnableCode] = useState("");
  const [totpDisablePw, setTotpDisablePw] = useState("");
  const [totpDisableCode, setTotpDisableCode] = useState("");

  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [shares, setShares] = useState<ShareLink[]>([]);
  const [adminStatus, setAdminStatus] = useState<AdminSystemStatus | null>(null);
  const [deletePw, setDeletePw] = useState("");

  useEffect(() => {
    if (tab === "security" && token) {
      apiFetch("/auth/sessions", { token })
        .then((r) => r.json())
        .then((d) => setSessions(d.sessions || []))
        .catch(() => {});
    }
    if (tab === "sharing" && token) {
      apiFetch("/shares", { token })
        .then((r) => r.json())
        .then((d) => setShares(d.shares || []))
        .catch(() => {});
    }
    if (tab === "admin" && token && user?.is_admin) {
      apiFetch("/system/status", { token })
        .then((r) => r.json())
        .then(setAdminStatus)
        .catch(() => {});
    }
  }, [tab, token, user?.is_admin]);

  const tabs = [
    { id: "account", label: "Account", icon: <UserIcon className="h-3.5 w-3.5" /> },
    { id: "appearance", label: "Colors & Theme", icon: <Sliders className="h-3.5 w-3.5" /> },
    { id: "security", label: "Security & Sessions", icon: <Shield className="h-3.5 w-3.5" /> },
    { id: "sharing", label: "Share Links", icon: <Share2 className="h-3.5 w-3.5" /> },
    { id: "storage", label: "Storage", icon: <HardDrive className="h-3.5 w-3.5" /> },
    { id: "api", label: "Developer & API", icon: <Code2 className="h-3.5 w-3.5" /> },
    ...(user?.is_admin
      ? [{ id: "admin", label: "System (Admin)", icon: <Server className="h-3.5 w-3.5" /> }]
      : []),
  ];

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: cpCurrent, new_password: cpNew }),
        token,
      });
      showToast("Password updated. Please sign in again.", "success");
      signOut();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Password update failed.", "error");
    }
  };

  return (
    <div className="ok-fade fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2 backdrop-blur-xs sm:p-4">
      <div className="ok-dialog-in ok-surface ok-rule flex h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-md border shadow-2xl md:h-[80dvh] md:flex-row">
        {/* Nav */}
        <aside className="ok-bg-recessed ok-rule shrink-0 border-b p-3 md:w-56 md:border-b-0 md:border-r md:p-4">
          <div className="mb-3 flex items-center justify-between px-1">
            <span className="font-serif-display text-2xl leading-none">Console</span>
            <button
              type="button"
              onClick={onClose}
              className="ok-ink-muted rounded p-1 hover:text-[var(--ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <nav className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:gap-0.5 md:overflow-visible md:pb-0">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded px-2.5 py-2 text-xs transition md:w-full ${
                    active
                      ? "ok-accent-soft font-medium"
                      : "ok-ink-2 hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs sm:p-7">
          {tab === "account" && (
            <div className="space-y-8">
              <div className="ok-rule border-b pb-4">
                <h4 className="font-serif-display text-3xl leading-tight">Account &amp; Profile</h4>
                <p className="ok-ink-muted font-mono-tech mt-1 text-[11px]">
                  {user?.username} · {user?.email || "no email"}
                </p>
              </div>

              <div className="space-y-2">
                <h5 className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                  Display Name
                </h5>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your display name"
                    className="ok-input flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      updateWs((prev) => ({ ...prev, displayName: displayName.trim() }));
                      showToast("Saved display name", "success");
                    }}
                    className="ok-btn-primary"
                  >
                    Save Name
                  </button>
                </div>
              </div>

              <form onSubmit={handleChangePassword} className="ok-rule space-y-4 border-t pt-6">
                <h5 className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                  Rotate Password
                </h5>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <input
                    type="password"
                    required
                    value={cpCurrent}
                    onChange={(e) => setCpCurrent(e.target.value)}
                    placeholder="Current password"
                    className="ok-input"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={cpNew}
                    onChange={(e) => setCpNew(e.target.value)}
                    placeholder="New password (min 8 chars)"
                    className="ok-input"
                  />
                </div>
                <button type="submit" className="ok-btn-ghost">
                  Update Password
                </button>
              </form>

              <div className="ok-rule space-y-3 border-t pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h5 className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                      Two-Factor Authentication (TOTP)
                    </h5>
                    <p className="ok-ink-2 mt-1">Authenticator app sign-in guard.</p>
                  </div>
                  <span
                    className="font-mono-tech text-[10px] uppercase tracking-[0.16em]"
                    style={{ color: user?.totp_enabled ? "var(--ok-green)" : "var(--accent)" }}
                  >
                    {user?.totp_enabled ? "Active" : "Off"}
                  </span>
                </div>
                {!user?.totp_enabled ? (
                  totpSecret ? (
                    <div className="space-y-3 pt-1">
                      <div className="ok-bg-recessed ok-rule font-mono-tech rounded border p-3 text-[11px]">
                        SECRET: {totpSecret}
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          maxLength={6}
                          value={totpEnableCode}
                          onChange={(e) => setTotpEnableCode(e.target.value)}
                          placeholder="6-digit code"
                          className="ok-box-input sm:w-44 font-mono-tech"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await apiFetch("/auth/2fa/enable", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ code: totpEnableCode.trim() }),
                                token,
                              });
                              setUser(await res.json());
                              setTotpSecret(null);
                              showToast("2FA enabled", "success");
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : "Failed", "error");
                            }
                          }}
                          className="ok-btn-primary"
                        >
                          Verify &amp; Enable
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch("/auth/2fa/setup", { method: "POST", token });
                        const d = await res.json();
                        setTotpSecret(d.secret);
                      }}
                      className="ok-btn-ghost"
                    >
                      Configure 2FA
                    </button>
                  )
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="password"
                      value={totpDisablePw}
                      onChange={(e) => setTotpDisablePw(e.target.value)}
                      placeholder="Password"
                      className="ok-box-input sm:w-44"
                    />
                    <input
                      type="text"
                      maxLength={6}
                      value={totpDisableCode}
                      onChange={(e) => setTotpDisableCode(e.target.value)}
                      placeholder="6-digit code"
                      className="ok-box-input sm:w-32 font-mono-tech"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiFetch("/auth/2fa/disable", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              password: totpDisablePw,
                              code: totpDisableCode.trim(),
                            }),
                            token,
                          });
                          setUser(await res.json());
                          showToast("2FA disabled", "info");
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : "Failed", "error");
                        }
                      }}
                      className="ok-btn-ghost"
                      style={{ color: "var(--ok-danger)" }}
                    >
                      Disable 2FA
                    </button>
                  </div>
                )}
              </div>

              <div className="ok-rule space-y-3 border-t pt-6">
                <h5
                  className="font-mono-tech text-[10px] uppercase tracking-[0.16em]"
                  style={{ color: "var(--ok-danger)" }}
                >
                  Danger Zone — Delete Account
                </h5>
                <p className="ok-ink-2">Remove all buckets before deleting your account permanently.</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="password"
                    value={deletePw}
                    onChange={(e) => setDeletePw(e.target.value)}
                    placeholder="Confirm password"
                    className="ok-box-input flex-1"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm("Permanently delete your account?")) return;
                      try {
                        await apiFetch("/auth/me", {
                          method: "DELETE",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ password: deletePw }),
                          token,
                        });
                        showToast("Account deleted", "info");
                        signOut();
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : "Delete failed", "error");
                      }
                    }}
                    className="ok-btn-ghost"
                    style={{ color: "var(--ok-danger)" }}
                  >
                    Delete Account
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "appearance" && (
            <div className="space-y-8">
              <div className="ok-rule border-b pb-4">
                <h4 className="font-serif-display text-3xl leading-tight">Colors &amp; Theme</h4>
                <p className="ok-ink-2 mt-1">
                  Switch between Obsidian Ink &amp; Archival Paper and pick your signal pigment.
                </p>
              </div>

              <div className="space-y-3">
                <span className="ok-ink-muted font-mono-tech block text-[10px] uppercase tracking-[0.16em]">
                  Surface Mode
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "dark", label: "Obsidian Ink" },
                      { id: "light", label: "Archival Paper" },
                      { id: "system", label: "System" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updatePrefs({ theme: m.id })}
                      className={`rounded border px-3 py-2.5 font-mono-tech text-[11px] uppercase tracking-[0.12em] transition ${
                        prefs.theme === m.id
                          ? "ok-accent-soft border-[var(--accent)]"
                          : "ok-rule hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                    Signal Pigment
                  </span>
                  <span className="ok-accent-text font-mono-tech text-[10px] uppercase tracking-[0.14em]">
                    {prefs.accent}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-2.5">
                  {PIGMENTS.map((p) => {
                    const active = prefs.accent === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => updatePrefs({ accent: p.id })}
                        className={`flex flex-col items-center gap-2 rounded border p-3 transition ${
                          active
                            ? "border-[var(--accent)] bg-[var(--surface-hover)]"
                            : "ok-rule hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <span
                          className="h-7 w-7 rounded-full"
                          style={{ backgroundColor: p.hex }}
                        />
                        <span className="font-mono-tech text-[10px]">{p.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Live Signal Pigment Specimen Preview */}
                <div className="ok-bg-recessed ok-rule mt-3 flex flex-wrap items-center justify-between gap-3 rounded border p-3.5">
                  <div className="flex items-center gap-3">
                    <span className="ok-live-dot h-2 w-2 rounded-full" style={{ backgroundColor: "var(--accent)" }} />
                    <span className="font-serif-display text-lg leading-none">
                      Live Specimen · <em className="ok-accent-text italic">{prefs.accent}</em>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="ok-accent-soft rounded px-2 py-0.5 font-mono-tech text-[9px] uppercase tracking-[0.14em]">
                      Active Tag
                    </span>
                    <span className="ok-accent-bg rounded px-2.5 py-1 font-mono-tech text-[9px] font-semibold uppercase tracking-[0.14em]">
                      Deposit
                    </span>
                  </div>
                </div>
              </div>

              <div className="ok-rule space-y-4 border-t pt-6">
                <div className="flex items-center justify-between gap-4">
                  <span>Default Landing Section</span>
                  <select
                    value={prefs.defaultLanding}
                    onChange={(e) =>
                      updatePrefs({ defaultLanding: e.target.value as typeof prefs.defaultLanding })
                    }
                    className="ok-box-input w-40"
                  >
                    <option value="dashboard">Index</option>
                    <option value="files">Archive</option>
                    <option value="photos">Contact Sheet</option>
                    <option value="recent">Recent</option>
                    <option value="starred">Marked</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span>Auto-decrypt Image Thumbnails</span>
                  <input
                    type="checkbox"
                    checked={prefs.autoPreview}
                    onChange={(e) => updatePrefs({ autoPreview: e.target.checked })}
                    style={{ accentColor: "var(--accent)" }}
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span>Auto-seal Vault Timeout</span>
                  <select
                    value={prefs.autoLockMinutes}
                    onChange={(e) => updatePrefs({ autoLockMinutes: Number(e.target.value) })}
                    className="ok-box-input w-40"
                  >
                    <option value={0}>Disabled</option>
                    <option value={5}>5 minutes</option>
                    <option value={15}>15 minutes</option>
                    <option value={30}>30 minutes</option>
                    <option value={60}>60 minutes</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {tab === "security" && (
            <div className="space-y-6">
              <div className="ok-rule flex flex-wrap items-center justify-between gap-3 border-b pb-4">
                <h4 className="font-serif-display text-3xl leading-tight">Active Sessions</h4>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch("/auth/logout-all", { method: "POST", token });
                    showToast("Revoked all device sessions", "info");
                    signOut();
                  }}
                  className="ok-btn-ghost"
                  style={{ color: "var(--ok-danger)" }}
                >
                  Revoke All
                </button>
              </div>
              <ul className="ok-rule divide-y">
                {sessions.map((s) => (
                  <li key={s.session_id} className="flex items-center justify-between gap-3 py-3.5">
                    <div className="flex items-center gap-3">
                      <Laptop className="ok-ink-muted h-4 w-4" />
                      <div>
                        <div className="font-medium">
                          {s.device_label}{" "}
                          {s.is_current && (
                            <span
                              className="ml-1 font-mono-tech text-[10px] uppercase"
                              style={{ color: "var(--ok-green)" }}
                            >
                              Current
                            </span>
                          )}
                        </div>
                        <div className="ok-ink-muted font-mono-tech text-[10px]">
                          {s.ip_address} · {formatDateWithPrefs(s.last_seen_at, prefs)}
                        </div>
                      </div>
                    </div>
                    {!s.is_current && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/auth/sessions/${s.session_id}`, {
                            method: "DELETE",
                            token,
                          });
                          setSessions((prev) => prev.filter((x) => x.session_id !== s.session_id));
                        }}
                        className="font-mono-tech text-[10px] uppercase hover:underline"
                        style={{ color: "var(--ok-danger)" }}
                      >
                        Revoke
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tab === "sharing" && (
            <div className="space-y-6">
              <h4 className="ok-rule font-serif-display border-b pb-4 text-3xl leading-tight">
                Active Share Links
              </h4>
              {shares.length === 0 ? (
                <p className="ok-ink-muted font-mono-tech py-10 text-center text-[11px] uppercase">
                  No active dispatches
                </p>
              ) : (
                <ul className="ok-rule divide-y">
                  {shares.map((sh) => (
                    <li key={sh.share_id} className="flex items-center justify-between gap-3 py-3.5">
                      <div className="min-w-0">
                        <div className="truncate font-medium">
                          {sh.bucket_name}/{sh.object_key}
                        </div>
                        <div className="ok-ink-muted font-mono-tech text-[10px]">
                          {sh.download_count} downloads ·{" "}
                          {sh.password_protected ? "Password protected" : "Open link"}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/shares/${sh.share_id}`, { method: "DELETE", token });
                          setShares((prev) => prev.filter((x) => x.share_id !== sh.share_id));
                        }}
                        className="p-1.5"
                        style={{ color: "var(--ok-danger)" }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === "storage" && (
            <div className="space-y-6">
              <h4 className="ok-rule font-serif-display border-b pb-4 text-3xl leading-tight">
                Storage Quota
              </h4>
              <dl className="ok-rule grid grid-cols-1 gap-4 divide-y sm:grid-cols-2 sm:divide-y-0">
                <div className="py-2">
                  <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase">Used</dt>
                  <dd className="font-serif-display mt-1 text-4xl">
                    {formatBytes(user?.used_bytes || 0)}
                  </dd>
                </div>
                <div className="py-2">
                  <dt className="ok-ink-muted font-mono-tech text-[10px] uppercase">Available</dt>
                  <dd className="font-serif-display mt-1 text-4xl">
                    {formatBytes(user?.available_bytes || 0)}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {tab === "api" && (
            <div className="space-y-6">
              <div className="ok-rule border-b pb-4">
                <h4 className="font-serif-display text-3xl leading-tight">Developer &amp; API</h4>
                <p className="ok-ink-2 mt-1">
                  REST endpoints, interactive OpenAPI docs, and encryption specification.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                    Base Endpoint
                  </div>
                  <code className="font-mono-tech mt-1 block text-xs">
                    {window.location.origin}
                    {getApiPrefix()}
                  </code>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}${getApiPrefix()}`);
                      showToast("Copied API Base URL", "success");
                    }}
                    className="ok-btn-ghost"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </button>
                  <a href="/docs" target="_blank" rel="noreferrer" className="ok-btn-primary">
                    OpenAPI Docs <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              <div className="flex gap-4 font-mono-tech text-[11px]">
                <a href="/redoc" target="_blank" rel="noreferrer" className="ok-accent-text hover:underline">
                  ReDoc ↗
                </a>
                <a href="/openapi.json" target="_blank" rel="noreferrer" className="ok-accent-text hover:underline">
                  openapi.json ↗
                </a>
              </div>

              <div className="ok-rule border-t pt-5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                    Session Bearer Token
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (token) {
                        navigator.clipboard.writeText(token);
                        showToast("Copied session token", "info");
                      }
                    }}
                    className="ok-btn-ghost py-1"
                  >
                    <Copy className="h-3 w-3" /> Copy JWT
                  </button>
                </div>
                <p className="ok-ink-2 text-[11px]">Keep private. Valid for current login session.</p>
              </div>

              <div className="ok-rule border-t pt-5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                    cURL Example
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(
                        `curl -H "Authorization: Bearer $TOKEN" ${window.location.origin}${getApiPrefix()}/buckets`
                      );
                      showToast("Copied cURL command", "success");
                    }}
                    className="ok-accent-text font-mono-tech text-[10px] uppercase hover:underline"
                  >
                    Copy
                  </button>
                </div>
                <pre className="ok-bg-recessed ok-rule font-mono-tech overflow-x-auto rounded border p-3.5 text-[11px]">
{`curl -H "Authorization: Bearer $TOKEN" \\
  ${window.location.origin}${getApiPrefix()}/buckets`}
                </pre>
              </div>

              <dl className="ok-rule grid grid-cols-2 gap-3 border-t pt-5 font-mono-tech text-[11px]">
                <div>
                  <dt className="ok-ink-muted text-[9px] uppercase">Cipher</dt>
                  <dd className="mt-0.5">AES-256-GCM-CHUNKED-V1</dd>
                </div>
                <div>
                  <dt className="ok-ink-muted text-[9px] uppercase">KDF</dt>
                  <dd className="mt-0.5">PBKDF2-SHA256</dd>
                </div>
                <div>
                  <dt className="ok-ink-muted text-[9px] uppercase">Iterations</dt>
                  <dd className="mt-0.5">200,000</dd>
                </div>
                <div>
                  <dt className="ok-ink-muted text-[9px] uppercase">Frame</dt>
                  <dd className="mt-0.5">1 MB + 16 B tag</dd>
                </div>
              </dl>
            </div>
          )}

          {tab === "admin" && adminStatus && (
            <div className="space-y-6">
              <h4 className="ok-rule font-serif-display border-b pb-4 text-3xl leading-tight">
                System Diagnostics
              </h4>
              <dl className="ok-rule grid grid-cols-1 gap-4 font-mono-tech text-xs sm:grid-cols-2">
                <div className="ok-rule border-b pb-3">
                  <dt className="ok-ink-muted text-[10px] uppercase">Environment</dt>
                  <dd className="mt-1">{adminStatus.environment}</dd>
                </div>
                <div className="ok-rule border-b pb-3">
                  <dt className="ok-ink-muted text-[10px] uppercase">SMTP Configured</dt>
                  <dd className="mt-1">{String(adminStatus.smtp_configured)}</dd>
                </div>
                <div className="ok-rule border-b pb-3">
                  <dt className="ok-ink-muted text-[10px] uppercase">Max Upload</dt>
                  <dd className="mt-1">{adminStatus.max_upload_size_mb} MB</dd>
                </div>
                <div className="ok-rule border-b pb-3">
                  <dt className="ok-ink-muted text-[10px] uppercase">Segment Cap</dt>
                  <dd className="mt-1">{adminStatus.segment_max_size_mb} MB</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
