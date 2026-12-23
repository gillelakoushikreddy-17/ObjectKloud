import {
  createEncryptionEnvelope,
  decryptResponseToBlob,
  encryptBlobChunks,
  encryptedSizeForPlaintext,
} from "/static/crypto.js";
import {
  formatDateWithPrefs,
  loadPrefs,
  loadWorkspace,
  objectRef,
  playChime,
  pushActivity,
  pushNotification,
  pushRecentFile,
  resetPrefs,
  savePrefs,
  saveWorkspace,
} from "/static/prefs.js";

const API_PREFIX =
  document.querySelector('meta[name="objectkloud-api-prefix"]')?.content || "/api/v1";
const MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024;
const MULTIPART_PART_BYTES = 8 * 1024 * 1024;
const MAX_PREVIEW_TEXT_BYTES = 512 * 1024;

const ICONS = {
  lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4" stroke-linecap="round"/></svg>`,
  download: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v12m0 0l-4-4m4 4l4-4M4 19h16" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9L12 3z" stroke-linejoin="round"/></svg>`,
  starFilled: `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9L12 3z"/></svg>`,
  bucketPrivate: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 012-2h5l2 2h7a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" stroke-linejoin="round"/></svg>`,
  bucketPublic: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/></svg>`,
  upload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 17v1a2 2 0 002 2h12a2 2 0 002-2v-1" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  folderPlus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 012-2h5l2 2h7a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" stroke-linejoin="round"/><path d="M12 11v6M9 14h6" stroke-linecap="round"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5" stroke-linecap="round"/></svg>`,
  empty: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-5-5L5 20" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  grid: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>`,
  list: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" stroke-linecap="round"/></svg>`,
};

const LABEL_COLORS = [
  { id: "red", hex: "#ef4444", name: "Red" },
  { id: "orange", hex: "#f97316", name: "Orange" },
  { id: "amber", hex: "#f59e0b", name: "Amber" },
  { id: "green", hex: "#10b981", name: "Green" },
  { id: "blue", hex: "#3b82f6", name: "Blue" },
  { id: "violet", hex: "#8b5cf6", name: "Violet" },
];

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "ico"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "flac"]);
const CODE_EXTS = new Set([
  "py", "js", "ts", "jsx", "tsx", "json", "md", "txt", "csv", "html", "css",
  "toml", "yaml", "yml", "xml", "sql", "sh", "env", "log", "c", "cpp", "java", "go", "rs",
]);

const state = {
  token: null,
  authMode: "login",
  user: null,
  vaultPassphrase: null, // Strictly RAM-only!
  prefs: loadPrefs(),
  ws: loadWorkspace(""),
  page: "dashboard", // dashboard | files | recent | starred | analytics | notifications
  buckets: [],
  publicBuckets: [],
  activeBucket: null,
  currentFolder: "", // virtual prefix ending in "" or "folder/"
  objects: [],
  category: "all",
  searchQuery: "",
  selectedKeys: new Set(),
  previewCache: new Map(),
  detectedTypes: new Map(),
  failedDecrypt: new Set(),
  lightboxIndex: -1,
  lightboxItems: [],
  lightboxInfoOpen: false,
  pendingDecryptObject: null,
  pendingDecryptAction: null,
  pendingVerifyEmail: "",
  pendingVerifyPassword: "",
  resendTimerId: null,
  autoLockTimerId: null,
  uploadAbort: null,
  paletteItems: [],
  paletteIdx: 0,
  storageAlertShown: false,
};

const el = (id) => document.getElementById(id);

function persistWs() {
  if (state.user?.username) saveWorkspace(state.user.username, state.ws);
}

