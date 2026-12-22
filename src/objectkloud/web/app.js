import {
  createEncryptionEnvelope,
  decryptResponseToBlob,
  encryptBlobChunks,
  encryptedSizeForPlaintext,
} from "/static/crypto.js";

const API_PREFIX =
  document.querySelector('meta[name="objectkloud-api-prefix"]')?.content || "/api/v1";
const MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024;
const MULTIPART_PART_BYTES = 8 * 1024 * 1024;

const state = {
  token: null,
  authMode: "login",
  user: null,
  buckets: [],
  activeBucket: null,
  objects: [],
  pendingDecryptObject: null,
};

const el = (id) => document.getElementById(id);

function showToast(message, kind = "info") {
  const container = el("toast-container");
  const node = document.createElement("div");
  node.className = `toast ${kind}`;
  node.textContent = message;
  container.appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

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

function encodeObjectKey(key) {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) {
    headers.set("Authorization", `Bearer ${state.token}`);
  }
  const response = await fetch(`${API_PREFIX}${path}`, { ...options, headers });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const payload = await response.json();
      if (payload?.error?.message) {
        message = payload.error.message;
      }
    } catch {
      // Keep default HTTP message.
    }
    throw new Error(message);
  }
  return response;
}

function setAuthMode(mode) {
  state.authMode = mode;
  el("tab-login").classList.toggle("active", mode === "login");
  el("tab-register").classList.toggle("active", mode === "register");
  el("auth-submit").textContent = mode === "login" ? "Sign in" : "Create account";
}

function setView(loggedIn) {
  el("auth-view").classList.toggle("hidden", loggedIn);
  el("app-view").classList.toggle("hidden", !loggedIn);
}

function renderQuota() {
  if (!state.user) return;
  el("current-username").textContent = state.user.username;
  el("quota-text").textContent = `${formatBytes(state.user.used_bytes)} / ${formatBytes(state.user.quota_bytes)}`;
  const pct =
    state.user.quota_bytes > 0
      ? Math.min(100, (state.user.used_bytes / state.user.quota_bytes) * 100)
      : 0;
  el("quota-bar").style.width = `${pct.toFixed(1)}%`;
}

function renderBuckets() {
  const list = el("bucket-list");
  list.replaceChildren();

  if (!state.buckets.length) {
    const empty = document.createElement("li");
    empty.className = "muted tiny";
    empty.textContent = "No buckets yet. Click + to create one.";
    list.appendChild(empty);
    return;
  }

  for (const bucket of state.buckets) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `bucket-item ${state.activeBucket === bucket.name ? "active" : ""}`;

    const nameSpan = document.createElement("span");
    nameSpan.className = "bucket-name";
    nameSpan.textContent = bucket.name;

    const badge = document.createElement("span");
    badge.className = "pill plain";
    badge.textContent = `${bucket.object_count}`;

    btn.append(nameSpan, badge);
    btn.addEventListener("click", () => selectBucket(bucket.name));
    li.appendChild(btn);
    list.appendChild(li);
  }
}

function renderObjects() {
  const tbody = el("object-table-body");
  tbody.replaceChildren();

  if (!state.activeBucket) {
    const row = tbody.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 6;
    cell.className = "empty-cell muted";
    cell.textContent = "Select or create a bucket to view objects.";
    return;
  }

  if (!state.objects.length) {
    const row = tbody.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 6;
    cell.className = "empty-cell muted";
    cell.textContent = "This bucket is empty. Upload a file above.";
    return;
  }

  for (const obj of state.objects) {
    const row = tbody.insertRow();

    const keyCell = row.insertCell();
    keyCell.className = "mono";
    keyCell.textContent = obj.key;

    const sizeCell = row.insertCell();
    sizeCell.textContent = formatBytes(obj.size_bytes);

    const secCell = row.insertCell();
    const secPill = document.createElement("span");
    if (obj.encryption) {
      secPill.className = "pill";
      secPill.textContent = "Encrypted";
      secPill.title = obj.encryption.algorithm || "Encrypted";
    } else {
      secPill.className = "pill plain";
      secPill.textContent = "Plain";
    }
    secCell.appendChild(secPill);

    const etagCell = row.insertCell();
    etagCell.className = "mono muted";
    etagCell.textContent = obj.sha256.length > 18 ? `${obj.sha256.slice(0, 14)}…` : obj.sha256;
    etagCell.title = obj.sha256;

    const dateCell = row.insertCell();
    dateCell.className = "muted tiny";
    dateCell.textContent = new Date(obj.updated_at).toLocaleString();

    const actCell = row.insertCell();
    actCell.className = "align-right";
    const group = document.createElement("div");
    group.className = "action-group";

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "btn btn-secondary btn-sm";
    dlBtn.textContent = "Download";
    dlBtn.addEventListener("click", () => handleDownloadRequest(obj));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-danger-ghost btn-sm";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => handleDeleteObject(obj.key));

    group.append(dlBtn, delBtn);
    actCell.appendChild(group);
  }
}

