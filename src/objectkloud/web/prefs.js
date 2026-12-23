/**
 * ObjectKloud preferences, workspace metadata & notification history store.
 *
 * Security guarantee:
 *   NEVER stores passwords, JWT access tokens, or client-side encryption passphrases.
 *   Only non-sensitive UI preferences, local organization labels (tags/stars/pins),
 *   and client-side activity/notification history are persisted in localStorage.
 */

const PREFS_KEY = "objectkloud_prefs_v2";
const WORKSPACE_PREFIX = "objectkloud_ws_v2_";
const MAX_NOTIFICATIONS = 60;
const MAX_ACTIVITY = 80;
const MAX_RECENT = 24;

export const DEFAULT_PREFS = Object.freeze({
  // General
  language: "en",
  dateFormat: "medium", // short | medium | iso
  timeFormat: "12h", // 12h | 24h
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  defaultLanding: "dashboard", // dashboard | files | recent | starred
  viewMode: "grid", // grid | list
  sortBy: "date_desc", // date_desc | date_asc | name_asc | name_desc | size_desc | size_asc
  folderOpenMode: "single", // single | double
  layoutMode: "comfortable", // comfortable | compact
  showExtensions: true,
  showHiddenFiles: false,

  // Appearance
  theme: "dark", // dark | light | system
  accent: "violet", // violet | blue | coral | emerald | amber
  sidebarCollapsed: false,
  density: "comfortable", // compact | comfortable | large
  fontSize: "medium", // small | medium | large
  reducedMotion: false,
  animationsEnabled: true,
  widgets: {
    welcome: true,
    storage: true,
    quickActions: true,
    pinnedBuckets: true,
    recentFiles: true,
    starredFiles: true,
    analytics: true,
    activity: true,
  },

  // File Management
  confirmOverwrite: true,
  confirmDelete: true,
  autoPreview: true,
  showThumbnails: true,
  rememberLastBucket: true,
  duplicateWarning: true,
  largeFileConfirmMb: 25,
  conflictResolution: "ask", // ask | overwrite | skip

  // Notifications
  notifyUploadDone: true,
  notifyUploadFail: true,
  notifyDownloadDone: true,
  notifySecurityAlerts: true,
  notifyStorageAlerts: true,
  browserNotifications: false,
  soundEnabled: false,
  muteAll: false,

  // Security & Privacy
  autoLockMinutes: 0, // 0 = disabled, otherwise 5/15/30/60
  confirmSensitive: true,

  // Storage
  storageWarningPct: 80,
});

export function cloneDefaults() {
  return {
    ...DEFAULT_PREFS,
    widgets: { ...DEFAULT_PREFS.widgets },
  };
}

export function loadPrefs() {
  const base = cloneDefaults();
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
    if (!raw || typeof raw !== "object") return base;
    return {
      ...base,
      ...raw,
      widgets: {
        ...base.widgets,
        ...(raw.widgets && typeof raw.widgets === "object" ? raw.widgets : {}),
      },
    };
  } catch {
    return base;
  }
}

export function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

export function resetPrefs() {
  const fresh = cloneDefaults();
  savePrefs(fresh);
  return fresh;
}

function emptyWorkspace() {
  return {
    displayName: "",
    avatarDataUrl: "",
    lastBucket: "",
    pinnedBuckets: [], // bucketName[]
    starred: [], // `${bucket}::${key}`[]
    recent: [], // { bucket, key, size_bytes, content_type, openedAt }[]
    tags: {}, // `${bucket}::${key}` -> string[]
    labels: {}, // `${bucket}::${key}` -> red|orange|amber|green|blue|violet
    descriptions: {}, // `${bucket}::${key}` -> string
    notifications: [], // { id, title, message, kind, createdAt, read }[]
    activity: [], // { id, action, target, detail, kind, createdAt }[]
  };
}

export function loadWorkspace(username) {
  if (!username) return emptyWorkspace();
  const base = emptyWorkspace();
  try {
    const raw = JSON.parse(localStorage.getItem(`${WORKSPACE_PREFIX}${username}`) || "null");
    if (!raw || typeof raw !== "object") return base;
    return {
      ...base,
      ...raw,
      pinnedBuckets: Array.isArray(raw.pinnedBuckets) ? raw.pinnedBuckets : [],
      starred: Array.isArray(raw.starred) ? raw.starred : [],
      recent: Array.isArray(raw.recent) ? raw.recent : [],
      tags: raw.tags && typeof raw.tags === "object" ? raw.tags : {},
      labels: raw.labels && typeof raw.labels === "object" ? raw.labels : {},
      descriptions:
        raw.descriptions && typeof raw.descriptions === "object" ? raw.descriptions : {},
      notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
      activity: Array.isArray(raw.activity) ? raw.activity : [],
    };
  } catch {
    return base;
  }
}

export function saveWorkspace(username, ws) {
  if (!username) return;
  try {
    localStorage.setItem(`${WORKSPACE_PREFIX}${username}`, JSON.stringify(ws));
  } catch {
    // Ignore localStorage quota failures (e.g. very large avatar).
  }
}

export function pushNotification(ws, { title, message, kind = "info" }) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    message,
    kind,
    createdAt: new Date().toISOString(),
    read: false,
  };
  ws.notifications = [entry, ...ws.notifications].slice(0, MAX_NOTIFICATIONS);
  return entry;
}

export function pushActivity(ws, { action, target = "", detail = "", kind = "info" }) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    action,
    target,
    detail,
    kind,
    createdAt: new Date().toISOString(),
  };
  ws.activity = [entry, ...ws.activity].slice(0, MAX_ACTIVITY);
  return entry;
}

export function pushRecentFile(ws, bucket, obj) {
  const item = {
    bucket,
    key: obj.key,
    size_bytes: obj.size_bytes,
    content_type: obj.content_type || "application/octet-stream",
    encryption: obj.encryption || null,
    sha256: obj.sha256 || "",
    updated_at: obj.updated_at || new Date().toISOString(),
    openedAt: new Date().toISOString(),
  };
  ws.recent = [
    item,
    ...ws.recent.filter((r) => !(r.bucket === bucket && r.key === obj.key)),
  ].slice(0, MAX_RECENT);
  return item;
}

export function objectRef(bucket, key) {
  return `${bucket}::${key}`;
}

export function formatDateWithPrefs(isoStr, prefs) {
  if (!isoStr) return "—";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "—";
  const tz = prefs.timeZone || undefined;
  const hour12 = prefs.timeFormat !== "24h";
  try {
    if (prefs.dateFormat === "iso") {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12,
      }).formatToParts(d);
      const get = (t) => parts.find((p) => p.type === t)?.value || "";
      const period = hour12 ? ` ${get("dayPeriod")}` : "";
      return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}${period}`;
    }
    if (prefs.dateFormat === "short") {
      return new Intl.DateTimeFormat(undefined, {
        timeZone: tz,
        month: "numeric",
        day: "numeric",
        year: "2-digit",
        hour: "numeric",
        minute: "2-digit",
        hour12,
      }).format(d);
    }
    return new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12,
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function playChime(kind = "success") {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(kind === "error" ? 260 : 587.33, ctx.currentTime);
    if (kind !== "error") {
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.11);
    }
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // Ignore autoplay restrictions silently.
  }
}