// --- Preferences Application ---
function applyPrefs() {
  const html = document.documentElement;
  let theme = state.prefs.theme;
  if (theme === "system") {
    theme = window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  html.dataset.theme = theme;
  html.dataset.accent = state.prefs.accent || "violet";
  html.dataset.density = state.prefs.density || "comfortable";
  html.dataset.font = state.prefs.fontSize || "medium";
  html.dataset.layout = state.prefs.layoutMode || "comfortable";
  html.dataset.motion = state.prefs.reducedMotion ? "reduced" : "full";
  html.dataset.animations = state.prefs.animationsEnabled ? "on" : "off";
  html.dataset.sidebar = state.prefs.sidebarCollapsed ? "collapsed" : "expanded";
  el("theme-label").textContent = theme === "dark" ? "Light mode" : "Dark mode";
  document.querySelectorAll(".accent-swatch").forEach((sw) => {
    sw.classList.toggle("active", sw.dataset.accent === state.prefs.accent);
  });
}

applyPrefs();

// --- Formatting & Helpers ---
function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[idx]}`;
}

function fileExt(key) {
  const name = key.split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function fileName(key) {
  return key.split("/").pop() || key;
}

function displayFileName(key) {
  const name = fileName(key);
  if (state.prefs.showExtensions) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function encodeObjectKey(key) {
  return key
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

function cacheKeyFor(bucket, obj) {
  return `${bucket}/${obj.key}@${obj.sha256 || ""}`;
}

function sniffMimeFromBytes(bytes, fallbackMime, key) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return "application/pdf";
  }
  if (fallbackMime && fallbackMime !== "application/octet-stream") return fallbackMime;
  const ext = fileExt(key);
  if (ext === "py") return "text/x-python";
  if (CODE_EXTS.has(ext)) return "text/plain";
  if (ext === "pdf") return "application/pdf";
  if (IMAGE_EXTS.has(ext)) return `image/${ext === "jpg" ? "jpeg" : ext}`;
  if (VIDEO_EXTS.has(ext)) return `video/${ext === "mov" ? "mp4" : ext}`;
  if (AUDIO_EXTS.has(ext)) return `audio/${ext}`;
  return fallbackMime || "application/octet-stream";
}

function classifyObject(obj, bucket = state.activeBucket) {
  const mime = state.detectedTypes.get(cacheKeyFor(bucket, obj)) || obj.content_type || "";
  const ext = fileExt(obj.key);
  if (mime.startsWith("image/") || IMAGE_EXTS.has(ext)) return "photos";
  if (mime.startsWith("video/") || VIDEO_EXTS.has(ext)) return "videos";
  return "files";
}

function chipInfoFor(obj, bucket = state.activeBucket) {
  const ext = fileExt(obj.key);
  const cat = classifyObject(obj, bucket);
  if (cat === "photos") return { label: (ext || "IMG").toUpperCase().slice(0, 4), cls: "chip-img" };
  if (cat === "videos") return { label: (ext || "VID").toUpperCase().slice(0, 4), cls: "chip-video" };
  if (ext === "py") return { label: "PY", cls: "chip-py" };
  if (ext === "pdf") return { label: "PDF", cls: "chip-pdf" };
  if (CODE_EXTS.has(ext)) return { label: ext.toUpperCase().slice(0, 4), cls: "chip-code" };
  return { label: (ext || "FILE").toUpperCase().slice(0, 4), cls: "chip-doc" };
}

function formatDateGroup(isoStr) {
  const date = new Date(isoStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((today - target) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

function greetText() {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}

// --- Toast + Notifications + Activity ---
function showToast(message, kind = "info", undoFn = null) {
  if (state.prefs.muteAll && kind !== "error") return;
  const container = el("toast-container");
  const node = document.createElement("div");
  node.className = `toast ${kind}`;
  const span = document.createElement("span");
  span.textContent = message;
  node.appendChild(span);
  if (typeof undoFn === "function") {
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "toast-undo";
    undoBtn.textContent = "Undo";
    undoBtn.addEventListener("click", () => {
      undoFn();
      node.remove();
    });
    node.appendChild(undoBtn);
  }
  container.appendChild(node);
  setTimeout(() => node.remove(), undoFn ? 5500 : 3800);
}

function recordNotification({ title, message, kind = "info", category = "general" }) {
  if (category === "uploadDone" && !state.prefs.notifyUploadDone) return;
  if (category === "uploadFail" && !state.prefs.notifyUploadFail) return;
  if (category === "downloadDone" && !state.prefs.notifyDownloadDone) return;
  if (category === "security" && !state.prefs.notifySecurityAlerts) return;
  if (category === "storage" && !state.prefs.notifyStorageAlerts) return;

  pushNotification(state.ws, { title, message, kind });
  persistWs();
  updateNavBadges();
  renderNotifPopover();

  if (!state.prefs.muteAll) {
    if (state.prefs.soundEnabled && (category === "uploadDone" || category === "uploadFail")) {
      playChime(kind === "error" ? "error" : "success");
    }
    if (
      state.prefs.browserNotifications &&
      "Notification" in window &&
      Notification.permission === "granted" &&
      document.hidden
    ) {
      try {
        new Notification(title, { body: message });
      } catch {
        // Ignore browser notification errors.
      }
    }
  }
}

function recordActivity(action, target = "", detail = "", kind = "info") {
  pushActivity(state.ws, { action, target, detail, kind });
  persistWs();
}

function unreadNotifCount() {
  return state.ws.notifications.filter((n) => !n.read).length;
}

function updateNavBadges() {
  el("nav-count-files").textContent = String(state.objects.length);
  el("nav-count-recent").textContent = String(state.ws.recent.length);
  el("nav-count-starred").textContent = String(state.ws.starred.length);
  const unread = unreadNotifCount();
  const notifCountEl = el("nav-count-notifs");
  notifCountEl.textContent = String(unread);
  notifCountEl.classList.toggle("unread", unread > 0);
  el("notif-dot").classList.toggle("hidden", unread === 0);
}

// --- Auto-Lock Inactivity Timer (Real Security Control) ---
function resetAutoLockTimer() {
  if (state.autoLockTimerId) {
    clearTimeout(state.autoLockTimerId);
    state.autoLockTimerId = null;
  }
  const mins = Number(state.prefs.autoLockMinutes || 0);
  if (!mins || !state.vaultPassphrase || !state.token) return;
  state.autoLockTimerId = setTimeout(() => {
    lockVault("Vault auto-locked after inactivity.");
  }, mins * 60 * 1000);
}

["pointerdown", "keydown", "mousemove"].forEach((evt) => {
  window.addEventListener(evt, resetAutoLockTimer, { passive: true });
});

// --- API Helper ---
async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) headers.set("Authorization", `Bearer ${state.token}`);
  const response = await fetch(`${API_PREFIX}${path}`, { ...options, headers });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    let code = `http_${response.status}`;
    let details = null;
    try {
      const payload = await response.json();
      if (payload?.error?.message) message = payload.error.message;
      if (payload?.error?.code) code = payload.error.code;
      if (payload?.error?.details) details = payload.error.details;
    } catch {
      // Keep fallback message.
    }
    const err = new Error(message);
    err.status = response.status;
    err.code = code;
    err.details = details;
    throw err;
  }
  return response;
}

// --- Screen Switching ---
function showScreen(screen) {
  el("auth-view").classList.toggle("hidden", screen !== "auth");
  el("verify-view").classList.toggle("hidden", screen !== "verify");
  el("vault-view").classList.toggle("hidden", screen !== "vault");
  el("app-view").classList.toggle("hidden", screen !== "app");
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isRegister = mode === "register";
  el("tab-login").classList.toggle("active", !isRegister);
  el("tab-register").classList.toggle("active", isRegister);
  el("auth-username-label").textContent = isRegister ? "Username" : "Username or email";
  el("auth-username").placeholder = isRegister ? "koushikreddy_17" : "username or email";
  el("auth-email-field").classList.toggle("hidden", !isRegister);
  el("auth-email").required = isRegister;
  el("auth-totp-field").classList.add("hidden");
  el("auth-totp-code").value = "";
  el("auth-submit").textContent = isRegister ? "Create account" : "Sign in";
}

function startResendCooldown(seconds = 60) {
  if (state.resendTimerId) {
    clearInterval(state.resendTimerId);
    state.resendTimerId = null;
  }
  const btn = el("btn-resend-code");
  let remaining = Math.max(0, Math.floor(seconds));
  if (remaining <= 0) {
    btn.disabled = false;
    btn.textContent = "Resend code";
    return;
  }
  btn.disabled = true;
  btn.textContent = `Resend in ${remaining}s`;
  state.resendTimerId = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(state.resendTimerId);
      state.resendTimerId = null;
      btn.disabled = false;
      btn.textContent = "Resend code";
    } else {
      btn.textContent = `Resend in ${remaining}s`;
    }
  }, 1000);
}

function openVerifyScreen(email, password = "") {
  state.pendingVerifyEmail = email || "";
  state.pendingVerifyPassword = password || "";
  el("verify-email-display").textContent = email || "your account";
  el("verify-email-input").value = email || "";
  el("verify-email-input-wrap").classList.toggle("hidden", Boolean(email));
  el("verify-code-input").value = "";
  showScreen("verify");
  el(email ? "verify-code-input" : "verify-email-input").focus();
  startResendCooldown(60);
}

function clearPreviewCache() {
  for (const entry of state.previewCache.values()) {
    if (entry.url) URL.revokeObjectURL(entry.url);
  }
  state.previewCache.clear();
  state.failedDecrypt.clear();
}

function lockVault(reason = "Vault locked.") {
  clearPreviewCache();
  state.vaultPassphrase = null;
  if (state.autoLockTimerId) {
    clearTimeout(state.autoLockTimerId);
    state.autoLockTimerId = null;
  }
  if (el("lightbox-modal").open) el("lightbox-modal").close();
  recordActivity("Vault locked", "", reason, "warn");
  recordNotification({ title: "Vault locked", message: reason, kind: "info", category: "security" });
  el("vault-title").textContent = "Vault locked — unlock again";
  showScreen("vault");
  el("vault-passphrase-input").focus();
}

function fullSignOut() {
  clearPreviewCache();
  if (state.autoLockTimerId) {
    clearTimeout(state.autoLockTimerId);
    state.autoLockTimerId = null;
  }
  state.token = null;
  state.user = null;
  state.vaultPassphrase = null;
  state.buckets = [];
  state.activeBucket = null;
  state.currentFolder = "";
  state.objects = [];
  state.selectedKeys.clear();
  state.storageAlertShown = false;
  closeAllPopovers();
  showScreen("auth");
}

function closeAllPopovers() {
  el("notif-popover").classList.add("hidden");
  el("profile-popover").classList.add("hidden");
  el("context-menu").classList.add("hidden");
}

// --- Profile, Avatars & Sidebar Rendering ---
function effectiveDisplayName() {
  return state.ws.displayName?.trim() || state.user?.username || "User";
}

function applyAvatarToElement(node) {
  node.replaceChildren();
  if (state.ws.avatarDataUrl) {
    const img = document.createElement("img");
    img.src = state.ws.avatarDataUrl;
    img.alt = effectiveDisplayName();
    node.appendChild(img);
  } else {
    node.textContent = (effectiveDisplayName()[0] || "?").toUpperCase();
  }
}

function renderProfile() {
  if (!state.user) return;
  el("current-username").textContent = effectiveDisplayName();
  el("profile-pop-name").textContent = effectiveDisplayName();
  el("profile-pop-email").textContent = state.user.email || state.user.username;
  applyAvatarToElement(el("btn-avatar-menu"));

  const used = Number(state.user.used_bytes || 0);
  const total = Number(state.user.quota_bytes || 0);
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  el("quota-text").textContent = `${formatBytes(used)} of ${formatBytes(total)} used`;
  const bar = el("quota-bar");
  bar.style.width = `${pct.toFixed(1)}%`;
  bar.classList.toggle("warn", pct >= Number(state.prefs.storageWarningPct || 80));

  if (!state.storageAlertShown && pct >= Number(state.prefs.storageWarningPct || 80)) {
    state.storageAlertShown = true;
    recordNotification({
      title: "Storage almost full",
      message: `You are using ${pct.toFixed(1)}% of your quota.`,
      kind: "error",
      category: "storage",
    });
  }

  const isAdmin = Boolean(state.user.is_admin);
  el("admin-chip").classList.toggle("hidden", !isAdmin);
  el("btn-open-storage").classList.toggle("hidden", !isAdmin);
  el("tab-settings-admin").classList.toggle("hidden", !isAdmin);
}

function findBucketByName(name) {
  return (
    state.buckets.find((b) => b.name === name) ||
    state.publicBuckets.find((b) => b.name === name) ||
    null
  );
}

function isBucketOwner(bucket) {
  return Boolean(bucket && state.user && bucket.owner_id === state.user.id);
}

function renderBucketsSidebar() {
  const list = el("bucket-list");
  list.replaceChildren();
  if (!state.buckets.length) {
    const li = document.createElement("li");
    li.className = "muted tiny";
    li.style.padding = "0.35rem 0.5rem";
    li.textContent = "No buckets yet.";
    list.appendChild(li);
  } else {
    const sorted = [...state.buckets].sort((a, b) => {
      const aPin = state.ws.pinnedBuckets.includes(a.name) ? 0 : 1;
      const bPin = state.ws.pinnedBuckets.includes(b.name) ? 0 : 1;
      return aPin - bPin || a.name.localeCompare(b.name);
    });

    for (const b of sorted) {
      list.appendChild(buildBucketSidebarItem(b));
    }
  }

  const pubList = el("public-bucket-list");
  const pubHeader = el("public-buckets-header");
  if (pubList && pubHeader) {
    pubList.replaceChildren();
    const othersPublic = state.publicBuckets.filter(
      (b) => !state.buckets.some((own) => own.name === b.name)
    );
    pubHeader.classList.toggle("hidden", othersPublic.length === 0);
    pubList.classList.toggle("hidden", othersPublic.length === 0);
    for (const b of othersPublic) {
      pubList.appendChild(buildBucketSidebarItem(b));
    }
  }
}

function buildBucketSidebarItem(b) {
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `bucket-item ${state.activeBucket === b.name && state.page === "files" ? "active" : ""}`;
  btn.innerHTML = b.visibility === "public_read" ? ICONS.bucketPublic : ICONS.bucketPrivate;

  const name = document.createElement("span");
  name.className = "ellipsis";
  name.textContent = b.name;
  btn.appendChild(name);

  if (state.ws.pinnedBuckets.includes(b.name)) {
    const pin = document.createElement("span");
    pin.className = "pin-dot";
    pin.textContent = "★";
    pin.title = "Pinned bucket";
    btn.appendChild(pin);
  }

  const cnt = document.createElement("span");
  cnt.className = "nav-count";
  cnt.textContent = String(b.object_count);
  btn.appendChild(cnt);

  btn.addEventListener("click", () => {
    state.activeBucket = b.name;
    state.currentFolder = "";
    state.ws.lastBucket = b.name;
    persistWs();
    navigateTo("files");
    refreshObjects().catch((e) => showToast(e.message, "error"));
  });
  li.appendChild(btn);
  return li;
}

function renderNotifPopover() {
  const list = el("notif-popover-list");
  list.replaceChildren();
  const items = state.ws.notifications.slice(0, 8);
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "muted tiny";
    empty.style.padding = "1.2rem 0.5rem";
    empty.style.textAlign = "center";
    empty.textContent = "All caught up — no notifications yet.";
    list.appendChild(empty);
    return;
  }
  for (const n of items) {
    const div = document.createElement("div");
    div.className = `notif-item ${n.read ? "" : "unread"}`;
    const t = document.createElement("div");
    t.className = "strong";
    t.textContent = n.title;
    const m = document.createElement("div");
    m.className = "muted";
    m.textContent = n.message;
    const dt = document.createElement("div");
    dt.className = "muted tiny";
    dt.style.marginTop = "0.2rem";
    dt.textContent = formatDateWithPrefs(n.createdAt, state.prefs);
    div.append(t, m, dt);
    list.appendChild(div);
  }
}

// --- Data Loading ---
async function refreshAll() {
  if (!state.token) return;
  const [meRes, bucketsRes, pubRes] = await Promise.all([
    apiFetch("/auth/me"),
    apiFetch("/buckets"),
    apiFetch("/buckets/public").catch(() => null),
  ]);
  state.user = await meRes.json();
  const bData = await bucketsRes.json();
  state.buckets = bData.buckets || [];
  if (pubRes && pubRes.ok) {
    const pData = await pubRes.json();
    state.publicBuckets = pData.buckets || [];
  } else {
    state.publicBuckets = [];
  }

  const allKnown = [...state.buckets, ...state.publicBuckets];
  if (!state.activeBucket && allKnown.length) {
    if (
      state.prefs.rememberLastBucket &&
      state.ws.lastBucket &&
      allKnown.some((b) => b.name === state.ws.lastBucket)
    ) {
      state.activeBucket = state.ws.lastBucket;
    } else {
      state.activeBucket = allKnown[0].name;
    }
  } else if (state.activeBucket && !allKnown.some((b) => b.name === state.activeBucket)) {
    state.activeBucket = allKnown[0]?.name || null;
  }

  renderProfile();
  if (state.activeBucket) {
    await refreshObjects(false);
  } else {
    state.objects = [];
  }
  renderBucketsSidebar();
  updateNavBadges();
  renderCurrentPage();
}

async function refreshObjects(rerender = true) {
  if (!state.activeBucket) {
    state.objects = [];
    if (rerender) renderCurrentPage();
    return;
  }
  const collected = [];
  const pageSize = 500;
  const maxItems = 2000;
  let offset = 0;
  while (collected.length < maxItems) {
    const res = await apiFetch(
      `/buckets/${encodeURIComponent(state.activeBucket)}/objects?limit=${pageSize}&offset=${offset}`
    );
    const data = await res.json();
    const batch = data.objects || [];
    collected.push(...batch);
    if (collected.length >= (data.total || 0) || batch.length < pageSize) break;
    offset += pageSize;
  }
  state.objects = collected;
  updateNavBadges();
  renderBucketsSidebar();
  if (rerender) renderCurrentPage();
}

// --- Decryption & Thumbnail Fetching ---
async function fetchDecryptedBlob(obj, bucket = state.activeBucket, passphraseOverride = null) {
  const cKey = cacheKeyFor(bucket, obj);
  if (!passphraseOverride && state.previewCache.has(cKey)) return state.previewCache.get(cKey);

  const res = await apiFetch(
    `/buckets/${encodeURIComponent(bucket)}/objects/${encodeObjectKey(obj.key)}`
  );
  const encHeader = res.headers.get("x-objectkloud-encryption");
  let rawBlob;
  if (!encHeader) {
    rawBlob = await res.blob();
  } else {
    const metadata = JSON.parse(encHeader);
    const activePass = passphraseOverride ?? state.vaultPassphrase;
    rawBlob = await decryptResponseToBlob(res, metadata, activePass, obj.content_type);
  }

  const headBytes = new Uint8Array(await rawBlob.slice(0, 16).arrayBuffer());
  const detectedMime = sniffMimeFromBytes(headBytes, obj.content_type, obj.key);
  const typedBlob = new Blob([rawBlob], { type: detectedMime });
  state.detectedTypes.set(cKey, detectedMime);

  const entry = {
    url: URL.createObjectURL(typedBlob),
    mime: detectedMime,
    blob: typedBlob,
  };
  state.previewCache.set(cKey, entry);
  state.failedDecrypt.delete(cKey);
  return entry;
}

function shouldAutoDecrypt(obj, bucket) {
  if (!state.prefs.showThumbnails || !state.prefs.autoPreview) return false;
  if (obj.size_bytes > 15 * 1024 * 1024) return false;
  if (classifyObject(obj, bucket) === "photos") return true;
  return !fileExt(obj.key) && obj.size_bytes > 0 && obj.size_bytes <= 8 * 1024 * 1024;
}

// --- Navigation Controller ---
function navigateTo(page) {
  state.page = page;
  state.selectedKeys.clear();
  updateSelectionBar();
  document.querySelectorAll(".nav-item[data-page]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.page === page);
  });
  el("app-view").classList.remove("mobile-nav-open");
  renderBucketsSidebar();
  renderCurrentPage();
}

function renderCurrentPage() {
  const area = el("content-area");
  area.replaceChildren();
  updateNavBadges();

  if (state.page === "dashboard") return renderDashboardPage(area);
  if (state.page === "recent") return renderRecentPage(area);
  if (state.page === "starred") return renderStarredPage(area);
  if (state.page === "analytics") return renderAnalyticsPage(area);
  if (state.page === "notifications") return renderNotificationsPage(area);
  return renderFileManagerPage(area);
}

// --- Page 1: Personalized Bento Dashboard ---
function renderDashboardPage(area) {
  const w = state.prefs.widgets;
  const grid = document.createElement("div");
  grid.className = "dash-grid";

  const used = Number(state.user?.used_bytes || 0);
  const total = Number(state.user?.quota_bytes || 0);
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const totalObjects = state.buckets.reduce((s, b) => s + Number(b.object_count || 0), 0);

  if (w.welcome) {
    const hero = document.createElement("div");
    hero.className = "bento-card hero-card col-12";
    const left = document.createElement("div");
    const h = document.createElement("h2");
    h.className = "hero-title";
    h.textContent = `${greetText()}, ${effectiveDisplayName()}`;
    const sub = document.createElement("p");
    sub.className = "hero-sub";
    sub.textContent = `You have ${totalObjects} encrypted item(s) across ${state.buckets.length} bucket(s). Your Vault is unlocked in RAM.`;
    left.append(h, sub);

    const actions = document.createElement("div");
    actions.className = "hero-actions";
    const upBtn = document.createElement("button");
    upBtn.className = "btn btn-primary";
    upBtn.innerHTML = `${ICONS.upload}<span>Upload files</span>`;
    upBtn.addEventListener("click", () => triggerUploadPicker());
    const cbBtn = document.createElement("button");
    cbBtn.className = "btn btn-secondary";
    cbBtn.innerHTML = `${ICONS.folderPlus}<span>New bucket</span>`;
    cbBtn.addEventListener("click", () => el("bucket-modal").showModal());
    actions.append(upBtn, cbBtn);
    hero.append(left, actions);
    grid.appendChild(hero);
  }

  if (w.storage) {
    const card = document.createElement("div");
    card.className = "bento-card col-4";
    card.innerHTML = `<div class="card-head"><h3>Storage Capacity</h3><span class="badge ${pct >= state.prefs.storageWarningPct ? "badge-danger" : "badge-secure"}">${pct.toFixed(1)}% used</span></div>`;
    const kpi = document.createElement("div");
    kpi.className = "kpi-big";
    kpi.textContent = formatBytes(used);
    const sub = document.createElement("div");
    sub.className = "muted tiny tabular";
    sub.textContent = `of ${formatBytes(total)} total · ${formatBytes(Math.max(0, total - used))} free`;
    const track = document.createElement("div");
    track.className = "progress-track tall";
    const fill = document.createElement("div");
    fill.className = `progress-fill ${pct >= state.prefs.storageWarningPct ? "warn" : ""}`;
    fill.style.width = `${pct.toFixed(1)}%`;
    track.appendChild(fill);
    const link = document.createElement("button");
    link.className = "btn btn-secondary btn-sm";
    link.textContent = "Open Storage Analytics";
    link.addEventListener("click", () => navigateTo("analytics"));
    card.append(kpi, sub, track, link);
    grid.appendChild(card);
  }

  if (w.quickActions) {
    const card = document.createElement("div");
    card.className = "bento-card col-4";
    card.innerHTML = `<div class="card-head"><h3>Quick Actions</h3></div>`;
    const qa = document.createElement("div");
    qa.className = "quick-actions-grid";
    const defs = [
      ["Upload File", ICONS.upload, () => triggerUploadPicker()],
      ["New Bucket", ICONS.folderPlus, () => el("bucket-modal").showModal()],
      ["Command Palette", ICONS.search, () => openPalette()],
      ["Lock Vault", ICONS.lock, () => lockVault("Locked from Dashboard.")],
    ];
    for (const [label, icon, fn] of defs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quick-action-tile";
      btn.innerHTML = `<div class="qa-icon">${icon}</div><span class="strong tiny">${label}</span>`;
      btn.addEventListener("click", fn);
      qa.appendChild(btn);
    }
    card.appendChild(qa);
    grid.appendChild(card);
  }

  if (w.analytics) {
    const card = document.createElement("div");
    card.className = "bento-card col-4";
    card.innerHTML = `<div class="card-head"><h3>Active Bucket Mix</h3><span class="muted tiny">${state.activeBucket || "—"}</span></div>`;
    let photos = 0, videos = 0, files = 0;
    for (const o of state.objects) {
      const c = classifyObject(o);
      if (c === "photos") photos += o.size_bytes;
      else if (c === "videos") videos += o.size_bytes;
      else files += o.size_bytes;
    }
    const sum = Math.max(1, photos + videos + files);
    const list = document.createElement("div");
    list.className = "mini-bar-list";
    for (const [label, bytes] of [["Photos", photos], ["Videos", videos], ["Files & Code", files]]) {
      const row = document.createElement("div");
      row.className = "mini-bar-row";
      row.innerHTML = `<div class="mini-bar-head"><span>${label}</span><span class="muted tabular">${formatBytes(bytes)}</span></div><div class="progress-track"><div class="progress-fill" style="width:${((bytes / sum) * 100).toFixed(1)}%"></div></div>`;
      list.appendChild(row);
    }
    card.appendChild(list);
    grid.appendChild(card);
  }

  if (w.pinnedBuckets) {
    const card = document.createElement("div");
    card.className = "bento-card col-8";
    const head = document.createElement("div");
    head.className = "card-head";
    head.innerHTML = `<h3>Quick Access Buckets</h3>`;
    const newBtn = document.createElement("button");
    newBtn.className = "btn btn-ghost btn-sm";
    newBtn.textContent = "+ New bucket";
    newBtn.addEventListener("click", () => el("bucket-modal").showModal());
    head.appendChild(newBtn);
    card.appendChild(head);

    if (!state.buckets.length) {
      const p = document.createElement("p");
      p.className = "muted tiny";
      p.textContent = "Create your first bucket to start storing encrypted photos and files.";
      card.appendChild(p);
    } else {
      const strip = document.createElement("div");
      strip.className = "folder-strip";
      const ordered = [...state.buckets].sort((a, b) => {
        const ap = state.ws.pinnedBuckets.includes(a.name) ? 0 : 1;
        const bp = state.ws.pinnedBuckets.includes(b.name) ? 0 : 1;
        return ap - bp || b.total_bytes - a.total_bytes;
      });
      for (const b of ordered.slice(0, 6)) {
        const fc = document.createElement("div");
        fc.className = "folder-card";
        const isPinned = state.ws.pinnedBuckets.includes(b.name);
        const top = document.createElement("div");
        top.className = "folder-card-top";
        top.innerHTML = `<div class="folder-icon-badge">${b.visibility === "public_read" ? ICONS.bucketPublic : ICONS.bucketPrivate}</div>`;
        const pinBtn = document.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = `icon-btn tiny-btn ${isPinned ? "active" : ""}`;
        pinBtn.title = isPinned ? "Unpin bucket" : "Pin bucket";
        pinBtn.innerHTML = isPinned ? ICONS.starFilled : ICONS.star;
        pinBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          togglePinBucket(b.name);
        });
        top.appendChild(pinBtn);

        const nm = document.createElement("div");
        nm.className = "strong ellipsis";
        nm.textContent = b.name;
        const meta = document.createElement("div");
        meta.className = "muted tiny tabular";
        meta.textContent = `${b.object_count} item(s) · ${formatBytes(b.total_bytes)}`;
        fc.append(top, nm, meta);
        fc.addEventListener("click", () => {
          state.activeBucket = b.name;
          state.currentFolder = "";
          navigateTo("files");
          refreshObjects().catch((e) => showToast(e.message, "error"));
        });
        strip.appendChild(fc);
      }
      card.appendChild(strip);
    }
    grid.appendChild(card);
  }

  if (w.activity) {
    const card = document.createElement("div");
    card.className = "bento-card col-4";
    card.innerHTML = `<div class="card-head"><h3>Recent Activity</h3></div>`;
    const list = document.createElement("div");
    list.className = "activity-list";
    const items = state.ws.activity.slice(0, 8);
    if (!items.length) {
      const p = document.createElement("div");
      p.className = "muted tiny";
      p.textContent = "Uploads, downloads, and vault actions appear here.";
      list.appendChild(p);
    } else {
      for (const act of items) {
        const row = document.createElement("div");
        row.className = "activity-item";
        const dot = document.createElement("div");
        dot.className = `activity-dot ${act.kind}`;
        const txt = document.createElement("div");
        txt.style.minWidth = "0";
        const t = document.createElement("div");
        t.className = "strong tiny ellipsis";
        t.textContent = act.target ? `${act.action}: ${act.target}` : act.action;
        const dt = document.createElement("div");
        dt.className = "muted tiny";
        dt.textContent = formatDateWithPrefs(act.createdAt, state.prefs);
        txt.append(t, dt);
        row.append(dot, txt);
        list.appendChild(row);
      }
    }
    card.appendChild(list);
    grid.appendChild(card);
  }

  if (w.recentFiles) {
    const card = document.createElement("div");
    card.className = "bento-card col-6";
    const head = document.createElement("div");
    head.className = "card-head";
    head.innerHTML = `<h3>Recently Opened</h3>`;
    const allBtn = document.createElement("button");
    allBtn.className = "btn btn-ghost btn-sm";
    allBtn.textContent = "View all →";
    allBtn.addEventListener("click", () => navigateTo("recent"));
    head.appendChild(allBtn);
    card.appendChild(head);
    renderCompactFileRows(card, state.ws.recent.slice(0, 5), "Open a file to see it here.");
    grid.appendChild(card);
  }

  if (w.starredFiles) {
    const card = document.createElement("div");
    card.className = "bento-card col-6";
    const head = document.createElement("div");
    head.className = "card-head";
    head.innerHTML = `<h3>Starred Files</h3>`;
    const allBtn = document.createElement("button");
    allBtn.className = "btn btn-ghost btn-sm";
    allBtn.textContent = "View all →";
    allBtn.addEventListener("click", () => navigateTo("starred"));
    head.appendChild(allBtn);
    card.appendChild(head);
    const starredRefs = state.ws.starred.slice(0, 5).map((ref) => {
      const [bucket, ...rest] = ref.split("::");
      const key = rest.join("::");
      const found = state.objects.find((o) => o.key === key && bucket === state.activeBucket);
      return found ? { ...found, bucket } : { bucket, key, size_bytes: 0, updated_at: "" };
    });
    renderCompactFileRows(card, starredRefs, "Star important files for quick access.");
    grid.appendChild(card);
  }

  area.appendChild(grid);
}

function renderCompactFileRows(container, items, emptyText) {
  if (!items.length) {
    const p = document.createElement("p");
    p.className = "muted tiny";
    p.textContent = emptyText;
    container.appendChild(p);
    return;
  }
  const wrap = document.createElement("div");
  wrap.className = "stack-tight";
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "activity-item";
    row.style.cursor = "pointer";
    const info = chipInfoFor(item, item.bucket || state.activeBucket);
    const chip = document.createElement("div");
    chip.className = `list-thumb ${info.cls}`;
    chip.textContent = info.label;
    const meta = document.createElement("div");
    meta.style.minWidth = "0";
    meta.style.flex = "1";
    const nm = document.createElement("div");
    nm.className = "strong tiny ellipsis";
    nm.textContent = displayFileName(item.key);
    const sub = document.createElement("div");
    sub.className = "muted tiny ellipsis";
    sub.textContent = `${item.bucket || state.activeBucket} · ${formatBytes(item.size_bytes)}`;
    meta.append(nm, sub);
    row.append(chip, meta);
    row.addEventListener("click", () => {
      state.activeBucket = item.bucket || state.activeBucket;
      state.currentFolder = "";
      state.category = "all";
      state.searchQuery = "";
      el("global-search").value = "";
      navigateTo("files");
      refreshObjects().then(() => {
        const idx = state.lightboxItems.findIndex((o) => o.key === item.key);
        if (idx >= 0) openLightbox(idx);
      });
    });
    wrap.appendChild(row);
  }
  container.appendChild(wrap);
}

// --- Page 2: Upgraded File Manager (My Files) ---
function visibleFilteredObjects() {
  let list = [...state.objects];

  // Hidden dotfiles toggle.
  if (!state.prefs.showHiddenFiles) {
    list = list.filter((o) => !fileName(o.key).startsWith("."));
  }

  // Virtual folder scoping.
  if (state.currentFolder) {
    list = list.filter((o) => o.key.startsWith(state.currentFolder));
  }

  // Global search filter (matches key, tags, description).
  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((o) => {
      const ref = objectRef(state.activeBucket, o.key);
      const tags = (state.ws.tags[ref] || []).join(" ").toLowerCase();
      const desc = (state.ws.descriptions[ref] || "").toLowerCase();
      return o.key.toLowerCase().includes(q) || tags.includes(q) || desc.includes(q);
    });
  }

  // Category filter.
  if (state.category !== "all") {
    list = list.filter((o) => classifyObject(o) === state.category);
  }

  // Sorting.
  const sort = state.prefs.sortBy || "date_desc";
  list.sort((a, b) => {
    if (sort === "date_asc") return new Date(a.updated_at) - new Date(b.updated_at);
    if (sort === "name_asc") return fileName(a.key).localeCompare(fileName(b.key));
    if (sort === "name_desc") return fileName(b.key).localeCompare(fileName(a.key));
    if (sort === "size_desc") return b.size_bytes - a.size_bytes;
    if (sort === "size_asc") return a.size_bytes - b.size_bytes;
    return new Date(b.updated_at) - new Date(a.updated_at);
  });

  return list;
}

function renderFileManagerPage(area) {
  const bucket = findBucketByName(state.activeBucket);
  if (!bucket) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const inner = document.createElement("div");
    inner.innerHTML = `<div class="empty-icon">${ICONS.empty}</div><h3>Create your first bucket</h3><p class="muted tiny">Buckets organize your encrypted photos, videos, and files.</p>`;
    const btn = document.createElement("button");
    btn.className = "btn btn-primary";
    btn.textContent = "Create bucket";
    btn.addEventListener("click", () => el("bucket-modal").showModal());
    inner.appendChild(btn);
    empty.appendChild(inner);
    area.appendChild(empty);
    return;
  }

  const header = document.createElement("div");
  header.className = "fm-header";

  // Title Row + Real Bucket Visibility Toggle
  const titleRow = document.createElement("div");
  titleRow.className = "fm-title-row";
  const left = document.createElement("div");
  const titleLine = document.createElement("div");
  titleLine.className = "title-line";
  const h2 = document.createElement("h2");
  h2.textContent = bucket.name;

  const isPublic = bucket.visibility === "public_read";
  const isOwner = Boolean(state.user && bucket.owner_id === state.user.id);
  const visBtn = document.createElement("button");
  visBtn.type = "button";
  visBtn.id = "bucket-visibility-pill";
  visBtn.className = `badge badge-toggle ${isPublic ? "is-public" : "is-private"}`;
  visBtn.textContent = isPublic ? "Public read ▾" : "Private ▾";
  visBtn.disabled = !isOwner;
  visBtn.title = isOwner ? "Click to toggle between Private and Public read" : "Read-only";
  visBtn.addEventListener("click", () => toggleBucketVisibility(bucket));
  titleLine.append(h2, visBtn);

  // Breadcrumbs
  const crumbs = document.createElement("div");
  crumbs.className = "breadcrumbs";
  const rootCrumb = document.createElement("button");
  rootCrumb.type = "button";
  rootCrumb.className = `crumb-btn ${!state.currentFolder ? "active" : ""}`;
  rootCrumb.textContent = bucket.name;
  rootCrumb.addEventListener("click", () => {
    state.currentFolder = "";
    renderCurrentPage();
  });
  crumbs.appendChild(rootCrumb);
  if (state.currentFolder) {
    const parts = state.currentFolder.split("/").filter(Boolean);
    let acc = "";
    parts.forEach((p, idx) => {
      const sep = document.createElement("span");
      sep.textContent = "/";
      crumbs.appendChild(sep);
      acc += `${p}/`;
      const target = acc;
      const b = document.createElement("button");
      b.type = "button";
      b.className = `crumb-btn ${idx === parts.length - 1 ? "active" : ""}`;
      b.textContent = p;
      b.addEventListener("click", () => {
        state.currentFolder = target;
        renderCurrentPage();
      });
      crumbs.appendChild(b);
    });
  }
  left.append(titleLine, crumbs);

  const right = document.createElement("div");
  right.className = "button-row";
  const isPinned = state.ws.pinnedBuckets.includes(bucket.name);
  const pinBtn = document.createElement("button");
  pinBtn.className = `btn btn-secondary btn-sm`;
  pinBtn.textContent = isPinned ? "★ Pinned" : "☆ Pin";
  pinBtn.addEventListener("click", () => togglePinBucket(bucket.name));

  const refBtn = document.createElement("button");
  refBtn.className = "btn btn-secondary btn-sm";
  refBtn.textContent = "Refresh";
  refBtn.addEventListener("click", () => refreshAll().catch((e) => showToast(e.message, "error")));

  const delBucketBtn = document.createElement("button");
  delBucketBtn.className = "btn btn-danger-ghost btn-sm";
  delBucketBtn.textContent = "Delete bucket";
  delBucketBtn.classList.toggle("hidden", !isOwner);
  delBucketBtn.addEventListener("click", () => deleteCurrentBucket());
  right.append(pinBtn, refBtn, delBucketBtn);
  titleRow.append(left, right);
  header.appendChild(titleRow);

  // Controls Row (Category Chips + Sort + Grid/List)
  const controls = document.createElement("div");
  controls.className = "fm-controls";
  const chipBar = document.createElement("div");
  chipBar.className = "chip-bar";
  const counts = { all: state.objects.length, photos: 0, videos: 0, files: 0 };
  for (const o of state.objects) counts[classifyObject(o)] += 1;
  for (const [id, label] of [["all", "All"], ["photos", "Photos"], ["videos", "Videos"], ["files", "Files & Code"]]) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `filter-chip ${state.category === id ? "active" : ""}`;
    chip.textContent = `${label} (${counts[id]})`;
    chip.addEventListener("click", () => {
      state.category = id;
      renderCurrentPage();
    });
    chipBar.appendChild(chip);
  }

  const rControls = document.createElement("div");
  rControls.className = "fm-right-controls";
  const sortSel = document.createElement("select");
  sortSel.className = "sort-select";
  sortSel.innerHTML = `
    <option value="date_desc">Newest first</option>
    <option value="date_asc">Oldest first</option>
    <option value="name_asc">Name (A → Z)</option>
    <option value="name_desc">Name (Z → A)</option>
    <option value="size_desc">Largest first</option>
    <option value="size_asc">Smallest first</option>`;
  sortSel.value = state.prefs.sortBy;
  sortSel.addEventListener("change", (e) => {
    state.prefs.sortBy = e.target.value;
    savePrefs(state.prefs);
    renderCurrentPage();
  });

  const viewToggle = document.createElement("div");
  viewToggle.className = "view-toggle";
  const gBtn = document.createElement("button");
  gBtn.type = "button";
  gBtn.className = `icon-btn ${state.prefs.viewMode === "grid" ? "active" : ""}`;
  gBtn.title = "Grid view (G)";
  gBtn.innerHTML = ICONS.grid;
  gBtn.addEventListener("click", () => {
    state.prefs.viewMode = "grid";
    savePrefs(state.prefs);
    renderCurrentPage();
  });
  const lBtn = document.createElement("button");
  lBtn.type = "button";
  lBtn.className = `icon-btn ${state.prefs.viewMode === "list" ? "active" : ""}`;
  lBtn.title = "List view (G)";
  lBtn.innerHTML = ICONS.list;
  lBtn.addEventListener("click", () => {
    state.prefs.viewMode = "list";
    savePrefs(state.prefs);
    renderCurrentPage();
  });
  viewToggle.append(gBtn, lBtn);
  rControls.append(sortSel, viewToggle);
  controls.append(chipBar, rControls);
  header.appendChild(controls);
  area.appendChild(header);

  const items = visibleFilteredObjects();
  state.lightboxItems = items;

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const inner = document.createElement("div");
    inner.innerHTML = `<div class="empty-icon">${ICONS.empty}</div><h3>Nothing here yet</h3><p class="muted tiny">${state.objects.length ? "No files match your filter or search." : "Drag & drop photos or files anywhere to encrypt and upload them."}</p>`;
    if (!state.objects.length) {
      const btn = document.createElement("button");
      btn.className = "btn btn-primary";
      btn.textContent = "Upload files";
      btn.addEventListener("click", () => triggerUploadPicker());
      inner.appendChild(btn);
    }
    empty.appendChild(inner);
    area.appendChild(empty);
    return;
  }

  // Virtual folder cards at current prefix (only when no search active)
  if (!state.searchQuery.trim() && state.category === "all") {
    const folders = new Set();
    for (const o of items) {
      const rel = o.key.slice(state.currentFolder.length);
      const slash = rel.indexOf("/");
      if (slash > 0) folders.add(rel.slice(0, slash));
    }
    if (folders.size) {
      const fStrip = document.createElement("div");
      fStrip.className = "folder-strip";
      fStrip.style.marginBottom = "1.25rem";
      for (const fname of [...folders].sort()) {
        const fc = document.createElement("div");
        fc.className = "folder-card";
        fc.innerHTML = `<div class="folder-icon-badge">${ICONS.bucketPrivate}</div>`;
        const lbl = document.createElement("div");
        lbl.className = "strong tiny ellipsis";
        lbl.textContent = fname;
        fc.appendChild(lbl);
        fc.addEventListener("click", () => {
          state.currentFolder = `${state.currentFolder}${fname}/`;
          renderCurrentPage();
        });
        fStrip.appendChild(fc);
      }
      area.appendChild(fStrip);
    }
  }

  if (state.selectedKeys.size > 0) area.classList.add("has-selection");
  else area.classList.remove("has-selection");

  if (state.prefs.viewMode === "list") {
    renderListView(area, items);
  } else {
    renderGridView(area, items);
  }
}

function buildTile(obj, idx) {
  const bucket = state.activeBucket;
  const ref = objectRef(bucket, obj.key);
  const cKey = cacheKeyFor(bucket, obj);
  const cached = state.previewCache.get(cKey);
  const isImageReady = state.prefs.showThumbnails && cached && cached.mime.startsWith("image/");
  const isSelected = state.selectedKeys.has(obj.key);

  const tile = document.createElement("div");
  tile.className = `tile ${!isImageReady ? "is-file" : ""} ${isSelected ? "selected" : ""}`;
  tile.addEventListener("click", () => openLightbox(idx));
  tile.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openContextMenu(e.clientX, e.clientY, obj, bucket);
  });

  if (isImageReady) {
    const img = document.createElement("img");
    img.className = "tile-img";
    img.src = cached.url;
    img.alt = displayFileName(obj.key);
    img.loading = "lazy";
    tile.appendChild(img);
  } else if (shouldAutoDecrypt(obj, bucket) && !state.failedDecrypt.has(cKey) && !cached) {
    const skel = document.createElement("div");
    skel.className = "tile-skeleton";
    tile.appendChild(skel);
    fetchDecryptedBlob(obj, bucket)
      .then((entry) => {
        if (entry.mime.startsWith("image/") && state.prefs.showThumbnails) {
          tile.classList.remove("is-file");
          tile.replaceChildren();
          const img = document.createElement("img");
          img.className = "tile-img";
          img.src = entry.url;
          img.alt = displayFileName(obj.key);
          tile.appendChild(img);
          decorateTileChrome(tile, obj, bucket, ref);
        } else {
          renderFileChipBody(tile, obj, bucket, ref, null, true);
        }
      })
      .catch(() => {
        state.failedDecrypt.add(cKey);
        renderFileChipBody(tile, obj, bucket, ref, "KEY?", true);
      });
  } else {
    renderFileChipBody(tile, obj, bucket, ref, null, false);
  }

  decorateTileChrome(tile, obj, bucket, ref);
  return tile;
}

function renderFileChipBody(tile, obj, bucket, ref, overrideLabel = null, withChrome = false) {
  tile.replaceChildren();
  const wrap = document.createElement("div");
  wrap.className = "tile-file-preview";
  const info = chipInfoFor(obj, bucket);
  const chip = document.createElement("div");
  chip.className = `file-type-chip ${info.cls}`;
  chip.textContent = overrideLabel || info.label;
  wrap.appendChild(chip);
  tile.appendChild(wrap);
  if (withChrome) decorateTileChrome(tile, obj, bucket, ref);
}

function decorateTileChrome(tile, obj, bucket, ref) {
  // Multi-select checkbox.
  const sel = document.createElement("button");
  sel.type = "button";
  sel.className = "tile-select";
  sel.textContent = state.selectedKeys.has(obj.key) ? "✓" : "";
  sel.title = "Select file";
  sel.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleSelectKey(obj.key);
  });
  tile.appendChild(sel);

  if (obj.encryption) {
    const lock = document.createElement("div");
    lock.className = "tile-lock";
    lock.innerHTML = ICONS.lock;
    tile.appendChild(lock);
  }

  const actions = document.createElement("div");
  actions.className = "tile-actions";
  const starred = state.ws.starred.includes(ref);
  const starBtn = document.createElement("button");
  starBtn.type = "button";
  starBtn.className = `tile-act-btn star ${starred ? "active" : ""}`;
  starBtn.title = starred ? "Unstar" : "Star";
  starBtn.innerHTML = starred ? ICONS.starFilled : ICONS.star;
  starBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleStar(bucket, obj.key);
  });
  const dlBtn = document.createElement("button");
  dlBtn.type = "button";
  dlBtn.className = "tile-act-btn";
  dlBtn.title = "Download";
  dlBtn.innerHTML = ICONS.download;
  dlBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    downloadObject(obj, bucket);
  });
  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "tile-act-btn del";
  delBtn.title = "Delete";
  delBtn.innerHTML = ICONS.trash;
  delBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    handleDeleteObject(obj.key, bucket);
  });
  const activeBucketObj = findBucketByName(bucket);
  if (isBucketOwner(activeBucketObj)) {
    actions.append(starBtn, dlBtn, delBtn);
  } else {
    actions.append(starBtn, dlBtn);
  }
  tile.appendChild(actions);

  // Color label + tags.
  const lblColor = state.ws.labels[ref];
  const tags = state.ws.tags[ref] || [];
  if (lblColor || tags.length) {
    const badgeRow = document.createElement("div");
    badgeRow.className = "tile-badges";
    if (lblColor) {
      const dot = document.createElement("span");
      dot.className = `color-dot dot-${lblColor}`;
      badgeRow.appendChild(dot);
    }
    tags.slice(0, 2).forEach((t) => {
      const pill = document.createElement("span");
      pill.className = "tag-pill";
      pill.textContent = `#${t}`;
      badgeRow.appendChild(pill);
    });
    tile.appendChild(badgeRow);
  }

  const caption = document.createElement("div");
  caption.className = "tile-caption";
  const nm = document.createElement("div");
  nm.className = "tile-name";
  nm.textContent = displayFileName(obj.key);
  const sub = document.createElement("div");
  sub.className = "tile-sub";
  sub.textContent = formatBytes(obj.size_bytes);
  caption.append(nm, sub);
  tile.appendChild(caption);
}

