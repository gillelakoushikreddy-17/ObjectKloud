import React, { useEffect, useState } from "react";
import {
  Code2,
  Copy,
  Database,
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
import type { AdminSystemStatus, ShareLink, StorageStats, UserSession } from "../types";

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
      showToast(`Created bucket '${name.trim()}'`, "success");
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
    <div className="anim-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="anim-scale-in w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold">Create Bucket</h3>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-200">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Bucket name (DNS-safe, 3–63 chars)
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
              placeholder="e.g. family-photos"
              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-950"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Visibility
            </label>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as "private" | "public_read")}
              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm outline-none dark:border-zinc-800 dark:bg-zinc-950"
            >
              <option value="private">Private (owner only)</option>
              <option value="public_read">Public read</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {loading ? "Creating…" : "Create bucket"}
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
      showToast("Share link created!", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create share link.", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="anim-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="anim-scale-in w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <Share2 className="h-4 w-4 text-indigo-500" />
            Create Share Link
          </h3>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-200">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 truncate text-xs text-zinc-500">
          {bucket}/{objectKey}
        </p>

        {createdUrl ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-300">
              Share link ready. Note: zero-knowledge ciphertext requires the vault passphrase to decrypt.
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={createdUrl}
                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-950"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(createdUrl);
                  showToast("Copied share URL", "success");
                }}
                className="shrink-0 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-zinc-100 px-4 py-1.5 text-xs font-medium dark:bg-zinc-800"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500">
                Expires in (hours)
              </label>
              <select
                value={hours}
                onChange={(e) => setHours(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
              >
                <option value={1}>1 hour</option>
                <option value={24}>24 hours</option>
                <option value={168}>7 days</option>
                <option value={720}>30 days</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500">
                Optional password (min 4 chars)
              </label>
              <input
                type="password"
                minLength={4}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank for no password"
                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-3 py-1.5 text-xs text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {loading ? "Creating…" : "Create link"}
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
      showToast(
        `Compaction complete: reclaimed ${formatBytes(result.reclaimed_bytes || 0)}`,
        "success"
      );
      await loadStats();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Compaction failed.", "error");
    } finally {
      setCompacting(false);
    }
  };

  return (
    <div className="anim-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4">
      <div className="anim-scale-in flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white p-4 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold">
              <Database className="h-4 w-4 text-indigo-500" />
              Storage &amp; Segment Compaction
            </h3>
            <p className="text-xs text-zinc-500">Administrator console</p>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-200">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading || !stats ? (
          <div className="py-10 text-center text-xs text-zinc-400">Loading segment stats…</div>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="text-[11px] text-zinc-500">Segments</div>
                <div className="mt-1 text-lg font-semibold">{stats.total_segments}</div>
              </div>
              <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="text-[11px] text-zinc-500">Disk Size</div>
                <div className="mt-1 text-lg font-semibold">
                  {formatBytes(stats.total_file_bytes)}
                </div>
              </div>
              <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="text-[11px] text-zinc-500">Live Bytes</div>
                <div className="mt-1 text-lg font-semibold text-emerald-500">
                  {formatBytes(stats.total_live_bytes)}
                </div>
              </div>
              <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="text-[11px] text-zinc-500">Dead Bytes</div>
                <div className="mt-1 text-lg font-semibold text-amber-500">
                  {formatBytes(stats.total_dead_bytes)}
                </div>
              </div>
            </div>

            <div className="max-h-64 overflow-x-auto overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-[11px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950">
                  <tr>
                    <th className="px-3 py-2">Segment</th>
                    <th className="px-3 py-2">Size</th>
                    <th className="px-3 py-2">Live</th>
                    <th className="px-3 py-2">Dead</th>
                    <th className="px-3 py-2">Waste</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {stats.segments.map((seg) => (
                    <tr key={seg.segment_id}>
                      <td className="px-3 py-2 font-mono">#{seg.segment_id}</td>
                      <td className="px-3 py-2">{formatBytes(seg.file_bytes)}</td>
                      <td className="px-3 py-2">{formatBytes(seg.live_bytes)}</td>
                      <td className="px-3 py-2">{formatBytes(seg.dead_bytes)}</td>
                      <td className="px-3 py-2">{Math.round(seg.dead_ratio * 100)}%</td>
                      <td className="px-3 py-2">
                        {seg.needs_compaction ? (
                          <span className="text-amber-500">Fragmented</span>
                        ) : (
                          <span className="text-emerald-500">Healthy</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={loadStats}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={runCompact}
            disabled={compacting}
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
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
  const {
    user,
    setUser,
    token,
    prefs,
    updatePrefs,
    ws,
    updateWs,
    signOut,
    showToast,
  } = useApp();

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
    { id: "appearance", label: "Appearance & Colors", icon: <Sliders className="h-3.5 w-3.5" /> },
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
    <div className="anim-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 backdrop-blur-xs sm:p-4">
      <div className="anim-scale-in flex h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 md:h-[80dvh] md:flex-row">
        {/* Nav (horizontal scrollable tabs on mobile, vertical sidebar on desktop) */}
        <aside className="shrink-0 border-b border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60 md:w-52 md:border-b-0 md:border-r md:p-3">
          <div className="mb-2 flex items-center justify-between px-1.5 md:mb-3 md:px-2">
            <span className="text-sm font-semibold">Settings</span>
            <button type="button" onClick={onClose} className="rounded p-1 text-zinc-400 hover:bg-zinc-200/50 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
              <X className="h-4 w-4" />
            </button>
          </div>
          <nav className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:gap-0.5 md:overflow-visible md:pb-0">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition md:w-full md:gap-2 md:py-2 ${
                  tab === t.id
                    ? "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
                    : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        {/* Right Body */}
        <div className="flex-1 overflow-y-auto p-4 text-xs sm:p-6">
          {tab === "account" && (
            <div className="space-y-6">
              <div>
                <h4 className="text-base font-semibold">Account &amp; Profile</h4>
                <p className="text-zinc-500">
                  Signed in as <strong>{user?.username}</strong> ({user?.email || "no email"})
                </p>
              </div>

              <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <h5 className="mb-2 font-semibold">Display Name</h5>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your display name"
                    className="flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      updateWs((prev) => ({ ...prev, displayName: displayName.trim() }));
                      showToast("Saved display name", "success");
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
                  >
                    Save
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleChangePassword}
                className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
              >
                <h5 className="font-semibold">Change Password</h5>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="password"
                    required
                    value={cpCurrent}
                    onChange={(e) => setCpCurrent(e.target.value)}
                    placeholder="Current password"
                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={cpNew}
                    onChange={(e) => setCpNew(e.target.value)}
                    placeholder="New password (min 8 chars)"
                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
                >
                  Update password
                </button>
              </form>

              <div className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <div>
                    <h5 className="font-semibold">Two-Factor Authentication (TOTP)</h5>
                    <p className="text-zinc-500">Protect sign-in with an authenticator app.</p>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      user?.totp_enabled
                        ? "bg-emerald-500/15 text-emerald-500"
                        : "bg-amber-500/15 text-amber-500"
                    }`}
                  >
                    {user?.totp_enabled ? "Enabled" : "Off"}
                  </span>
                </div>
                {!user?.totp_enabled ? (
                  totpSecret ? (
                    <div className="space-y-2">
                      <div className="rounded-lg bg-zinc-100 p-2.5 font-mono dark:bg-zinc-950">
                        Secret: {totpSecret}
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          maxLength={6}
                          value={totpEnableCode}
                          onChange={(e) => setTotpEnableCode(e.target.value)}
                          placeholder="6-digit code"
                          className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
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
                              showToast("2FA enabled!", "success");
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : "Failed", "error");
                            }
                          }}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white"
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
                      className="rounded-lg border border-zinc-200 px-3 py-1.5 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      Set up 2FA
                    </button>
                  )
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="password"
                      value={totpDisablePw}
                      onChange={(e) => setTotpDisablePw(e.target.value)}
                      placeholder="Password"
                      className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <input
                      type="text"
                      maxLength={6}
                      value={totpDisableCode}
                      onChange={(e) => setTotpDisableCode(e.target.value)}
                      placeholder="6-digit code"
                      className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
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
                      className="rounded-lg bg-rose-600 px-3 py-1.5 font-medium text-white"
                    >
                      Disable 2FA
                    </button>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4">
                <h5 className="mb-1 font-semibold text-rose-500">Danger Zone — Delete Account</h5>
                <p className="mb-3 text-zinc-500">
                  Permanently deletes your account once all buckets are removed.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="password"
                    value={deletePw}
                    onChange={(e) => setDeletePw(e.target.value)}
                    placeholder="Confirm password"
                    className="flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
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
                    className="rounded-lg bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-500"
                  >
                    Delete Account
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "appearance" && (
            <div className="space-y-4">
              <div>
                <h4 className="text-base font-semibold">Appearance &amp; Colors</h4>
                <p className="text-zinc-500">Customize theme mode and live accent colors.</p>
              </div>
              <div className="space-y-4 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex items-center justify-between gap-3">
                  <span>Theme Mode</span>
                  <select
                    value={prefs.theme}
                    onChange={(e) => updatePrefs({ theme: e.target.value as typeof prefs.theme })}
                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                  >
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                    <option value="system">System</option>
                  </select>
                </div>

                <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="font-medium">Accent Color</span>
                    <span className="capitalize text-zinc-400">{prefs.accent}</span>
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {(
                      [
                        { id: "indigo", label: "Indigo", swatch: "#6366f1" },
                        { id: "violet", label: "Violet", swatch: "#8b5cf6" },
                        { id: "emerald", label: "Emerald", swatch: "#10b981" },
                        { id: "blue", label: "Blue", swatch: "#3b82f6" },
                        { id: "amber", label: "Amber", swatch: "#f59e0b" },
                      ] as const
                    ).map((c) => {
                      const active = prefs.accent === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => updatePrefs({ accent: c.id })}
                          className={`flex flex-col items-center gap-1.5 rounded-xl border p-2.5 transition ${
                            active
                              ? "border-zinc-400 bg-zinc-100 dark:border-white/40 dark:bg-white/10"
                              : "border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-white/[0.04]"
                          }`}
                        >
                          <span
                            className={`h-6 w-6 rounded-full shadow-inner ${
                              active ? "ring-2 ring-white/70 ring-offset-2 ring-offset-zinc-900" : ""
                            }`}
                            style={{ backgroundColor: c.swatch }}
                          />
                          <span className="text-[10px] font-medium">{c.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-zinc-200 pt-3 dark:border-zinc-800">
                  <span>Default Landing Page</span>
                  <select
                    value={prefs.defaultLanding}
                    onChange={(e) =>
                      updatePrefs({ defaultLanding: e.target.value as typeof prefs.defaultLanding })
                    }
                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                  >
                    <option value="dashboard">Dashboard</option>
                    <option value="files">My Files</option>
                    <option value="photos">Photos</option>
                    <option value="recent">Recent</option>
                    <option value="starred">Starred</option>
                  </select>
                </div>
                <div className="flex items-center justify-between">
                  <span>Auto-decrypt Image Thumbnails</span>
                  <input
                    type="checkbox"
                    checked={prefs.autoPreview}
                    onChange={(e) => updatePrefs({ autoPreview: e.target.checked })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Auto-lock Vault (minutes, 0 = off)</span>
                  <select
                    value={prefs.autoLockMinutes}
                    onChange={(e) => updatePrefs({ autoLockMinutes: Number(e.target.value) })}
                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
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
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-base font-semibold">Active Device Sessions</h4>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch("/auth/logout-all", { method: "POST", token });
                    showToast("Signed out from all devices", "info");
                    signOut();
                  }}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 font-medium text-white"
                >
                  Log out all devices
                </button>
              </div>
              <div className="space-y-2">
                {sessions.map((s) => (
                  <div
                    key={s.session_id}
                    className="flex items-center justify-between rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
                  >
                    <div className="flex items-center gap-3">
                      <Laptop className="h-4 w-4 text-zinc-400" />
                      <div>
                        <div className="font-medium">
                          {s.device_label}{" "}
                          {s.is_current && (
                            <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-500">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {s.ip_address} · Last seen {formatDateWithPrefs(s.last_seen_at, prefs)}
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
                        className="text-rose-500 hover:underline"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "sharing" && (
            <div className="space-y-4">
              <h4 className="text-base font-semibold">Active Share Links</h4>
              {shares.length === 0 ? (
                <p className="text-zinc-500">No active share links.</p>
              ) : (
                <div className="space-y-2">
                  {shares.map((sh) => (
                    <div
                      key={sh.share_id}
                      className="flex items-center justify-between rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">
                          {sh.bucket}/{sh.object_key}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {sh.download_count} downloads ·{" "}
                          {sh.password_protected ? "Password protected" : "Public link"}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/shares/${sh.share_id}`, { method: "DELETE", token });
                          setShares((prev) => prev.filter((x) => x.share_id !== sh.share_id));
                        }}
                        className="rounded p-1.5 text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "storage" && (
            <div className="space-y-4">
              <h4 className="text-base font-semibold">Storage Quota</h4>
              <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div>
                  Used: <strong>{formatBytes(user?.used_bytes || 0)}</strong> /{" "}
                  {formatBytes(user?.quota_bytes || 0)}
                </div>
                <div className="mt-1 text-zinc-500">
                  Available: {formatBytes(user?.available_bytes || 0)}
                </div>
              </div>
            </div>
          )}

          {tab === "api" && (
            <div className="space-y-4">
              <div>
                <h4 className="text-base font-semibold">Developer &amp; API</h4>
                <p className="text-zinc-500">
                  Interactive API docs, REST base URL, and zero-knowledge Python SDK snippets.
                </p>
              </div>

              <div className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">API Base URL</div>
                    <code className="text-[11px] text-zinc-400">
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
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </button>
                    <a
                      href="/docs"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
                    >
                      OpenAPI Docs <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
                <div className="flex gap-3 pt-1 text-[11px]">
                  <a href="/redoc" target="_blank" rel="noreferrer" className="text-indigo-500 hover:underline">
                    ReDoc Reference ↗
                  </a>
                  <a href="/openapi.json" target="_blank" rel="noreferrer" className="text-indigo-500 hover:underline">
                    openapi.json ↗
                  </a>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Session Bearer Token (JWT)</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (token) {
                        navigator.clipboard.writeText(token);
                        showToast("Copied session token to clipboard", "info");
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    <Copy className="h-3 w-3" /> Copy Token
                  </button>
                </div>
                <p className="text-[11px] text-zinc-500">
                  Keep this secret. Valid for your current login session only.
                </p>
              </div>

              <div className="space-y-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">cURL Example</span>
                  <button
                    type="button"
                    onClick={() => {
                      const cmd = `curl -H "Authorization: Bearer $TOKEN" ${window.location.origin}${getApiPrefix()}/buckets`;
                      navigator.clipboard.writeText(cmd);
                      showToast("Copied cURL command", "success");
                    }}
                    className="text-[11px] text-indigo-500 hover:underline"
                  >
                    Copy
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-zinc-100 p-3 font-mono text-[11px] dark:bg-zinc-950">
{`curl -H "Authorization: Bearer $TOKEN" \\
  ${window.location.origin}${getApiPrefix()}/buckets`}
                </pre>
              </div>

              <div className="space-y-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="font-semibold">Encryption Protocol Parameters</div>
                <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
                  <div>Cipher: <code className="font-mono">AES-256-GCM-CHUNKED-V1</code></div>
                  <div>KDF: <code className="font-mono">PBKDF2-SHA256</code></div>
                  <div>Iterations: <code className="font-mono">200,000</code></div>
                  <div>Chunk Size: <code className="font-mono">1 MB (16-byte tag)</code></div>
                </div>
              </div>
            </div>
          )}

          {tab === "admin" && adminStatus && (
            <div className="space-y-4">
              <h4 className="text-base font-semibold">System Status (Admin)</h4>
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800 sm:grid-cols-2">
                <div>Environment: <strong>{adminStatus.environment}</strong></div>
                <div>SMTP Configured: <strong>{String(adminStatus.smtp_configured)}</strong></div>
                <div>Max Upload: <strong>{adminStatus.max_upload_size_mb} MB</strong></div>
                <div>Segment Max: <strong>{adminStatus.segment_max_size_mb} MB</strong></div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
