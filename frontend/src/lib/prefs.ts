/**
 * Local UI preferences & workspace metadata store.
 *
 * Security guarantee:
 *   NEVER stores passwords, JWT access tokens, or client-side encryption passphrases.
 */

import type { UserPrefs, WorkspaceMeta } from "../types";

const PREFS_KEY = "objectkloud_prefs_v4";
const WORKSPACE_PREFIX = "objectkloud_ws_v3_";

export const DEFAULT_PREFS: UserPrefs = {
  theme: "dark",
  accent: "vermilion",
  viewMode: "grid",
  sortBy: "date_desc",
  defaultLanding: "dashboard",
  dateFormat: "medium",
  timeFormat: "12h",
  autoPreview: true,
  showThumbnails: true,
  showExtensions: true,
  confirmDelete: true,
  largeFileConfirmMb: 25,
  autoLockMinutes: 0,
  notifyUploadDone: true,
  notifyUploadFail: true,
  muteAll: false,
};

export function loadPrefs(): UserPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
    if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...raw };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: UserPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}

export function emptyWorkspace(): WorkspaceMeta {
  return {
    displayName: "",
    avatarDataUrl: "",
    lastBucket: "",
    pinnedBuckets: [],
    starred: [],
    recent: [],
    tags: {},
    descriptions: {},
    notifications: [],
    activity: [],
  };
}

export function loadWorkspace(username: string): WorkspaceMeta {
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
      descriptions: raw.descriptions && typeof raw.descriptions === "object" ? raw.descriptions : {},
      notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
      activity: Array.isArray(raw.activity) ? raw.activity : [],
    };
  } catch {
    return base;
  }
}

export function saveWorkspace(username: string, ws: WorkspaceMeta): void {
  if (!username) return;
  try {
    localStorage.setItem(`${WORKSPACE_PREFIX}${username}`, JSON.stringify(ws));
  } catch {
    // Ignore quota errors
  }
}
