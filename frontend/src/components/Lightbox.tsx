import React, { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  Share2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { formatBytes, formatDateWithPrefs, objectRef } from "../lib/format";
import type { DecryptedPreview, StorageObject } from "../types";

interface LightboxProps {
  bucket: string;
  objectKey: string;
  list: StorageObject[];
  onClose: () => void;
  onNavigate: (bucket: string, key: string) => void;
  onOpenShare: (bucket: string, key: string) => void;
}

export const Lightbox: React.FC<LightboxProps> = ({
  bucket,
  objectKey,
  list,
  onClose,
  onNavigate,
  onOpenShare,
}) => {
  const {
    objects,
    fetchDecryptedBlob,
    downloadObject,
    deleteObject,
    toggleStar,
    ws,
    updateWs,
    prefs,
    showToast,
  } = useApp();

  const currentObj: StorageObject =
    list.find((o) => o.key === objectKey && (o.bucket || bucket) === bucket) ||
    objects.find((o) => o.key === objectKey) || {
      bucket,
      key: objectKey,
      size_bytes: 0,
      content_type: "application/octet-stream",
      etag: "",
      sha256: "",
      encryption: null,
      created_at: "",
      updated_at: "",
    };

  const [preview, setPreview] = useState<DecryptedPreview | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  const ref = objectRef(bucket, objectKey);
  const isStarred = ws.starred.includes(ref);

  const [tagsInput, setTagsInput] = useState((ws.tags[ref] || []).join(", "));
  const [descInput, setDescInput] = useState(ws.descriptions[ref] || "");

  useEffect(() => {
    setTagsInput((ws.tags[ref] || []).join(", "));
    setDescInput(ws.descriptions[ref] || "");
  }, [ref, ws.tags, ws.descriptions]);

  const currentIdx = list.findIndex(
    (o) => o.key === objectKey && (o.bucket || bucket) === bucket
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTextContent(null);
    setZoomed(false);

    (async () => {
      try {
        const res = await fetchDecryptedBlob(currentObj, bucket);
        if (cancelled) return;
        setPreview(res);
        if (
          res.mime.startsWith("text/") ||
          res.mime === "application/json" ||
          res.mime === "application/xml"
        ) {
          const txt = await res.blob.slice(0, 256 * 1024).text();
          if (!cancelled) setTextContent(txt);
        }
        updateWs((prev) => ({
          ...prev,
          recent: [
            {
              bucket,
              key: currentObj.key,
              size_bytes: currentObj.size_bytes,
              content_type: currentObj.content_type,
              encryption: currentObj.encryption,
              sha256: currentObj.sha256,
              updated_at: currentObj.updated_at || new Date().toISOString(),
              openedAt: new Date().toISOString(),
            },
            ...prev.recent.filter((r) => !(r.bucket === bucket && r.key === currentObj.key)),
          ].slice(0, 24),
        }));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Decryption failed.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bucket, objectKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key.toLowerCase() === "z") setZoomed((z) => !z);
      if (e.key.toLowerCase() === "i") setShowInfo((s) => !s);
      if (e.key === "ArrowLeft" && currentIdx > 0) {
        const prev = list[currentIdx - 1];
        onNavigate(prev.bucket || bucket, prev.key);
      }
      if (e.key === "ArrowRight" && currentIdx >= 0 && currentIdx < list.length - 1) {
        const next = list[currentIdx + 1];
        onNavigate(next.bucket || bucket, next.key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentIdx, list, bucket, onClose, onNavigate]);

  const saveMeta = () => {
    const parsedTags = tagsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    updateWs((prev) => ({
      ...prev,
      tags: { ...prev.tags, [ref]: parsedTags },
      descriptions: { ...prev.descriptions, [ref]: descInput.trim() },
    }));
    showToast("Saved dossier notes", "success");
  };

  return (
    <div
      className="ok-fade fixed inset-0 z-50 flex flex-col text-[#F4F1EA]"
      style={{ backgroundColor: "rgba(6, 6, 5, 0.97)" }}
    >
      {/* Viewing Room Masthead */}
      <div
        className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-3 sm:px-6"
        style={{ borderColor: "rgba(244,241,234,0.1)" }}
      >
        <div className="flex min-w-0 items-baseline gap-3">
          {currentIdx >= 0 && (
            <span className="font-mono-tech hidden text-[10px] tracking-[0.18em] text-[#9C988F] sm:inline">
              {String(currentIdx + 1).padStart(2, "0")} / {String(list.length).padStart(2, "0")}
            </span>
          )}
          <h3 className="truncate font-serif-display text-xl sm:text-2xl">
            {objectKey.split("/").pop()}
          </h3>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={() => toggleStar(bucket, objectKey)}
            className={`rounded p-1.5 transition hover:bg-white/10 ${isStarred ? "ok-accent-text" : "text-[#9C988F]"}`}
            title="Mark"
          >
            <Star className={`h-4 w-4 ${isStarred ? "fill-current" : ""}`} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => onOpenShare(bucket, objectKey)}
            className="rounded p-1.5 text-[#9C988F] transition hover:bg-white/10 hover:text-white"
            title="Share Link"
          >
            <Share2 className="h-4 w-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            className={`rounded p-1.5 transition hover:bg-white/10 ${showInfo ? "ok-accent-text bg-white/10" : "text-[#9C988F]"}`}
            title="Archival Dossier"
          >
            <Info className="h-4 w-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => downloadObject(currentObj, bucket)}
            className="ok-btn-primary ml-1 px-2.5 py-1.5 sm:px-3.5"
            title="Download Decrypted"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline font-mono-tech text-[10px] uppercase tracking-[0.14em]">
              Download
            </span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const ok = await deleteObject(currentObj, bucket);
              if (ok) onClose();
            }}
            className="rounded p-1.5 text-[#E25A46] transition hover:bg-white/10"
            title="Delete"
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-1 rounded p-1.5 text-[#9C988F] transition hover:bg-white/10 hover:text-white"
            title="Close (Esc)"
          >
            <X className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Stage + Archival Dossier */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex flex-1 items-center justify-center p-4 sm:p-8">
          {currentIdx > 0 && (
            <button
              type="button"
              onClick={() => {
                const prev = list[currentIdx - 1];
                onNavigate(prev.bucket || bucket, prev.key);
              }}
              className="absolute left-3 z-10 rounded-full border border-white/15 bg-black/60 p-2.5 text-white transition hover:border-white/40 sm:left-6"
              aria-label="Previous"
            >
              <ChevronLeft className="h-5 w-5" strokeWidth={1.5} />
            </button>
          )}

          {loading ? (
            <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#9C988F]">
              Decrypting specimen in RAM…
            </span>
          ) : error ? (
            <div className="max-w-md border border-[#E25A46]/40 bg-[#E25A46]/10 p-6 text-center text-xs text-[#F4F1EA]">
              {error}
            </div>
          ) : preview?.mime.startsWith("image/") ? (
            <img
              key={preview.url}
              src={preview.url}
              alt={objectKey}
              onClick={() => setZoomed((z) => !z)}
              className={`ok-dialog-in shadow-2xl transition-transform duration-300 ease-out ${
                zoomed
                  ? "max-h-none max-w-none cursor-zoom-out scale-125"
                  : "max-h-full max-w-full cursor-zoom-in object-contain"
              }`}
            />
          ) : preview?.mime.startsWith("video/") ? (
            <video src={preview.url} controls autoPlay className="max-h-full max-w-full shadow-2xl" />
          ) : preview?.mime.startsWith("audio/") ? (
            <audio src={preview.url} controls autoPlay className="w-full max-w-md" />
          ) : preview?.mime === "application/pdf" ? (
            <iframe src={preview.url} title={objectKey} className="h-full w-full bg-white" />
          ) : textContent !== null ? (
            <pre className="font-mono-tech max-h-full w-full max-w-4xl overflow-auto border border-white/10 bg-[#11110F] p-6 text-xs leading-relaxed text-[#E9E5DC]">
              {textContent}
            </pre>
          ) : (
            <div className="text-center">
              <p className="font-serif-display text-2xl">No visual preview available</p>
              <p className="font-mono-tech mt-2 text-[11px] text-[#9C988F]">
                {preview?.mime || currentObj.content_type}
              </p>
              <button
                type="button"
                onClick={() => downloadObject(currentObj, bucket)}
                className="ok-btn-primary mt-5"
              >
                Download Decrypted
              </button>
            </div>
          )}

          {currentIdx >= 0 && currentIdx < list.length - 1 && (
            <button
              type="button"
              onClick={() => {
                const next = list[currentIdx + 1];
                onNavigate(next.bucket || bucket, next.key);
              }}
              className="absolute right-3 z-10 rounded-full border border-white/15 bg-black/60 p-2.5 text-white transition hover:border-white/40 sm:right-6"
              aria-label="Next"
            >
              <ChevronRight className="h-5 w-5" strokeWidth={1.5} />
            </button>
          )}
        </div>

        {/* Archival Dossier (Mobile bottom sheet / Desktop side panel) */}
        {showInfo && (
          <aside
            className="ok-info-panel fixed inset-x-0 bottom-0 z-20 max-h-[65dvh] shrink-0 overflow-y-auto border-t bg-[#11110F] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-xs md:static md:w-80 md:max-h-none md:border-l md:border-t-0"
            style={{ borderColor: "rgba(244,241,234,0.12)" }}
          >
            <div className="mb-5 flex items-center justify-between">
              <h4 className="font-serif-display text-2xl">Archival Dossier</h4>
              <button
                type="button"
                onClick={() => setShowInfo(false)}
                className="text-[#9C988F] hover:text-white md:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <dl className="divide-y font-mono-tech text-[11px]" style={{ borderColor: "rgba(244,241,234,0.08)" }}>
              <div className="flex justify-between gap-2 py-2.5">
                <dt className="text-[#6E6A61] uppercase">Bucket</dt>
                <dd className="truncate">{bucket}</dd>
              </div>
              <div className="flex justify-between gap-2 py-2.5">
                <dt className="text-[#6E6A61] uppercase">Key</dt>
                <dd className="truncate">{objectKey}</dd>
              </div>
              <div className="flex justify-between gap-2 py-2.5">
                <dt className="text-[#6E6A61] uppercase">Size</dt>
                <dd>{formatBytes(currentObj.size_bytes)}</dd>
              </div>
              <div className="flex justify-between gap-2 py-2.5">
                <dt className="text-[#6E6A61] uppercase">Type</dt>
                <dd className="truncate">{preview?.mime || currentObj.content_type}</dd>
              </div>
              <div className="flex justify-between gap-2 py-2.5">
                <dt className="text-[#6E6A61] uppercase">Modified</dt>
                <dd>{formatDateWithPrefs(currentObj.updated_at, prefs)}</dd>
              </div>
              <div className="flex flex-col gap-1 py-2.5">
                <dt className="text-[#6E6A61] uppercase">SHA-256 Digest</dt>
                <dd className="break-all text-[10px] text-[#9C988F]">
                  {currentObj.sha256 || "—"}
                </dd>
              </div>
            </dl>

            <div className="mt-6 space-y-4">
              <div>
                <label className="font-mono-tech block text-[10px] uppercase tracking-[0.16em] text-[#6E6A61]">
                  Local Tags
                </label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="archive, plates, 2026"
                  className="mt-1 w-full border-0 border-b border-white/20 bg-transparent py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="font-mono-tech block text-[10px] uppercase tracking-[0.16em] text-[#6E6A61]">
                  Private Note
                </label>
                <textarea
                  rows={3}
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  placeholder="Stored strictly in this browser…"
                  className="mt-1 w-full border border-white/15 bg-black/30 p-2.5 text-xs text-white outline-none focus:border-[var(--accent)]"
                />
              </div>
              <button type="button" onClick={saveMeta} className="ok-btn-primary w-full">
                Save Dossier Notes
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Viewing Room Keystroke & Frame Scrubbing Strip */}
      <div
        className="flex h-10 shrink-0 items-center justify-between border-t px-4 font-mono-tech text-[10px] uppercase tracking-[0.14em] text-[#6E6A61] sm:px-6"
        style={{ borderColor: "rgba(244,241,234,0.08)" }}
      >
        <div className="hidden items-center gap-5 sm:flex">
          <span>← / → Navigate</span>
          <span>Z Zoom</span>
          <span>I Dossier</span>
          <span>ESC Close</span>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {list.slice(0, 16).map((item, idx) => (
            <button
              key={`${item.bucket || bucket}::${item.key}`}
              type="button"
              onClick={() => onNavigate(item.bucket || bucket, item.key)}
              title={item.key.split("/").pop()}
              className={`h-1.5 rounded-full transition-all ${
                idx === currentIdx ? "ok-accent-bg w-5" : "w-1.5 bg-white/25 hover:bg-white/55"
              }`}
            />
          ))}
        </div>
        <span className="truncate">{formatBytes(currentObj.size_bytes)}</span>
      </div>
    </div>
  );
};
