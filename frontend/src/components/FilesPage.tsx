import React, { useEffect, useMemo, useState } from "react";
import {
  CheckSquare,
  ChevronRight,
  Copy,
  Download,
  Eye,
  Globe,
  LayoutGrid,
  List,
  Lock,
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
  fileExt,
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

  // Auto-decrypt image thumbnails (strictly scoped to matching bucket)
  useEffect(() => {
    if (!prefs.showThumbnails || !prefs.autoPreview) return;
    if ((mode === "files" || mode === "photos") && objectsBucket !== activeBucket) return;
    let cancelled = false;
    const queue = items.filter((obj) => {
      const b = obj.bucket || activeBucket;
      const cKey = cacheKeyFor(b, obj);
      if (previewCache.has(cKey)) return false;
      if (obj.size_bytes > 15 * 1024 * 1024) return false;
      return classifyObject(obj, detectedTypes.get(cKey)) === "photos";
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
    for (const o of targets) await deleteObject(o, o.bucket || activeBucket);
    setSelectedKeys(new Set());
  };

  if ((mode === "files" || mode === "photos") && !activeBucket) {
    return (
      <div className="ok-rule mx-auto flex max-w-md flex-col items-center border border-dashed px-8 py-16 text-center">
        <p className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.2em]">
          No Namespace Selected
        </p>
        <h2 className="font-serif-display mt-3 text-3xl">Provision your first bucket</h2>
        <p className="ok-ink-2 mt-2 text-xs">
          Create a private encrypted bucket to begin archiving objects.
        </p>
        <button type="button" onClick={onOpenCreateBucket} className="ok-btn-primary mt-6">
          Create Bucket
        </button>
      </div>
    );
  }

  const pageTitle =
    mode === "photos"
      ? "Contact Sheet"
      : mode === "recent"
      ? "Recent Openings"
      : mode === "starred"
      ? "Marked Items"
      : activeBucket;

  const folderSegments = currentFolder ? currentFolder.split("/").filter(Boolean) : [];
  let globalFrameCounter = 0;

  return (
    <div className="space-y-7 pb-16">
      {/* Editorial Header */}
      <header className="ok-rule flex flex-col gap-5 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="ok-ink-muted font-mono-tech mb-2 flex flex-wrap items-center gap-2.5 text-[10px] uppercase tracking-[0.18em]">
            <span>
              {mode === "photos"
                ? "Visual Archive"
                : mode === "recent"
                ? "Session History"
                : mode === "starred"
                ? "Curated"
                : "Namespace"}
            </span>
            <span>·</span>
            <span>{items.length} specimens</span>

            {(mode === "files" || mode === "photos") && activeBucketObj && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={toggleVisibility}
                  disabled={!isOwner}
                  className="inline-flex items-center gap-1 transition hover:opacity-80"
                  style={{
                    color:
                      activeBucketObj.visibility === "public_read"
                        ? "var(--ok-green)"
                        : "var(--ink-secondary)",
                  }}
                >
                  {activeBucketObj.visibility === "public_read" ? (
                    <Globe className="h-3 w-3" />
                  ) : (
                    <Lock className="h-3 w-3" />
                  )}
                  {activeBucketObj.visibility === "public_read" ? "Public Read" : "Private"}
                </button>
              </>
            )}
          </div>

          <h1 className="font-serif-display text-4xl leading-none tracking-[-0.025em] sm:text-5xl">
            {pageTitle}
          </h1>

          {/* Breadcrumb Path */}
          {mode === "files" && folderSegments.length > 0 && (
            <div className="ok-ink-muted font-mono-tech mt-3 flex flex-wrap items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setCurrentFolder("")}
                className="hover:text-[var(--ink)]"
              >
                /{activeBucket}
              </button>
              {folderSegments.map((seg, idx) => {
                const prefix = `${folderSegments.slice(0, idx + 1).join("/")}/`;
                return (
                  <React.Fragment key={prefix}>
                    <ChevronRight className="h-3 w-3" />
                    <button
                      type="button"
                      onClick={() => setCurrentFolder(prefix)}
                      className="hover:text-[var(--ink)]"
                    >
                      {seg}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        {/* Minimal Action Cluster */}
        <div className="flex flex-wrap items-center gap-2">
          {isOwner && activeBucketObj && activeBucketObj.object_count === 0 && (
            <button
              type="button"
              onClick={handleDeleteBucket}
              className="ok-btn-ghost"
              style={{ color: "var(--ok-danger)" }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove Bucket
            </button>
          )}
          {isOwner && (
            <button type="button" onClick={onTriggerUpload} className="ok-btn-primary">
              <Upload className="h-3.5 w-3.5" /> Deposit
            </button>
          )}
        </div>
      </header>

      {/* Architectural Sub-Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {(mode === "files" || mode === "photos") ? (
          <div className="flex max-w-full gap-5 overflow-x-auto pb-0.5">
            {(["all", "photos", "videos", "docs"] as const).map((f) => {
              const active = filterType === f;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilterType(f)}
                  className={`relative shrink-0 pb-1.5 font-mono-tech text-[11px] uppercase tracking-[0.16em] transition ${
                    active ? "ok-ink font-medium" : "ok-ink-muted hover:text-[var(--ink)]"
                  }`}
                >
                  {f}
                  {active && <span className="ok-accent-bg absolute inset-x-0 bottom-0 h-[1.5px]" />}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
            Sorted by recency
          </span>
        )}

        <div className="flex items-center gap-3">
          <select
            value={prefs.sortBy}
            onChange={(e) => updatePrefs({ sortBy: e.target.value as typeof prefs.sortBy })}
            className="ok-box-input w-auto py-1.5 font-mono-tech text-[11px]"
          >
            <option value="date_desc">Newest</option>
            <option value="date_asc">Oldest</option>
            <option value="name_asc">Name A–Z</option>
            <option value="name_desc">Name Z–A</option>
            <option value="size_desc">Largest</option>
            <option value="size_asc">Smallest</option>
          </select>

          <div className="ok-rule flex rounded-md border p-0.5">
            <button
              type="button"
              onClick={() => updatePrefs({ viewMode: "grid" })}
              className={`rounded p-1.5 transition ${
                prefs.viewMode === "grid" ? "ok-accent-soft" : "ok-ink-muted hover:text-[var(--ink)]"
              }`}
              title="Grid / Contact Sheet"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ viewMode: "list" })}
              className={`rounded p-1.5 transition ${
                prefs.viewMode === "list" ? "ok-accent-soft" : "ok-ink-muted hover:text-[var(--ink)]"
              }`}
              title="Archival Ledger"
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Distinctive Architectural Folder Tabs */}
      {folders.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {folders.map((folderPrefix, idx) => {
            const label = folderPrefix.replace(/\/$/, "").split("/").pop();
            return (
              <button
                key={folderPrefix}
                type="button"
                onClick={() => setCurrentFolder(folderPrefix)}
                className="group flex flex-col text-left"
              >
                <span className="ok-surface ok-rule ok-ink-muted font-mono-tech inline-flex h-5 w-16 items-center rounded-t-sm border border-b-0 px-2 text-[9px] uppercase tracking-[0.14em] transition group-hover:border-[var(--accent)]">
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <span className="ok-surface ok-rule flex h-16 w-full items-end rounded-b-sm rounded-tr-sm border p-3 transition group-hover:border-[var(--accent)] group-hover:bg-[var(--surface-hover)]">
                  <span className="truncate font-serif-display text-xl leading-none">{label}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Loading / Empty / Content */}
      {loadingObjects ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="ok-shimmer aspect-[4/5] rounded-sm" />
          ))}
        </div>
      ) : items.length === 0 && folders.length === 0 ? (
        <div className="ok-rule flex flex-col items-center border border-dashed py-20 text-center">
          <Lock className="ok-ink-muted mb-3 h-6 w-6" strokeWidth={1.3} />
          <p className="font-serif-display text-2xl">
            {searchQuery.trim()
              ? `No specimens match “${searchQuery.trim()}”`
              : filterType !== "all"
              ? `No ${filterType} in this view`
              : "Archive is empty"}
          </p>
          <p className="ok-ink-muted font-mono-tech mt-2 text-[10px] uppercase tracking-[0.16em]">
            {searchQuery.trim()
              ? "Adjust your search query or filter tab"
              : filterType !== "all"
              ? "Switch back to All to inspect every object"
              : "Drop files anywhere to seal & deposit"}
          </p>
          {filterType !== "all" && !searchQuery.trim() && (
            <button
              type="button"
              onClick={() => setFilterType("all")}
              className="ok-btn-ghost mt-5"
            >
              Show All Specimens
            </button>
          )}
        </div>
      ) : prefs.viewMode === "grid" ? (
        /* Museum Contact Sheet (photos) vs Architectural Specimen Grid (files) */
        <div className="space-y-10" data-cache={cacheVersion}>
          {dateGroups.map((group) => (
            <section key={group.label} className="space-y-4">
              <div
                className="ok-rule sticky -top-1 z-10 flex items-baseline justify-between border-b pb-2 pt-3 backdrop-blur-md"
                style={{ backgroundColor: "color-mix(in srgb, var(--bg) 94%, transparent)" }}
              >
                <h3 className="font-serif-display text-2xl sm:text-3xl">{group.label}</h3>
                <span className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                  {group.objs.length} {group.objs.length === 1 ? "frame" : "frames"}
                </span>
              </div>

              <div
                className={
                  mode === "photos"
                    ? "grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                    : "grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                }
              >
                {group.objs.map((obj) => {
                  globalFrameCounter += 1;
                  const frameNum = String(globalFrameCounter).padStart(2, "0");
                  const b = obj.bucket || activeBucket;
                  const ref = objectRef(b, obj.key);
                  const cKey = cacheKeyFor(b, obj);
                  const preview = previewCache.get(cKey);
                  const isImage = preview?.mime?.startsWith("image/");
                  const isStarred = ws.starred.includes(ref);
                  const isSelected = selectedKeys.has(ref);
                  const ext = (fileExt(obj.key) || "BIN").toUpperCase().slice(0, 4);
                  const cat = classifyObject(obj, detectedTypes.get(cKey));
                  const typeDotColor =
                    cat === "pdf"
                      ? "#e85d2a"
                      : cat === "code"
                      ? "#2e8bc0"
                      : cat === "videos"
                      ? "#c99736"
                      : cat === "audio"
                      ? "#4d8b74"
                      : "var(--ink-muted)";

                  if (mode === "photos" && isImage && preview) {
                    return (
                      <div
                        key={ref}
                        onClick={() => onOpenLightbox(b, obj.key, items)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({ x: e.clientX, y: e.clientY, obj, bucket: b });
                        }}
                        className={`group relative aspect-square cursor-pointer overflow-hidden transition ${
                          isSelected ? "ring-2 ring-[var(--accent)]" : ""
                        }`}
                        style={{ backgroundColor: "var(--bg-recessed)" }}
                      >
                        <img
                          src={preview.url}
                          alt={obj.key}
                          className="ok-fade h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.04]"
                        />
                        <div className={`absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/65 to-transparent p-2 font-mono-tech text-[9px] text-white transition ${isSelected || isStarred ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelect(ref);
                            }}
                          >
                            {isSelected ? <CheckSquare className="ok-accent-text h-3.5 w-3.5" /> : `#${frameNum}`}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleStar(b, obj.key);
                            }}
                          >
                            <Star className={`h-3.5 w-3.5 ${isStarred ? "fill-current ok-accent-text" : ""}`} />
                          </button>
                        </div>
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-2 pt-5 opacity-0 transition group-hover:opacity-100">
                          <div className="truncate text-[11px] font-medium text-white">
                            {baseName(obj.key, prefs.showExtensions)}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={ref}
                      onClick={() => onOpenLightbox(b, obj.key, items)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenu({ x: e.clientX, y: e.clientY, obj, bucket: b });
                      }}
                      className={`ok-surface group relative flex cursor-pointer flex-col overflow-hidden rounded-sm border p-1.5 transition ${
                        isSelected
                          ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                          : "ok-rule hover:border-[var(--rule-strong)]"
                      }`}
                    >
                      {/* Top Frame Metadata Stamp */}
                      <div className="mb-1.5 flex items-center justify-between px-0.5 font-mono-tech text-[9px] uppercase tracking-[0.12em]">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(ref);
                          }}
                          className={`inline-flex items-center gap-1 transition ${
                            isSelected ? "ok-accent-text" : "ok-ink-muted hover:text-[var(--ink)]"
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="h-3 w-3" />
                          ) : (
                            <span>#{frameNum}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleStar(b, obj.key);
                          }}
                          className={`transition ${
                            isStarred ? "ok-accent-text" : "ok-ink-muted opacity-0 group-hover:opacity-100"
                          }`}
                          title="Mark"
                        >
                          <Star className={`h-3 w-3 ${isStarred ? "fill-current" : ""}`} />
                        </button>
                      </div>

                      {/* Specimen Visual */}
                      <div
                        className={`relative aspect-[4/5] w-full overflow-hidden ${!isImage ? "ok-hatch" : ""}`}
                        style={{ backgroundColor: "var(--bg-recessed)" }}
                      >
                        {isImage && preview ? (
                          <img
                            src={preview.url}
                            alt={obj.key}
                            className="ok-fade h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.04]"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col justify-between p-3">
                            <div className="flex items-center justify-between">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: typeDotColor }}
                              />
                              <span className="ok-ink-muted font-mono-tech text-[9px] uppercase tracking-[0.14em]">
                                {cat}
                              </span>
                            </div>
                            <div className="text-left">
                              <span className="font-serif-display text-4xl leading-none tracking-tight">
                                .{ext}
                              </span>
                              <div className="ok-ink-muted font-mono-tech mt-1 text-[9px] uppercase tracking-[0.14em]">
                                {obj.encryption ? "Sealed" : "Plain"}
                              </div>
                            </div>
                          </div>
                        )}
                        {obj.encryption && isImage && (
                          <span
                            className="absolute bottom-1.5 right-1.5 h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: "var(--ok-green)" }}
                            title="AES-256-GCM Encrypted"
                          />
                        )}
                      </div>

                      {/* Caption Footer */}
                      <div className="mt-1.5 flex items-baseline justify-between gap-2 px-0.5">
                        <span className="truncate text-[11px] font-medium">
                          {baseName(obj.key, prefs.showExtensions)}
                        </span>
                        <span className="ok-ink-muted font-mono-tech shrink-0 text-[9px]">
                          {formatBytes(obj.size_bytes)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        /* Swiss Archival Ledger (Hairline rows — zero card boxes) */
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="ok-rule ok-ink-muted border-b font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                <th className="w-10 py-3 pr-2" />
                <th className="py-3 pr-4 font-normal">Specimen</th>
                <th className="hidden py-3 pr-4 font-normal sm:table-cell">Cipher</th>
                <th className="py-3 pr-4 text-right font-normal">Size</th>
                <th className="hidden py-3 pr-4 text-right font-normal md:table-cell">Modified</th>
                <th className="py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="ok-rule divide-y">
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
                    className="group cursor-pointer transition hover:bg-[var(--surface-hover)]"
                  >
                    <td
                      className="py-3 pr-2"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(ref);
                      }}
                    >
                      {isSelected ? (
                        <CheckSquare className="ok-accent-text h-4 w-4" />
                      ) : (
                        <Square className="ok-ink-muted h-4 w-4" />
                      )}
                    </td>
                    <td className="py-3 pr-4 font-medium">
                      <span className="truncate">{baseName(obj.key, prefs.showExtensions)}</span>
                    </td>
                    <td className="hidden py-3 pr-4 font-mono-tech text-[10px] uppercase sm:table-cell">
                      {obj.encryption ? (
                        <span className="inline-flex items-center gap-1.5" style={{ color: "var(--ok-green)" }}>
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--ok-green)" }} />
                          AES-256-GCM
                        </span>
                      ) : (
                        <span className="ok-ink-muted">Plain</span>
                      )}
                    </td>
                    <td className="ok-ink-2 font-mono-tech py-3 pr-4 text-right text-[11px]">
                      {formatBytes(obj.size_bytes)}
                    </td>
                    <td className="ok-ink-muted font-mono-tech hidden py-3 pr-4 text-right text-[11px] md:table-cell">
                      {formatDateWithPrefs(obj.updated_at, prefs)}
                    </td>
                    <td className="py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleStar(b, obj.key)}
                          className={`p-1 transition ${isStarred ? "ok-accent-text" : "ok-ink-muted hover:text-[var(--ink)]"}`}
                          title="Mark"
                        >
                          <Star className={`h-3.5 w-3.5 ${isStarred ? "fill-current" : ""}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenShareModal(b, obj.key)}
                          className="ok-ink-muted p-1 hover:text-[var(--ink)]"
                          title="Share"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadObject(obj, b)}
                          className="ok-ink-muted p-1 hover:text-[var(--ink)]"
                          title="Download"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteObject(obj, b)}
                          className="ok-ink-muted p-1 hover:opacity-80"
                          style={{ color: "var(--ok-danger)" }}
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

      {/* Selection Command Dock */}
      {selectedKeys.size > 0 && (
        <div className="ok-drawer-up ok-surface ok-rule fixed bottom-20 left-1/2 z-30 flex w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-3 rounded-full border px-5 py-2.5 shadow-2xl sm:w-auto sm:justify-center lg:bottom-6">
          <span className="font-mono-tech text-[11px] uppercase tracking-[0.14em]">
            {selectedKeys.size} Selected
          </span>
          <button
            type="button"
            onClick={async () => {
              const targets = items.filter((o) =>
                selectedKeys.has(objectRef(o.bucket || activeBucket, o.key))
              );
              for (const o of targets) await downloadObject(o, o.bucket || activeBucket);
            }}
            className="font-mono-tech text-[10px] uppercase tracking-[0.14em] hover:underline"
          >
            Download
          </button>
          <button
            type="button"
            onClick={handleBulkDelete}
            className="font-mono-tech text-[10px] uppercase tracking-[0.14em] hover:underline"
            style={{ color: "var(--ok-danger)" }}
          >
            Delete
          </button>
          <button
            type="button"
            onClick={() => setSelectedKeys(new Set())}
            className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.14em] hover:text-[var(--ink)]"
          >
            Clear
          </button>
        </div>
      )}

      {/* Architectural Context Menu */}
      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          className="ok-dialog-in ok-surface ok-rule fixed z-50 w-52 rounded-md border p-1.5 text-xs shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              onOpenLightbox(contextMenu.bucket, contextMenu.obj.key, items);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 hover:bg-[var(--surface-hover)]"
          >
            <Eye className="ok-ink-muted h-3.5 w-3.5" /> Open Viewing Room
          </button>
          <button
            type="button"
            onClick={() => {
              downloadObject(contextMenu.obj, contextMenu.bucket);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 hover:bg-[var(--surface-hover)]"
          >
            <Download className="ok-ink-muted h-3.5 w-3.5" /> Download Decrypted
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenShareModal(contextMenu.bucket, contextMenu.obj.key);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 hover:bg-[var(--surface-hover)]"
          >
            <Share2 className="ok-ink-muted h-3.5 w-3.5" /> Create Share Link
          </button>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(`s3://${contextMenu.bucket}/${contextMenu.obj.key}`);
              showToast("Copied S3 URI", "info");
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 hover:bg-[var(--surface-hover)]"
          >
            <Copy className="ok-ink-muted h-3.5 w-3.5" /> Copy S3 URI
          </button>
          <div className="ok-rule my-1 border-t" />
          <button
            type="button"
            onClick={() => {
              deleteObject(contextMenu.obj, contextMenu.bucket);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 hover:bg-[var(--surface-hover)]"
            style={{ color: "var(--ok-danger)" }}
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete Specimen
          </button>
        </div>
      )}
    </div>
  );
};
