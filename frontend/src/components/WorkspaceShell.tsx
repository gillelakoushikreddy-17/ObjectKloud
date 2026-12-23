import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Check,
  ChevronDown,
  Code2,
  Database,
  Globe,
  Lock,
  LogOut,
  Moon,
  Palette,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  Upload,
  X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import type { PageId } from "../types";

interface WorkspaceShellProps {
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  onOpenCreateBucket: () => void;
  onOpenSettings: (tab?: string) => void;
  onOpenStorageModal: () => void;
  children: React.ReactNode;
}

const VaultMark: React.FC = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9.5" />
    <circle cx="12" cy="12" r="4.5" />
    <line x1="12" y1="2.5" x2="12" y2="7.5" />
    <line x1="12" y1="16.5" x2="12" y2="21.5" />
    <line x1="2.5" y1="12" x2="7.5" y2="12" />
    <line x1="16.5" y1="12" x2="21.5" y2="12" />
  </svg>
);

const NAV_ITEMS: { id: PageId; label: string; short: string; index: string }[] = [
  { id: "dashboard", label: "Index", short: "Index", index: "01" },
  { id: "files", label: "Archive", short: "Archive", index: "02" },
  { id: "photos", label: "Contact", short: "Photos", index: "03" },
  { id: "recent", label: "Recent", short: "Recent", index: "04" },
  { id: "starred", label: "Marked", short: "Marked", index: "05" },
  { id: "analytics", label: "Telemetry", short: "Stats", index: "06" },
];

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  searchQuery,
  setSearchQuery,
  onOpenCreateBucket,
  onOpenSettings,
  onOpenStorageModal,
  children,
}) => {
  const {
    user,
    page,
    setPage,
    buckets,
    publicBuckets,
    activeBucket,
    selectBucket,
    prefs,
    updatePrefs,
    ws,
    uploadFiles,
    uploads,
    clearUploads,
    cancelUploads,
    lockVault,
    signOut,
    toasts,
    dismissToast,
  } = useApp();

  const [bucketMenu, setBucketMenu] = useState(false);
  const [notifPopover, setNotifPopover] = useState(false);
  const [profilePopover, setProfilePopover] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounter = useRef(0);

  const closeAllMenus = () => {
    setBucketMenu(false);
    setNotifPopover(false);
    setProfilePopover(false);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        setPaletteQuery("");
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setSearchOpen(false);
        closeAllMenus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        dragCounter.current += 1;
        setDraggingOver(true);
      }
    };
    const onDragLeave = () => {
      dragCounter.current = Math.max(0, dragCounter.current - 1);
      if (dragCounter.current === 0) setDraggingOver(false);
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounter.current = 0;
      setDraggingOver(false);
      if (e.dataTransfer?.files?.length) uploadFiles(e.dataTransfer.files);
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [uploadFiles]);

  const unreadNotifs = useMemo(
    () => ws.notifications.filter((n) => !n.read).length,
    [ws.notifications]
  );

  const paletteCommands = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const items: { id: string; code: string; label: string; hint: string; action: () => void }[] = [
      ...NAV_ITEMS.map((n) => ({
        id: `nav-${n.id}`,
        code: n.index,
        label: n.label,
        hint: "Section",
        action: () => setPage(n.id),
      })),
      {
        id: "nav-notifs",
        code: "07",
        label: "Notifications",
        hint: "Alerts",
        action: () => setPage("notifications"),
      },
      ...buckets.map((b, i) => ({
        id: `b-${b.name}`,
        code: `B${String(i + 1).padStart(2, "0")}`,
        label: `Bucket / ${b.name}`,
        hint: `${b.object_count} obj`,
        action: () => selectBucket(b.name, true),
      })),
      {
        id: "act-upload",
        code: "↑",
        label: "Deposit & encrypt files",
        hint: "Action",
        action: () => fileInputRef.current?.click(),
      },
      {
        id: "act-bucket",
        code: "+",
        label: "Create new bucket",
        hint: "Action",
        action: onOpenCreateBucket,
      },
      {
        id: "act-theme",
        code: "◐",
        label: `Switch to ${prefs.theme === "dark" ? "Archival Paper (Light)" : "Obsidian Ink (Dark)"}`,
        hint: "Theme",
        action: () => updatePrefs({ theme: prefs.theme === "dark" ? "light" : "dark" }),
      },
      {
        id: "act-colors",
        code: "◆",
        label: "Change Signal Pigment & Colors",
        hint: "Appearance",
        action: () => onOpenSettings("appearance"),
      },
      {
        id: "act-api",
        code: "{}",
        label: "Developer & API Specification",
        hint: "API",
        action: () => onOpenSettings("api"),
      },
      {
        id: "act-lock",
        code: "×",
        label: "Seal vault (wipe RAM key)",
        hint: "Security",
        action: lockVault,
      },
    ];
    if (!q) return items;
    return items.filter(
      (it) => it.label.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q)
    );
  }, [paletteQuery, buckets, prefs.theme, setPage, selectBucket, onOpenCreateBucket, updatePrefs, onOpenSettings, lockVault]);

  const activeUploadRunning = uploads.some(
    (u) => u.status === "encrypting" || u.status === "uploading"
  );

  return (
    <div
      className="ok-bg ok-ink flex h-dvh w-full flex-col overflow-hidden"
      onClick={closeAllMenus}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) uploadFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* TOP ARCHITECTURAL MASTHEAD RAIL */}
      <header
        className="ok-rule relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4 backdrop-blur-md lg:px-7"
        style={{ backgroundColor: "color-mix(in srgb, var(--bg) 88%, transparent)" }}
      >
        {/* Left: Vault Mark + Active Bucket Coordinate */}
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => setPage("dashboard")}
            className="flex shrink-0 items-center gap-2.5 transition hover:opacity-80"
            title="ObjectKloud Index"
          >
            <span className="ok-accent-text">
              <VaultMark />
            </span>
            <span className="font-mono-tech hidden text-[11px] font-medium uppercase tracking-[0.2em] sm:inline">
              ObjectKloud
            </span>
          </button>

          <span className="ok-ink-muted font-mono-tech text-xs">/</span>

          {/* Bucket Switcher Dropdown */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setBucketMenu((v) => !v);
                setNotifPopover(false);
                setProfilePopover(false);
              }}
              className="ok-ink flex max-w-[150px] items-center gap-1.5 rounded px-1.5 py-1 font-mono-tech text-[11px] font-medium transition hover:bg-[var(--surface-hover)] sm:max-w-[200px]"
            >
              <span className="truncate">{activeBucket || "no-bucket"}</span>
              <ChevronDown className="ok-ink-muted h-3.5 w-3.5 shrink-0" />
            </button>

            {bucketMenu && (
              <div className="ok-dialog-in ok-surface ok-rule absolute left-0 top-full z-50 mt-2 w-64 rounded-md border p-1.5 shadow-2xl">
                <div className="ok-ink-muted font-mono-tech px-2.5 py-1.5 text-[10px] uppercase tracking-[0.16em]">
                  Your Buckets
                </div>
                {buckets.length === 0 ? (
                  <p className="ok-ink-muted px-2.5 py-2 text-xs">None provisioned yet</p>
                ) : (
                  <div className="max-h-52 overflow-y-auto">
                    {buckets.map((b, idx) => (
                      <button
                        key={b.name}
                        type="button"
                        onClick={() => {
                          selectBucket(b.name, true);
                          setBucketMenu(false);
                        }}
                        className={`flex w-full items-center justify-between rounded px-2.5 py-2 text-left font-mono-tech text-[11px] transition hover:bg-[var(--surface-hover)] ${
                          activeBucket === b.name ? "ok-accent-soft font-medium" : "ok-ink"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="ok-ink-muted text-[10px]">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <span className="truncate">{b.name}</span>
                        </span>
                        <span className="ok-ink-muted text-[10px]">{b.object_count}</span>
                      </button>
                    ))}
                  </div>
                )}

                {publicBuckets.length > 0 && (
                  <>
                    <div className="ok-rule ok-ink-muted font-mono-tech mt-1 border-t px-2.5 pb-1 pt-2 text-[10px] uppercase tracking-[0.16em]">
                      Public Read
                    </div>
                    {publicBuckets.map((b) => (
                      <button
                        key={b.name}
                        type="button"
                        onClick={() => {
                          selectBucket(b.name, true);
                          setBucketMenu(false);
                        }}
                        className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left font-mono-tech text-[11px] transition hover:bg-[var(--surface-hover)]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Globe className="h-3 w-3 shrink-0" style={{ color: "var(--ok-green)" }} />
                          <span className="truncate">{b.name}</span>
                        </span>
                        <span className="ok-ink-muted text-[10px]">{b.object_count}</span>
                      </button>
                    ))}
                  </>
                )}

                <div className="ok-rule mt-1 border-t pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setBucketMenu(false);
                      onOpenCreateBucket();
                    }}
                    className="ok-accent-text flex w-full items-center gap-2 rounded px-2.5 py-2 font-mono-tech text-[11px] font-medium transition hover:bg-[var(--surface-hover)]"
                  >
                    <Plus className="h-3.5 w-3.5" /> New Bucket
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Center: Editorial Horizontal Navigation (Tablet + Desktop) */}
        <nav className="hidden h-full items-center gap-4 md:flex lg:gap-6 xl:gap-7" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPage(item.id)}
                className={`relative flex h-full items-center gap-1.5 font-mono-tech text-[10px] uppercase tracking-[0.13em] transition lg:text-[11px] lg:tracking-[0.14em] ${
                  active ? "ok-ink font-medium" : "ok-ink-muted hover:text-[var(--ink)]"
                }`}
              >
                <span className="hidden text-[9px] opacity-60 lg:inline">{item.index}</span>
                <span>{item.label}</span>
                {active && (
                  <span className="ok-accent-bg absolute inset-x-0 bottom-0 h-[2px]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Utilities & Vault Control */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Quick Deposit CTA (always reachable on tablet/desktop) */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="ok-btn-primary hidden px-2.5 py-1.5 font-mono-tech text-[10px] uppercase tracking-[0.12em] md:inline-flex"
            title="Deposit & Encrypt Files"
          >
            <Upload className="h-3 w-3" />
            <span className="hidden xl:inline">Deposit</span>
          </button>

          {/* Search Trigger / Inline Toggle */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSearchOpen((v) => !v);
            }}
            className="ok-ink-2 rounded p-1.5 transition hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
            title="Filter archive"
          >
            <Search className="h-4 w-4" strokeWidth={1.6} />
          </button>

          {/* Command Palette Trigger */}
          <button
            type="button"
            onClick={() => {
              setPaletteOpen(true);
              setPaletteQuery("");
            }}
            className="ok-rule ok-ink-2 font-mono-tech hidden items-center rounded border px-2 py-1 text-[10px] tracking-[0.12em] transition hover:border-[var(--rule-strong)] hover:text-[var(--ink)] sm:inline-flex"
            title="Command Palette (⌘K)"
          >
            ⌘K
          </button>

          {/* Vault Status Pill */}
          <button
            type="button"
            onClick={lockVault}
            className="ok-rule font-mono-tech hidden items-center gap-1.5 rounded border px-2 py-1 text-[10px] uppercase tracking-[0.14em] transition hover:border-[var(--accent)] sm:inline-flex"
            title="Seal Vault (wipe passphrase from RAM)"
          >
            <span
              className="ok-live-dot h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: "var(--ok-green)" }}
            />
            <span className="ok-ink-2">Sealed</span>
          </button>

          {/* Theme Flip (Obsidian / Paper) */}
          <button
            type="button"
            onClick={() => updatePrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })}
            className="ok-ink-2 rounded p-1.5 transition hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
            title={prefs.theme === "dark" ? "Switch to Archival Paper (Light)" : "Switch to Obsidian Ink (Dark)"}
          >
            {prefs.theme === "dark" ? (
              <Sun className="h-4 w-4" strokeWidth={1.6} />
            ) : (
              <Moon className="h-4 w-4" strokeWidth={1.6} />
            )}
          </button>

          {/* Notifications */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setNotifPopover((v) => !v);
                setBucketMenu(false);
                setProfilePopover(false);
              }}
              className="ok-ink-2 relative rounded p-1.5 transition hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
              title="Notifications"
            >
              <Bell className="h-4 w-4" strokeWidth={1.6} />
              {unreadNotifs > 0 && (
                <span className="ok-accent-bg absolute right-1 top-1 h-1.5 w-1.5 rounded-full" />
              )}
            </button>

            {notifPopover && (
              <div className="ok-dialog-in ok-surface ok-rule fixed inset-x-3 top-15 z-50 rounded-md border p-3 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80">
                <div className="ok-rule mb-2 flex items-center justify-between border-b pb-2">
                  <span className="font-mono-tech text-[10px] uppercase tracking-[0.16em]">
                    Log / Alerts
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNotifPopover(false);
                      setPage("notifications");
                    }}
                    className="ok-accent-text font-mono-tech text-[10px] uppercase tracking-[0.12em] hover:underline"
                  >
                    View all
                  </button>
                </div>
                {ws.notifications.length === 0 ? (
                  <p className="ok-ink-muted py-5 text-center font-mono-tech text-[11px]">
                    No unread alerts
                  </p>
                ) : (
                  <div className="ok-rule max-h-60 divide-y overflow-y-auto">
                    {ws.notifications.slice(0, 6).map((n) => (
                      <div key={n.id} className="py-2.5 text-xs">
                        <div className="font-medium">{n.title}</div>
                        <div className="ok-ink-muted mt-0.5 text-[11px]">{n.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Profile & System Menu */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setProfilePopover((v) => !v);
                setBucketMenu(false);
                setNotifPopover(false);
              }}
              className="ok-rule flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border font-mono-tech text-[11px] font-medium transition hover:border-[var(--accent)]"
              style={{ backgroundColor: "var(--surface)" }}
              title="Account & Settings"
            >
              {ws.avatarDataUrl ? (
                <img src={ws.avatarDataUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                (user?.username?.[0] || "?").toUpperCase()
              )}
            </button>

            {profilePopover && (
              <div className="ok-dialog-in ok-surface ok-rule absolute right-0 top-full z-50 mt-2 w-56 rounded-md border p-1.5 shadow-2xl">
                <div className="ok-rule border-b px-2.5 py-2">
                  <div className="truncate text-xs font-semibold">{user?.username}</div>
                  <div className="ok-ink-muted truncate font-mono-tech text-[10px]">
                    {user?.email || "—"}
                  </div>
                </div>
                <div className="py-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      onOpenSettings("appearance");
                    }}
                    className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs transition hover:bg-[var(--surface-hover)]"
                  >
                    <Palette className="ok-ink-muted h-3.5 w-3.5" /> Colors &amp; Theme
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      onOpenSettings("api");
                    }}
                    className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs transition hover:bg-[var(--surface-hover)]"
                  >
                    <Code2 className="ok-ink-muted h-3.5 w-3.5" /> API &amp; Docs
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      onOpenSettings("account");
                    }}
                    className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs transition hover:bg-[var(--surface-hover)]"
                  >
                    <Settings className="ok-ink-muted h-3.5 w-3.5" /> Settings Console
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      onOpenSettings("security");
                    }}
                    className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs transition hover:bg-[var(--surface-hover)]"
                  >
                    <Shield className="ok-ink-muted h-3.5 w-3.5" /> Sessions &amp; 2FA
                  </button>
                  {user?.is_admin && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfilePopover(false);
                        onOpenStorageModal();
                      }}
                      className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs transition hover:bg-[var(--surface-hover)]"
                    >
                      <Database className="ok-ink-muted h-3.5 w-3.5" /> Compaction (Admin)
                    </button>
                  )}
                </div>
                <div className="ok-rule border-t pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      lockVault();
                    }}
                    className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs transition hover:bg-[var(--surface-hover)]"
                  >
                    <Lock className="ok-ink-muted h-3.5 w-3.5" /> Seal Vault
                  </button>
                  <button
                    type="button"
                    onClick={signOut}
                    className="flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs transition hover:bg-[var(--surface-hover)]"
                    style={{ color: "var(--ok-danger)" }}
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign Out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Expandable Inline Search Strip */}
      {searchOpen && (
        <div
          className="ok-fade ok-rule ok-bg-recessed flex shrink-0 items-center gap-3 border-b px-4 py-2.5 lg:px-7"
          onClick={(e) => e.stopPropagation()}
        >
          <Search className="ok-accent-text h-4 w-4 shrink-0" strokeWidth={1.6} />
          <input
            type="search"
            autoFocus
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (page === "dashboard" || page === "analytics" || page === "notifications") {
                setPage("files");
              }
            }}
            placeholder="Filter archive by filename, extension, or local tag…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--ink-muted)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="ok-ink-muted font-mono-tech text-[10px] uppercase tracking-[0.14em] hover:text-[var(--ink)]"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="ok-ink-muted p-1 hover:text-[var(--ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Expansive Spatial Canvas */}
      <main className="flex-1 overflow-y-auto px-4 pb-24 pt-6 sm:px-6 md:pb-12 lg:px-10 lg:pt-8">
        <div key={page} className="ok-enter mx-auto max-w-[1440px]">
          {children}
        </div>
      </main>

      {/* Mobile Floating Archival Dock */}
      <nav
        aria-label="Mobile navigation"
        className="ok-rule fixed inset-x-3 bottom-3 z-30 flex items-center justify-around rounded-full border px-2 py-1.5 shadow-2xl backdrop-blur-xl md:hidden"
        style={{
          backgroundColor: "color-mix(in srgb, var(--surface) 88%, transparent)",
          paddingBottom: "max(0.375rem, env(safe-area-inset-bottom))",
        }}
      >
        {(
          [
            { id: "dashboard", label: "Index" },
            { id: "files", label: "Archive" },
            { id: "photos", label: "Contact" },
            { id: "starred", label: "Marked" },
          ] as { id: PageId; label: string }[]
        ).map((item) => {
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setPage(item.id)}
              className={`relative flex flex-col items-center px-3 py-1.5 font-mono-tech text-[10px] uppercase tracking-[0.12em] transition ${
                active ? "ok-accent-text font-medium" : "ok-ink-muted"
              }`}
            >
              <span>{item.label}</span>
              {active && <span className="ok-accent-bg mt-1 h-[2px] w-4 rounded-full" />}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="ok-accent-bg flex h-9 w-9 items-center justify-center rounded-full shadow-md"
          title="Deposit files"
        >
          <Upload className="h-4 w-4" />
        </button>
      </nav>

      {/* Full-Window Drag-and-Drop Vault Deposit Overlay */}
      {draggingOver && (
        <div
          className="ok-fade fixed inset-0 z-50 flex items-center justify-center backdrop-blur-md"
          style={{ backgroundColor: "color-mix(in srgb, var(--bg) 85%, transparent)" }}
        >
          <div className="ok-dialog-in ok-rule flex flex-col items-center border border-dashed px-14 py-12 text-center" style={{ borderColor: "var(--accent)" }}>
            <Upload className="ok-accent-text mb-4 h-8 w-8" strokeWidth={1.3} />
            <h3 className="font-serif-display text-3xl">Release to encrypt &amp; deposit</h3>
            <p className="ok-ink-muted font-mono-tech mt-2 text-[11px] uppercase tracking-[0.16em]">
              Sealed locally with AES-256-GCM before upload
            </p>
          </div>
        </div>
      )}

      {/* Upload Activity Receipt Tray */}
      {uploads.length > 0 && (
        <div className="ok-drawer-up ok-surface ok-rule fixed inset-x-3 bottom-20 z-40 rounded-md border shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-6 sm:w-80">
          <div className="ok-rule flex items-center justify-between border-b px-3.5 py-2.5">
            <span className="font-mono-tech text-[10px] uppercase tracking-[0.16em]">
              {activeUploadRunning ? "Encrypting Stream…" : "Deposit Complete"}
            </span>
            <div className="flex items-center gap-2">
              {activeUploadRunning && (
                <button
                  type="button"
                  onClick={cancelUploads}
                  className="font-mono-tech text-[10px] uppercase tracking-[0.12em]"
                  style={{ color: "var(--ok-danger)" }}
                >
                  Abort
                </button>
              )}
              <button
                type="button"
                onClick={clearUploads}
                className="ok-ink-muted hover:text-[var(--ink)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="ok-rule max-h-56 divide-y overflow-y-auto px-3.5">
            {uploads.map((u) => (
              <div key={u.id} className="py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{u.fileName}</span>
                  <span className="ok-ink-muted font-mono-tech shrink-0 text-[10px] uppercase">
                    {u.status === "done" ? (
                      <Check className="h-3.5 w-3.5" style={{ color: "var(--ok-green)" }} />
                    ) : (
                      u.status
                    )}
                  </span>
                </div>
                <div
                  className="mt-1.5 h-[2px] w-full overflow-hidden"
                  style={{ backgroundColor: "var(--rule)" }}
                >
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${u.progress}%`,
                      backgroundColor:
                        u.status === "error"
                          ? "var(--ok-danger)"
                          : u.status === "done"
                          ? "var(--ok-green)"
                          : "var(--accent)",
                    }}
                  />
                </div>
                <div className="ok-ink-muted font-mono-tech mt-1 text-[10px]">{u.speedText}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Command Palette (⌘K) */}
      {paletteOpen && (
        <div
          className="ok-fade fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-3 pt-[10vh] backdrop-blur-xs sm:pt-[14vh]"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="ok-dialog-in ok-surface ok-rule w-full max-w-lg overflow-hidden rounded-md border shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ok-rule flex items-center gap-3 border-b px-4 py-3.5">
              <Search className="ok-accent-text h-4 w-4 shrink-0" strokeWidth={1.6} />
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Jump to section, bucket, or action…"
                className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--ink-muted)]"
              />
              <kbd className="ok-rule ok-ink-muted font-mono-tech rounded border px-1.5 py-0.5 text-[10px]">
                ESC
              </kbd>
            </div>
            <div className="ok-rule max-h-80 divide-y overflow-y-auto">
              {paletteCommands.length === 0 ? (
                <p className="ok-ink-muted py-8 text-center font-mono-tech text-[11px] uppercase tracking-[0.14em]">
                  No matching commands
                </p>
              ) : (
                paletteCommands.map((cmd) => (
                  <button
                    key={cmd.id}
                    type="button"
                    onClick={() => {
                      setPaletteOpen(false);
                      cmd.action();
                    }}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-[var(--surface-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="ok-ink-muted font-mono-tech w-6 text-[10px]">
                        {cmd.code}
                      </span>
                      <span className="truncate text-xs font-medium">{cmd.label}</span>
                    </span>
                    <span className="ok-ink-muted font-mono-tech shrink-0 text-[10px] uppercase tracking-[0.12em]">
                      {cmd.hint}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      <div className="fixed bottom-20 left-1/2 z-50 flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 lg:bottom-6 lg:w-auto">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="ok-drawer-up ok-surface ok-rule flex items-center justify-between gap-3 rounded-md border px-4 py-2.5 text-xs shadow-2xl"
          >
            <span className="flex items-center gap-2">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{
                  backgroundColor:
                    t.kind === "error"
                      ? "var(--ok-danger)"
                      : t.kind === "success"
                      ? "var(--ok-green)"
                      : "var(--accent)",
                }}
              />
              <span>{t.message}</span>
            </span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="ok-ink-muted hover:text-[var(--ink)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
