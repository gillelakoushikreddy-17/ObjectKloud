import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Code2,
  Database,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Palette,
  Plus,
  Search,
  Settings,
  Shield,
  Star,
  Sun,
  Upload,
  X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { formatBytes } from "../lib/format";
import type { PageId } from "../types";

interface WorkspaceShellProps {
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  onOpenCreateBucket: () => void;
  onOpenSettings: (tab?: string) => void;
  onOpenStorageModal: () => void;
  children: React.ReactNode;
}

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
    objects,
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

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);
  const [notifPopover, setNotifPopover] = useState(false);
  const [profilePopover, setProfilePopover] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounter = useRef(0);

  // Cmd+K / Ctrl+K Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        setPaletteQuery("");
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setNotifPopover(false);
        setProfilePopover(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Full-window drag and drop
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
      if (e.dataTransfer?.types?.includes("Files")) {
        e.preventDefault();
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounter.current = 0;
      setDraggingOver(false);
      if (e.dataTransfer?.files?.length) {
        uploadFiles(e.dataTransfer.files);
      }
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

  const navItems: { id: PageId; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: "files", label: "My Files", icon: <FolderOpen className="h-4 w-4" />, count: objects.length },
    { id: "photos", label: "Photos", icon: <ImageIcon className="h-4 w-4" /> },
    { id: "recent", label: "Recent", icon: <Clock className="h-4 w-4" />, count: ws.recent.length },
    { id: "starred", label: "Starred", icon: <Star className="h-4 w-4" />, count: ws.starred.length },
    { id: "analytics", label: "Analytics", icon: <BarChart3 className="h-4 w-4" /> },
    { id: "notifications", label: "Notifications", icon: <Bell className="h-4 w-4" />, count: unreadNotifs },
  ];

  const quotaPct = user?.quota_bytes
    ? Math.min(100, Math.round((user.used_bytes / user.quota_bytes) * 100))
    : 0;

  const paletteCommands = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const items: { id: string; label: string; hint: string; action: () => void }[] = [
      ...navItems.map((n) => ({
        id: `nav-${n.id}`,
        label: `Go to ${n.label}`,
        hint: "Navigation",
        action: () => setPage(n.id),
      })),
      ...buckets.map((b) => ({
        id: `bucket-${b.name}`,
        label: `Open bucket: ${b.name}`,
        hint: `${b.object_count} files`,
        action: () => selectBucket(b.name, true),
      })),
      {
        id: "act-upload",
        label: "Upload & Encrypt Files",
        hint: "Action",
        action: () => fileInputRef.current?.click(),
      },
      {
        id: "act-new-bucket",
        label: "Create New Bucket",
        hint: "Action",
        action: onOpenCreateBucket,
      },
      {
        id: "act-theme",
        label: `Switch to ${prefs.theme === "dark" ? "Light" : "Dark"} Mode`,
        hint: "Appearance",
        action: () => updatePrefs({ theme: prefs.theme === "dark" ? "light" : "dark" }),
      },
      {
        id: "act-settings",
        label: "Open Settings",
        hint: "Preferences",
        action: () => onOpenSettings("account"),
      },
      {
        id: "act-colors",
        label: "Change Colors & Theme",
        hint: "Appearance",
        action: () => onOpenSettings("appearance"),
      },
      {
        id: "act-api",
        label: "Developer & API Docs",
        hint: "API",
        action: () => onOpenSettings("api"),
      },
      {
        id: "act-lock",
        label: "Lock Vault (Clear Passphrase from RAM)",
        hint: "Security",
        action: lockVault,
      },
    ];
    if (!q) return items.slice(0, 10);
    return items.filter(
      (it) => it.label.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q)
    );
  }, [paletteQuery, buckets, prefs.theme, setPage, selectBucket, onOpenCreateBucket, updatePrefs, onOpenSettings, lockVault]);

  const activeUploadRunning = uploads.some(
    (u) => u.status === "encrypting" || u.status === "uploading"
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-[#0E0E11] dark:text-zinc-100">
      {/* Hidden global file input */}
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

      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-zinc-200 bg-white transition-all duration-200 dark:border-white/[0.06] dark:bg-[#0A0A0C] lg:static ${
          collapsed ? "w-[68px]" : "w-[248px]"
        } ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
      >
        {/* Brand + Collapse */}
        <div className="flex h-14 items-center justify-between border-b border-zinc-200/70 px-3.5 dark:border-zinc-800/70">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-500/25">
              <Cloud className="h-4 w-4" />
            </div>
            {!collapsed && (
              <span className="truncate text-sm font-semibold tracking-tight">ObjectKloud</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 lg:inline-flex"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Upload CTA */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-sheen hover-bounce-icon flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500"
            title="Upload & Encrypt Files"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>Upload files</span>}
          </button>
        </div>

        {/* Navigation */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-4">
          {!collapsed && (
            <div className="mb-1.5 px-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Workspace
            </div>
          )}
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setPage(item.id);
                    setMobileOpen(false);
                  }}
                  title={item.label}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    {item.icon}
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && typeof item.count === "number" && item.count > 0 && (
                    <span className="rounded-full bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Buckets */}
          {!collapsed && (
            <div className="mt-5">
              <div className="mb-1.5 flex items-center justify-between px-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                  Buckets
                </span>
                <button
                  type="button"
                  onClick={onOpenCreateBucket}
                  className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  title="New bucket"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              {buckets.length === 0 ? (
                <p className="px-2 py-1 text-xs text-zinc-400">No buckets yet</p>
              ) : (
                <ul className="space-y-0.5">
                  {buckets.map((b) => {
                    const isActive = activeBucket === b.name && (page === "files" || page === "photos");
                    return (
                      <li key={b.name}>
                        <button
                          type="button"
                          onClick={() => {
                            selectBucket(b.name, true);
                            setMobileOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                            isActive
                              ? "bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                              : "text-zinc-600 hover:bg-zinc-100/70 dark:text-zinc-400 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-200"
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <HardDrive className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            <span className="truncate">{b.name}</span>
                          </span>
                          <span className="text-[10px] text-zinc-400">{b.object_count}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {publicBuckets.length > 0 && (
                <>
                  <div className="mb-1.5 mt-4 px-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    Public Buckets
                  </div>
                  <ul className="space-y-0.5">
                    {publicBuckets.map((b) => (
                      <li key={b.name}>
                        <button
                          type="button"
                          onClick={() => {
                            selectBucket(b.name, true);
                            setMobileOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100/70 dark:text-zinc-400 dark:hover:bg-zinc-800/50"
                        >
                          <span className="flex items-center gap-2 truncate">
                            <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            <span className="truncate">{b.name}</span>
                          </span>
                          <span className="text-[10px] text-zinc-400">{b.object_count}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>

        {/* Bottom Quota & Actions */}
        <div className="border-t border-zinc-200/70 p-3 dark:border-zinc-800/70">
          {!collapsed && user && (
            <button
              type="button"
              onClick={() => setPage("analytics")}
              className="mb-2.5 w-full rounded-lg border border-zinc-200/80 bg-zinc-50 p-2.5 text-left transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700"
            >
              <div className="mb-1.5 flex items-center justify-between">
                <span className="truncate text-xs font-medium">{user.username}</span>
                {user.is_admin && (
                  <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-500">
                    Admin
                  </span>
                )}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all"
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
              <div className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                {formatBytes(user.used_bytes)} of {formatBytes(user.quota_bytes)}
              </div>
            </button>
          )}

          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => onOpenSettings("appearance")}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <Palette className="h-4 w-4 shrink-0" />
              {!collapsed && <span>Colors &amp; Theme</span>}
            </button>

            <button
              type="button"
              onClick={() => onOpenSettings("api")}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <Code2 className="h-4 w-4 shrink-0" />
              {!collapsed && <span>API &amp; Docs</span>}
            </button>

            <button
              type="button"
              onClick={() => onOpenSettings("account")}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <Settings className="h-4 w-4 shrink-0" />
              {!collapsed && <span>Settings</span>}
            </button>

            {user?.is_admin && (
              <button
                type="button"
                onClick={onOpenStorageModal}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                <Database className="h-4 w-4 shrink-0" />
                {!collapsed && <span>Storage &amp; Compaction</span>}
              </button>
            )}

            <button
              type="button"
              onClick={signOut}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {!collapsed && <span>Sign out</span>}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Topbar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-zinc-200/80 bg-white/80 px-4 backdrop-blur-md dark:border-white/[0.06] dark:bg-[#0E0E11]/85">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="relative flex w-full max-w-md items-center">
              <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-zinc-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search files, buckets…"
                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 py-1.5 pl-8 pr-3 text-xs text-zinc-900 outline-none transition focus:border-indigo-500 focus:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:pr-14"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="absolute right-2 hidden rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 hover:text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400 sm:inline-flex"
                title="Command Palette"
              >
                ⌘K
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={lockVault}
              className="hidden items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-600 transition hover:bg-emerald-500/20 dark:text-emerald-400 sm:inline-flex"
              title="Lock Vault (clears passphrase from RAM)"
            >
              <span className="anim-vault-pulse h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <Lock className="h-3 w-3" />
              <span>Vault Active</span>
            </button>

            <button
              type="button"
              onClick={() => updatePrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })}
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              title="Toggle theme"
            >
              {prefs.theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifPopover((v) => !v);
                  setProfilePopover(false);
                }}
                className="relative rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                title="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadNotifs > 0 && (
                  <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-indigo-500" />
                )}
              </button>

              {notifPopover && (
                <div className="anim-pop fixed inset-x-3 top-15 z-50 rounded-xl border border-zinc-200 bg-white p-3 shadow-xl dark:border-zinc-800 dark:bg-zinc-900 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-80">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold">Notifications</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifPopover(false);
                        setPage("notifications");
                      }}
                      className="text-[11px] text-indigo-500 hover:underline"
                    >
                      View all
                    </button>
                  </div>
                  {ws.notifications.length === 0 ? (
                    <p className="py-4 text-center text-xs text-zinc-400">All caught up</p>
                  ) : (
                    <div className="max-h-64 space-y-1.5 overflow-y-auto">
                      {ws.notifications.slice(0, 6).map((n) => (
                        <div
                          key={n.id}
                          className="rounded-lg bg-zinc-50 p-2 text-xs dark:bg-zinc-800/60"
                        >
                          <div className="font-medium">{n.title}</div>
                          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            {n.message}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Profile Avatar */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfilePopover((v) => !v);
                  setNotifPopover(false);
                }}
                className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-indigo-600 text-xs font-semibold text-white ring-1 ring-indigo-500/30"
              >
                {ws.avatarDataUrl ? (
                  <img src={ws.avatarDataUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  (user?.username?.[0] || "?").toUpperCase()
                )}
              </button>

              {profilePopover && (
                <div className="anim-pop absolute right-0 z-50 mt-2 w-52 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
                  <div className="border-b border-zinc-200 px-2.5 py-2 dark:border-zinc-800">
                    <div className="truncate text-xs font-semibold">{user?.username}</div>
                    <div className="truncate text-[11px] text-zinc-500">{user?.email || "—"}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      onOpenSettings("account");
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Settings className="h-3.5 w-3.5" /> Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      onOpenSettings("security");
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Shield className="h-3.5 w-3.5" /> Security &amp; Sessions
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfilePopover(false);
                      lockVault();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Lock className="h-3.5 w-3.5" /> Lock Vault
                  </button>
                  <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                  <button
                    type="button"
                    onClick={signOut}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Content (smooth animated transition on page change) */}
        <main className="flex-1 overflow-y-auto p-3.5 pb-20 sm:p-5 lg:p-7 lg:pb-7">
          <div key={page} className="anim-fade-up">
            {children}
          </div>
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-zinc-200 bg-white/90 px-2 pb-[env(safe-area-inset-bottom)] pt-1.5 backdrop-blur-lg dark:border-white/[0.06] dark:bg-[#0A0A0C]/90 lg:hidden"
        >
          {(
            [
              { id: "dashboard", label: "Home", icon: <LayoutDashboard className="h-5 w-5" /> },
              { id: "files", label: "Files", icon: <FolderOpen className="h-5 w-5" /> },
              { id: "photos", label: "Photos", icon: <ImageIcon className="h-5 w-5" /> },
              { id: "starred", label: "Starred", icon: <Star className="h-5 w-5" /> },
            ] as { id: PageId; label: string; icon: React.ReactNode }[]
          ).map((item) => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPage(item.id)}
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium transition ${
                  active
                    ? "anim-bounce-once text-indigo-600 dark:text-indigo-400"
                    : "text-zinc-500 dark:text-zinc-400"
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {active && (
                  <span className="h-0.5 w-4 rounded-full bg-indigo-500" />
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-indigo-600 dark:text-indigo-400"
          >
            <Upload className="h-5 w-5" />
            <span>Upload</span>
          </button>
        </nav>
      </div>

      {/* Drag-and-Drop Overlay */}
      {draggingOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/75 backdrop-blur-sm">
          <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-indigo-400 bg-zinc-900/90 px-12 py-10 text-center text-white shadow-2xl">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
              <Upload className="h-6 w-6" />
            </div>
            <h3 className="text-base font-semibold">Drop files to encrypt &amp; upload</h3>
            <p className="mt-1 text-xs text-zinc-400">
              Encrypted locally in your browser with AES-256-GCM before upload.
            </p>
          </div>
        </div>
      )}

      {/* Upload Queue Drawer */}
      {uploads.length > 0 && (
        <div className="anim-slide-up fixed inset-x-3 bottom-20 z-40 rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-80">
          <div className="flex items-center justify-between border-b border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800">
            <span className="text-xs font-semibold">
              {activeUploadRunning ? "Encrypting & Uploading…" : "Upload Queue"}
            </span>
            <div className="flex items-center gap-2">
              {activeUploadRunning && (
                <button
                  type="button"
                  onClick={cancelUploads}
                  className="text-[11px] font-medium text-rose-500 hover:underline"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={clearUploads}
                className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="max-h-60 space-y-2 overflow-y-auto p-3">
            {uploads.map((u) => (
              <div key={u.id} className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{u.fileName}</span>
                  <span className="shrink-0 text-[11px] text-zinc-400">
                    {u.status === "done" ? (
                      <span className="relative inline-flex items-center">
                        <Check className="anim-check-pop inline h-4 w-4 text-emerald-500" />
                        {[
                          { dx: "-14px", dy: "-14px", c: "#10b981" },
                          { dx: "14px", dy: "-12px", c: "#6366f1" },
                          { dx: "-10px", dy: "10px", c: "#f59e0b" },
                          { dx: "12px", dy: "10px", c: "#ec4899" },
                        ].map((p, idx) => (
                          <span
                            key={idx}
                            style={
                              {
                                "--dx": p.dx,
                                "--dy": p.dy,
                                backgroundColor: p.c,
                              } as React.CSSProperties
                            }
                            className="anim-confetti-dot pointer-events-none absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full"
                          />
                        ))}
                      </span>
                    ) : (
                      u.status
                    )}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                  <div
                    className={`h-full transition-all duration-300 ${
                      u.status === "error"
                        ? "bg-rose-500"
                        : u.status === "done"
                        ? "bg-emerald-500"
                        : "bar-candy-stripe bg-indigo-500"
                    }`}
                    style={{ width: `${u.progress}%` }}
                  />
                </div>
                <div className="text-[10px] text-zinc-400">{u.speedText}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Command Palette (Cmd+K) */}
      {paletteOpen && (
        <div
          className="anim-fade-in fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-3 pt-[10vh] backdrop-blur-xs sm:pt-[14vh]"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="anim-scale-in w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <Search className="h-4 w-4 text-zinc-400" />
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Type a command, bucket, or page…"
                className="w-full bg-transparent text-sm outline-none"
              />
              <kbd className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 dark:border-zinc-700">
                Esc
              </kbd>
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {paletteCommands.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-400">No matching commands</p>
              ) : (
                paletteCommands.map((cmd) => (
                  <button
                    key={cmd.id}
                    type="button"
                    onClick={() => {
                      setPaletteOpen(false);
                      cmd.action();
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <span className="font-medium">{cmd.label}</span>
                    <span className="text-[11px] text-zinc-400">{cmd.hint}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toast Stack */}
      <div className="fixed bottom-20 left-1/2 z-50 flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 sm:bottom-4 sm:w-auto">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`anim-slide-up flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg backdrop-blur-md ${
              t.kind === "error"
                ? "border-rose-500/30 bg-rose-950/90 text-rose-100"
                : t.kind === "success"
                ? "border-emerald-500/30 bg-zinc-900/95 text-emerald-300"
                : "border-zinc-700 bg-zinc-900/95 text-zinc-100"
            }`}
          >
            <span>{t.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
