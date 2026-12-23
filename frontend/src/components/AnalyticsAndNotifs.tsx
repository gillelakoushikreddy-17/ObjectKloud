import React from "react";
import { ArrowRight, CheckCheck, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { formatBytes, formatDateWithPrefs } from "../lib/format";

const SEGMENT_COLORS = ["#e85d2a", "#4d8b74", "#2e8bc0", "#c99736", "#9c988f", "#b8e03c"];

export const AnalyticsPage: React.FC = () => {
  const { user, buckets, selectBucket } = useApp();
  const [hoveredBucket, setHoveredBucket] = React.useState<string | null>(null);
  const totalUsed = user?.used_bytes || 0;
  const totalQuota = user?.quota_bytes || 1;
  const quotaPct = Math.min(100, Math.round((totalUsed / totalQuota) * 100));
  const totalBucketBytes = Math.max(
    1,
    buckets.reduce((sum, b) => sum + b.total_size_bytes, 0)
  );
  const hoveredObj = buckets.find((b) => b.name === hoveredBucket) || null;

  return (
    <div className="space-y-10">
      <header className="ok-rule border-b pb-5">
        <div className="ok-ink-muted font-mono-tech mb-2 text-[10px] uppercase tracking-[0.18em]">
          06 / Capacity &amp; Footprint
        </div>
        <h1 className="font-serif-display text-4xl leading-none sm:text-5xl">Telemetry</h1>
      </header>

      {/* Big Typographic Metric Band (Zero generic boxed cards) */}
      <section className="ok-rule grid grid-cols-1 gap-6 border-b pb-8 sm:grid-cols-3 sm:gap-0 sm:divide-x">
        <div className="sm:pr-8">
          <div className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            Allocated
          </div>
          <div className="font-serif-display mt-2 text-5xl leading-none">
            {formatBytes(totalUsed)}
          </div>
          <div className="ok-ink-muted font-mono-tech mt-2 text-[11px]">{quotaPct}% of quota</div>
        </div>
        <div className="sm:px-8">
          <div className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            Remaining
          </div>
          <div className="font-serif-display mt-2 text-5xl leading-none">
            {formatBytes(user?.available_bytes || 0)}
          </div>
          <div className="ok-ink-muted font-mono-tech mt-2 text-[11px]">
            Limit {formatBytes(user?.quota_bytes || 0)}
          </div>
        </div>
        <div className="sm:pl-8">
          <div className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            Specimens
          </div>
          <div className="font-serif-display mt-2 text-5xl leading-none">
            {buckets.reduce((s, b) => s + b.object_count, 0)}
          </div>
          <div className="ok-ink-muted font-mono-tech mt-2 text-[11px]">
            Across {buckets.length} bucket{buckets.length === 1 ? "" : "s"}
          </div>
        </div>
      </section>

      {/* Custom Proportional Storage Allocation Strip */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h2 className="font-serif-display text-2xl sm:text-3xl">Distribution</h2>
          <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            {hoveredObj
              ? `${hoveredObj.name} · ${formatBytes(hoveredObj.total_size_bytes)} (${Math.round((hoveredObj.total_size_bytes / totalBucketBytes) * 100)}%)`
              : "Proportional Share"}
          </span>
        </div>

        <div
          className="ok-rule flex h-10 w-full overflow-hidden rounded-sm border"
          style={{ backgroundColor: "var(--bg-recessed)" }}
          onMouseLeave={() => setHoveredBucket(null)}
        >
          {buckets.map((b, idx) => {
            const w = (b.total_size_bytes / totalBucketBytes) * 100;
            if (w <= 0) return null;
            const dimmed = hoveredBucket !== null && hoveredBucket !== b.name;
            return (
              <div
                key={b.name}
                onMouseEnter={() => setHoveredBucket(b.name)}
                onClick={() => selectBucket(b.name, true)}
                title={`${b.name}: ${formatBytes(b.total_size_bytes)}`}
                style={{
                  width: `${Math.max(1.5, w)}%`,
                  backgroundColor: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
                  opacity: dimmed ? 0.28 : 1,
                }}
                className="h-full cursor-pointer transition-all duration-300"
              />
            );
          })}
        </div>

        {/* Hairline Telemetry Ledger */}
        {buckets.length === 0 ? (
          <p className="ok-ink-muted font-mono-tech py-10 text-center text-[11px] uppercase tracking-[0.14em]">
            No namespaces provisioned
          </p>
        ) : (
          <ul className="ok-rule divide-y border-t" onMouseLeave={() => setHoveredBucket(null)}>
            {buckets.map((b, idx) => {
              const color = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
              const pct = Math.round((b.total_size_bytes / totalBucketBytes) * 100);
              const dimmed = hoveredBucket !== null && hoveredBucket !== b.name;
              return (
                <li key={b.name} onMouseEnter={() => setHoveredBucket(b.name)}>
                  <button
                    type="button"
                    onClick={() => selectBucket(b.name, true)}
                    style={{ opacity: dimmed ? 0.45 : 1 }}
                    className="ok-ledger-row group flex w-full items-center justify-between gap-4 py-4 text-left transition-opacity duration-200"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                      <span className="truncate font-serif-display text-2xl">{b.name}</span>
                      <span className="ok-ink-muted font-mono-tech text-[10px] uppercase">
                        {b.visibility === "public_read" ? "Public" : "Private"}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-5 font-mono-tech text-[11px]">
                      <span className="ok-ink-muted hidden sm:inline">{b.object_count} obj</span>
                      <span className="ok-ink-2">{formatBytes(b.total_size_bytes)}</span>
                      <span className="w-10 text-right">{pct}%</span>
                      <ArrowRight className="ok-ink-muted h-3.5 w-3.5 transition group-hover:translate-x-1 group-hover:text-[var(--ink)]" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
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
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="ok-rule flex flex-wrap items-end justify-between gap-4 border-b pb-5">
        <div>
          <div className="ok-ink-muted font-mono-tech mb-2 text-[10px] uppercase tracking-[0.18em]">
            07 / System Log
          </div>
          <h1 className="font-serif-display text-4xl leading-none sm:text-5xl">Notifications</h1>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={markAllRead} className="ok-btn-ghost">
            <CheckCheck className="h-3.5 w-3.5" /> Mark Read
          </button>
          <button
            type="button"
            onClick={clearAll}
            className="ok-btn-ghost"
            style={{ color: "var(--ok-danger)" }}
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        </div>
      </header>

      {ws.notifications.length === 0 ? (
        <p className="ok-ink-muted font-mono-tech py-16 text-center text-[11px] uppercase tracking-[0.16em]">
          All clear — no pending alerts
        </p>
      ) : (
        <ul className="ok-rule divide-y border-b">
          {ws.notifications.map((n) => (
            <li
              key={n.id}
              className={`flex items-start justify-between gap-4 py-4 ${n.read ? "opacity-60" : ""}`}
            >
              <div className="flex items-start gap-3">
                <span
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      n.kind === "error"
                        ? "var(--ok-danger)"
                        : n.kind === "success"
                        ? "var(--ok-green)"
                        : "var(--accent)",
                  }}
                />
                <div>
                  <div className="text-sm font-medium">{n.title}</div>
                  <div className="ok-ink-2 mt-0.5 text-xs">{n.message}</div>
                </div>
              </div>
              <span className="ok-ink-muted font-mono-tech shrink-0 text-[10px]">
                {formatDateWithPrefs(n.createdAt, prefs)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