function renderGridView(area, items) {
  const byDate = state.prefs.sortBy.startsWith("date");
  if (!byDate) {
    const grid = document.createElement("div");
    grid.className = "photo-grid";
    items.forEach((obj, idx) => grid.appendChild(buildTile(obj, idx)));
    area.appendChild(grid);
    return;
  }

  const groups = new Map();
  for (const obj of items) {
    const g = formatDateGroup(obj.updated_at);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(obj);
  }
  let idx = 0;
  for (const [label, gItems] of groups.entries()) {
    const section = document.createElement("div");
    section.className = "date-group";
    const h = document.createElement("h3");
    h.className = "date-heading";
    h.textContent = label;
    section.appendChild(h);
    const grid = document.createElement("div");
    grid.className = "photo-grid";
    for (const o of gItems) {
      grid.appendChild(buildTile(o, idx++));
    }
    section.appendChild(grid);
    area.appendChild(section);
  }
}

function renderListView(area, items) {
  const card = document.createElement("div");
  card.className = "list-card";
  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  const table = document.createElement("table");
  table.className = "list-table";
  table.innerHTML = `<thead><tr><th style="width:36px"></th><th>Name</th><th>Size</th><th>Security</th><th>Modified</th><th style="text-align:right">Actions</th></tr></thead>`;
  const tbody = document.createElement("tbody");

  items.forEach((obj, idx) => {
    const ref = objectRef(state.activeBucket, obj.key);
    const row = tbody.insertRow();
    if (state.selectedKeys.has(obj.key)) row.className = "selected";
    row.addEventListener("click", () => openLightbox(idx));
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, obj, state.activeBucket);
    });

    const cbCell = row.insertCell();
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = state.selectedKeys.has(obj.key);
    cb.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSelectKey(obj.key);
    });
    cbCell.appendChild(cb);

    const nameCell = row.insertCell();
    const flex = document.createElement("div");
    flex.className = "list-thumb-cell";
    const cached = state.previewCache.get(cacheKeyFor(state.activeBucket, obj));
    if (state.prefs.showThumbnails && cached && cached.mime.startsWith("image/")) {
      const im = document.createElement("img");
      im.className = "list-thumb";
      im.src = cached.url;
      flex.appendChild(im);
    } else {
      const info = chipInfoFor(obj);
      const ch = document.createElement("div");
      ch.className = `list-thumb ${info.cls}`;
      ch.textContent = info.label;
      flex.appendChild(ch);
    }
    const lblColor = state.ws.labels[ref];
    if (lblColor) {
      const dot = document.createElement("span");
      dot.className = `color-dot dot-${lblColor}`;
      flex.appendChild(dot);
    }
    const nm = document.createElement("span");
    nm.className = "strong";
    nm.textContent = displayFileName(obj.key);
    flex.appendChild(nm);
    nameCell.appendChild(flex);

    const szCell = row.insertCell();
    szCell.className = "tabular";
    szCell.textContent = formatBytes(obj.size_bytes);

    const secCell = row.insertCell();
    const b = document.createElement("span");
    b.className = obj.encryption ? "badge badge-secure" : "badge badge-warn";
    b.textContent = obj.encryption ? "AES-256-GCM" : "Plain";
    secCell.appendChild(b);

    const modCell = row.insertCell();
    modCell.className = "muted tiny tabular";
    modCell.textContent = formatDateWithPrefs(obj.updated_at, state.prefs);

    const actCell = row.insertCell();
    actCell.style.textAlign = "right";
    const dl = document.createElement("button");
    dl.className = "btn btn-secondary btn-sm";
    dl.textContent = "Download";
    dl.addEventListener("click", (e) => {
      e.stopPropagation();
      downloadObject(obj, state.activeBucket);
    });
    actCell.appendChild(dl);
  });

  table.appendChild(tbody);
  wrap.appendChild(table);
  card.appendChild(wrap);
  area.appendChild(card);
}

