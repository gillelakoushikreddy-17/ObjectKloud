import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  apiFetch,
  encodeObjectKey,
  MULTIPART_THRESHOLD_BYTES,
  uploadMultipartEncryptedStream,
} from "../lib/api";
import {
  createEncryptionEnvelope,
  decryptResponseToBlob,
  encryptBlobChunks,
  encryptedSizeForPlaintext,
} from "../lib/crypto";
import { cacheKeyFor, formatBytes, objectRef, sniffMimeFromBytes } from "../lib/format";
import { emptyWorkspace, loadPrefs, loadWorkspace, savePrefs, saveWorkspace } from "../lib/prefs";
import type {
  AppNotification,
  Bucket,
  DecryptedPreview,
  PageId,
  ScreenMode,
  StorageObject,
  UploadItem,
  User,
  UserPrefs,
  WorkspaceMeta,
} from "../types";

export interface ToastMessage {
  id: string;
  message: string;
  kind: "info" | "success" | "error";
}

interface AppContextValue {
  screen: ScreenMode;
  setScreen: (s: ScreenMode) => void;
  page: PageId;
  setPage: (p: PageId) => void;
  token: string | null;
  setToken: (t: string | null) => void;
  user: User | null;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
  vaultPassphrase: string;
  setVaultPassphrase: (p: string) => void;
  pendingVerifyEmail: string;
  setPendingVerifyEmail: (e: string) => void;
  pendingVerifyPassword: string;
  setPendingVerifyPassword: (p: string) => void;

  buckets: Bucket[];
  publicBuckets: Bucket[];
  activeBucket: string;
  objects: StorageObject[];
  objectsBucket: string;
  currentFolder: string;
  setCurrentFolder: (f: string) => void;
  loadingObjects: boolean;

  prefs: UserPrefs;
  updatePrefs: (patch: Partial<UserPrefs>) => void;
  ws: WorkspaceMeta;
  updateWs: (updater: (prev: WorkspaceMeta) => WorkspaceMeta) => void;

  previewCache: Map<string, DecryptedPreview>;
  detectedTypes: Map<string, string>;
  failedDecrypt: Set<string>;
  cacheVersion: number;

  toasts: ToastMessage[];
  showToast: (message: string, kind?: "info" | "success" | "error") => void;
  dismissToast: (id: string) => void;

  uploads: UploadItem[];
  clearUploads: () => void;
  cancelUploads: () => void;

  refreshAll: (overrideToken?: string) => Promise<void>;
  selectBucket: (name: string, navigateToFiles?: boolean) => Promise<void>;
  fetchDecryptedBlob: (
    obj: StorageObject,
    bucket?: string,
    passphraseOverride?: string
  ) => Promise<DecryptedPreview>;
  uploadFiles: (files: FileList | File[], targetBucket?: string) => Promise<void>;
  downloadObject: (obj: StorageObject, bucket?: string) => Promise<void>;
  deleteObject: (obj: StorageObject, bucket?: string) => Promise<boolean>;
  toggleStar: (bucket: string, key: string) => void;
  togglePinBucket: (bucket: string) => void;
  lockVault: () => void;
  signOut: () => void;
  recordNotification: (title: string, message: string, kind?: "info" | "success" | "error") => void;
  recordActivity: (action: string, target?: string, detail?: string, kind?: "info" | "success" | "error") => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [screen, setScreen] = useState<ScreenMode>("auth");
  const [page, setPage] = useState<PageId>("dashboard");
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [vaultPassphrase, setVaultPassphrase] = useState<string>("");
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string>("");
  const [pendingVerifyPassword, setPendingVerifyPassword] = useState<string>("");

  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [publicBuckets, setPublicBuckets] = useState<Bucket[]>([]);
  const [activeBucket, setActiveBucket] = useState<string>("");
  const [objects, setObjects] = useState<StorageObject[]>([]);
  const [objectsBucket, setObjectsBucket] = useState<string>("");
  const [currentFolder, setCurrentFolder] = useState<string>("");
  const [loadingObjects, setLoadingObjects] = useState<boolean>(false);

  const [prefs, setPrefs] = useState<UserPrefs>(() => loadPrefs());
  const [ws, setWs] = useState<WorkspaceMeta>(() => emptyWorkspace());

