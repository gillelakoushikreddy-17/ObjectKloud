import React, { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  Lock,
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
        // Record recent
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
    showToast("Saved local file details", "success");
  };

  return (
    <div className="anim-fade-in fixed inset-0 z-50 flex flex-col bg-zinc-950/95 text-zinc-100 backdrop-blur-md">
      {/* Top Bar */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/80 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <h3 className="truncate text-xs font-medium sm:text-sm">{objectKey.split("/").pop()}</h3>
          <span className="hidden items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400 sm:inline-flex">
            <Lock className="h-3 w-3" /> AES-256-GCM
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={() => toggleStar(bucket, objectKey)}
            className="rounded-lg p-1.5 text-zinc-300 hover:bg-zinc-800 sm:p-2"
            title="Star"
          >
            <Star className={`h-4 w-4 ${isStarred ? "fill-amber-400 text-amber-400" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => onOpenShare(bucket, objectKey)}
            className="rounded-lg p-1.5 text-zinc-300 hover:bg-zinc-800 sm:p-2"
            title="Create share link"
          >
            <Share2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            className={`rounded-lg p-1.5 hover:bg-zinc-800 sm:p-2 ${
              showInfo ? "bg-zinc-800 text-indigo-400" : "text-zinc-300"
            }`}
            title="File info"
          >
            <Info className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => downloadObject(currentObj, bucket)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 p-1.5 text-xs font-medium text-white hover:bg-indigo-500 sm:px-3 sm:py-1.5"
            title="Download"
          >
            <Download className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Download</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const ok = await deleteObject(currentObj, bucket);
              if (ok) onClose();
            }}
            className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/15 sm:p-2"
            title="Delete"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white sm:ml-1 sm:p-2"
            title="Close (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Stage + Info Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex flex-1 items-center justify-center p-6">
          {currentIdx > 0 && (
            <button
              type="button"
              onClick={() => {
                const prev = list[currentIdx - 1];
                onNavigate(prev.bucket || bucket, prev.key);
              }}
              className="absolute left-4 z-10 rounded-full bg-black/60 p-2.5 text-white hover:bg-black/90"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          {loading ? (
            <div className="text-xs text-zinc-400">Decrypting in browser…</div>
          ) : error ? (
            <div className="max-w-md rounded-xl border border-rose-500/30 bg-rose-950/50 p-5 text-center text-xs text-rose-200">
              {error}
            </div>
          ) : preview?.mime.startsWith("image/") ? (
            <img
              key={preview.url}
              src={preview.url}
              alt={objectKey}
              className="anim-scale-in max-h-full max-w-full rounded-lg object-contain shadow-2xl"
            />
          ) : preview?.mime.startsWith("video/") ? (
            <video
              src={preview.url}
              controls
              autoPlay
              className="max-h-full max-w-full rounded-lg shadow-2xl"
            />
          ) : preview?.mime.startsWith("audio/") ? (
            <audio src={preview.url} controls autoPlay className="w-full max-w-md" />
          ) : preview?.mime === "application/pdf" ? (
            <iframe
              src={preview.url}
              title={objectKey}
              className="h-full w-full rounded-lg bg-white"
            />
          ) : textContent !== null ? (
            <pre className="max-h-full w-full max-w-4xl overflow-auto rounded-xl border border-zinc-800 bg-zinc-900 p-5 font-mono text-xs text-zinc-200">
              {textContent}
            </pre>
          ) : (
            <div className="text-center text-xs text-zinc-400">
              <p>Preview not available for {preview?.mime || currentObj.content_type}.</p>
              <button
                type="button"
                onClick={() => downloadObject(currentObj, bucket)}
                className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Download Decrypted File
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
              className="absolute right-4 z-10 rounded-full bg-black/60 p-2.5 text-white hover:bg-black/90"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Collapsible Info Panel (bottom sheet on mobile, right drawer on desktop) */}
        {showInfo && (
          <aside className="anim-info-drawer fixed inset-x-0 bottom-0 z-20 max-h-[65dvh] shrink-0 overflow-y-auto rounded-t-2xl border-t border-zinc-800 bg-zinc-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-xs shadow-2xl md:static md:w-80 md:max-h-none md:rounded-none md:border-l md:border-t-0">
            <div className="mb-4 flex items-center justify-between">
              <h4 className="text-sm font-semibold">File Details</h4>
              <button
                type="button"
                onClick={() => setShowInfo(false)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 md:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-400">Bucket</dt>
                <dd className="truncate font-medium">{bucket}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-400">Key</dt>
                <dd className="truncate font-mono">{objectKey}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-400">Size</dt>
                <dd>{formatBytes(currentObj.size_bytes)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-400">MIME</dt>
                <dd className="truncate">{preview?.mime || currentObj.content_type}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-400">Modified</dt>
                <dd>{formatDateWithPrefs(currentObj.updated_at, prefs)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-400">SHA-256</dt>
                <dd className="truncate font-mono text-[11px]">{currentObj.sha256 || "—"}</dd>
              </div>
            </dl>

            <div className="my-5 border-t border-zinc-800" />

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-zinc-400">Tags (comma-separated)</label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="photos, vacation, 2026"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-zinc-400">Private Note</label>
                <textarea
                  rows={3}
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  placeholder="Stored locally in this browser…"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                />
              </div>
              <button
                type="button"
                onClick={saveMeta}
                className="w-full rounded-lg bg-indigo-600 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Save details
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