// --- Page 3/4/5/6: Recent, Starred, Analytics, Notifications ---
function renderRecentPage(area) {
  const h = document.createElement("div");
  h.className = "fm-title-row";
  h.style.marginBottom = "1rem";
  h.innerHTML = `<div class="title-line"><h2>Recent Files</h2><span class="badge">${state.ws.recent.length}</span></div>`;
  area.appendChild(h);
  const card = document.createElement("div");
  card.className = "bento-card";
  renderCompactFileRows(card, state.ws.recent, "Files you open in preview or download appear here.");
  area.appendChild(card);
}

function renderStarredPage(area) {
  const h = document.createElement("div");
  h.className = "fm-title-row";
  h.style.marginBottom = "1rem";
  h.innerHTML = `<div class="title-line"><h2>Starred Files</h2><span class="badge">${state.ws.starred.length}</span></div>`;
  area.appendChild(h);
  const card = document.createElement("div");
  card.className = "bento-card";
  const mapped = state.ws.starred.map((ref) => {
    const [bucket, ...rest] = ref.split("::");
    const key = rest.join("::");
    const live = bucket === state.activeBucket ? state.objects.find((o) => o.key === key) : null;
    const recent = state.ws.recent.find((r) => r.bucket === bucket && r.key === key);
    return live ? { ...live, bucket } : recent || { bucket, key, size_bytes: 0, updated_at: "" };
  });
  renderCompactFileRows(card, mapped, "No starred files yet. Click the star icon on any file.");
  area.appendChild(card);
}

function renderAnalyticsPage(area) {
  const used = Number(state.user?.used_bytes || 0);
  const total = Number(state.user?.quota_bytes || 0);
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;

  const h = document.createElement("h2");
  h.style.margin = "0 0 1rem";
  h.textContent = "Storage Analytics";
  area.appendChild(h);

  const stats = document.createElement("div");
  stats.className = "stat-grid";
  stats.style.marginBottom = "1rem";
  for (const [label, val] of [
    ["Used Storage", formatBytes(used)],
    ["Available", formatBytes(Math.max(0, total - used))],
    ["Total Quota", formatBytes(total)],
    ["Utilization", `${pct.toFixed(1)}%`],
  ]) {
    const t = document.createElement("div");
    t.className = "stat-tile";
    t.innerHTML = `<div class="label">${label}</div><div class="value">${val}</div>`;
    stats.appendChild(t);
  }
  area.appendChild(stats);

  const card = document.createElement("div");
  card.className = "bento-card";
  card.innerHTML = `<div class="card-head"><h3>Usage by Bucket</h3></div>`;
  const list = document.createElement("div");
  list.className = "mini-bar-list";
  const maxB = Math.max(1, ...state.buckets.map((b) => b.total_bytes || 0));
  for (const b of [...state.buckets].sort((a, c) => c.total_bytes - a.total_bytes)) {
    const row = document.createElement("div");
    row.className = "mini-bar-row";
    row.innerHTML = `<div class="mini-bar-head"><span class="strong">${b.name} (${b.object_count} items)</span><span class="muted tabular">${formatBytes(b.total_bytes)}</span></div><div class="progress-track tall"><div class="progress-fill" style="width:${((b.total_bytes / maxB) * 100).toFixed(1)}%"></div></div>`;
    list.appendChild(row);
  }
  if (!state.buckets.length) {
    const p = document.createElement("p");
    p.className = "muted tiny";
    p.textContent = "No buckets yet.";
    list.appendChild(p);
  }
  card.appendChild(list);
  area.appendChild(card);
}

function renderNotificationsPage(area) {
  const head = document.createElement("div");
  head.className = "fm-title-row";
  head.style.marginBottom = "1rem";
  const title = document.createElement("h2");
  title.style.margin = "0";
  title.textContent = "Notification Center";
  const btns = document.createElement("div");
  btns.className = "button-row";
  const markBtn = document.createElement("button");
  markBtn.className = "btn btn-secondary btn-sm";
  markBtn.textContent = "Mark all read";
  markBtn.addEventListener("click", () => {
    state.ws.notifications.forEach((n) => (n.read = true));
    persistWs();
    updateNavBadges();
    renderCurrentPage();
  });
  const clrBtn = document.createElement("button");
  clrBtn.className = "btn btn-danger-ghost btn-sm";
  clrBtn.textContent = "Clear all";
  clrBtn.addEventListener("click", () => {
    state.ws.notifications = [];
    persistWs();
    updateNavBadges();
    renderCurrentPage();
  });
  btns.append(markBtn, clrBtn);
  head.append(title, btns);
  area.appendChild(head);

  const card = document.createElement("div");
  card.className = "bento-card";
  if (!state.ws.notifications.length) {
    const p = document.createElement("p");
    p.className = "muted tiny";
    p.textContent = "No notifications recorded in this browser yet.";
    card.appendChild(p);
  } else {
    for (const n of state.ws.notifications) {
      const div = document.createElement("div");
      div.className = `notif-item ${n.read ? "" : "unread"}`;
      const t = document.createElement("div");
      t.className = "strong";
      t.textContent = n.title;
      const m = document.createElement("div");
      m.className = "muted";
      m.textContent = n.message;
      const dt = document.createElement("div");
      dt.className = "muted tiny";
      dt.style.marginTop = "0.2rem";
      dt.textContent = formatDateWithPrefs(n.createdAt, state.prefs);
      div.append(t, m, dt);
      card.appendChild(div);
    }
  }
  area.appendChild(card);
}

// --- Productivity Actions (Pin, Star, Tag, Label, Context Menu, Bulk Bar) ---
function togglePinBucket(name) {
  const prev = [...state.ws.pinnedBuckets];
  if (state.ws.pinnedBuckets.includes(name)) {
    state.ws.pinnedBuckets = state.ws.pinnedBuckets.filter((b) => b !== name);
    showToast(`Unpinned '${name}'.`, "info", () => {
      state.ws.pinnedBuckets = prev;
      persistWs();
      renderBucketsSidebar();
      renderCurrentPage();
    });
  } else {
    state.ws.pinnedBuckets.push(name);
    showToast(`Pinned '${name}'.`, "success", () => {
      state.ws.pinnedBuckets = prev;
      persistWs();
      renderBucketsSidebar();
      renderCurrentPage();
    });
  }
  persistWs();
  renderBucketsSidebar();
  renderCurrentPage();
}

function toggleStar(bucket, key) {
  const ref = objectRef(bucket, key);
  const prev = [...state.ws.starred];
  const exists = state.ws.starred.includes(ref);
  if (exists) state.ws.starred = state.ws.starred.filter((r) => r !== ref);
  else state.ws.starred = [ref, ...state.ws.starred];
  persistWs();
  updateNavBadges();
  showToast(exists ? "Removed from Starred." : "Added to Starred.", "success", () => {
    state.ws.starred = prev;
    persistWs();
    updateNavBadges();
    renderCurrentPage();
  });
  renderCurrentPage();
}

function setColorLabel(bucket, key, colorId) {
  const ref = objectRef(bucket, key);
  const prev = state.ws.labels[ref];
  if (!colorId) delete state.ws.labels[ref];
  else state.ws.labels[ref] = colorId;
  persistWs();
  showToast(colorId ? `Label set to ${colorId}.` : "Label cleared.", "info", () => {
    if (prev) state.ws.labels[ref] = prev;
    else delete state.ws.labels[ref];
    persistWs();
    renderCurrentPage();
  });
  renderCurrentPage();
}

function toggleSelectKey(key) {
  if (state.selectedKeys.has(key)) state.selectedKeys.delete(key);
  else state.selectedKeys.add(key);
  updateSelectionBar();
  renderCurrentPage();
}

function updateSelectionBar() {
  const bar = el("selection-bar");
  const n = state.selectedKeys.size;
  bar.classList.toggle("hidden", n === 0);
  el("selection-count").textContent = `${n} selected`;
}

