import React, { useEffect, useMemo, useState } from "react";
import {
  CheckSquare,
  ChevronRight,
  Copy,
  Download,
  Eye,
  File as FileIcon,
  FileCode,
  FileText,
  Film,
  Folder,
  Globe,
  HardDrive,
  LayoutGrid,
  List,
  Lock,
  Music,
  Share2,
  Square,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { apiFetch } from "../lib/api";
import {
  baseName,
  cacheKeyFor,
  classifyObject,
  formatBytes,
  formatDateGroup,
  formatDateWithPrefs,
  objectRef,
} from "../lib/format";
import type { StorageObject } from "../types";

interface FilesPageProps {
  mode: "files" | "photos" | "recent" | "starred";
  searchQuery: string;
  onOpenLightbox: (bucket: string, key: string, list?: StorageObject[]) => void;
  onOpenShareModal: (bucket: string, key: string) => void;
  onOpenCreateBucket: () => void;
  onTriggerUpload: () => void;
}

export const FilesPage: React.FC<FilesPageProps> = ({
  mode,
  searchQuery,
  onOpenLightbox,
  onOpenShareModal,
  onOpenCreateBucket,
  onTriggerUpload,
}) => {
  const {
    user,
    token,
    buckets,
    publicBuckets,
    activeBucket,
    objects,
    objectsBucket,
    currentFolder,
    setCurrentFolder,
    loadingObjects,
    prefs,
    updatePrefs,
    ws,
    previewCache,
    detectedTypes,
    cacheVersion,
    fetchDecryptedBlob,
    downloadObject,
    deleteObject,
    toggleStar,
    refreshAll,
    showToast,
  } = useApp();

  const [filterType, setFilterType] = useState<"all" | "photos" | "videos" | "docs">(
    mode === "photos" ? "photos" : "all"
  );
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    obj: StorageObject;
    bucket: string;
  } | null>(null);

  useEffect(() => {
    setFilterType(mode === "photos" ? "photos" : "all");
    setSelectedKeys(new Set());
  }, [mode, activeBucket, currentFolder]);

  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const activeBucketObj = useMemo(
    () => [...buckets, ...publicBuckets].find((b) => b.name === activeBucket) || null,
    [buckets, publicBuckets, activeBucket]
  );
  const isOwner = Boolean(activeBucketObj && user && activeBucketObj.owner_id === user.id);

  // Build folder + file list depending on mode
  const { folders, items } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    if (mode === "recent") {
      const recentObjs: StorageObject[] = ws.recent
        .filter((r) => !q || r.key.toLowerCase().includes(q) || r.bucket.toLowerCase().includes(q))
        .map((r) => ({
          bucket: r.bucket,
          key: r.key,
          size_bytes: r.size_bytes,
          content_type: r.content_type,
          etag: "",
          sha256: r.sha256,
          encryption: r.encryption,
          created_at: r.updated_at,
          updated_at: r.updated_at,
        }));
      return { folders: [] as string[], items: recentObjs };
    }

    if (mode === "starred") {
      const starredObjs: StorageObject[] = ws.starred
        .map((ref) => {
          const [b, ...rest] = ref.split("::");
          const k = rest.join("::");
          const found = objects.find((o) => o.key === k && (o.bucket || activeBucket) === b);
          if (found) return { ...found, bucket: b };
          return {
            bucket: b,
            key: k,
            size_bytes: 0,
            content_type: "application/octet-stream",
            etag: "",
            sha256: "",
            encryption: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
        })
        .filter((o) => !q || o.key.toLowerCase().includes(q));
      return { folders: [] as string[], items: starredObjs };
    }

    // Standard bucket view ("files" or "photos")
    if (objectsBucket !== activeBucket) {
      return { folders: [] as string[], items: [] as StorageObject[] };
    }
    const folderSet = new Set<string>();
    let filtered = objects.filter((o) => {
      if (mode === "files" && currentFolder && !o.key.startsWith(currentFolder)) return false;
      if (mode === "files" && !q) {
        const rel = currentFolder ? o.key.slice(currentFolder.length) : o.key;
        const slashIdx = rel.indexOf("/");
        if (slashIdx !== -1) {
          folderSet.add(`${currentFolder}${rel.slice(0, slashIdx + 1)}`);
          return false;
        }
      }
      if (q) {
        const ref = objectRef(activeBucket, o.key);
        const tags = (ws.tags[ref] || []).join(" ").toLowerCase();
        if (!o.key.toLowerCase().includes(q) && !tags.includes(q)) return false;
      }
      const cKey = cacheKeyFor(activeBucket, o);
      const cat = classifyObject(o, detectedTypes.get(cKey));
      if (filterType === "photos") return cat === "photos";
      if (filterType === "videos") return cat === "videos";
      if (filterType === "docs") return cat !== "photos" && cat !== "videos";
      return true;
    });

    filtered = [...filtered].sort((a, b) => {
      switch (prefs.sortBy) {
        case "date_asc":
          return new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime();
        case "name_asc":
          return a.key.localeCompare(b.key);
        case "name_desc":
          return b.key.localeCompare(a.key);
        case "size_desc":
          return b.size_bytes - a.size_bytes;
        case "size_asc":
          return a.size_bytes - b.size_bytes;
        default:
          return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      }
    });

    return { folders: Array.from(folderSet).sort(), items: filtered };
  }, [
    mode,
    objects,
    objectsBucket,
    currentFolder,
    searchQuery,
    filterType,
    prefs.sortBy,
    activeBucket,
    ws.recent,
    ws.starred,
    ws.tags,
    detectedTypes,
  ]);

  // Auto-decrypt image thumbnails in background (only when objects match activeBucket)
  useEffect(() => {
    if (!prefs.showThumbnails || !prefs.autoPreview) return;
    if ((mode === "files" || mode === "photos") && objectsBucket !== activeBucket) return;
    let cancelled = false;
    const queue = items.filter((obj) => {
      const b = obj.bucket || activeBucket;
      const cKey = cacheKeyFor(b, obj);
      if (previewCache.has(cKey)) return false;
      if (obj.size_bytes > 15 * 1024 * 1024) return false;
      const cat = classifyObject(obj, detectedTypes.get(cKey));
      return cat === "photos";
    });

    (async () => {
      for (const obj of queue.slice(0, 24)) {
        if (cancelled) break;
        const b = obj.bucket || activeBucket;
        await fetchDecryptedBlob(obj, b).catch(() => {});
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [items, mode, activeBucket, objectsBucket, prefs.showThumbnails, prefs.autoPreview, previewCache, detectedTypes, fetchDecryptedBlob]);

  // Group items by date for Google Photos aesthetic in Grid mode
  const dateGroups = useMemo(() => {
    const groups: { label: string; objs: StorageObject[] }[] = [];
    const map = new Map<string, StorageObject[]>();
    for (const obj of items) {
      const label = formatDateGroup(obj.updated_at);
      if (!map.has(label)) {
        const arr: StorageObject[] = [];
        map.set(label, arr);
        groups.push({ label, objs: arr });
      }
      map.get(label)!.push(obj);
    }
    return groups;
  }, [items]);

  const toggleVisibility = async () => {
    if (!activeBucketObj || !isOwner) return;
    const nextVis = activeBucketObj.visibility === "public_read" ? "private" : "public_read";
    try {
      await apiFetch(`/buckets/${encodeURIComponent(activeBucketObj.name)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visibility: nextVis }),
        token,
      });
      showToast(
        `Bucket '${activeBucketObj.name}' is now ${nextVis === "public_read" ? "Public Read" : "Private"}.`,
        "success"
      );
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update visibility.", "error");
    }
  };

  const handleDeleteBucket = async () => {
    if (!activeBucketObj || !isOwner) return;
    if (!window.confirm(`Delete empty bucket "${activeBucketObj.name}"?`)) return;
    try {
      await apiFetch(`/buckets/${encodeURIComponent(activeBucketObj.name)}`, {
        method: "DELETE",
        token,
      });
      showToast(`Deleted bucket '${activeBucketObj.name}'.`, "success");
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to delete bucket.", "error");
    }
  };

  const toggleSelect = (ref: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(ref)) next.delete(ref);
      else next.add(ref);
      return next;
    });
  };

  const handleBulkDelete = async () => {
    const targets = items.filter((o) => selectedKeys.has(objectRef(o.bucket || activeBucket, o.key)));
    if (!targets.length) return;
    if (!window.confirm(`Delete ${targets.length} selected file(s)?`)) return;
    for (const o of targets) {
      await deleteObject(o, o.bucket || activeBucket);
    }
    setSelectedKeys(new Set());
  };

  const renderFileIcon = (obj: StorageObject, b: string) => {
    const cat = classifyObject(obj, detectedTypes.get(cacheKeyFor(b, obj)));
    if (cat === "videos") return <Film className="h-6 w-6 text-violet-400" />;
    if (cat === "audio") return <Music className="h-6 w-6 text-amber-400" />;
    if (cat === "pdf") return <FileText className="h-6 w-6 text-rose-400" />;
    if (cat === "code") return <FileCode className="h-6 w-6 text-sky-400" />;
    return <FileIcon className="h-6 w-6 text-zinc-400" />;
  };

  if ((mode === "files" || mode === "photos") && !activeBucket) {
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 py-16 text-center dark:border-zinc-800">
        <HardDrive className="mb-3 h-10 w-10 text-zinc-400" />
        <h2 className="text-base font-semibold">No bucket selected</h2>
        <p className="mt-1 text-xs text-zinc-500">
          Create a bucket to start encrypting and storing files.
        </p>
        <button
          type="button"
          onClick={onOpenCreateBucket}
          className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
        >
          Create Bucket
        </button>
      </div>
    );
  }

  const pageTitle =
    mode === "photos"
      ? "Photos & Media"
      : mode === "recent"
      ? "Recent Files"
      : mode === "starred"
      ? "Starred Files"
      : activeBucket;

  const folderSegments = currentFolder ? currentFolder.split("/").filter(Boolean) : [];

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-16">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight">{pageTitle}</h1>

          {(mode === "files" || mode === "photos") && activeBucketObj && (
            <>
              <button
                type="button"
                onClick={toggleVisibility}
                disabled={!isOwner}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                  activeBucketObj.visibility === "public_read"
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                } ${isOwner ? "cursor-pointer hover:opacity-80" : "cursor-default"}`}
                title={isOwner ? "Click to toggle Private / Public Read" : "Read-only public bucket"}
              >
                {activeBucketObj.visibility === "public_read" ? (
                  <Globe className="h-3 w-3" />
                ) : (
                  <Lock className="h-3 w-3" />
                )}
                {activeBucketObj.visibility === "public_read" ? "Public Read" : "Private"}
              </button>

              {isOwner && activeBucketObj.object_count === 0 && (
                <button
                  type="button"
                  onClick={handleDeleteBucket}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2 py-0.5 text-[11px] text-rose-500 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3 w-3" /> Delete bucket
                </button>
              )}
            </>
          )}
        </div>

        {/* Toolbar */}
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {(mode === "files" || mode === "photos") && (
            <div className="flex max-w-full overflow-x-auto rounded-lg border border-zinc-200 bg-white p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
              {(["all", "photos", "videos", "docs"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilterType(f)}
                  className={`rounded-md px-2.5 py-1 capitalize transition ${
                    filterType === f
                      ? "bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                      : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          )}

          <select
            value={prefs.sortBy}
            onChange={(e) => updatePrefs({ sortBy: e.target.value as typeof prefs.sortBy })}
            className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
          >
            <option value="date_desc">Newest first</option>
            <option value="date_asc">Oldest first</option>
            <option value="name_asc">Name (A–Z)</option>
            <option value="name_desc">Name (Z–A)</option>
            <option value="size_desc">Largest first</option>
            <option value="size_asc">Smallest first</option>
          </select>

          <div className="flex rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => updatePrefs({ viewMode: "grid" })}
              className={`rounded-md p-1.5 ${
                prefs.viewMode === "grid"
                  ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                  : "text-zinc-400"
              }`}
              title="Grid view"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ viewMode: "list" })}
              className={`rounded-md p-1.5 ${
                prefs.viewMode === "list"
                  ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                  : "text-zinc-400"
              }`}
              title="List view"
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>

          {isOwner && (
            <button
              type="button"
              onClick={onTriggerUpload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              <Upload className="h-3.5 w-3.5" /> Upload
            </button>
          )}
        </div>
      </div>

      {/* Folder Breadcrumbs */}
      {mode === "files" && folderSegments.length > 0 && (
        <div className="flex items-center gap-1 text-xs text-zinc-500">
          <button
            type="button"
            onClick={() => setCurrentFolder("")}
            className="font-medium hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            {activeBucket}
          </button>
          {folderSegments.map((seg, idx) => {
            const prefix = `${folderSegments.slice(0, idx + 1).join("/")}/`;
            return (
              <React.Fragment key={prefix}>
                <ChevronRight className="h-3.5 w-3.5" />
                <button
                  type="button"
                  onClick={() => setCurrentFolder(prefix)}
                  className="font-medium hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Folders row */}
      {folders.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
          {folders.map((folderPrefix) => {
            const label = folderPrefix.replace(/\/$/, "").split("/").pop();
            return (
              <button
                key={folderPrefix}
                type="button"
                onClick={() => setCurrentFolder(folderPrefix)}
                className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white p-3 text-left text-xs font-medium transition hover:border-indigo-500/40 dark:border-zinc-800 dark:bg-zinc-900/70"
              >
                <Folder className="h-4 w-4 shrink-0 text-indigo-500" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Loading / Empty */}
      {loadingObjects ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className="aspect-square animate-pulse rounded-xl bg-zinc-200 dark:bg-zinc-800/70"
            />
          ))}
        </div>
      ) : items.length === 0 && folders.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 py-16 text-center dark:border-zinc-800">
          <Lock className="mb-3 h-8 w-8 text-zinc-400" />
          <p className="text-sm font-medium">No encrypted objects here</p>
          <p className="mt-1 text-xs text-zinc-500">
            Drag &amp; drop files anywhere to encrypt with AES-256-GCM and upload.
          </p>
        </div>
      ) : prefs.viewMode === "grid" ? (
        /* Google Photos Date-Grouped Mosaic Grid */
        <div className={mode === "photos" ? "space-y-6" : "space-y-7"} data-cache={cacheVersion}>
          {dateGroups.map((group) => (
            <section key={group.label} className="space-y-2.5">
              <div className="sticky top-0 z-10 flex items-baseline justify-between bg-zinc-50/90 py-1.5 backdrop-blur-md dark:bg-zinc-950/90">
                <h3 className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  {group.label}
                </h3>
                <span className="text-[11px] text-zinc-400">
                  {group.objs.length} {group.objs.length === 1 ? "item" : "items"}
                </span>
              </div>
              <div
                className={
                  mode === "photos"
                    ? "grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                    : "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                }
              >
                {group.objs.map((obj) => {
                  const b = obj.bucket || activeBucket;
                  const ref = objectRef(b, obj.key);
                  const cKey = cacheKeyFor(b, obj);
                  const preview = previewCache.get(cKey);
                  const isImage = preview?.mime?.startsWith("image/");
                  const isStarred = ws.starred.includes(ref);
                  const isSelected = selectedKeys.has(ref);

                  return (
                    <div
                      key={ref}
                      onClick={() => onOpenLightbox(b, obj.key, items)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenu({ x: e.clientX, y: e.clientY, obj, bucket: b });
                      }}
                      className={`card-spring group relative aspect-square cursor-pointer overflow-hidden ${
                        mode === "photos" ? "rounded-lg" : "rounded-xl border"
                      } ${
                        isSelected
                          ? "ring-2 ring-indigo-500 border-indigo-500"
                          : mode === "photos"
                          ? "hover:brightness-105"
                          : "border-zinc-200/80 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
                      } bg-zinc-100 dark:bg-zinc-900`}
                    >
                      {isImage && preview ? (
                        <img
                          src={preview.url}
                          alt={obj.key}
                          className="anim-fade-in h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center p-3 text-center">
                          {renderFileIcon(obj, b)}
                          <span className="mt-2 w-full truncate text-xs font-medium">
                            {baseName(obj.key, prefs.showExtensions)}
                          </span>
                          <span className="mt-0.5 text-[10px] text-zinc-400">
                            {formatBytes(obj.size_bytes)}
                          </span>
                        </div>
                      )}

                      {/* Top Hover Controls */}
                      <div
                        className={`absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent p-2 transition ${
                          isSelected || isStarred
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(ref);
                          }}
                          className="rounded p-0.5 text-white/90 hover:text-white"
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4 text-indigo-400" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleStar(b, obj.key);
                          }}
                          className="rounded p-0.5 text-white/90 hover:text-amber-300"
                        >
                          <Star
                            className={`h-4 w-4 transition ${
                              isStarred ? "anim-star-burst fill-amber-400 text-amber-400" : ""
                            }`}
                          />
                        </button>
                      </div>

                      {/* Bottom Overlay for Images */}
                      {isImage && (
                        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/70 via-black/30 to-transparent px-2.5 py-2 text-white opacity-0 transition group-hover:opacity-100">
                          <span className="truncate text-[11px] font-medium">
                            {baseName(obj.key, prefs.showExtensions)}
                          </span>
                          {obj.encryption && <Lock className="ml-1 h-3 w-3 shrink-0 text-emerald-300" />}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        /* Linear Dense List Table */
        <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/60">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-[11px] uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900">
              <tr>
                <th className="w-8 px-3 py-2.5" />
                <th className="px-3 py-2.5 font-medium">Name</th>
                <th className="px-3 py-2.5 font-medium">Size</th>
                <th className="hidden px-3 py-2.5 font-medium sm:table-cell">Encryption</th>
                <th className="hidden px-3 py-2.5 font-medium md:table-cell">Modified</th>
                <th className="px-3 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {items.map((obj) => {
                const b = obj.bucket || activeBucket;
                const ref = objectRef(b, obj.key);
                const isSelected = selectedKeys.has(ref);
                const isStarred = ws.starred.includes(ref);
                return (
                  <tr
                    key={ref}
                    onClick={() => onOpenLightbox(b, obj.key, items)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, obj, bucket: b });
                    }}
                    className="cursor-pointer transition hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    <td
                      className="px-3 py-2.5"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(ref);
                      }}
                    >
                      {isSelected ? (
                        <CheckSquare className="h-4 w-4 text-indigo-500" />
                      ) : (
                        <Square className="h-4 w-4 text-zinc-400" />
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-medium">
                      <div className="flex items-center gap-2">
                        <span className="truncate">{baseName(obj.key, prefs.showExtensions)}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-zinc-500">{formatBytes(obj.size_bytes)}</td>
                    <td className="hidden px-3 py-2.5 sm:table-cell">
                      {obj.encryption ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-500">
                          <Lock className="h-2.5 w-2.5" /> AES-256-GCM
                        </span>
                      ) : (
                        <span className="text-zinc-400">Plain</span>
                      )}
                    </td>
                    <td className="hidden px-3 py-2.5 text-zinc-500 md:table-cell">
                      {formatDateWithPrefs(obj.updated_at, prefs)}
                    </td>
                    <td
                      className="px-3 py-2.5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleStar(b, obj.key)}
                          className="rounded p-1 text-zinc-400 hover:text-amber-400"
                          title="Star"
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${
                              isStarred ? "fill-amber-400 text-amber-400" : ""
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenShareModal(b, obj.key)}
                          className="rounded p-1 text-zinc-400 hover:text-indigo-500"
                          title="Share"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadObject(obj, b)}
                          className="rounded p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                          title="Download"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteObject(obj, b)}
                          className="rounded p-1 text-zinc-400 hover:text-rose-500"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Bulk Selection Bar */}
      {selectedKeys.size > 0 && (
        <div className="anim-slide-up fixed bottom-20 left-1/2 z-30 flex w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2 rounded-full border border-zinc-200 bg-white/95 px-4 py-2 text-xs shadow-2xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 sm:bottom-5 sm:w-auto sm:justify-center sm:gap-3">
          <span className="font-semibold">{selectedKeys.size} selected</span>
          <button
            type="button"
            onClick={async () => {
              const targets = items.filter((o) =>
                selectedKeys.has(objectRef(o.bucket || activeBucket, o.key))
              );
              for (const o of targets) await downloadObject(o, o.bucket || activeBucket);
            }}
            className="rounded-md px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            Download
          </button>
          <button
            type="button"
            onClick={handleBulkDelete}
            className="rounded-md px-2 py-1 text-rose-500 hover:bg-rose-500/10"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={() => setSelectedKeys(new Set())}
            className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            Clear
          </button>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          className="anim-pop fixed z-50 w-48 rounded-xl border border-zinc-200 bg-white p-1.5 text-xs shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              onOpenLightbox(contextMenu.bucket, contextMenu.obj.key, items);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Eye className="h-3.5 w-3.5" /> Preview
          </button>
          <button
            type="button"
            onClick={() => {
              downloadObject(contextMenu.obj, contextMenu.bucket);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Download className="h-3.5 w-3.5" /> Download (Decrypted)
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenShareModal(contextMenu.bucket, contextMenu.obj.key);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Share2 className="h-3.5 w-3.5" /> Create Share Link
          </button>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(`s3://${contextMenu.bucket}/${contextMenu.obj.key}`);
              showToast("Copied S3 URI", "info");
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Copy className="h-3.5 w-3.5" /> Copy S3 URI
          </button>
          <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
          <button
            type="button"
            onClick={() => {
              deleteObject(contextMenu.obj, contextMenu.bucket);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-rose-500 hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      )}
    </div>
  );
};