async function refreshProfile() {
  const res = await apiFetch("/auth/me");
  state.user = await res.json();
  renderQuota();
}

async function refreshBuckets() {
  const res = await apiFetch("/buckets");
  const data = await res.json();
  state.buckets = data.buckets || [];
  if (state.activeBucket && !state.buckets.some((b) => b.name === state.activeBucket)) {
    state.activeBucket = null;
  }
  if (!state.activeBucket && state.buckets.length) {
    state.activeBucket = state.buckets[0].name;
  }
  renderBuckets();
  updateActiveBucketHeader();
}

function updateActiveBucketHeader() {
  const bucket = state.buckets.find((b) => b.name === state.activeBucket);
  const enabled = Boolean(bucket);
  el("prefix-filter").disabled = !enabled;
  el("btn-delete-bucket").disabled = !enabled;
  el("btn-refresh").disabled = !enabled;
  el("upload-zone").classList.toggle("disabled", !enabled);

  if (!bucket) {
    el("active-bucket-title").textContent = "Select a bucket";
    el("active-bucket-subtitle").textContent =
      "Create or choose a bucket from the sidebar to manage objects.";
    return;
  }

  el("active-bucket-title").textContent = bucket.name;
  el("active-bucket-subtitle").textContent =
    `${bucket.visibility} · ${bucket.object_count} object(s) · ${formatBytes(bucket.total_bytes)}`;
}

async function refreshObjects() {
  if (!state.activeBucket) {
    state.objects = [];
    renderObjects();
    return;
  }
  const prefix = el("prefix-filter").value.trim();
  const query = prefix ? `?prefix=${encodeURIComponent(prefix)}` : "";
  const res = await apiFetch(`/buckets/${encodeURIComponent(state.activeBucket)}/objects${query}`);
  const data = await res.json();
  state.objects = data.objects || [];
  renderObjects();
}

async function selectBucket(name) {
  state.activeBucket = name;
  renderBuckets();
  updateActiveBucketHeader();
  await refreshObjects();
}

async function refreshAll() {
  await Promise.all([refreshProfile(), refreshBuckets()]);
  await refreshObjects();
}

function setUploadProgress(visible, text = "", percent = 0) {
  el("upload-status").classList.toggle("hidden", !visible);
  el("upload-status-text").textContent = text;
  el("upload-progress-bar").style.width = `${Math.max(0, Math.min(100, percent))}%`;
}

async function uploadMultipartBlob(bucketName, key, contentType, payloadBlob, encryptionMeta) {
  const initBody = { key, content_type: contentType };
  if (encryptionMeta) {
    initBody.encryption = encryptionMeta;
  }
  const initRes = await apiFetch(`/buckets/${encodeURIComponent(bucketName)}/uploads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(initBody),
  });
  const session = await initRes.json();
  const uploadId = session.upload_id;
  const totalParts = Math.max(1, Math.ceil(payloadBlob.size / MULTIPART_PART_BYTES));
  const completedParts = [];

  try {
    for (let i = 0; i < totalParts; i += 1) {
      const start = i * MULTIPART_PART_BYTES;
      const end = Math.min(start + MULTIPART_PART_BYTES, payloadBlob.size);
      const partBlob = payloadBlob.slice(start, end);
      const partNumber = i + 1;
      setUploadProgress(
        true,
        `Uploading part ${partNumber} of ${totalParts}…`,
        Math.round(((i + 0.5) / totalParts) * 100)
      );
      const partRes = await apiFetch(
        `/buckets/${encodeURIComponent(bucketName)}/uploads/${uploadId}/parts/${partNumber}`,
        { method: "PUT", body: partBlob }
      );
      const partData = await partRes.json();
      completedParts.push({ part_number: partNumber, etag: partData.etag });
    }

    await apiFetch(`/buckets/${encodeURIComponent(bucketName)}/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parts: completedParts }),
    });
  } catch (err) {
    await apiFetch(`/buckets/${encodeURIComponent(bucketName)}/uploads/${uploadId}`, {
      method: "DELETE",
    }).catch(() => {});
    throw err;
  }
}