function openContextMenu(x, y, obj, bucket) {
  const menu = el("context-menu");
  menu.replaceChildren();
  const ref = objectRef(bucket, obj.key);
  const isStarred = state.ws.starred.includes(ref);

  const addItem = (label, fn, danger = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `ctx-item ${danger ? "danger" : ""}`;
    b.textContent = label;
    b.addEventListener("click", () => {
      menu.classList.add("hidden");
      fn();
    });
    menu.appendChild(b);
  };

  addItem("Preview", () => {
    const idx = state.lightboxItems.findIndex((o) => o.key === obj.key);
    if (idx >= 0) openLightbox(idx);
  });
  addItem("Download", () => downloadObject(obj, bucket));
  addItem(isStarred ? "Remove Star" : "Add to Starred", () => toggleStar(bucket, obj.key));
  addItem("Add / Edit Tags", () => {
    const current = (state.ws.tags[ref] || []).join(", ");
    const next = prompt(`Tags for '${fileName(obj.key)}' (comma-separated):`, current);
    if (next === null) return;
    state.ws.tags[ref] = next
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    persistWs();
    renderCurrentPage();
  });
  addItem("Copy Object Key", () => copyToClipboard(obj.key, "Object key"));
  addItem("Create Share Link…", async () => {
    const hrsRaw = prompt("Expire after how many hours? (blank = never, max 8760):", "24");
    if (hrsRaw === null) return;
    const pwRaw = prompt("Optional share password (min 4 chars, blank = none):", "");
    if (pwRaw === null) return;
    const body = { object_key: obj.key };
    if (hrsRaw.trim()) body.expires_in_hours = Math.max(1, Number(hrsRaw.trim()));
    if (pwRaw.trim()) body.password = pwRaw.trim();
    try {
      const res = await apiFetch(`/buckets/${encodeURIComponent(bucket)}/shares`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const share = await res.json();
      const url = `${window.location.origin}${API_PREFIX}/public/shares/${share.share_id}/download`;
      await copyToClipboard(url, "Share link");
      recordActivity("Created share link", obj.key, "", "success");
    } catch (err) {
      showToast(err.message || "Could not create share link.", "error");
    }
  });

  const sep1 = document.createElement("div");
  sep1.className = "ctx-sep";
  menu.appendChild(sep1);

  const swatchRow = document.createElement("div");
  swatchRow.className = "color-picker-row";
  for (const c of LABEL_COLORS) {
    const sw = document.createElement("button");
    sw.type = "button";
    sw.className = "color-swatch-btn";
    sw.style.background = c.hex;
    sw.title = c.name;
    sw.addEventListener("click", () => {
      menu.classList.add("hidden");
      setColorLabel(bucket, obj.key, c.id);
    });
    swatchRow.appendChild(sw);
  }
  const clearSw = document.createElement("button");
  clearSw.type = "button";
  clearSw.className = "icon-text-btn";
  clearSw.textContent = "×";
  clearSw.title = "Clear label";
  clearSw.addEventListener("click", () => {
    menu.classList.add("hidden");
    setColorLabel(bucket, obj.key, null);
  });
  swatchRow.appendChild(clearSw);
  menu.appendChild(swatchRow);

  const sep2 = document.createElement("div");
  sep2.className = "ctx-sep";
  menu.appendChild(sep2);
  addItem("Delete", () => handleDeleteObject(obj.key, bucket), true);

  menu.style.left = `${Math.min(x, window.innerWidth - 230)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - 310)}px`;
  menu.classList.remove("hidden");
}

// --- Bucket Operations ---
async function toggleBucketVisibility(bucket) {
  if (!state.user || bucket.owner_id !== state.user.id) return;
  const next = bucket.visibility === "public_read" ? "private" : "public_read";
  try {
    const res = await apiFetch(`/buckets/${encodeURIComponent(bucket.name)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visibility: next }),
    });
    const updated = await res.json();
    state.buckets = state.buckets.map((b) => (b.name === updated.name ? updated : b));
    recordActivity("Changed visibility", updated.name, next, "info");
    showToast(`'${updated.name}' is now ${next === "public_read" ? "Public read" : "Private"}.`, "success");
    renderBucketsSidebar();
    renderCurrentPage();
    populateSharingList();
  } catch (err) {
    showToast(err.message || "Could not update bucket visibility.", "error");
  }
}

async function deleteCurrentBucket() {
  if (!state.activeBucket) return;
  if (state.prefs.confirmSensitive && !confirm(`Delete empty bucket '${state.activeBucket}'?`)) return;
  try {
    const deleting = state.activeBucket;
    await apiFetch(`/buckets/${encodeURIComponent(deleting)}`, { method: "DELETE" });
    state.ws.pinnedBuckets = state.ws.pinnedBuckets.filter((b) => b !== deleting);
    persistWs();
    recordActivity("Deleted bucket", deleting, "", "warn");
    state.activeBucket = null;
    state.currentFolder = "";
    showToast(`Deleted bucket '${deleting}'.`, "success");
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Could not delete bucket.", "error");
  }
}

// --- Lightbox Viewer with Info Sidebar ---
async function openLightbox(idx) {
  if (idx < 0 || idx >= state.lightboxItems.length) return;
  state.lightboxIndex = idx;
  const obj = state.lightboxItems[idx];
  const bucket = state.activeBucket;
  const ref = objectRef(bucket, obj.key);

  pushRecentFile(state.ws, bucket, obj);
  persistWs();
  updateNavBadges();

  el("lightbox-filename").textContent = displayFileName(obj.key);
  el("lightbox-security").textContent = obj.encryption ? "Zero-Knowledge AES-256-GCM" : "Unencrypted";
  el("lightbox-security").className = obj.encryption ? "badge badge-secure" : "badge badge-warn";
  el("btn-lightbox-star").textContent = state.ws.starred.includes(ref) ? "★ Starred" : "☆ Star";
  el("lightbox-meta").textContent = `${formatBytes(obj.size_bytes)} · ${formatDateWithPrefs(obj.updated_at, state.prefs)}`;
  el("lightbox-etag").textContent = obj.sha256 ? `SHA256: ${obj.sha256.slice(0, 18)}…` : "";
  el("btn-lightbox-prev").disabled = idx <= 0;
  el("btn-lightbox-next").disabled = idx >= state.lightboxItems.length - 1;

  // Populate info sidebar.
  const kv = el("lightbox-info-kv");
  kv.replaceChildren();
  for (const [k, v] of [
    ["Bucket", bucket],
    ["Key", obj.key],
    ["Size", formatBytes(obj.size_bytes)],
    ["Type", obj.content_type || "application/octet-stream"],
    ["Encryption", obj.encryption ? obj.encryption.algorithm : "None (Plain)"],
    ["Updated", formatDateWithPrefs(obj.updated_at, state.prefs)],
  ]) {
    const row = document.createElement("div");
    const lbl = document.createElement("span");
    lbl.className = "muted";
    lbl.textContent = k;
    const val = document.createElement("strong");
    val.className = "ellipsis";
    val.textContent = v;
    row.append(lbl, val);
    kv.appendChild(row);
  }
  el("lb-tags-input").value = (state.ws.tags[ref] || []).join(", ");
  el("lb-desc-input").value = state.ws.descriptions[ref] || "";

  const media = el("lightbox-media");
  media.replaceChildren();
  const loading = document.createElement("div");
  loading.className = "muted";
  loading.textContent = obj.encryption ? "Decrypting locally in browser…" : "Loading preview…";
  media.appendChild(loading);
  if (!el("lightbox-modal").open) el("lightbox-modal").showModal();

  try {
    const entry = await fetchDecryptedBlob(obj, bucket);
    media.replaceChildren();
    if (entry.mime.startsWith("image/")) {
      const img = document.createElement("img");
      img.src = entry.url;
      img.alt = displayFileName(obj.key);
      img.addEventListener("click", () => img.classList.toggle("zoomed"));
      media.appendChild(img);
    } else if (entry.mime.startsWith("video/")) {
      const v = document.createElement("video");
      v.src = entry.url;
      v.controls = true;
      v.autoplay = true;
      media.appendChild(v);
    } else if (entry.mime.startsWith("audio/")) {
      const a = document.createElement("audio");
      a.src = entry.url;
      a.controls = true;
      a.style.width = "min(480px, 90%)";
      media.appendChild(a);
    } else if (entry.mime === "application/pdf") {
      const frame = document.createElement("iframe");
      frame.src = entry.url;
      media.appendChild(frame);
    } else if (entry.blob.size <= MAX_PREVIEW_TEXT_BYTES && (entry.mime.startsWith("text/") || CODE_EXTS.has(fileExt(obj.key)))) {
      const pre = document.createElement("pre");
      pre.className = "mono";
      pre.textContent = await entry.blob.text();
      media.appendChild(pre);
    } else {
      const box = document.createElement("div");
      box.style.textAlign = "center";
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = `No inline preview for ${entry.mime}.`;
      box.appendChild(p);
      const btn = document.createElement("button");
      btn.className = "btn btn-primary";
      btn.textContent = "Download decrypted file";
      btn.addEventListener("click", () => downloadObject(obj, bucket));
      box.appendChild(btn);
      media.appendChild(box);
    }
  } catch {
    state.pendingDecryptObject = obj;
    state.pendingDecryptAction = "preview";
    el("decrypt-passphrase-input").value = "";
    el("decrypt-modal").showModal();
  }
}

// --- Upload / Download / Delete ---
function triggerUploadPicker() {
  if (!state.activeBucket) {
    showToast("Create or select a bucket first.", "error");
    return;
  }
  el("file-input").click();
}

async function uploadMultipartBlob(bucket, key, contentType, payloadBlob, encMeta, onProgress, signal) {
  const initRes = await apiFetch(`/buckets/${encodeURIComponent(bucket)}/uploads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, content_type: contentType, encryption: encMeta }),
    signal,
  });
  const initData = await initRes.json();
  const uploadId = initData.upload_id;
  const parts = [];
  let offset = 0;
  let partNum = 1;
  try {
    while (offset < payloadBlob.size) {
      const slice = payloadBlob.slice(offset, offset + MULTIPART_PART_BYTES);
      const pRes = await apiFetch(
        `/buckets/${encodeURIComponent(bucket)}/uploads/${uploadId}/parts/${partNum}`,
        { method: "PUT", body: slice, signal }
      );
      const pData = await pRes.json();
      parts.push({ part_number: partNum, etag: pData.etag });
      offset += slice.size;
      partNum += 1;
      onProgress(Math.round((offset / payloadBlob.size) * 90) + 5);
    }
    await apiFetch(`/buckets/${encodeURIComponent(bucket)}/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parts }),
      signal,
    });
  } catch (err) {
    await apiFetch(`/buckets/${encodeURIComponent(bucket)}/uploads/${uploadId}`, {
      method: "DELETE",
    }).catch(() => {});
    throw err;
  }
}

async function handleUploadFiles(fileList) {
  const activeBucketObj = findBucketByName(state.activeBucket);
  if (!isBucketOwner(activeBucketObj)) {
    showToast("You can only upload to your own buckets.", "error");
    return;
  }
  const files = Array.from(fileList || []);
  if (!files.length || !state.activeBucket) return;

  const targetBucket = state.activeBucket;
  const existingKeys = new Set(state.objects.map((o) => o.key));
  const drawer = el("upload-drawer");
  const list = el("upload-drawer-list");
  const cancelBtn = el("btn-cancel-uploads");
  drawer.classList.remove("hidden");
  cancelBtn.classList.remove("hidden");
  list.replaceChildren();

  const abortCtrl = new AbortController();
  state.uploadAbort = abortCtrl;
  let succeeded = 0;

  for (const file of files) {
    if (abortCtrl.signal.aborted) break;
    const key = state.currentFolder ? `${state.currentFolder}${file.name}` : file.name;

    // Large file confirmation.
    const largeBytes = Number(state.prefs.largeFileConfirmMb || 25) * 1024 * 1024;
    if (file.size >= largeBytes && !confirm(`Upload large file '${file.name}' (${formatBytes(file.size)})?`)) {
      continue;
    }

    // Duplicate / conflict resolution.
    if (existingKeys.has(key) && state.prefs.duplicateWarning) {
      if (state.prefs.conflictResolution === "skip") {
        showToast(`Skipped existing '${file.name}'.`, "info");
        continue;
      }
      if (state.prefs.conflictResolution === "ask" && !confirm(`'${key}' already exists. Overwrite it?`)) {
        continue;
      }
    }

    const row = document.createElement("div");
    row.className = "upload-row";
    const top = document.createElement("div");
    top.className = "upload-row-top";
    const nm = document.createElement("span");
    nm.className = "ellipsis strong";
    nm.textContent = file.name;
    const st = document.createElement("span");
    st.className = "muted";
    st.textContent = "Encrypting…";
    top.append(nm, st);

    const track = document.createElement("div");
    track.className = "progress-track";
    const bar = document.createElement("div");
    bar.className = "progress-fill";
    bar.style.width = "10%";
    track.appendChild(bar);

    const meta = document.createElement("div");
    meta.className = "upload-row-meta";
    meta.textContent = `${formatBytes(file.size)} · AES-256-GCM`;
    row.append(top, track, meta);
    list.appendChild(row);
    el("upload-drawer-title").textContent = `Uploading ${succeeded + 1}/${files.length}…`;

    const startedAt = performance.now();
    try {
      const contentType = file.type || "application/octet-stream";
      const envelope = await createEncryptionEnvelope(state.vaultPassphrase);
      const chunks = [];
      for await (const frame of encryptBlobChunks(file, envelope)) {
        chunks.push(frame);
      }
      const payloadBlob = new Blob(chunks, { type: "application/octet-stream" });
      if (payloadBlob.size !== encryptedSizeForPlaintext(file.size, envelope.chunkSize)) {
        throw new Error("Encrypted payload size mismatch.");
      }

      bar.style.width = "45%";
      st.textContent = "Uploading…";

      if (payloadBlob.size > MULTIPART_THRESHOLD_BYTES) {
        await uploadMultipartBlob(
          targetBucket,
          key,
          contentType,
          payloadBlob,
          envelope.metadata,
          (pct) => {
            bar.style.width = `${pct}%`;
            const elapsedSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
            const speed = payloadBlob.size * (pct / 100) / elapsedSec;
            const rem = speed > 0 ? Math.max(0, (payloadBlob.size * (1 - pct / 100)) / speed) : 0;
            meta.textContent = `${formatBytes(speed)}/s · ETA ${rem.toFixed(1)}s`;
          },
          abortCtrl.signal
        );
      } else {
        await apiFetch(
          `/buckets/${encodeURIComponent(targetBucket)}/objects/${encodeObjectKey(key)}`,
          {
            method: "PUT",
            headers: {
              "Content-Type": contentType,
              "X-ObjectKloud-Encryption": JSON.stringify(envelope.metadata),
            },
            body: payloadBlob,
            signal: abortCtrl.signal,
          }
        );
      }

      const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
      bar.style.width = "100%";
      st.textContent = "Encrypted ✓";
      meta.textContent = `${formatBytes(file.size)} · ${formatBytes(payloadBlob.size / elapsedSec)}/s`;
      succeeded += 1;
      recordActivity("Uploaded", file.name, `to ${targetBucket}`, "success");
    } catch (err) {
      if (abortCtrl.signal.aborted) {
        st.textContent = "Cancelled";
      } else {
        st.textContent = "Failed";
        const retryBtn = document.createElement("button");
        retryBtn.className = "icon-text-btn";
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => handleUploadFiles([file]));
        meta.replaceChildren(retryBtn);
        recordNotification({
          title: "Upload failed",
          message: `${file.name}: ${err.message}`,
          kind: "error",
          category: "uploadFail",
        });
      }
    }
  }

  el("file-input").value = "";
  cancelBtn.classList.add("hidden");
  state.uploadAbort = null;
  el("upload-drawer-title").textContent = `Uploaded ${succeeded}/${files.length} file(s)`;
  if (succeeded > 0) {
    recordNotification({
      title: "Upload complete",
      message: `${succeeded} file(s) encrypted and saved to ${targetBucket}.`,
      kind: "success",
      category: "uploadDone",
    });
  }
  await refreshAll();
  setTimeout(() => {
    if (!state.uploadAbort) drawer.classList.add("hidden");
  }, 3200);
}

async function downloadObject(obj, bucket = state.activeBucket, passphraseOverride = null) {
  try {
    const entry = await fetchDecryptedBlob(obj, bucket, passphraseOverride);
    const a = document.createElement("a");
    a.href = entry.url;
    a.download = fileName(obj.key);
    document.body.appendChild(a);
    a.click();
    a.remove();
    pushRecentFile(state.ws, bucket, obj);
    recordActivity("Downloaded", fileName(obj.key), `from ${bucket}`, "info");
    recordNotification({
      title: "Download complete",
      message: `${fileName(obj.key)} decrypted and saved.`,
      kind: "success",
      category: "downloadDone",
    });
  } catch {
    state.pendingDecryptObject = obj;
    state.pendingDecryptAction = "download";
    el("decrypt-passphrase-input").value = "";
    el("decrypt-modal").showModal();
  }
}

async function handleDeleteObject(key, bucket = state.activeBucket) {
  if (!bucket) return;
  if (state.prefs.confirmDelete && !confirm(`Delete '${key}'?`)) return;
  try {
    await apiFetch(`/buckets/${encodeURIComponent(bucket)}/objects/${encodeObjectKey(key)}`, {
      method: "DELETE",
    });
    const ref = objectRef(bucket, key);
    for (const [ck, entry] of state.previewCache.entries()) {
      if (ck.startsWith(`${bucket}/${key}@`)) {
        if (entry.url) URL.revokeObjectURL(entry.url);
        state.previewCache.delete(ck);
      }
    }
    state.ws.starred = state.ws.starred.filter((r) => r !== ref);
    state.ws.recent = state.ws.recent.filter((r) => !(r.bucket === bucket && r.key === key));
    delete state.ws.tags[ref];
    delete state.ws.labels[ref];
    delete state.ws.descriptions[ref];
    persistWs();
    state.selectedKeys.delete(key);
    updateSelectionBar();
    recordActivity("Deleted", fileName(key), `from ${bucket}`, "warn");
    showToast(`Deleted '${fileName(key)}'.`, "success");
    if (el("lightbox-modal").open) el("lightbox-modal").close();
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Delete failed.", "error");
  }
}

// --- Command Palette (Cmd+K / Ctrl+K) ---
function buildPaletteCommands(query) {
  const q = query.trim().toLowerCase();
  const cmds = [
    { group: "Navigation", title: "Go to Dashboard", hint: "Home", run: () => navigateTo("dashboard") },
    { group: "Navigation", title: "Go to My Files", hint: "Files", run: () => navigateTo("files") },
    { group: "Navigation", title: "Go to Recent Files", hint: "History", run: () => navigateTo("recent") },
    { group: "Navigation", title: "Go to Starred Files", hint: "Favorites", run: () => navigateTo("starred") },
    { group: "Navigation", title: "Open Storage Analytics", hint: "Quota", run: () => navigateTo("analytics") },
    { group: "Navigation", title: "Open Notifications", hint: "Alerts", run: () => navigateTo("notifications") },
    { group: "Actions", title: "Upload Files", hint: "U", run: () => triggerUploadPicker() },
    { group: "Actions", title: "Create New Bucket", hint: "Folder", run: () => el("bucket-modal").showModal() },
    { group: "Actions", title: "Open Settings", hint: "⌘,", run: () => openSettingsModal("account") },
    { group: "Actions", title: "Lock ObjectKloud Vault", hint: "⇧L", run: () => lockVault("Locked from Command Palette.") },
    { group: "Theme & Accent", title: "Switch to Dark Mode", hint: "Theme", run: () => setThemePref("dark") },
    { group: "Theme & Accent", title: "Switch to Light Mode", hint: "Theme", run: () => setThemePref("light") },
    { group: "Theme & Accent", title: "Accent: Violet (Linear)", hint: "Color", run: () => setAccentPref("violet") },
    { group: "Theme & Accent", title: "Accent: Vibrant Coral (Swiggy)", hint: "Color", run: () => setAccentPref("coral") },
    { group: "Theme & Accent", title: "Accent: Electric Blue", hint: "Color", run: () => setAccentPref("blue") },
    { group: "Theme & Accent", title: "Accent: Emerald", hint: "Color", run: () => setAccentPref("emerald") },
  ];
  if (state.user?.is_admin) {
    cmds.push({
      group: "Admin",
      title: "Open Storage & Compaction Console",
      hint: "Admin",
      run: () => openCompactionModal(),
    });
  }
  for (const b of state.buckets) {
    cmds.push({
      group: "Buckets",
      title: `Open bucket: ${b.name}`,
      hint: `${b.object_count} items`,
      run: () => {
        state.activeBucket = b.name;
        state.currentFolder = "";
        navigateTo("files");
        refreshObjects();
      },
    });
  }
  for (const o of state.objects.slice(0, 40)) {
    cmds.push({
      group: "Files",
      title: o.key,
      hint: formatBytes(o.size_bytes),
      run: () => {
        state.currentFolder = "";
        state.category = "all";
        state.searchQuery = "";
        el("global-search").value = "";
        navigateTo("files");
        const idx = state.lightboxItems.findIndex((x) => x.key === o.key);
        if (idx >= 0) openLightbox(idx);
      },
    });
  }
  return q ? cmds.filter((c) => c.title.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)) : cmds;
}

function renderPaletteResults() {
  const box = el("palette-results");
  box.replaceChildren();
  const items = buildPaletteCommands(el("palette-input").value);
  state.paletteItems = items;
  state.paletteIdx = Math.min(state.paletteIdx, Math.max(0, items.length - 1));
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "muted tiny";
    empty.style.padding = "1.2rem";
    empty.style.textAlign = "center";
    empty.textContent = "No matching commands or files.";
    box.appendChild(empty);
    return;
  }
  let lastGroup = "";
  items.forEach((item, idx) => {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      const g = document.createElement("div");
      g.className = "palette-group-label";
      g.textContent = lastGroup;
      box.appendChild(g);
    }
    const b = document.createElement("button");
    b.type = "button";
    b.className = `palette-item ${idx === state.paletteIdx ? "active" : ""}`;
    const t = document.createElement("span");
    t.className = "ellipsis";
    t.textContent = item.title;
    const h = document.createElement("span");
    h.className = "muted tiny";
    h.textContent = item.hint;
    b.append(t, h);
    b.addEventListener("click", () => {
      el("palette-modal").close();
      item.run();
    });
    box.appendChild(b);
  });
}

function openPalette() {
  if (!state.token || !state.vaultPassphrase) return;
  el("palette-input").value = "";
  state.paletteIdx = 0;
  renderPaletteResults();
  if (!el("palette-modal").open) el("palette-modal").showModal();
  el("palette-input").focus();
}

function setThemePref(theme) {
  state.prefs.theme = theme;
  savePrefs(state.prefs);
  applyPrefs();
  showToast(`Theme set to ${theme}.`, "info");
}

function setAccentPref(accent) {
  state.prefs.accent = accent;
  savePrefs(state.prefs);
  applyPrefs();
  showToast(`Accent changed to ${accent}.`, "info");
}

// --- Settings Hub (13 Tabs) ---
function switchSettingsTab(tab) {
  document.querySelectorAll(".settings-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.settingsTab === tab);
  });
  [
    "account", "general", "appearance", "files", "notifications",
    "security", "encryption", "sharing", "storage", "api", "shortcuts", "help", "admin",
  ].forEach((name) => {
    const p = el(`settings-panel-${name}`);
    if (p) p.classList.toggle("hidden", name !== tab);
  });
  if (tab === "admin" && state.user?.is_admin) {
    loadAdminStatus().catch((e) => showToast(e.message, "error"));
  }
  if (tab === "security" && state.token) {
    loadActiveSessions().catch((e) => showToast(e.message, "error"));
  }
  if (tab === "sharing" && state.token) {
    loadActiveShares().catch((e) => showToast(e.message, "error"));
  }
}

async function loadActiveSessions() {
  const box = el("sessions-list");
  if (!box) return;
  box.replaceChildren();
  const res = await apiFetch("/auth/sessions");
  const data = await res.json();
  if (!data.sessions?.length) {
    const p = document.createElement("p");
    p.className = "muted tiny";
    p.textContent = "No active sessions recorded.";
    box.appendChild(p);
    return;
  }
  for (const s of data.sessions) {
    const row = document.createElement("div");
    row.className = "setting-row";
    const info = document.createElement("div");
    const t = document.createElement("span");
    t.className = "strong tiny";
    t.textContent = `${s.device_label} (${s.ip_address})`;
    const sub = document.createElement("p");
    sub.className = "muted tiny";
    sub.textContent = `Last seen ${formatDateWithPrefs(s.last_seen_at, state.prefs)}`;
    info.append(t, sub);
    row.appendChild(info);
    if (s.is_current) {
      const b = document.createElement("span");
      b.className = "badge badge-secure";
      b.textContent = "This device";
      row.appendChild(b);
    } else {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-danger-ghost btn-sm";
      btn.textContent = "Revoke";
      btn.addEventListener("click", async () => {
        try {
          await apiFetch(`/auth/sessions/${encodeURIComponent(s.session_id)}`, { method: "DELETE" });
          showToast("Device session revoked.", "success");
          await loadActiveSessions();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
      row.appendChild(btn);
    }
    box.appendChild(row);
  }
}

async function loadActiveShares() {
  const box = el("shares-list");
  if (!box) return;
  box.replaceChildren();
  const res = await apiFetch("/shares");
  const data = await res.json();
  if (!data.shares?.length) {
    const p = document.createElement("p");
    p.className = "muted tiny";
    p.textContent = "Right-click any file in My Files → Create Share Link to share.";
    box.appendChild(p);
    return;
  }
  for (const sh of data.shares) {
    const row = document.createElement("div");
    row.className = "setting-row";
    const info = document.createElement("div");
    const t = document.createElement("span");
    t.className = "strong tiny";
    t.textContent = `${sh.bucket_name}/${sh.object_key}`;
    const sub = document.createElement("p");
    sub.className = "muted tiny";
    const expTxt = sh.expires_at ? `Expires ${formatDateWithPrefs(sh.expires_at, state.prefs)}` : "No expiry";
    sub.textContent = `${expTxt} · ${sh.download_count} download(s)${sh.password_protected ? " · Password protected" : ""}`;
    info.append(t, sub);
    const btns = document.createElement("div");
    btns.className = "button-row";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-secondary btn-sm";
    copyBtn.textContent = "Copy URL";
    copyBtn.addEventListener("click", () =>
      copyToClipboard(`${window.location.origin}${API_PREFIX}/public/shares/${sh.share_id}/download`, "Share URL")
    );
    const revBtn = document.createElement("button");
    revBtn.type = "button";
    revBtn.className = "btn btn-danger-ghost btn-sm";
    revBtn.textContent = "Revoke";
    revBtn.addEventListener("click", async () => {
      try {
        await apiFetch(`/shares/${encodeURIComponent(sh.share_id)}`, { method: "DELETE" });
        showToast("Share link revoked.", "success");
        await loadActiveShares();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
    btns.append(copyBtn, revBtn);
    row.append(info, btns);
    box.appendChild(row);
  }
}

function updateTotpUi() {
  const enabled = Boolean(state.user?.totp_enabled);
  const badge = el("totp-status-badge");
  badge.textContent = enabled ? "Enabled" : "Off";
  badge.className = enabled ? "badge badge-secure" : "badge badge-warn";
  el("totp-setup-actions").classList.toggle("hidden", enabled);
  el("totp-disable-form").classList.toggle("hidden", !enabled);
  if (enabled) el("totp-enroll-box").classList.add("hidden");
}

function populateSharingList() {
  const box = el("sharing-bucket-list");
  if (!box) return;
  box.replaceChildren();
  if (!state.buckets.length) {
    const p = document.createElement("p");
    p.className = "muted tiny";
    p.textContent = "No buckets created yet.";
    box.appendChild(p);
    return;
  }
  for (const b of state.buckets) {
    const row = document.createElement("div");
    row.className = "setting-row";
    const info = document.createElement("div");
    const nm = document.createElement("span");
    nm.className = "strong tiny";
    nm.textContent = b.name;
    const sub = document.createElement("p");
    sub.className = "muted tiny";
    sub.textContent = `${b.object_count} item(s) · ${formatBytes(b.total_bytes)}`;
    info.append(nm, sub);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `badge badge-toggle ${b.visibility === "public_read" ? "is-public" : "is-private"}`;
    btn.textContent = b.visibility === "public_read" ? "Public read" : "Private";
    btn.addEventListener("click", () => toggleBucketVisibility(b));
    row.append(info, btn);
    box.appendChild(row);
  }
}

function populateSettings() {
  if (!state.user) return;
  applyAvatarToElement(el("settings-avatar"));
  el("settings-username").textContent = state.user.username;
  el("settings-email").textContent = state.user.email || "No email on legacy account";
  el("pref-display-name").value = state.ws.displayName || "";
  el("settings-role-badge").classList.toggle("hidden", !state.user.is_admin);
  const vBadge = el("settings-verified-badge");
  const isV = state.user.email_verified !== false;
  vBadge.textContent = isV ? "Email verified" : "Pending verification";
  vBadge.className = isV ? "badge badge-secure" : "badge badge-warn";
  el("settings-joined").textContent = `Member since ${formatDateWithPrefs(state.user.created_at, state.prefs)}`;
  updateTotpUi();

  // General
  el("pref-language").value = state.prefs.language;
  el("pref-date-format").value = state.prefs.dateFormat;
  el("pref-time-format").value = state.prefs.timeFormat;
  el("pref-default-landing").value = state.prefs.defaultLanding;
  el("pref-view-mode").value = state.prefs.viewMode;
  el("pref-sort-by").value = state.prefs.sortBy;
  el("pref-show-extensions").checked = state.prefs.showExtensions;
  el("pref-show-hidden").checked = state.prefs.showHiddenFiles;
  el("pref-layout-mode").value = state.prefs.layoutMode;

  // Appearance + widgets
  el("pref-theme").value = state.prefs.theme;
  el("pref-density").value = state.prefs.density;
  el("pref-font-size").value = state.prefs.fontSize;
  el("pref-sidebar-collapsed").checked = state.prefs.sidebarCollapsed;
  el("pref-reduced-motion").checked = state.prefs.reducedMotion;
  el("pref-animations").checked = state.prefs.animationsEnabled;
  document.querySelectorAll("[data-widget]").forEach((cb) => {
    cb.checked = state.prefs.widgets[cb.dataset.widget] !== false;
  });

  // Files
  el("pref-conflict").value = state.prefs.conflictResolution;
  el("pref-confirm-delete").checked = state.prefs.confirmDelete;
  el("pref-auto-preview").checked = state.prefs.autoPreview;
  el("pref-show-thumbnails").checked = state.prefs.showThumbnails;
  el("pref-remember-bucket").checked = state.prefs.rememberLastBucket;
  el("pref-duplicate-warning").checked = state.prefs.duplicateWarning;
  el("pref-large-file-mb").value = String(state.prefs.largeFileConfirmMb);

  // Notifications
  el("pref-mute-all").checked = state.prefs.muteAll;
  el("pref-notify-upload-done").checked = state.prefs.notifyUploadDone;
  el("pref-notify-upload-fail").checked = state.prefs.notifyUploadFail;
  el("pref-notify-download-done").checked = state.prefs.notifyDownloadDone;
  el("pref-notify-security").checked = state.prefs.notifySecurityAlerts;
  el("pref-notify-storage").checked = state.prefs.notifyStorageAlerts;
  el("pref-sound-enabled").checked = state.prefs.soundEnabled;
  el("pref-browser-notifs").checked = state.prefs.browserNotifications;

  // Security
  el("pref-auto-lock").value = String(state.prefs.autoLockMinutes);
  el("pref-confirm-sensitive").checked = state.prefs.confirmSensitive;

  // Sharing
  populateSharingList();

  // Storage
  const used = Number(state.user.used_bytes || 0);
  const total = Number(state.user.quota_bytes || 0);
  const avail = Number(state.user.available_bytes ?? Math.max(0, total - used));
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  el("settings-quota-headline").textContent = `${formatBytes(used)} of ${formatBytes(total)} used`;
  el("settings-quota-pct").textContent = `${pct.toFixed(1)}%`;
  el("settings-quota-bar").style.width = `${pct.toFixed(1)}%`;
  el("settings-used-bytes").textContent = formatBytes(used);
  el("settings-avail-bytes").textContent = formatBytes(avail);
  el("settings-total-bytes").textContent = formatBytes(total);
  el("settings-bucket-count").textContent = String(state.buckets.length);
  el("pref-storage-warn").value = String(state.prefs.storageWarningPct);
  const tbody = el("settings-bucket-tbody");
  tbody.replaceChildren();
  for (const b of state.buckets) {
    const r = tbody.insertRow();
    r.insertCell().textContent = b.name;
    r.insertCell().textContent = b.visibility === "public_read" ? "Public read" : "Private";
    r.insertCell().textContent = String(b.object_count);
    r.insertCell().textContent = formatBytes(b.total_bytes);
  }

  // Developer API
  el("dev-api-url").value = `${window.location.origin}${API_PREFIX}`;
  el("dev-bearer-token").value = state.token || "";
  el("dev-bearer-token").type = "password";
  el("btn-toggle-token").textContent = "Show";
  el("dev-sdk-snippet").textContent =
    `from objectkloud_sdk import ObjectKloudClient\n\n` +
    `client = ObjectKloudClient("${window.location.origin}", access_token="<TOKEN>")\n` +
    `client.upload_file("${state.activeBucket || "my-vault"}", "docs/file.pdf", "./file.pdf", passphrase="...")`;
}

function openSettingsModal(tab = "account") {
  closeAllPopovers();
  populateSettings();
  switchSettingsTab(tab);
  el("settings-modal").showModal();
}

async function loadAdminStatus() {
  const res = await apiFetch("/system/status");
  const st = await res.json();
  const grid = el("admin-status-grid");
  grid.replaceChildren();
  for (const [label, val] of [
    ["Environment", st.environment],
    ["SMTP Mail", st.smtp_configured ? "Configured" : "Dev Console"],
    ["Signup Limit", st.auth_rate_limit_register],
    ["Max Upload", `${st.max_upload_size_mb} MB`],
  ]) {
    const tile = document.createElement("div");
    tile.className = "stat-tile";
    const l = document.createElement("div");
    l.className = "label";
    l.textContent = label;
    const v = document.createElement("div");
    v.className = "value";
    v.textContent = val;
    tile.append(l, v);
    grid.appendChild(tile);
  }
  el("admin-email-diag").textContent = st.smtp_configured
    ? `Live SMTP active (${st.smtp_host}:${st.smtp_port}) sending from ${st.smtp_from_email}.`
    : "SMTP not configured. OTP codes print to the uvicorn server terminal. Set OBJECTKLOUD_SMTP_HOST/USERNAME/PASSWORD in .env and restart uvicorn.";
}

async function loadStorageStats() {
  const res = await apiFetch("/system/storage/stats");
  const stats = await res.json();
  const summary = el("storage-summary");
  summary.replaceChildren();
  for (const [label, value] of [
    ["Segments", String(stats.total_segments)],
    ["Total Disk", formatBytes(stats.total_file_bytes)],
    ["Live Bytes", formatBytes(stats.total_live_bytes)],
    ["Dead Bytes", formatBytes(stats.total_dead_bytes)],
  ]) {
    const tile = document.createElement("div");
    tile.className = "stat-tile";
    tile.innerHTML = `<div class="label">${label}</div><div class="value">${value}</div>`;
    summary.appendChild(tile);
  }
  const tbody = el("segment-table-body");
  tbody.replaceChildren();
  if (!stats.segments.length) {
    const c = tbody.insertRow().insertCell();
    c.colSpan = 6;
    c.style.textAlign = "center";
    c.className = "muted";
    c.textContent = "No segment files created yet.";
    return;
  }
  for (const seg of stats.segments) {
    const row = tbody.insertRow();
    row.insertCell().textContent = `#${seg.segment_id}`;
    row.insertCell().textContent = formatBytes(seg.file_bytes);
    row.insertCell().textContent = formatBytes(seg.live_bytes);
    row.insertCell().textContent = formatBytes(seg.dead_bytes);
    row.insertCell().textContent = `${(seg.fragmentation_ratio * 100).toFixed(1)}%`;
    const badge = document.createElement("span");
    badge.className = seg.is_busy || seg.eligible_for_compaction ? "badge badge-warn" : "badge badge-secure";
    badge.textContent = seg.is_busy ? "Busy" : seg.eligible_for_compaction ? "Fragmented" : "Healthy";
    row.insertCell().appendChild(badge);
  }
}

