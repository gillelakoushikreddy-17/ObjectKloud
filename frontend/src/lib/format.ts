import type { StorageObject, UserPrefs } from "../types";

export const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "avif"]);
export const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v", "ogg"]);
export const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "flac"]);
export const CODE_EXTS = new Set([
  "txt", "md", "json", "py", "js", "ts", "tsx", "jsx",
  "css", "html", "yml", "yaml", "toml", "csv", "log", "sh", "sql",
]);

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function fileExt(key: string): string {
  const base = key.split("/").pop() || key;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function baseName(key: string, showExtension = true): string {
  const name = key.split("/").pop() || key;
  if (showExtension) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

export function objectRef(bucket: string, key: string): string {
  return `${bucket}::${key}`;
}

export function cacheKeyFor(bucket: string, obj: Pick<StorageObject, "key" | "sha256">): string {
  return `${bucket}/${obj.key}@${obj.sha256 || ""}`;
}

export function sniffMimeFromBytes(
  bytes: Uint8Array,
  fallbackMime: string | undefined,
  key: string
): string {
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

export function classifyObject(
  obj: Pick<StorageObject, "key" | "content_type">,
  detectedMime?: string
): "photos" | "videos" | "audio" | "code" | "pdf" | "files" {
  const mime = detectedMime || obj.content_type || "";
  const ext = fileExt(obj.key);
  if (mime.startsWith("image/") || IMAGE_EXTS.has(ext)) return "photos";
  if (mime.startsWith("video/") || VIDEO_EXTS.has(ext)) return "videos";
  if (mime.startsWith("audio/") || AUDIO_EXTS.has(ext)) return "audio";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (CODE_EXTS.has(ext) || mime.startsWith("text/")) return "code";
  return "files";
}

export function formatDateGroup(isoStr: string): string {
  const date = new Date(isoStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

export function formatDateWithPrefs(isoStr: string | undefined | null, prefs: UserPrefs): string {
  if (!isoStr) return "—";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "—";
  const hour12 = prefs.timeFormat !== "24h";
  try {
    if (prefs.dateFormat === "iso") {
      const parts = new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12,
      }).formatToParts(d);
      const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
      const period = hour12 ? ` ${get("dayPeriod")}` : "";
      return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}${period}`;
    }
    if (prefs.dateFormat === "short") {
      return new Intl.DateTimeFormat(undefined, {
        month: "numeric",
        day: "numeric",
        year: "2-digit",
        hour: "numeric",
        minute: "2-digit",
        hour12,
      }).format(d);
    }
    return new Intl.DateTimeFormat(undefined, {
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

export function greetText(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}