async function handleUploadFile(file) {
  if (!state.activeBucket || !file) return;
  const key = el("upload-key-input").value.trim() || file.name;
  const passphrase = el("upload-passphrase").value;
  const contentType = file.type || "application/octet-stream";

  try {
    let payloadBlob = file;
    let encryptionMeta = null;

    if (passphrase) {
      setUploadProgress(true, "Encrypting locally with AES-256-GCM…", 15);
      const envelope = await createEncryptionEnvelope(passphrase);
      const encryptedParts = [];
      for await (const frame of encryptBlobChunks(file, envelope)) {
        encryptedParts.push(frame);
      }
      payloadBlob = new Blob(encryptedParts, { type: "application/octet-stream" });
      encryptionMeta = envelope.metadata;
      const expected = encryptedSizeForPlaintext(file.size, envelope.chunkSize);
      if (payloadBlob.size !== expected) {
        throw new Error("Encrypted payload size mismatch.");
      }
    }

    if (payloadBlob.size > MULTIPART_THRESHOLD_BYTES) {
      await uploadMultipartBlob(state.activeBucket, key, contentType, payloadBlob, encryptionMeta);
    } else {
      setUploadProgress(true, `Uploading ${key}…`, 65);
      const headers = { "Content-Type": contentType };
      if (encryptionMeta) {
        headers["X-ObjectKloud-Encryption"] = JSON.stringify(encryptionMeta);
      }
      await apiFetch(
        `/buckets/${encodeURIComponent(state.activeBucket)}/objects/${encodeObjectKey(key)}`,
        {
          method: "PUT",
          headers,
          body: payloadBlob,
        }
      );
    }

    setUploadProgress(true, "Upload complete.", 100);
    el("upload-key-input").value = "";
    el("upload-passphrase").value = "";
    el("file-input").value = "";
    showToast(
      encryptionMeta
        ? `Uploaded & encrypted '${key}' (zero-knowledge).`
        : `Uploaded '${key}'.`,
      "success"
    );
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Upload failed.", "error");
  } finally {
    setTimeout(() => setUploadProgress(false), 900);
  }
}