async function openCompactionModal() {
  el("storage-modal").showModal();
  try {
    await loadStorageStats();
  } catch (err) {
    showToast(err.message || "Admin privileges required.", "error");
  }
}

async function copyToClipboard(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied!`, "success");
  } catch {
    showToast(`Could not copy ${label.toLowerCase()}.`, "error");
  }
}

// ============================================================================
// Event Bindings
// ============================================================================
el("tab-login").addEventListener("click", () => setAuthMode("login"));
el("tab-register").addEventListener("click", () => setAuthMode("register"));

el("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = el("auth-username").value.trim();
  const email = el("auth-email").value.trim().toLowerCase();
  const password = el("auth-password").value;
  try {
    if (state.authMode === "register") {
      const regRes = await apiFetch("/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, email, password }),
      });
      const created = await regRes.json();
      if (created.verification_required) {
        showToast("Verification code sent!", "success");
        openVerifyScreen(created.email || email, password);
        return;
      }
      showToast("Account created!", "success");
    }
    const totp_code = el("auth-totp-code").value.trim();
    const loginRes = await apiFetch("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, totp_code }),
    });
    const data = await loginRes.json();
    state.token = data.access_token;
    state.user = data.user;
    state.ws = loadWorkspace(data.user.username);
    el("auth-password").value = "";
    el("auth-totp-code").value = "";
    el("auth-totp-field").classList.add("hidden");
    el("vault-title").textContent = state.authMode === "register" ? "Set your vault passphrase" : "Unlock your vault";
    el("vault-passphrase-input").value = "";
    showScreen("vault");
    el("vault-passphrase-input").focus();
  } catch (err) {
    if (err.code === "totp_required") {
      el("auth-totp-field").classList.remove("hidden");
      el("auth-totp-code").focus();
      showToast("Enter your 6-digit authenticator code to finish signing in.", "info");
      return;
    }
    if (err.code === "email_not_verified") {
      openVerifyScreen(err.details?.email || (username.includes("@") ? username : ""), password);
      showToast("Please verify your email first.", "info");
      return;
    }
    showToast(err.message || "Authentication failed.", "error");
  }
});

el("verify-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = (state.pendingVerifyEmail || el("verify-email-input").value).trim().toLowerCase();
  const code = el("verify-code-input").value.trim();
  try {
    await apiFetch("/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code }),
    });
    if (state.resendTimerId) clearInterval(state.resendTimerId);
    showToast("Email verified!", "success");
    if (state.pendingVerifyPassword) {
      const loginRes = await apiFetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: email, password: state.pendingVerifyPassword }),
      });
      const data = await loginRes.json();
      state.token = data.access_token;
      state.user = data.user;
      state.ws = loadWorkspace(data.user.username);
      state.pendingVerifyPassword = "";
      state.pendingVerifyEmail = "";
      el("vault-passphrase-input").value = "";
      showScreen("vault");
      el("vault-passphrase-input").focus();
      return;
    }
    setAuthMode("login");
    showScreen("auth");
  } catch (err) {
    showToast(err.message || "Verification failed.", "error");
  }
});

el("btn-resend-code").addEventListener("click", async () => {
  const email = (state.pendingVerifyEmail || el("verify-email-input").value).trim().toLowerCase();
  if (!email) return showToast("Enter your email first.", "error");
  try {
    await apiFetch("/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    showToast("Verification code sent!", "success");
    startResendCooldown(60);
  } catch (err) {
    if (err.details?.retry_after_seconds) startResendCooldown(err.details.retry_after_seconds);
    showToast(err.message || "Could not resend code.", "error");
  }
});

el("btn-verify-back").addEventListener("click", () => {
  if (state.resendTimerId) clearInterval(state.resendTimerId);
  setAuthMode("login");
  showScreen("auth");
});

el("btn-toggle-vault-vis").addEventListener("click", () => {
  const input = el("vault-passphrase-input");
  const isPwd = input.type === "password";
  input.type = isPwd ? "text" : "password";
  el("btn-toggle-vault-vis").textContent = isPwd ? "Hide" : "Show";
});

el("vault-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pass = el("vault-passphrase-input").value;
  if (!pass) return;
  clearPreviewCache();
  state.vaultPassphrase = pass;
  el("vault-passphrase-input").value = "";
  recordActivity("Vault unlocked", "", "Session started", "success");
  showScreen("app");
  renderProfile();
  state.page = state.prefs.defaultLanding || "dashboard";
  document.querySelectorAll(".nav-item[data-page]").forEach((b) => {
    b.classList.toggle("active", b.dataset.page === state.page);
  });
  resetAutoLockTimer();
  try {
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Could not load workspace.", "error");
    renderCurrentPage();
  }
});

// Sidebar & Topbar Controls
el("btn-collapse-sidebar").addEventListener("click", () => {
  state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed;
  savePrefs(state.prefs);
  applyPrefs();
});
el("btn-mobile-menu").addEventListener("click", () => el("app-view").classList.toggle("mobile-nav-open"));
el("sidebar-backdrop").addEventListener("click", () => el("app-view").classList.remove("mobile-nav-open"));
document.querySelectorAll(".nav-item[data-page]").forEach((btn) => {
  btn.addEventListener("click", () => navigateTo(btn.dataset.page));
});
el("sidebar-quota-card").addEventListener("click", () => navigateTo("analytics"));
el("btn-logout").addEventListener("click", fullSignOut);
el("btn-vault-signout").addEventListener("click", fullSignOut);
el("btn-vault-pill").addEventListener("click", () => lockVault("Locked manually."));
el("btn-topbar-upload").addEventListener("click", triggerUploadPicker);
el("btn-open-bucket-modal").addEventListener("click", () => el("bucket-modal").showModal());
el("btn-close-bucket-modal").addEventListener("click", () => el("bucket-modal").close());
el("btn-open-settings").addEventListener("click", () => openSettingsModal("account"));
el("btn-topbar-settings").addEventListener("click", () => openSettingsModal("account"));
el("btn-open-storage").addEventListener("click", openCompactionModal);
el("btn-open-palette").addEventListener("click", openPalette);

el("btn-theme-toggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  setThemePref(next);
});

el("global-search").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  if (state.page !== "files") navigateTo("files");
  else renderCurrentPage();
});

// Popovers
el("btn-notifs").addEventListener("click", (e) => {
  e.stopPropagation();
  el("profile-popover").classList.add("hidden");
  renderNotifPopover();
  el("notif-popover").classList.toggle("hidden");
});
el("btn-mark-all-read").addEventListener("click", () => {
  state.ws.notifications.forEach((n) => (n.read = true));
  persistWs();
  updateNavBadges();
  renderNotifPopover();
});
el("btn-view-all-notifs").addEventListener("click", () => {
  closeAllPopovers();
  navigateTo("notifications");
});
el("btn-avatar-menu").addEventListener("click", (e) => {
  e.stopPropagation();
  el("notif-popover").classList.add("hidden");
  el("profile-popover").classList.toggle("hidden");
});
el("pop-account").addEventListener("click", () => openSettingsModal("account"));
el("pop-security").addEventListener("click", () => openSettingsModal("security"));
el("pop-appearance").addEventListener("click", () => openSettingsModal("appearance"));
el("pop-settings").addEventListener("click", () => openSettingsModal("general"));
el("pop-lock").addEventListener("click", () => {
  closeAllPopovers();
  lockVault("Locked from profile menu.");
});
el("pop-signout").addEventListener("click", fullSignOut);
window.addEventListener("click", (e) => {
  if (!e.target.closest(".popover-anchor") && !e.target.closest(".context-menu")) closeAllPopovers();
});

// Bucket Create
el("bucket-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = el("bucket-name-input").value.trim().toLowerCase();
  const visibility = el("bucket-visibility-input").value;
  try {
    await apiFetch("/buckets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, visibility }),
    });
    el("bucket-modal").close();
    el("bucket-name-input").value = "";
    state.activeBucket = name;
    state.currentFolder = "";
    recordActivity("Created bucket", name, visibility, "success");
    showToast(`Created bucket '${name}'.`, "success");
    navigateTo("files");
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Could not create bucket.", "error");
  }
});

// Upload Queue Events
el("file-input").addEventListener("change", (e) => handleUploadFiles(e.target.files));
el("btn-cancel-uploads").addEventListener("click", () => state.uploadAbort?.abort());
el("btn-close-upload-drawer").addEventListener("click", () => el("upload-drawer").classList.add("hidden"));

// Bulk Toolbar
el("btn-bulk-clear").addEventListener("click", () => {
  state.selectedKeys.clear();
  updateSelectionBar();
  renderCurrentPage();
});
el("btn-bulk-star").addEventListener("click", () => {
  for (const k of state.selectedKeys) {
    const ref = objectRef(state.activeBucket, k);
    if (!state.ws.starred.includes(ref)) state.ws.starred.unshift(ref);
  }
  persistWs();
  updateNavBadges();
  showToast(`Starred ${state.selectedKeys.size} file(s).`, "success");
  state.selectedKeys.clear();
  updateSelectionBar();
  renderCurrentPage();
});
el("btn-bulk-download").addEventListener("click", async () => {
  for (const k of state.selectedKeys) {
    const obj = state.objects.find((o) => o.key === k);
    if (obj) await downloadObject(obj, state.activeBucket);
  }
});
el("btn-bulk-delete").addEventListener("click", async () => {
  const keys = [...state.selectedKeys];
  if (!keys.length || !confirm(`Delete ${keys.length} selected file(s)?`)) return;
  for (const k of keys) {
    await apiFetch(`/buckets/${encodeURIComponent(state.activeBucket)}/objects/${encodeObjectKey(k)}`, {
      method: "DELETE",
    }).catch(() => {});
  }
  state.selectedKeys.clear();
  updateSelectionBar();
  showToast(`Deleted ${keys.length} file(s).`, "success");
  await refreshAll();
});

// Drag & Drop Overlay
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (el("app-view").classList.contains("hidden") || !state.activeBucket) return;
  e.preventDefault();
  dragDepth += 1;
  el("drop-overlay").classList.remove("hidden");
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) el("drop-overlay").classList.add("hidden");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  el("drop-overlay").classList.add("hidden");
  if (!el("app-view").classList.contains("hidden") && e.dataTransfer?.files?.length) {
    handleUploadFiles(e.dataTransfer.files);
  }
});

// Lightbox Controls
el("btn-lightbox-close").addEventListener("click", () => el("lightbox-modal").close());
el("btn-lightbox-prev").addEventListener("click", () => openLightbox(state.lightboxIndex - 1));
el("btn-lightbox-next").addEventListener("click", () => openLightbox(state.lightboxIndex + 1));
el("btn-lightbox-download").addEventListener("click", () => {
  const o = state.lightboxItems[state.lightboxIndex];
  if (o) downloadObject(o, state.activeBucket);
});
el("btn-lightbox-delete").addEventListener("click", () => {
  const o = state.lightboxItems[state.lightboxIndex];
  if (o) handleDeleteObject(o.key, state.activeBucket);
});
el("btn-lightbox-star").addEventListener("click", () => {
  const o = state.lightboxItems[state.lightboxIndex];
  if (!o) return;
  toggleStar(state.activeBucket, o.key);
  el("btn-lightbox-star").textContent = state.ws.starred.includes(objectRef(state.activeBucket, o.key))
    ? "★ Starred"
    : "☆ Star";
});
el("btn-lightbox-info").addEventListener("click", () => {
  state.lightboxInfoOpen = !state.lightboxInfoOpen;
  el("lightbox-body").classList.toggle("with-info", state.lightboxInfoOpen);
  el("lightbox-info-panel").classList.toggle("hidden", !state.lightboxInfoOpen);
});
el("btn-lb-save-meta").addEventListener("click", () => {
  const o = state.lightboxItems[state.lightboxIndex];
  if (!o) return;
  const ref = objectRef(state.activeBucket, o.key);
  state.ws.tags[ref] = el("lb-tags-input").value.split(",").map((s) => s.trim()).filter(Boolean);
  state.ws.descriptions[ref] = el("lb-desc-input").value.trim();
  persistWs();
  showToast("Details saved locally.", "success");
  renderCurrentPage();
});

// Command Palette Events
el("palette-input").addEventListener("input", () => {
  state.paletteIdx = 0;
  renderPaletteResults();
});
el("palette-input").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    state.paletteIdx = Math.min(state.paletteItems.length - 1, state.paletteIdx + 1);
    renderPaletteResults();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    state.paletteIdx = Math.max(0, state.paletteIdx - 1);
    renderPaletteResults();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const chosen = state.paletteItems[state.paletteIdx];
    if (chosen) {
      el("palette-modal").close();
      chosen.run();
    }
  }
});

// Global Keyboard Shortcuts
window.addEventListener("keydown", (e) => {
  const tag = (e.target?.tagName || "").toLowerCase();
  const inInput = tag === "input" || tag === "textarea" || tag === "select";

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    openPalette();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === ",") {
    if (state.token && state.vaultPassphrase) {
      e.preventDefault();
      openSettingsModal("general");
    }
    return;
  }
  if (el("lightbox-modal").open) {
    if (e.key === "ArrowLeft") openLightbox(state.lightboxIndex - 1);
    if (e.key === "ArrowRight") openLightbox(state.lightboxIndex + 1);
    return;
  }
  if (e.key === "Escape") {
    closeAllPopovers();
    return;
  }
  if (inInput || el("app-view").classList.contains("hidden")) return;
  if (e.key === "/") {
    e.preventDefault();
    el("global-search").focus();
  } else if (e.key.toLowerCase() === "u") {
    triggerUploadPicker();
  } else if (e.key.toLowerCase() === "g") {
    state.prefs.viewMode = state.prefs.viewMode === "grid" ? "list" : "grid";
    savePrefs(state.prefs);
    renderCurrentPage();
  } else if (e.shiftKey && e.key.toLowerCase() === "l") {
    lockVault("Locked via keyboard shortcut.");
  }
});

// Settings Modal Listeners
el("btn-close-settings-modal").addEventListener("click", () => el("settings-modal").close());
document.querySelectorAll(".settings-tab").forEach((b) => {
  b.addEventListener("click", () => switchSettingsTab(b.dataset.settingsTab));
});

const bindPrefSelect = (id, key, onChange) => {
  el(id).addEventListener("change", (e) => {
    state.prefs[key] = e.target.value;
    savePrefs(state.prefs);
    applyPrefs();
    if (onChange) onChange(e.target.value);
    renderCurrentPage();
  });
};
const bindPrefCheck = (id, key, onChange) => {
  el(id).addEventListener("change", (e) => {
    state.prefs[key] = e.target.checked;
    savePrefs(state.prefs);
    applyPrefs();
    if (onChange) onChange(e.target.checked);
    renderCurrentPage();
  });
};

bindPrefSelect("pref-language", "language");
bindPrefSelect("pref-date-format", "dateFormat");
bindPrefSelect("pref-time-format", "timeFormat");
bindPrefSelect("pref-default-landing", "defaultLanding");
bindPrefSelect("pref-view-mode", "viewMode");
bindPrefSelect("pref-sort-by", "sortBy");
bindPrefSelect("pref-layout-mode", "layoutMode");
bindPrefSelect("pref-theme", "theme");
bindPrefSelect("pref-density", "density");
bindPrefSelect("pref-font-size", "fontSize");
bindPrefSelect("pref-conflict", "conflictResolution");
bindPrefSelect("pref-storage-warn", "storageWarningPct", () => renderProfile());
bindPrefSelect("pref-auto-lock", "autoLockMinutes", (v) => {
  state.prefs.autoLockMinutes = Number(v);
  savePrefs(state.prefs);
  resetAutoLockTimer();
});

bindPrefCheck("pref-show-extensions", "showExtensions");
bindPrefCheck("pref-show-hidden", "showHiddenFiles");
bindPrefCheck("pref-sidebar-collapsed", "sidebarCollapsed");
bindPrefCheck("pref-reduced-motion", "reducedMotion");
bindPrefCheck("pref-animations", "animationsEnabled");
bindPrefCheck("pref-confirm-delete", "confirmDelete");
bindPrefCheck("pref-auto-preview", "autoPreview");
bindPrefCheck("pref-show-thumbnails", "showThumbnails");
bindPrefCheck("pref-remember-bucket", "rememberLastBucket");
bindPrefCheck("pref-duplicate-warning", "duplicateWarning");
bindPrefCheck("pref-mute-all", "muteAll");
bindPrefCheck("pref-notify-upload-done", "notifyUploadDone");
bindPrefCheck("pref-notify-upload-fail", "notifyUploadFail");
bindPrefCheck("pref-notify-download-done", "notifyDownloadDone");
bindPrefCheck("pref-notify-security", "notifySecurityAlerts");
bindPrefCheck("pref-notify-storage", "notifyStorageAlerts");
bindPrefCheck("pref-sound-enabled", "soundEnabled");
bindPrefCheck("pref-confirm-sensitive", "confirmSensitive");

el("pref-large-file-mb").addEventListener("change", (e) => {
  state.prefs.largeFileConfirmMb = Math.max(1, Number(e.target.value) || 25);
  savePrefs(state.prefs);
});

el("pref-browser-notifs").addEventListener("change", async (e) => {
  if (e.target.checked && "Notification" in window && Notification.permission !== "granted") {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      e.target.checked = false;
      state.prefs.browserNotifications = false;
      savePrefs(state.prefs);
      showToast("Browser notification permission denied.", "error");
      return;
    }
  }
  state.prefs.browserNotifications = e.target.checked;
  savePrefs(state.prefs);
});

document.querySelectorAll(".accent-swatch").forEach((sw) => {
  sw.addEventListener("click", () => setAccentPref(sw.dataset.accent));
});

document.querySelectorAll("[data-widget]").forEach((cb) => {
  cb.addEventListener("change", () => {
    state.prefs.widgets[cb.dataset.widget] = cb.checked;
    savePrefs(state.prefs);
    if (state.page === "dashboard") renderCurrentPage();
  });
});

el("btn-reset-prefs").addEventListener("click", () => {
  if (!confirm("Reset all UI preferences to defaults?")) return;
  state.prefs = resetPrefs();
  applyPrefs();
  populateSettings();
  renderCurrentPage();
  showToast("Preferences reset to defaults.", "success");
});

// Account Settings Forms
el("display-name-form").addEventListener("submit", (e) => {
  e.preventDefault();
  state.ws.displayName = el("pref-display-name").value.trim();
  persistWs();
  renderProfile();
  renderCurrentPage();
  showToast("Display name saved.", "success");
});

el("avatar-file-input").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const img = new Image();
  const reader = new FileReader();
  reader.onload = () => {
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const size = 128;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      state.ws.avatarDataUrl = canvas.toDataURL("image/jpeg", 0.85);
      persistWs();
      renderProfile();
      applyAvatarToElement(el("settings-avatar"));
      showToast("Profile photo updated.", "success");
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

el("change-password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const cur = el("cp-current").value;
  const nw = el("cp-new").value;
  const conf = el("cp-confirm").value;
  if (nw !== conf) return showToast("New passwords do not match.", "error");
  try {
    await apiFetch("/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current_password: cur, new_password: nw }),
    });
    el("change-password-form").reset();
    el("settings-modal").close();
    recordActivity("Changed password", "", "Signed out all prior sessions", "success");
    fullSignOut();
    showToast("Password updated! Please sign in with your new password.", "success");
  } catch (err) {
    showToast(err.message || "Could not update password.", "error");
  }
});

// Email Change (OTP)
el("email-change-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const new_email = el("ec-new-email").value.trim().toLowerCase();
  const password = el("ec-password").value;
  try {
    await apiFetch("/auth/request-email-change", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_email, password }),
    });
    el("email-change-confirm-form").classList.remove("hidden");
    el("ec-otp-code").focus();
    showToast("OTP sent to your new email address!", "success");
  } catch (err) {
    showToast(err.message || "Could not request email change.", "error");
  }
});

el("email-change-confirm-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = el("ec-otp-code").value.trim();
  try {
    const res = await apiFetch("/auth/confirm-email-change", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    state.user = await res.json();
    el("email-change-form").reset();
    el("email-change-confirm-form").reset();
    el("email-change-confirm-form").classList.add("hidden");
    populateSettings();
    renderProfile();
    showToast("Email address updated!", "success");
  } catch (err) {
    showToast(err.message || "Invalid verification code.", "error");
  }
});

// 2FA (TOTP)
el("btn-totp-setup").addEventListener("click", async () => {
  try {
    const res = await apiFetch("/auth/2fa/setup", { method: "POST" });
    const data = await res.json();
    el("totp-secret-display").textContent = data.secret;
    el("totp-enroll-box").classList.remove("hidden");
    el("totp-enable-code").focus();
  } catch (err) {
    showToast(err.message || "Could not start 2FA setup.", "error");
  }
});

el("totp-enable-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = el("totp-enable-code").value.trim();
  try {
    const res = await apiFetch("/auth/2fa/enable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    state.user = await res.json();
    el("totp-enable-form").reset();
    updateTotpUi();
    showToast("Two-factor authentication enabled!", "success");
  } catch (err) {
    showToast(err.message || "Invalid authenticator code.", "error");
  }
});

el("totp-disable-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = el("totp-disable-password").value;
  const code = el("totp-disable-code").value.trim();
  try {
    const res = await apiFetch("/auth/2fa/disable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, code }),
    });
    state.user = await res.json();
    el("totp-disable-form").reset();
    updateTotpUi();
    showToast("Two-factor authentication disabled.", "info");
  } catch (err) {
    showToast(err.message || "Could not disable 2FA.", "error");
  }
});

el("btn-logout-all").addEventListener("click", async () => {
  if (!confirm("Log out from ALL active devices (including this one)?")) return;
  try {
    const res = await apiFetch("/auth/logout-all", { method: "POST" });
    const data = await res.json();
    el("settings-modal").close();
    fullSignOut();
    showToast(data.message || "Signed out everywhere.", "success");
  } catch (err) {
    showToast(err.message || "Could not revoke sessions.", "error");
  }
});

el("btn-export-account").addEventListener("click", () => {
  const payload = {
    exported_at: new Date().toISOString(),
    user: state.user,
    buckets: state.buckets,
    preferences: state.prefs,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const exportUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = exportUrl;
  a.download = `objectkloud-account-${state.user?.username || "export"}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(exportUrl), 1500);
  showToast("Account summary exported.", "success");
});

