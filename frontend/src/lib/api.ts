import type { EncryptionMetadata } from "../types";

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code: string = "api_error",
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getApiPrefix(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="objectkloud-api-prefix"]');
  const raw = meta?.content?.trim();
  if (!raw || raw === "__OBJECTKLOUD_API_PREFIX__") {
    return "/api/v1";
  }
  return raw.replace(/\/+$/, "");
}

export function encodeObjectKey(key: string): string {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export async function apiFetch(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<Response> {
  const { token, headers: initHeaders, ...rest } = options;
  const headers = new Headers(initHeaders || {});
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const url = `${getApiPrefix()}${path.startsWith("/") ? path : `/${path}`}`;
  const res = await fetch(url, { ...rest, headers });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code = "api_error";
    let details: Record<string, unknown> = {};
    try {
      const body = await res.json();
      if (body?.error) {
        message = body.error.message || message;
        code = body.error.code || code;
        details = body.error.details || {};
      } else if (body?.detail) {
        message = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new ApiError(message, res.status, code, details);
  }
  return res;
}

export const MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024;
export const MULTIPART_PART_BYTES = 5 * 1024 * 1024;

export async function uploadMultipartBlob(
  bucket: string,
  key: string,
  contentType: string,
  payloadBlob: Blob,
  encMeta: EncryptionMetadata,
  token: string,
  onProgress: (pct: number) => void,
  signal?: AbortSignal
): Promise<void> {
  const initRes = await apiFetch(`/buckets/${encodeURIComponent(bucket)}/uploads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, content_type: contentType, encryption: encMeta }),
    token,
    signal,
  });
  const initData = await initRes.json();
  const uploadId: string = initData.upload_id;
  const parts: { part_number: number; etag: string }[] = [];

  let offset = 0;
  let partNum = 1;
  try {
    while (offset < payloadBlob.size) {
      const slice = payloadBlob.slice(offset, offset + MULTIPART_PART_BYTES);
      const partRes = await apiFetch(
        `/buckets/${encodeURIComponent(bucket)}/uploads/${uploadId}/parts/${partNum}`,
        { method: "PUT", body: slice, token, signal }
      );
      const partData = await partRes.json();
      parts.push({ part_number: partNum, etag: partData.etag });
      offset += slice.size;
      partNum += 1;
      onProgress(Math.min(95, Math.round((offset / payloadBlob.size) * 90) + 5));
    }
    await apiFetch(`/buckets/${encodeURIComponent(bucket)}/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parts }),
      token,
      signal,
    });
  } catch (err) {
    await apiFetch(`/buckets/${encodeURIComponent(bucket)}/uploads/${uploadId}`, {
      method: "DELETE",
      token,
    }).catch(() => {});
    throw err;
  }
}
