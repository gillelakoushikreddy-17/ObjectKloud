import React, { useRef, useState } from "react";
import { AppProvider, useApp } from "./context/AppContext";
import { AuthScreen, VaultUnlockScreen, VerifyEmailScreen } from "./components/AuthScreens";
import { WorkspaceShell } from "./components/WorkspaceShell";
import { DashboardPage } from "./components/DashboardPage";
import { FilesPage } from "./components/FilesPage";
import { AnalyticsPage, NotificationsPage } from "./components/AnalyticsAndNotifs";
import { Lightbox } from "./components/Lightbox";
import {
  AdminStorageModal,
  CreateBucketModal,
  SettingsModal,
  ShareModal,
} from "./components/Modals";
import type { StorageObject } from "./types";

const MainRouter: React.FC = () => {
  const { screen, page, objects, activeBucket, uploadFiles } = useApp();

  const [searchQuery, setSearchQuery] = useState("");
  const [createBucketOpen, setCreateBucketOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<string | null>(null);
  const [storageModalOpen, setStorageModalOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<{ bucket: string; key: string } | null>(null);
  const [lightbox, setLightbox] = useState<{
    bucket: string;
    key: string;
    list: StorageObject[];
  } | null>(null);

  const quickUploadRef = useRef<HTMLInputElement | null>(null);

  if (screen === "auth") return <AuthScreen />;
  if (screen === "verify") return <VerifyEmailScreen />;
  if (screen === "vault") return <VaultUnlockScreen />;

  const triggerUpload = () => quickUploadRef.current?.click();

  return (
    <>
      <input
        ref={quickUploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) uploadFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <WorkspaceShell
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        onOpenCreateBucket={() => setCreateBucketOpen(true)}
        onOpenSettings={(tab = "account") => setSettingsTab(tab)}
        onOpenStorageModal={() => setStorageModalOpen(true)}
      >
        {page === "dashboard" && (
          <DashboardPage
            onOpenCreateBucket={() => setCreateBucketOpen(true)}
            onTriggerUpload={triggerUpload}
            onOpenLightbox={(bucket, key) => setLightbox({ bucket, key, list: objects })}
          />
        )}
        {(page === "files" || page === "photos" || page === "recent" || page === "starred") && (
          <FilesPage
            mode={page}
            searchQuery={searchQuery}
            onOpenLightbox={(bucket, key, list) =>
              setLightbox({ bucket, key, list: list || objects })
            }
            onOpenShareModal={(bucket, key) => setShareTarget({ bucket, key })}
            onOpenCreateBucket={() => setCreateBucketOpen(true)}
            onTriggerUpload={triggerUpload}
          />
        )}
        {page === "analytics" && <AnalyticsPage />}
        {page === "notifications" && <NotificationsPage />}
      </WorkspaceShell>

      {createBucketOpen && <CreateBucketModal onClose={() => setCreateBucketOpen(false)} />}
      {settingsTab && (
        <SettingsModal initialTab={settingsTab} onClose={() => setSettingsTab(null)} />
      )}
      {storageModalOpen && <AdminStorageModal onClose={() => setStorageModalOpen(false)} />}
      {shareTarget && (
        <ShareModal
          bucket={shareTarget.bucket}
          objectKey={shareTarget.key}
          onClose={() => setShareTarget(null)}
        />
      )}
      {lightbox && (
        <Lightbox
          bucket={lightbox.bucket || activeBucket}
          objectKey={lightbox.key}
          list={lightbox.list}
          onClose={() => setLightbox(null)}
          onNavigate={(b, k) => setLightbox((prev) => (prev ? { ...prev, bucket: b, key: k } : null))}
          onOpenShare={(b, k) => setShareTarget({ bucket: b, key: k })}
        />
      )}
    </>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <div className="ok-grain">
      <MainRouter />
    </div>
  </AppProvider>
);

export default App;