el("delete-account-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = el("delete-account-password").value;
  if (!confirm("Permanently delete your account? This cannot be undone.")) return;
  try {
    await apiFetch("/auth/me", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    el("settings-modal").close();
    el("delete-account-form").reset();
    showToast("Account deleted.", "info");
    fullSignOut();
  } catch (err) {
    showToast(err.message || "Could not delete account.", "error");
  }
});

el("btn-settings-lock-vault").addEventListener("click", () => {
  el("settings-modal").close();
  lockVault("Locked from Settings.");
});
el("btn-settings-signout").addEventListener("click", () => {
  el("settings-modal").close();
  fullSignOut();
});
el("change-vault-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const pass = el("settings-new-vault-pass").value;
  if (!pass) return;
  clearPreviewCache();
  state.vaultPassphrase = pass;
  el("settings-new-vault-pass").value = "";
  recordActivity("Switched vault passphrase", "", "RAM updated", "info");
  showToast("Session vault passphrase updated.", "success");
  renderCurrentPage();
});

el("btn-settings-mark-read").addEventListener("click", () => {
  state.ws.notifications.forEach((n) => (n.read = true));
  persistWs();
  updateNavBadges();
  showToast("All notifications marked read.", "info");
});
el("btn-settings-clear-notifs").addEventListener("click", () => {
  state.ws.notifications = [];
  persistWs();
  updateNavBadges();
  showToast("Notification history cleared.", "info");
});

