export interface User {
  id: number;
  username: string;
  email: string;
  email_verified: boolean;
  verification_required?: boolean;
  totp_enabled: boolean;
  quota_bytes: number;
  used_bytes: number;
  available_bytes: number;
  created_at: string;
  is_active: boolean;
  is_admin: boolean;
}

export interface Bucket {
  id?: number;
  name: string;
  owner_id: number;
  visibility: "private" | "public_read";
  object_count: number;
  total_bytes: number;
  created_at: string;
}

export interface EncryptionMetadata {
  algorithm: string;
  kdf: string;
  salt: string;
  iterations: string;
  nonce_prefix: string;
  chunk_size: string;
}

export interface StorageObject {
  bucket: string;
  key: string;
  size_bytes: number;
  content_type: string;
  etag: string;
  sha256: string;
  encryption: EncryptionMetadata | null;
  created_at: string;
  updated_at: string;
}

export interface ShareLink {
  share_id: string;
  bucket_name: string;
  object_key: string;
  password_protected: boolean;
  expires_at: string | null;
  download_count: number;
  created_at: string;
}

export interface UserSession {
  session_id: string;
  device_label: string;
  ip_address: string;
  created_at: string;
  last_seen_at: string;
  is_current: boolean;
}

export interface SegmentUsage {
  segment_id: number;
  file_bytes: number;
  live_bytes: number;
  dead_bytes: number;
  dead_ratio: number;
  live_records: number;
  dead_records: number;
  needs_compaction: boolean;
}

export interface StorageStats {
  total_segments: number;
  total_file_bytes: number;
  total_live_bytes: number;
  total_dead_bytes: number;
  segments: SegmentUsage[];
}

export interface AdminSystemStatus {
  environment: string;
  email_verification_enabled: boolean;
  smtp_configured: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_from_email: string;
  auth_rate_limit_register: string;
  auth_rate_limit_login: string;
  trust_proxy_headers: boolean;
  max_upload_size_mb: number;
  max_multipart_size_mb: number;
  segment_max_size_mb: number;
  compaction_min_dead_ratio: number;
}

export interface DecryptedPreview {
  url: string;
  mime: string;
  blob: Blob;
}

export interface UploadItem {
  id: string;
  fileName: string;
  fileSize: number;
  status: "encrypting" | "uploading" | "done" | "error" | "cancelled";
  progress: number;
  speedText: string;
  error?: string;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  kind: "info" | "success" | "error";
  createdAt: string;
  read: boolean;
}

export interface ActivityEntry {
  id: string;
  action: string;
  target: string;
  detail: string;
  kind: "info" | "success" | "error";
  createdAt: string;
}

export interface RecentFile {
  bucket: string;
  key: string;
  size_bytes: number;
  content_type: string;
  encryption: EncryptionMetadata | null;
  sha256: string;
  updated_at: string;
  openedAt: string;
}

export type AccentId = "vermilion" | "chartreuse" | "cerulean" | "sage" | "brass";

export interface UserPrefs {
  theme: "dark" | "light" | "system";
  accent: AccentId;
  viewMode: "grid" | "list";
  sortBy: "date_desc" | "date_asc" | "name_asc" | "name_desc" | "size_desc" | "size_asc";
  defaultLanding: "dashboard" | "files" | "photos" | "recent" | "starred";
  dateFormat: "medium" | "short" | "iso";
  timeFormat: "12h" | "24h";
  autoPreview: boolean;
  showThumbnails: boolean;
  showExtensions: boolean;
  confirmDelete: boolean;
  largeFileConfirmMb: number;
  autoLockMinutes: number;
  notifyUploadDone: boolean;
  notifyUploadFail: boolean;
  muteAll: boolean;
}

export interface WorkspaceMeta {
  displayName: string;
  avatarDataUrl: string;
  lastBucket: string;
  pinnedBuckets: string[];
  starred: string[];
  recent: RecentFile[];
  tags: Record<string, string[]>;
  descriptions: Record<string, string>;
  notifications: AppNotification[];
  activity: ActivityEntry[];
}

export type PageId =
  | "dashboard"
  | "files"
  | "photos"
  | "recent"
  | "starred"
  | "analytics"
  | "notifications";

export type ScreenMode = "auth" | "verify" | "vault" | "app";