function triggerBrowserDownload(blob, objectKey) {
  const filename = objectKey.split("/").pop() || "download";
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function performDownload(obj, passphrase = null) {
  const res = await apiFetch(
    `/buckets/${encodeURIComponent(state.activeBucket)}/objects/${encodeObjectKey(obj.key)}`
  );
  const encHeader = res.headers.get("x-objectkloud-encryption");
  if (!encHeader) {
    const blob = await res.blob();
    triggerBrowserDownload(blob, obj.key);
    return;
  }
  const metadata = JSON.parse(encHeader);
  const plainBlob = await decryptResponseToBlob(res, metadata, passphrase, obj.content_type);
  triggerBrowserDownload(plainBlob, obj.key);
}

async function handleDownloadRequest(obj) {
  if (obj.encryption) {
    state.pendingDecryptObject = obj;
    el("decrypt-object-label").textContent =
      `Enter passphrase to decrypt '${obj.key}' locally in your browser.`;
    el("decrypt-passphrase-input").value = "";
    el("decrypt-modal").showModal();
    return;
  }
  try {
    await performDownload(obj);
  } catch (err) {
    showToast(err.message || "Download failed.", "error");
  }
}

async function handleDeleteObject(key) {
  if (!state.activeBucket || !confirm(`Delete '${key}'?`)) return;
  try {
    await apiFetch(
      `/buckets/${encodeURIComponent(state.activeBucket)}/objects/${encodeObjectKey(key)}`,
      { method: "DELETE" }
    );
    showToast(`Deleted '${key}'.`, "success");
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Delete failed.", "error");
  }
}

async function loadStorageStats() {
  const res = await apiFetch("/system/storage/stats");
  const stats = await res.json();

  const summary = el("storage-summary");
  summary.replaceChildren();
  const tiles = [
    ["Segments", String(stats.total_segments)],
    ["Total Disk", formatBytes(stats.total_file_bytes)],
    ["Live Bytes", formatBytes(stats.total_live_bytes)],
    ["Dead Bytes", formatBytes(stats.total_dead_bytes)],
  ];
  for (const [label, value] of tiles) {
    const tile = document.createElement("div");
    tile.className = "stat-tile";
    const lbl = document.createElement("div");
    lbl.className = "label";
    lbl.textContent = label;
    const val = document.createElement("div");
    val.className = "value";
    val.textContent = value;
    tile.append(lbl, val);
    summary.appendChild(tile);
  }

  const tbody = el("segment-table-body");
  tbody.replaceChildren();
  if (!stats.segments.length) {
    const row = tbody.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 6;
    cell.className = "empty-cell muted";
    cell.textContent = "No segment files created yet.";
    return;
  }

  for (const seg of stats.segments) {
    const row = tbody.insertRow();
    row.insertCell().textContent = `#${seg.segment_id}`;
    row.insertCell().textContent = formatBytes(seg.file_bytes);
    row.insertCell().textContent = formatBytes(seg.live_bytes);
    row.insertCell().textContent = formatBytes(seg.dead_bytes);
    row.insertCell().textContent = `${(seg.fragmentation_ratio * 100).toFixed(1)}%`;
    const statusCell = row.insertCell();
    const pill = document.createElement("span");
    if (seg.is_busy) {
      pill.className = "pill warn";
      pill.textContent = "Busy";
    } else if (seg.eligible_for_compaction) {
      pill.className = "pill warn";
      pill.textContent = "Fragmented";
    } else {
      pill.className = "pill";
      pill.textContent = "Healthy";
    }
    statusCell.appendChild(pill);
  }
}

// --- Event Wiring ---
el("tab-login").addEventListener("click", () => setAuthMode("login"));
el("tab-register").addEventListener("click", () => setAuthMode("register"));

el("auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = el("auth-username").value.trim();
  const password = el("auth-password").value;
  try {
    if (state.authMode === "register") {
      await apiFetch("/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      showToast("Account created — signing in…", "success");
    }
    const loginRes = await apiFetch("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await loginRes.json();
    state.token = data.access_token;
    state.user = data.user;
    el("auth-password").value = "";
    setView(true);
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Authentication failed.", "error");
  }
});

el("btn-logout").addEventListener("click", () => {
  state.token = null;
  state.user = null;
  state.buckets = [];
  state.activeBucket = null;
  state.objects = [];
  setView(false);
});

el("btn-open-bucket-modal").addEventListener("click", () => el("bucket-modal").showModal());
el("btn-close-bucket-modal").addEventListener("click", () => el("bucket-modal").close());

el("bucket-form").addEventListener("submit", async (event) => {
  event.preventDefault();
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
    showToast(`Created bucket '${name}'.`, "success");
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Could not create bucket.", "error");
  }
});

el("btn-delete-bucket").addEventListener("click", async () => {
  if (!state.activeBucket || !confirm(`Delete empty bucket '${state.activeBucket}'?`)) return;
  try {
    const deleting = state.activeBucket;
    await apiFetch(`/buckets/${encodeURIComponent(deleting)}`, { method: "DELETE" });
    state.activeBucket = null;
    showToast(`Deleted bucket '${deleting}'.`, "success");
    await refreshAll();
  } catch (err) {
    showToast(err.message || "Could not delete bucket.", "error");
  }
});

el("btn-refresh").addEventListener("click", () => refreshAll().catch((e) => showToast(e.message, "error")));
el("prefix-filter").addEventListener("input", () => {
  refreshObjects().catch((e) => showToast(e.message, "error"));
});

el("file-input").addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) handleUploadFile(file);
});

const uploadZone = el("upload-zone");
uploadZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  uploadZone.classList.add("drag-over");
});
uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("drag-over"));
uploadZone.addEventListener("drop", (event) => {
  event.preventDefault();
  uploadZone.classList.remove("drag-over");
  const file = event.dataTransfer?.files?.[0];
  if (file) handleUploadFile(file);
});

el("btn-open-storage").addEventListener("click", async () => {
  el("storage-modal").showModal();
  try {
    await loadStorageStats();
  } catch (err) {
    showToast(err.message || "Failed to load storage stats.", "error");
  }
});
el("btn-close-storage-modal").addEventListener("click", () => el("storage-modal").close());
el("btn-refresh-storage").addEventListener("click", () =>
  loadStorageStats().catch((e) => showToast(e.message, "error"))
);
el("btn-compact-force").addEventListener("click", async () => {
  try {
    const res = await apiFetch("/system/storage/compact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true }),
    });
    const result = await res.json();
    showToast(
      `Compacted ${result.compacted_segments} segment(s), reclaimed ${formatBytes(result.reclaimed_bytes)}.`,
      "success"
    );
    await loadStorageStats();
  } catch (err) {
    showToast(err.message || "Compaction failed.", "error");
  }
});

el("btn-close-decrypt-modal").addEventListener("click", () => el("decrypt-modal").close());
el("decrypt-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const obj = state.pendingDecryptObject;
  const passphrase = el("decrypt-passphrase-input").value;
  if (!obj) return;
  try {
    await performDownload(obj, passphrase);
    el("decrypt-modal").close();
    state.pendingDecryptObject = null;
    showToast(`Decrypted & downloaded '${obj.key}'.`, "success");
  } catch (err) {
    showToast(err.message || "Wrong passphrase or corrupted ciphertext.", "error");
  }
});
