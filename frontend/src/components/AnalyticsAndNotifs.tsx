import React from "react";
import { BarChart3, Bell, CheckCheck, HardDrive, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { formatBytes, formatDateWithPrefs } from "../lib/format";

export const AnalyticsPage: React.FC = () => {
  const { user, buckets, selectBucket } = useApp();
  const maxBytes = Math.max(1, ...buckets.map((b) => b.total_size_bytes));
  const quotaPct = user?.quota_bytes
    ? Math.min(100, Math.round((user.used_bytes / user.quota_bytes) * 100))
    : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <BarChart3 className="h-5 w-5 text-indigo-500" />
          Storage Analytics
        </h1>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          Quota consumption and per-bucket encrypted footprint.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div className="text-xs text-zinc-500">Used Space</div>
          <div className="mt-1 text-2xl font-semibold">{formatBytes(user?.used_bytes || 0)}</div>
          <div className="mt-1 text-[11px] text-zinc-400">{quotaPct}% of quota</div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div className="text-xs text-zinc-500">Available Space</div>
          <div className="mt-1 text-2xl font-semibold">
            {formatBytes(user?.available_bytes || 0)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-400">
            Total quota {formatBytes(user?.quota_bytes || 0)}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div className="text-xs text-zinc-500">Total Buckets</div>
          <div className="mt-1 text-2xl font-semibold">{buckets.length}</div>
          <div className="mt-1 text-[11px] text-zinc-400">
            {buckets.reduce((s, b) => s + b.object_count, 0)} objects stored
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/60">
        <h2 className="mb-4 text-sm font-semibold">Usage by Bucket</h2>
        {buckets.length === 0 ? (
          <p className="py-6 text-center text-xs text-zinc-400">No buckets created yet.</p>
        ) : (
          <div className="space-y-3">
            {buckets.map((b) => {
              const pct = Math.round((b.total_size_bytes / maxBytes) * 100);
              return (
                <div
                  key={b.name}
                  onClick={() => selectBucket(b.name, true)}
                  className="cursor-pointer space-y-1.5 rounded-lg p-2 transition hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-medium">
                      <HardDrive className="h-3.5 w-3.5 text-zinc-400" />
                      {b.name}
                    </span>
                    <span className="text-zinc-500">
                      {b.object_count} files · {formatBytes(b.total_size_bytes)}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-indigo-500"
                      style={{ width: `${Math.max(2, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export const NotificationsPage: React.FC = () => {
  const { ws, updateWs, prefs } = useApp();

  const markAllRead = () => {
    updateWs((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  };

  const clearAll = () => {
    updateWs((prev) => ({ ...prev, notifications: [] }));
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <Bell className="h-5 w-5 text-indigo-500" />
            Notifications
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Client-side encryption, upload, and security alerts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={markAllRead}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800"
          >
            <CheckCheck className="h-3.5 w-3.5" /> Mark all read
          </button>
          <button
            type="button"
            onClick={clearAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-rose-500 hover:bg-rose-50 dark:border-zinc-800 dark:hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/60">
        {ws.notifications.length === 0 ? (
          <p className="py-12 text-center text-xs text-zinc-400">No notifications yet.</p>
        ) : (
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {ws.notifications.map((n) => (
              <div
                key={n.id}
                className={`flex items-start justify-between gap-4 p-4 ${
                  n.read ? "opacity-75" : "bg-indigo-500/5"
                }`}
              >
                <div>
                  <div className="text-xs font-semibold">{n.title}</div>
                  <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{n.message}</div>
                </div>
                <span className="shrink-0 text-[11px] text-zinc-400">
                  {formatDateWithPrefs(n.createdAt, prefs)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
