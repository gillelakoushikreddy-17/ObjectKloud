import React, { useEffect, useMemo } from "react";
import { ArrowRight, ArrowUpRight, Pin, Plus, Upload } from "lucide-react";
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

const StorageInstrumentGauge: React.FC<{
  usedBytes: number;
  quotaBytes: number;
  availableBytes: number;
  totalObjects: number;
  bucketCount: number;
}> = ({ usedBytes, quotaBytes, availableBytes, totalObjects, bucketCount }) => {
  const ratio = quotaBytes > 0 ? Math.min(1, usedBytes / quotaBytes) : 0;
  const pct = Math.round(ratio * 100);
  const r = 80;
  const circ = 2 * Math.PI * r;
  const visualRatio = Math.max(ratio, usedBytes > 0 ? 0.015 : 0);
  const dashOffset = circ * (1 - visualRatio);

  // Tip dot coordinates at end of arc sweep
  const tipAngle = (visualRatio * 360 - 90) * (Math.PI / 180);
  const tipX = 112 + r * Math.cos(tipAngle);
  const tipY = 112 + r * Math.sin(tipAngle);

  const ticks = Array.from({ length: 36 }, (_, i) => {
    const angle = (i / 36) * 360 - 90;
    const rad = (angle * Math.PI) / 180;
    const inner = i % 9 === 0 ? 90 : i % 3 === 0 ? 94 : 97;
    const outer = 103;
    return {
      x1: 112 + inner * Math.cos(rad),
      y1: 112 + inner * Math.sin(rad),
      x2: 112 + outer * Math.cos(rad),
      y2: 112 + outer * Math.sin(rad),
      major: i % 9 === 0,
    };
  });

  return (
    <div className="flex flex-col items-center justify-between gap-7 sm:flex-row lg:pl-6">
      <div className="relative h-[204px] w-[204px] shrink-0">
        <svg viewBox="0 0 224 224" className="h-full w-full" aria-label={`Storage usage ${pct}%`}>
          {ticks.map((t, idx) => (
            <line
              key={idx}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={t.major ? "var(--ink-secondary)" : "var(--rule-strong)"}
              strokeWidth={t.major ? "1.4" : "0.8"}
            />
          ))}
          <circle cx="112" cy="112" r="66" fill="none" stroke="var(--rule)" strokeWidth="0.6" strokeDasharray="2 5" />
          <circle cx="112" cy="112" r={r} fill="none" stroke="var(--rule)" strokeWidth="7" />
          <circle
            cx="112"
            cy="112"
            r={r}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="7"
            strokeLinecap="butt"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 112 112)"
            className="ok-arc-animate"
          />
          {usedBytes > 0 && (
            <circle
              cx={tipX}
              cy={tipY}
              r="4.5"
              fill="var(--accent)"
              stroke="var(--bg)"
              strokeWidth="2"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-serif-display text-5xl leading-none">{pct}%</span>
          <span className="ok-ink-muted font-mono-tech mt-1.5 text-[9px] uppercase tracking-[0.22em]">
            Allocated
          </span>
        </div>
      </div>

      <dl className="ok-rule grid w-full grid-cols-2 gap-x-6 gap-y-5 border-t pt-5 sm:flex-1 sm:border-l sm:border-t-0 sm:pl-7 sm:pt-0">
        <div>
          <dt className="ok-ink-muted font-mono-tech text-[9px] uppercase tracking-[0.18em]">
            Used
          </dt>
          <dd className="font-mono-tech mt-1 text-base font-medium">{formatBytes(usedBytes)}</dd>
        </div>
        <div>
          <dt className="ok-ink-muted font-mono-tech text-[9px] uppercase tracking-[0.18em]">
            Free
          </dt>
          <dd className="font-mono-tech mt-1 text-base font-medium">{formatBytes(availableBytes)}</dd>
        </div>
        <div>
          <dt className="ok-ink-muted font-mono-tech text-[9px] uppercase tracking-[0.18em]">
            Objects
          </dt>
          <dd className="font-mono-tech mt-1 text-base font-medium">{totalObjects}</dd>
        </div>
        <div>
          <dt className="ok-ink-muted font-mono-tech text-[9px] uppercase tracking-[0.18em]">
            Buckets
          </dt>
          <dd className="font-mono-tech mt-1 text-base font-medium">{bucketCount}</dd>
        </div>
      </dl>
    </div>
  );
};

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

  const displayName = ws.displayName || user?.username || "Archivist";
  const totalObjects = buckets.reduce((acc, b) => acc + b.object_count, 0);
  const todayLabel = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date());

  // Recent photos in active bucket for Contact Sheet filmstrip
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
    <div className="space-y-10 lg:space-y-12">
      {/* Top Asymmetric Editorial Spread */}
      <section className="ok-rule grid grid-cols-1 items-end gap-8 border-b pb-9 lg:grid-cols-12 lg:pb-11">
        <div className="lg:col-span-7">
          <div className="ok-ink-muted font-mono-tech mb-4 flex flex-wrap items-center gap-3 text-[10px] uppercase tracking-[0.18em]">
            <span>{todayLabel}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1.5" style={{ color: "var(--ok-green)" }}>
              <span
                className="ok-live-dot inline-block h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--ok-green)" }}
              />
              Vault Unsealed in RAM
            </span>
          </div>

          <h1 className="font-serif-display text-[clamp(2.8rem,6vw,5.25rem)] leading-[0.95] tracking-[-0.025em]">
            {greetText()},
            <br />
            <em className="ok-ink-2 italic">{displayName}.</em>
          </h1>

          <p className="ok-ink-2 mt-5 max-w-lg text-[14px] leading-relaxed">
            Client-side <span className="font-mono-tech text-[12px]">AES-256-GCM-CHUNKED-V1</span>{" "}
            session active. {user?.totp_enabled ? "Two-factor protection enabled." : "Enable 2FA in Settings for stronger sign-in security."}
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button type="button" onClick={onTriggerUpload} className="ok-btn-primary">
              <Upload className="h-3.5 w-3.5" />
              Deposit Files
            </button>
            <button type="button" onClick={onOpenCreateBucket} className="ok-btn-ghost">
              <Plus className="h-3.5 w-3.5" />
              New Bucket
            </button>
            <button
              type="button"
              onClick={() => setPage("photos")}
              className="ok-ink-2 font-mono-tech ml-1 inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.14em] transition hover:text-[var(--ink)]"
            >
              Contact Sheet <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="ok-enter ok-d1 lg:col-span-5">
          <StorageInstrumentGauge
            usedBytes={user?.used_bytes || 0}
            quotaBytes={user?.quota_bytes || 0}
            availableBytes={user?.available_bytes || 0}
            totalObjects={totalObjects}
            bucketCount={buckets.length}
          />
        </div>
      </section>

      {/* Contact Sheet Filmstrip (when photos exist) */}
      {photoItems.length > 0 && (
        <section className="ok-enter ok-d2 space-y-4" data-cache={cacheVersion}>
          <div className="flex items-baseline justify-between gap-4">
            <div className="flex items-baseline gap-3">
              <h2 className="font-serif-display text-2xl sm:text-3xl">Contact Sheet</h2>
              <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.18em]">
                {activeBucket} · Recent Frames
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPage("photos")}
              className="ok-accent-text font-mono-tech inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.16em] hover:underline"
            >
              View All <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {photoItems.map((obj, idx) => {
              const cKey = cacheKeyFor(activeBucket, obj);
              const preview = previewCache.get(cKey);
              return (
                <button
                  key={cKey}
                  type="button"
                  onClick={() => onOpenLightbox(activeBucket, obj.key)}
                  className="ok-surface ok-rule group flex flex-col overflow-hidden rounded-sm border p-1.5 text-left transition hover:border-[var(--accent)]"
                >
                  <div className="mb-1.5 flex items-center justify-between px-0.5 font-mono-tech text-[9px] uppercase tracking-[0.14em] ok-ink-muted">
                    <span>FR {String(idx + 1).padStart(2, "0")}</span>
                    <span>{formatBytes(obj.size_bytes)}</span>
                  </div>
                  <div className="relative aspect-[4/5] w-full overflow-hidden" style={{ backgroundColor: "var(--bg-recessed)" }}>
                    {preview?.url ? (
                      <img
                        src={preview.url}
                        alt={obj.key}
                        className="ok-fade h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.04]"
                      />
                    ) : (
                      <div className="ok-shimmer h-full w-full" />
                    )}
                  </div>
                  <div className="mt-1.5 truncate px-0.5 text-[11px] font-medium">
                    {obj.key.split("/").pop()}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Lower Asymmetric Directory + Activity Ledger */}
      <section className="ok-enter ok-d3 grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
        {/* Bucket Index Directory (Hairline rows — zero card clutter) */}
        <div className="lg:col-span-7">
          <div className="ok-rule flex items-baseline justify-between border-b pb-3">
            <h2 className="font-serif-display text-2xl sm:text-3xl">Bucket Directory</h2>
            <button
              type="button"
              onClick={onOpenCreateBucket}
              className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em] transition hover:text-[var(--ink)]"
            >
              + Provision
            </button>
          </div>

          {buckets.length === 0 ? (
            <div className="ok-rule border-b py-12 text-center">
              <p className="ok-ink-2 text-sm">No buckets have been provisioned yet.</p>
              <button type="button" onClick={onOpenCreateBucket} className="ok-btn-primary mt-4">
                Create First Bucket
              </button>
            </div>
          ) : (
            <ul className="ok-rule divide-y">
              {buckets.map((b, idx) => {
                const pinned = ws.pinnedBuckets.includes(b.name);
                return (
                  <li key={b.name}>
                    <div
                      onClick={() => selectBucket(b.name, true)}
                      className="ok-ledger-row group flex cursor-pointer items-center justify-between gap-4 py-4"
                    >
                      <div className="flex min-w-0 items-baseline gap-4">
                        <span className="ok-ink-muted font-mono-tech w-8 shrink-0 text-[11px]">
                          B{String(idx + 1).padStart(2, "0")}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2.5">
                            <span className="truncate font-serif-display text-2xl leading-none">
                              {b.name}
                            </span>
                            <span
                              className="font-mono-tech text-[9px] uppercase tracking-[0.16em]"
                              style={{
                                color:
                                  b.visibility === "public_read"
                                    ? "var(--ok-green)"
                                    : "var(--ink-muted)",
                              }}
                            >
                              {b.visibility === "public_read" ? "Public" : "Private"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-4">
                        <span className="ok-ink-muted font-mono-tech hidden text-[11px] sm:inline">
                          {b.object_count} obj
                        </span>
                        <span className="ok-ink-2 font-mono-tech text-[11px]">
                          {formatBytes(b.total_size_bytes)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePinBucket(b.name);
                          }}
                          className={`p-1 transition ${
                            pinned
                              ? "ok-accent-text"
                              : "ok-ink-muted opacity-0 group-hover:opacity-100"
                          }`}
                          title={pinned ? "Unpin" : "Pin bucket"}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <ArrowRight className="ok-ink-muted h-4 w-4 transition group-hover:translate-x-1 group-hover:text-[var(--ink)]" />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Encryption Ledger / Activity Tape */}
        <div className="lg:col-span-5">
          <div className="ok-rule flex items-baseline justify-between border-b pb-3">
            <h2 className="font-serif-display text-2xl sm:text-3xl">Activity Ledger</h2>
            <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
              Local Log
            </span>
          </div>

          {ws.activity.length === 0 ? (
            <div className="ok-rule border-b py-12 text-center">
              <p className="ok-ink-muted font-mono-tech text-[11px] uppercase tracking-[0.14em]">
                Awaiting first operation
              </p>
            </div>
          ) : (
            <ul className="ok-rule divide-y">
              {ws.activity.slice(0, 8).map((act) => (
                <li key={act.id} className="flex items-start justify-between gap-4 py-3 text-xs">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          act.kind === "success"
                            ? "var(--ok-green)"
                            : act.kind === "error"
                            ? "var(--ok-danger)"
                            : "var(--accent)",
                      }}
                    />
                    <div className="min-w-0">
                      <div className="truncate">
                        <span className="font-medium">{act.action}</span>{" "}
                        <span className="ok-ink-2">{act.target}</span>
                      </div>
                      {act.detail && (
                        <div className="ok-ink-muted font-mono-tech mt-0.5 text-[10px]">
                          {act.detail}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="ok-ink-muted font-mono-tech shrink-0 text-[10px]">
                    {formatDateWithPrefs(act.createdAt, prefs)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Recent Specimens (when user has opened files) */}
      {ws.recent.length > 0 && (
        <section className="ok-enter ok-d4 space-y-3">
          <div className="ok-rule flex items-baseline justify-between border-b pb-3">
            <h2 className="font-serif-display text-2xl sm:text-3xl">Recently Opened</h2>
            <button
              type="button"
              onClick={() => setPage("recent")}
              className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em] transition hover:text-[var(--ink)]"
            >
              Full History →
            </button>
          </div>
          <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
            {ws.recent.slice(0, 6).map((r) => (
              <button
                key={`${r.bucket}::${r.key}`}
                type="button"
                onClick={() => onOpenLightbox(r.bucket, r.key)}
                className="ok-ledger-row ok-rule flex items-baseline justify-between gap-3 border-b py-3 text-left"
              >
                <span className="truncate text-xs font-medium">{r.key.split("/").pop()}</span>
                <span className="ok-ink-muted font-mono-tech shrink-0 text-[10px]">
                  {r.bucket} · {formatBytes(r.size_bytes)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Architectural Keyboard Footer Strip */}
      <footer className="ok-rule ok-ink-muted font-mono-tech hidden items-center justify-between border-t pt-5 text-[10px] uppercase tracking-[0.16em] md:flex">
        <div className="flex items-center gap-6">
          <span>⌘K Command</span>
          <span>Click / Drop Deposit</span>
          <span>ESC Seal Viewing Room</span>
        </div>
        <span>Zero-Knowledge · AES-256-GCM</span>
      </footer>
    </div>
  );
};