  const previewCacheRef = useRef<Map<string, DecryptedPreview>>(new Map());
  const detectedTypesRef = useRef<Map<string, string>>(new Map());
  const failedDecryptRef = useRef<Set<string>>(new Set());
  const [cacheVersion, setCacheVersion] = useState(0);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const uploadAbortRef = useRef<AbortController | null>(null);

  // Sync theme class and signal pigment attribute on <html>
  useEffect(() => {
    const root = document.documentElement;
    const validAccents = new Set(["vermilion", "chartreuse", "cerulean", "sage", "brass"]);
    const activeAccent = validAccents.has(prefs.accent) ? prefs.accent : "vermilion";
    root.setAttribute("data-accent", activeAccent);

    const resolveDark = () => {
      if (prefs.theme === "dark") return true;
      if (prefs.theme === "light") return false;
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    };
    const apply = () => {
      if (resolveDark()) {
        root.classList.add("dark");
      } else {
        root.classList.remove("dark");
      }
    };
    apply();
    if (prefs.theme === "system") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [prefs.theme, prefs.accent]);

  // Load workspace when user changes
  useEffect(() => {
    if (user?.username) {
      setWs(loadWorkspace(user.username));
    } else {
      setWs(emptyWorkspace());
    }
  }, [user?.username]);

  const updatePrefs = useCallback((patch: Partial<UserPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const updateWs = useCallback(
    (updater: (prev: WorkspaceMeta) => WorkspaceMeta) => {
      setWs((prev) => {
        const next = updater(prev);
        if (user?.username) saveWorkspace(user.username, next);
        return next;
      });
    },
    [user?.username]
  );

  const showToast = useCallback(
    (message: string, kind: "info" | "success" | "error" = "info") => {
      if (prefs.muteAll && kind !== "error") return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, kind }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    [prefs.muteAll]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const recordNotification = useCallback(
    (title: string, message: string, kind: "info" | "success" | "error" = "info") => {
      const entry: AppNotification = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        message,
        kind,
        createdAt: new Date().toISOString(),
        read: false,
      };
      updateWs((prev) => ({
        ...prev,
        notifications: [entry, ...prev.notifications].slice(0, 60),
      }));
    },
    [updateWs]
  );

  const recordActivity = useCallback(
    (action: string, target = "", detail = "", kind: "info" | "success" | "error" = "info") => {
      updateWs((prev) => ({
        ...prev,
        activity: [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            action,
            target,
            detail,
            kind,
            createdAt: new Date().toISOString(),
          },
          ...prev.activity,
        ].slice(0, 80),
      }));
    },
    [updateWs]
  );

  const revokeAllPreviews = useCallback(() => {
    for (const entry of previewCacheRef.current.values()) {
      URL.revokeObjectURL(entry.url);
    }
    previewCacheRef.current.clear();
    failedDecryptRef.current.clear();
    setCacheVersion((v) => v + 1);
  }, []);

  const loadBucketObjects = useCallback(
    async (bucketName: string, authToken: string) => {
      if (!bucketName) {
        setObjects([]);
        setObjectsBucket("");
        return;
      }
      setLoadingObjects(true);
      try {
        const res = await apiFetch(
          `/buckets/${encodeURIComponent(bucketName)}/objects?limit=1000`,
          { token: authToken }
        );
        const data = await res.json();
        const loaded: StorageObject[] = (data.objects || []).map((o: StorageObject) => ({
          ...o,
          bucket: o.bucket || bucketName,
        }));
        setObjects(loaded);
        setObjectsBucket(bucketName);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to load objects.", "error");
        setObjects([]);
        setObjectsBucket("");
      } finally {
        setLoadingObjects(false);
      }
    },
    [showToast]
  );

  const refreshAll = useCallback(
    async (overrideToken?: string) => {
      const activeTok = overrideToken ?? token;
      if (!activeTok) return;
      try {
        const [meRes, bucketsRes, pubRes] = await Promise.all([
          apiFetch("/auth/me", { token: activeTok }),
          apiFetch("/buckets", { token: activeTok }),
          apiFetch("/buckets/public", { token: activeTok }),
        ]);
        const meData: User = await meRes.json();
        const bucketsData = await bucketsRes.json();
        const pubData = await pubRes.json();

        const owned: Bucket[] = bucketsData.buckets || [];
        const pubAll: Bucket[] = (pubData.buckets || []).filter(
          (b: Bucket) => b.owner_id !== meData.id
        );

        setUser(meData);
        setBuckets(owned);
        setPublicBuckets(pubAll);

        const allNames = new Set([...owned.map((b) => b.name), ...pubAll.map((b) => b.name)]);
        let nextActive = activeBucket;
        if (!nextActive || !allNames.has(nextActive)) {
          const savedWs = loadWorkspace(meData.username);
          nextActive =
            savedWs.lastBucket && allNames.has(savedWs.lastBucket)
              ? savedWs.lastBucket
              : owned[0]?.name || pubAll[0]?.name || "";
          setActiveBucket(nextActive);
        }
        if (nextActive) {
          await loadBucketObjects(nextActive, activeTok);
        } else {
          setObjects([]);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to refresh workspace.", "error");
      }
    },
    [token, activeBucket, loadBucketObjects, showToast]
  );

  const selectBucket = useCallback(
    async (name: string, navigateToFiles = true) => {
      setActiveBucket(name);
      setObjects([]);
      setObjectsBucket("");
      setCurrentFolder("");
      updateWs((prev) => ({ ...prev, lastBucket: name }));
      if (navigateToFiles) setPage("files");
      if (token) {
        await loadBucketObjects(name, token);
      }
    },
    [token, loadBucketObjects, updateWs]
  );

  const fetchDecryptedBlob = useCallback(
    async (
      obj: StorageObject,
      bucketName?: string,
      passphraseOverride?: string
    ): Promise<DecryptedPreview> => {
      const targetBucket = bucketName || obj.bucket || activeBucket;
      const cKey = cacheKeyFor(targetBucket, obj);
      if (!passphraseOverride && previewCacheRef.current.has(cKey)) {
        return previewCacheRef.current.get(cKey)!;
      }

      const res = await apiFetch(
        `/buckets/${encodeURIComponent(targetBucket)}/objects/${encodeObjectKey(obj.key)}`,
        { token }
      );
      const encHeader = res.headers.get("x-objectkloud-encryption");
      let rawBlob: Blob;
      if (!encHeader) {
        rawBlob = await res.blob();
      } else {
        const metadata = JSON.parse(encHeader);
        const pass = passphraseOverride ?? vaultPassphrase;
        rawBlob = await decryptResponseToBlob(res, metadata, pass, obj.content_type);
      }

      const headBytes = new Uint8Array(await rawBlob.slice(0, 16).arrayBuffer());
      const detectedMime = sniffMimeFromBytes(headBytes, obj.content_type, obj.key);
      const typedBlob = new Blob([rawBlob], { type: detectedMime });
      detectedTypesRef.current.set(cKey, detectedMime);

      const entry: DecryptedPreview = {
        url: URL.createObjectURL(typedBlob),
        mime: detectedMime,
        blob: typedBlob,
      };
      previewCacheRef.current.set(cKey, entry);
      failedDecryptRef.current.delete(cKey);
      setCacheVersion((v) => v + 1);
      return entry;
    },
    [activeBucket, token, vaultPassphrase]
  );

  const uploadFiles = useCallback(
    async (fileList: FileList | File[], targetBucketOverride?: string) => {
      const targetBucket = targetBucketOverride || activeBucket;
      if (!targetBucket || !token) {
        showToast("Create or select a bucket first.", "error");
        return;
      }
      const bucketObj = buckets.find((b) => b.name === targetBucket);
      if (!bucketObj || (user && bucketObj.owner_id !== user.id)) {
        showToast("You can only upload to your own buckets.", "error");
        return;
      }
      const files = Array.from(fileList);
      if (!files.length) return;

      const abortCtrl = new AbortController();
      uploadAbortRef.current = abortCtrl;

      const initialItems: UploadItem[] = files.map((f, idx) => ({
        id: `${Date.now()}-${idx}-${f.name}`,
        fileName: f.name,
        fileSize: f.size,
        status: "encrypting",
        progress: 8,
        speedText: `${formatBytes(f.size)} · AES-256-GCM`,
      }));
      setUploads(initialItems);

      let succeeded = 0;
      for (let i = 0; i < files.length; i += 1) {
        if (abortCtrl.signal.aborted) break;
        const file = files[i];
        const itemId = initialItems[i].id;
        const key = currentFolder ? `${currentFolder}${file.name}` : file.name;

        const updateItem = (patch: Partial<UploadItem>) => {
          setUploads((prev) => prev.map((u) => (u.id === itemId ? { ...u, ...patch } : u)));
        };

        const startedAt = performance.now();
        try {
          const contentType = file.type || "application/octet-stream";
          const envelope = await createEncryptionEnvelope(vaultPassphrase);
          const expectedSize = encryptedSizeForPlaintext(file.size, envelope.chunkSize);
          let uploadedBytes = 0;

          if (expectedSize > MULTIPART_THRESHOLD_BYTES) {
            updateItem({ status: "uploading", progress: 5, speedText: "Streaming encrypted parts…" });
            uploadedBytes = await uploadMultipartEncryptedStream(
              targetBucket,
              key,
              contentType,
              encryptBlobChunks(file, envelope),
              expectedSize,
              envelope.metadata,
              token,
              (bytesSent, pct) => {
                const elapsedSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
                const speed = bytesSent / elapsedSec;
                const remaining = speed > 0 ? Math.max(0, (expectedSize - bytesSent) / speed) : 0;
                updateItem({
                  progress: pct,
                  speedText: `${formatBytes(bytesSent)} / ${formatBytes(expectedSize)} · ${formatBytes(speed)}/s · ETA ${remaining.toFixed(0)}s`,
                });
              },
              abortCtrl.signal
            );
          } else {
            const chunks: Uint8Array<ArrayBuffer>[] = [];
            for await (const frame of encryptBlobChunks(file, envelope)) {
              chunks.push(frame);
            }
            const payloadBlob = new Blob(chunks, { type: "application/octet-stream" });
            if (payloadBlob.size !== expectedSize) {
              throw new Error("Encrypted payload size mismatch.");
            }
            updateItem({ status: "uploading", progress: 45 });
            await apiFetch(
              `/buckets/${encodeURIComponent(targetBucket)}/objects/${encodeObjectKey(key)}`,
              {
                method: "PUT",
                headers: {
                  "Content-Type": contentType,
                  "X-ObjectKloud-Encryption": JSON.stringify(envelope.metadata),
                },
                body: payloadBlob,
                token,
                signal: abortCtrl.signal,
              }
            );
            uploadedBytes = payloadBlob.size;
          }

          const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
          updateItem({
            status: "done",
            progress: 100,
            speedText: `${formatBytes(file.size)} · ${formatBytes(uploadedBytes / elapsedSec)}/s`,
          });
          succeeded += 1;
          recordActivity("Uploaded", file.name, `to ${targetBucket}`, "success");
        } catch (err) {
          if (abortCtrl.signal.aborted) {
            updateItem({ status: "cancelled", speedText: "Cancelled" });
          } else {
            const msg = err instanceof Error ? err.message : "Upload failed";
            updateItem({ status: "error", error: msg, speedText: msg });
            if (prefs.notifyUploadFail) {
              recordNotification("Upload failed", `${file.name}: ${msg}`, "error");
            }
          }
        }
      }

      uploadAbortRef.current = null;
      if (succeeded > 0) {
        if (prefs.notifyUploadDone) {
          recordNotification(
            "Upload complete",
            `${succeeded} file(s) encrypted and saved to ${targetBucket}.`,
            "success"
          );
        }
        showToast(`Encrypted & uploaded ${succeeded} file(s).`, "success");
      }
      await refreshAll();
    },
    [
      activeBucket,
      token,
      buckets,
      user,
      currentFolder,
      vaultPassphrase,
      prefs.notifyUploadDone,
      prefs.notifyUploadFail,
      recordActivity,
      recordNotification,
      showToast,
      refreshAll,
    ]
  );

  const clearUploads = useCallback(() => setUploads([]), []);
  const cancelUploads = useCallback(() => {
    uploadAbortRef.current?.abort();
  }, []);

  const downloadObject = useCallback(
    async (obj: StorageObject, bucketName?: string) => {
      const targetBucket = bucketName || obj.bucket || activeBucket;
      try {
        const entry = await fetchDecryptedBlob(obj, targetBucket);
        const a = document.createElement("a");
        a.href = entry.url;
        a.download = obj.key.split("/").pop() || obj.key;
        document.body.appendChild(a);
        a.click();
        a.remove();
        recordActivity("Downloaded", obj.key, `from ${targetBucket}`, "info");
        showToast(`Decrypted & downloaded ${a.download}`, "success");
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : "Decryption failed. Check vault passphrase.",
          "error"
        );
      }
    },
    [activeBucket, fetchDecryptedBlob, recordActivity, showToast]
  );

  const deleteObject = useCallback(
    async (obj: StorageObject, bucketName?: string): Promise<boolean> => {
      const targetBucket = bucketName || obj.bucket || activeBucket;
      if (prefs.confirmDelete && !window.confirm(`Delete "${obj.key}" from ${targetBucket}?`)) {
        return false;
      }
      try {
        await apiFetch(
          `/buckets/${encodeURIComponent(targetBucket)}/objects/${encodeObjectKey(obj.key)}`,
          { method: "DELETE", token }
        );
        const ref = objectRef(targetBucket, obj.key);
        updateWs((prev) => ({
          ...prev,
          starred: prev.starred.filter((s) => s !== ref),
          recent: prev.recent.filter((r) => !(r.bucket === targetBucket && r.key === obj.key)),
        }));
        recordActivity("Deleted", obj.key, `from ${targetBucket}`, "info");
        showToast(`Deleted ${obj.key.split("/").pop() || obj.key}`, "success");
        await refreshAll();
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Delete failed.", "error");
        return false;
      }
    },
    [activeBucket, prefs.confirmDelete, token, updateWs, recordActivity, showToast, refreshAll]
  );

  const toggleStar = useCallback(
    (bucketName: string, key: string) => {
      const ref = objectRef(bucketName, key);
      updateWs((prev) => {
        const exists = prev.starred.includes(ref);
        return {
          ...prev,
          starred: exists ? prev.starred.filter((s) => s !== ref) : [...prev.starred, ref],
        };
      });
    },
    [updateWs]
  );

  const togglePinBucket = useCallback(
    (bucketName: string) => {
      updateWs((prev) => {
        const exists = prev.pinnedBuckets.includes(bucketName);
        return {
          ...prev,
          pinnedBuckets: exists
            ? prev.pinnedBuckets.filter((b) => b !== bucketName)
            : [...prev.pinnedBuckets, bucketName],
        };
      });
    },
    [updateWs]
  );

  const lockVault = useCallback(() => {
    setVaultPassphrase("");
    revokeAllPreviews();
    setScreen("vault");
    showToast("Vault locked. Passphrase cleared from memory.", "info");
  }, [revokeAllPreviews, showToast]);

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
    setVaultPassphrase("");
    setBuckets([]);
    setPublicBuckets([]);
    setObjects([]);
    setActiveBucket("");
    setCurrentFolder("");
    revokeAllPreviews();
    setScreen("auth");
  }, [revokeAllPreviews]);

  // Auto-lock timer
  useEffect(() => {
    if (screen !== "app" || !prefs.autoLockMinutes) return;
    const ms = prefs.autoLockMinutes * 60 * 1000;
    let timer = window.setTimeout(lockVault, ms);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lockVault, ms);
    };
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
    };
  }, [screen, prefs.autoLockMinutes, lockVault]);

  return (
    <AppContext.Provider
      value={{
        screen,
        setScreen,
        page,
        setPage,
        token,
        setToken,
        user,
        setUser,
        vaultPassphrase,
        setVaultPassphrase,
        pendingVerifyEmail,
        setPendingVerifyEmail,
        pendingVerifyPassword,
        setPendingVerifyPassword,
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
        updateWs,
        previewCache: previewCacheRef.current,
        detectedTypes: detectedTypesRef.current,
        failedDecrypt: failedDecryptRef.current,
        cacheVersion,
        toasts,
        showToast,
        dismissToast,
        uploads,
        clearUploads,
        cancelUploads,
        refreshAll,
        selectBucket,
        fetchDecryptedBlob,
        uploadFiles,
        downloadObject,
        deleteObject,
        toggleStar,
        togglePinBucket,
        lockVault,
        signOut,
        recordNotification,
        recordActivity,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