el("btn-copy-api-url").addEventListener("click", () => copyToClipboard(el("dev-api-url").value, "API URL"));
el("btn-toggle-token").addEventListener("click", () => {
  const input = el("dev-bearer-token");
  const isPwd = input.type === "password";
  input.type = isPwd ? "text" : "password";
  el("btn-toggle-token").textContent = isPwd ? "Hide" : "Show";
});
el("btn-copy-token").addEventListener("click", () => copyToClipboard(el("dev-bearer-token").value, "Bearer token"));
el("btn-copy-snippet").addEventListener("click", () => copyToClipboard(el("dev-sdk-snippet").textContent, "SDK snippet"));
el("btn-copy-bug-report").addEventListener("click", () => {
  const info = `ObjectKloud Diagnostic\nURL: ${location.origin}\nTheme: ${state.prefs.theme}/${state.prefs.accent}\nBuckets: ${state.buckets.length}\nUA: ${navigator.userAgent}`;
  copyToClipboard(info, "Diagnostics");
});

// Admin Storage & Compaction Modal
el("btn-admin-open-compaction").addEventListener("click", () => {
  el("settings-modal").close();
  openCompactionModal();
});
el("btn-close-storage-modal").addEventListener("click", () => el("storage-modal").close());
el("btn-refresh-storage").addEventListener("click", () => loadStorageStats().catch((e) => showToast(e.message, "error")));
el("btn-compact-force").addEventListener("click", async () => {
  try {
    const res = await apiFetch("/system/storage/compact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true }),
    });
    const r = await res.json();
    showToast(`Compacted ${r.compacted_segments} segment(s), reclaimed ${formatBytes(r.reclaimed_bytes)}.`, "success");
    await loadStorageStats();
  } catch (err) {
    showToast(err.message || "Compaction failed.", "error");
  }
});

// Override Decrypt Modal
el("btn-close-decrypt-modal").addEventListener("click", () => el("decrypt-modal").close());
el("decrypt-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const obj = state.pendingDecryptObject;
  const action = state.pendingDecryptAction;
  const pass = el("decrypt-passphrase-input").value;
  if (!obj) return;
  el("decrypt-modal").close();
  if (action === "preview") {
    try {
      await fetchDecryptedBlob(obj, state.activeBucket, pass);
      openLightbox(state.lightboxIndex);
    } catch {
      showToast("Wrong passphrase for this object.", "error");
    }
  } else {
    await downloadObject(obj, state.activeBucket, pass);
  }
  state.pendingDecryptObject = null;
});
