import React, { useEffect, useMemo } from "react";
import {
  Activity,
  ArrowUpRight,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Lock,
  Pin,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import {
  cacheKeyFor,
  classifyObject,
  formatBytes,
  formatDateWithPrefs,
  greetText,
} from "../lib/format";

interface DashboardPageProps {
  onOpenCreateBucket: () => void;
  onTriggerUpload: () => void;
  onOpenLightbox: (bucket: string, key: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onOpenCreateBucket,
  onTriggerUpload,
  onOpenLightbox,
}) => {
  const {
    user,
    buckets,
    activeBucket,
    objects,
    objectsBucket,
    ws,
    prefs,
    previewCache,
    detectedTypes,
    cacheVersion,
    fetchDecryptedBlob,
    selectBucket,
    setPage,
    togglePinBucket,
  } = useApp();

  const displayName = ws.displayName || user?.username || "there";
  const quotaPct = user?.quota_bytes
    ? Math.min(100, Math.round((user.used_bytes / user.quota_bytes) * 100))
    : 0;
  const totalObjects = buckets.reduce((acc, b) => acc + b.object_count, 0);

  // Recent photos in the active bucket for Google Photos strip
  const photoItems = useMemo(() => {
    if (!activeBucket || objectsBucket !== activeBucket) return [];
    return objects
      .filter((o) => {
        const cKey = cacheKeyFor(activeBucket, o);
        return classifyObject(o, detectedTypes.get(cKey)) === "photos";
      })
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .slice(0, 6);
  }, [activeBucket, objects, objectsBucket, detectedTypes]);

  useEffect(() => {
    if (!prefs.showThumbnails || !prefs.autoPreview || !photoItems.length) return;
    let cancelled = false;
    (async () => {
      for (const obj of photoItems) {
        if (cancelled) break;
        const cKey = cacheKeyFor(activeBucket, obj);
        if (previewCache.has(cKey) || obj.size_bytes > 15 * 1024 * 1024) continue;
        await fetchDecryptedBlob(obj, activeBucket).catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [photoItems, activeBucket, prefs.showThumbnails, prefs.autoPreview, previewCache, fetchDecryptedBlob]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 border-b border-zinc-200/70 pb-4 dark:border-white/[0.06] sm:flex-row sm:items-end sm:justify-between sm:pb-5">
        <div>
            <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
            <span className="anim-vault-pulse h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Vault unlocked · RAM-only session key
          </div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {greetText()}, {displayName}
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            AES-256-GCM-CHUNKED-V1 zero-knowledge workspace
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button
            type="button"
            onClick={onOpenCreateBucket}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium shadow-xs transition hover:bg-zinc-50 dark:border-white/[0.08] dark:bg-zinc-900 dark:hover:bg-zinc-800 sm:py-1.5"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New bucket
          </button>
          <button
            type="button"
            onClick={onTriggerUpload}
            className="btn-sheen hover-bounce-icon inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 px-3.5 py-2 text-xs font-medium text-white shadow-sm shadow-indigo-500/25 transition hover:from-indigo-500 hover:to-violet-500 sm:py-1.5"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload files
          </button>
        </div>
      </div>

      {/* Google Photos Live Filmstrip */}
      {photoItems.length > 0 && (
        <section className="space-y-2.5" data-cache={cacheVersion}>
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              <ImageIcon className="h-3.5 w-3.5 text-indigo-400" />
              Recent Encrypted Photos · {activeBucket}
            </h2>
            <button
              type="button"
              onClick={() => setPage("photos")}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-500 hover:text-indigo-400"
            >
              Open gallery <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {photoItems.map((obj) => {
              const cKey = cacheKeyFor(activeBucket, obj);
              const preview = previewCache.get(cKey);
              return (
                <button
                  key={cKey}
                  type="button"
                  onClick={() => onOpenLightbox(activeBucket, obj.key)}
                  className="card-spring group relative aspect-square overflow-hidden rounded-xl border border-zinc-200/80 bg-zinc-100 hover:border-indigo-500/40 dark:border-white/[0.06] dark:bg-zinc-900"
                >
                  {preview?.url ? (
                    <img
                      src={preview.url}
                      alt={obj.key}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="anim-shimmer h-full w-full" />
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-1.5 opacity-0 transition group-hover:opacity-100">
                    <div className="truncate text-left text-[10px] font-medium text-white">
                      {obj.key.split("/").pop()}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Bento Stat Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-4">
        <div className="card-spring anim-fade-up anim-delay-1 rounded-xl border border-zinc-200 bg-white p-3.5 hover:border-indigo-500/40 dark:border-white/[0.07] dark:bg-white/[0.02] sm:p-4">
          <div className="flex items-center justify-between text-[11px] text-zinc-500 sm:text-xs">
            <span>Storage Used</span>
            <HardDrive className="h-3.5 w-3.5 text-indigo-400 sm:h-4 sm:w-4" />
          </div>
          <div className="mt-1.5 text-lg font-semibold tracking-tight sm:mt-2 sm:text-2xl">
            {formatBytes(user?.used_bytes || 0)}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            <div
              className="anim-bar-fill h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500"
              style={{ width: `${Math.max(quotaPct, user?.used_bytes ? 2 : 0)}%` }}
            />
          </div>
          <div className="mt-1.5 text-[10px] text-zinc-400 sm:text-[11px]">
            {quotaPct}% of {formatBytes(user?.quota_bytes || 0)}
          </div>
        </div>

        <div className="card-spring anim-fade-up anim-delay-2 rounded-xl border border-zinc-200 bg-white p-3.5 hover:border-indigo-500/40 dark:border-white/[0.07] dark:bg-white/[0.02] sm:p-4">
          <div className="flex items-center justify-between text-[11px] text-zinc-500 sm:text-xs">
            <span>Buckets</span>
            <FolderPlus className="h-3.5 w-3.5 text-violet-400 sm:h-4 sm:w-4" />
          </div>
          <div className="mt-1.5 text-lg font-semibold tracking-tight sm:mt-2 sm:text-2xl">{buckets.length}</div>
          <div className="mt-1.5 text-[10px] text-zinc-400 sm:text-[11px]">
            {buckets.filter((b) => b.visibility === "public_read").length} public ·{" "}
            {buckets.filter((b) => b.visibility === "private").length} private
          </div>
        </div>

        <div className="card-spring anim-fade-up anim-delay-3 rounded-xl border border-zinc-200 bg-white p-3.5 hover:border-indigo-500/40 dark:border-white/[0.07] dark:bg-white/[0.02] sm:p-4">
          <div className="flex items-center justify-between text-[11px] text-zinc-500 sm:text-xs">
            <span>Encrypted Objects</span>
            <Lock className="h-3.5 w-3.5 text-emerald-400 sm:h-4 sm:w-4" />
          </div>
          <div className="mt-1.5 text-lg font-semibold tracking-tight sm:mt-2 sm:text-2xl">{totalObjects}</div>
          <div className="mt-1.5 text-[10px] text-zinc-400 sm:text-[11px]">
            {ws.starred.length} starred · {ws.recent.length} recent
          </div>
        </div>

        <div className="card-spring anim-fade-up anim-delay-4 rounded-xl border border-zinc-200 bg-white p-3.5 hover:border-indigo-500/40 dark:border-white/[0.07] dark:bg-white/[0.02] sm:p-4">
          <div className="flex items-center justify-between text-[11px] text-zinc-500 sm:text-xs">
            <span>Security Posture</span>
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 sm:h-4 sm:w-4" />
          </div>
          <div className="mt-1.5 text-lg font-semibold tracking-tight sm:mt-2 sm:text-2xl">Zero-Knowledge</div>
          <div className="mt-1.5 text-[10px] text-zinc-400 sm:text-[11px]">
            {user?.totp_enabled ? "2FA Enabled" : "2FA Off"} · Client-side keys
          </div>
        </div>
      </div>

      {/* Buckets + Activity */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-zinc-200 bg-white p-5 dark:border-white/[0.07] dark:bg-white/[0.02]">
          <div className="mb-3.5 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Your Buckets</h2>
            <button
              type="button"
              onClick={() => setPage("files")}
              className="text-xs text-indigo-500 hover:underline"
            >
              Browse files →
            </button>
          </div>
          {buckets.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-200 p-8 text-center dark:border-zinc-800">
              <p className="text-xs text-zinc-500">
                Create your first bucket to start storing encrypted files.
              </p>
              <button
                type="button"
                onClick={onOpenCreateBucket}
                className="mt-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Create bucket
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {buckets.map((b) => {
                const pinned = ws.pinnedBuckets.includes(b.name);
                return (
                  <div
                    key={b.name}
                    onClick={() => selectBucket(b.name, true)}
                    className="group flex cursor-pointer items-center justify-between rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-3.5 transition hover:border-indigo-500/40 hover:bg-zinc-100/70 dark:border-white/[0.06] dark:bg-white/[0.02] dark:hover:bg-white/[0.05]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold">{b.name}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            b.visibility === "public_read"
                              ? "bg-emerald-500/10 text-emerald-500"
                              : "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                          }`}
                        >
                          {b.visibility === "public_read" ? "Public" : "Private"}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-500">
                        {b.object_count} objects · {formatBytes(b.total_size_bytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePinBucket(b.name);
                      }}
                      className={`rounded p-1 transition ${
                        pinned
                          ? "text-indigo-500"
                          : "text-zinc-400 opacity-0 group-hover:opacity-100"
                      }`}
                      title={pinned ? "Unpin" : "Pin bucket"}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Activity */}
        <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-white/[0.07] dark:bg-white/[0.02]">
          <div className="mb-3.5 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <Activity className="h-4 w-4 text-indigo-400" />
              Recent Activity
            </h2>
          </div>
          {ws.activity.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-400">
              Upload, preview, or share a file to see activity here.
            </p>
          ) : (
            <div className="space-y-3">
              {ws.activity.slice(0, 6).map((act) => (
                <div key={act.id} className="flex items-start gap-2.5 text-xs">
                  <span
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                      act.kind === "success"
                        ? "bg-emerald-500"
                        : act.kind === "error"
                        ? "bg-rose-500"
                        : "bg-indigo-400"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate">
                      <span className="font-medium">{act.action}</span>{" "}
                      <span className="text-zinc-500 dark:text-zinc-400">{act.target}</span>
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {formatDateWithPrefs(act.createdAt, prefs)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
