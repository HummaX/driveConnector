import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { useTransfersSSE } from '../hooks/useTransfersSSE';
import { TransferItem } from '../types';
import { formatDisplayTitle } from '../utils/format';
import { compileTransferPacks, countActiveTransferEntries } from '../utils/transferGrouping';
import { TransfersDrawer } from '../components/TransfersDrawer';

export interface ActiveTransferSummary {
  title: string;
  pct: number;
  speedText: string;
}

export interface TransfersActionsContextValue {
  openTransfers: () => void;
  closeTransfers: () => void;
  closeIfOpen: () => boolean;
  refreshTransfers: () => void;
  clearFinishedTransfers: () => Promise<void>;
  dismissLocalTransfer: (videoId: string) => void;
  resetLocalTransfers: () => void;
  uploadFiles: (fileList: FileList | File[], folderPath?: string) => Promise<void>;
  pauseTransfer: (videoId: string) => Promise<void>;
  resumeTransfer: (videoId: string) => Promise<void>;
  cancelTransfer: (videoId: string) => Promise<void>;
  pauseMany: (videoIds: string[]) => Promise<void>;
  resumeMany: (videoIds: string[]) => Promise<void>;
  cancelMany: (videoIds: string[]) => Promise<void>;
}

export interface TransfersStateContextValue {
  transfers: TransferItem[];
  localTransfers: TransferItem[];
  isLive: boolean;
  isOpen: boolean;
  activeCount: number;
  activeSummary: ActiveTransferSummary | null;
}

const noopAsync = async () => {};
const defaultActions: TransfersActionsContextValue = {
  openTransfers: () => {},
  closeTransfers: () => {},
  closeIfOpen: () => false,
  refreshTransfers: () => {},
  clearFinishedTransfers: noopAsync,
  dismissLocalTransfer: () => {},
  resetLocalTransfers: () => {},
  uploadFiles: noopAsync,
  pauseTransfer: noopAsync,
  resumeTransfer: noopAsync,
  cancelTransfer: noopAsync,
  pauseMany: noopAsync,
  resumeMany: noopAsync,
  cancelMany: noopAsync,
};

const defaultState: TransfersStateContextValue = {
  transfers: [],
  localTransfers: [],
  isLive: false,
  isOpen: false,
  activeCount: 0,
  activeSummary: null,
};

const TransfersActionsContext = createContext<TransfersActionsContextValue>(defaultActions);
const TransfersStateContext = createContext<TransfersStateContextValue>(defaultState);

interface TransfersProviderProps {
  enabled: boolean;
  includeHidden: boolean;
  onTransferReady: (title: string) => void;
  onUploadComplete: () => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
  children: React.ReactNode;
}

export const TransfersProvider: React.FC<TransfersProviderProps> = ({
  enabled,
  includeHidden,
  onTransferReady,
  onUploadComplete,
  onNotify,
  children,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [localTransfers, setLocalTransfers] = useState<TransferItem[]>([]);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const onReadyRef = useRef(onTransferReady);
  onReadyRef.current = onTransferReady;
  const onUploadDoneRef = useRef(onUploadComplete);
  onUploadDoneRef.current = onUploadComplete;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const handleReady = useCallback((title: string) => {
    onReadyRef.current(title);
  }, []);

  const { transfers, isLive, clearFinished, refresh } = useTransfersSSE({
    enabled,
    includeHidden,
    onTransferReady: handleReady,
  });

  const openTransfers = useCallback(() => setIsOpen(true), []);
  const closeTransfers = useCallback(() => setIsOpen(false), []);
  const closeIfOpen = useCallback(() => {
    if (!isOpenRef.current) return false;
    setIsOpen(false);
    return true;
  }, []);

  const refreshTransfers = useCallback(() => {
    refresh();
  }, [refresh]);

  const clearFinishedTransfers = useCallback(async () => {
    setLocalTransfers((prev) => prev.filter((t) => t.status === 'DOWNLOADING'));
    await clearFinished();
  }, [clearFinished]);

  const dismissLocalTransfer = useCallback((videoId: string) => {
    setLocalTransfers((prev) => prev.filter((t) => t.video_id !== videoId));
  }, []);

  const resetLocalTransfers = useCallback(() => {
    setIsOpen(false);
    setLocalTransfers([]);
  }, []);

  const uploadFiles = useCallback(
    async (fileList: FileList | File[], folderPath = '') => {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;
      const targetFolder = folderPath === '__ROOT__' ? '' : folderPath;
      setIsOpen(true);

      for (const file of files) {
        const localId = `local-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
        setLocalTransfers((prev) => [
          {
            video_id: localId,
            title: file.name,
            source: 'UPLOAD',
            status: 'DOWNLOADING',
            stage: 'Uploading file...',
            percentage: 0,
            downloaded_bytes: 0,
            total_bytes: file.size,
          },
          ...prev,
        ]);

        try {
          await api.uploadFile(file, targetFolder, ({ loaded, total, speedBps }) => {
            const pct = total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
            const eta = speedBps > 0 && total > loaded ? Math.ceil((total - loaded) / speedBps) : 0;
            setLocalTransfers((prev) =>
              prev.map((t) =>
                t.video_id === localId
                  ? {
                      ...t,
                      percentage: pct,
                      downloaded_bytes: loaded,
                      total_bytes: total,
                      speed_bytes_sec: speedBps,
                      eta_seconds: eta,
                    }
                  : t
              )
            );
          });
          setLocalTransfers((prev) => prev.filter((t) => t.video_id !== localId));
          onNotifyRef.current(`Uploaded "${file.name}"`, 'success');
          onUploadDoneRef.current();
          refresh();
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setLocalTransfers((prev) =>
            prev.map((t) =>
              t.video_id === localId
                ? { ...t, status: 'FAILED', stage: 'Upload failed', error: msg }
                : t
            )
          );
          onNotifyRef.current(msg, 'error');
        }
      }
    },
    [refresh]
  );

  const pauseTransfer = useCallback(
    async (vid: string) => {
      await api.pauseTransfer(vid).catch(() => {});
      refresh();
    },
    [refresh]
  );

  const resumeTransfer = useCallback(
    async (vid: string) => {
      await api.resumeTransfer(vid).catch(() => {});
      refresh();
    },
    [refresh]
  );

  const cancelTransfer = useCallback(
    async (vid: string) => {
      await api.cancelTransfer(vid).catch(() => {});
      refresh();
    },
    [refresh]
  );

  const pauseMany = useCallback(
    async (vids: string[]) => {
      await Promise.all(vids.map((vid) => api.pauseTransfer(vid).catch(() => {})));
      refresh();
    },
    [refresh]
  );

  const resumeMany = useCallback(
    async (vids: string[]) => {
      await Promise.all(vids.map((vid) => api.resumeTransfer(vid).catch(() => {})));
      refresh();
    },
    [refresh]
  );

  const cancelMany = useCallback(
    async (vids: string[]) => {
      await Promise.all(vids.map((vid) => api.cancelTransfer(vid).catch(() => {})));
      refresh();
    },
    [refresh]
  );

  const activeCount = useMemo(
    () => countActiveTransferEntries([...localTransfers, ...transfers]),
    [localTransfers, transfers]
  );

  const activeSummary = useMemo<ActiveTransferSummary | null>(() => {
    const running = compileTransferPacks([...localTransfers, ...transfers]).find((t) =>
      ['DOWNLOADING', 'UPLOADING', 'PROCESSING'].includes(t.status)
    );
    if (!running) return null;
    const speedMb =
      Number(running.speed_mbs || 0) > 0
        ? `${Number(running.speed_mbs).toFixed(1)} MB/s`
        : Number(running.speed_bytes_sec || 0) > 0
        ? `${(Number(running.speed_bytes_sec) / (1024 * 1024)).toFixed(1)} MB/s`
        : '';
    return {
      title: formatDisplayTitle(running.title || running.id || 'Transfer'),
      pct: Number(running.percentage || 0),
      speedText: speedMb,
    };
  }, [localTransfers, transfers]);

  const actionsValue = useMemo<TransfersActionsContextValue>(
    () => ({
      openTransfers,
      closeTransfers,
      closeIfOpen,
      refreshTransfers,
      clearFinishedTransfers,
      dismissLocalTransfer,
      resetLocalTransfers,
      uploadFiles,
      pauseTransfer,
      resumeTransfer,
      cancelTransfer,
      pauseMany,
      resumeMany,
      cancelMany,
    }),
    [
      openTransfers,
      closeTransfers,
      closeIfOpen,
      refreshTransfers,
      clearFinishedTransfers,
      dismissLocalTransfer,
      resetLocalTransfers,
      uploadFiles,
      pauseTransfer,
      resumeTransfer,
      cancelTransfer,
      pauseMany,
      resumeMany,
      cancelMany,
    ]
  );

  const stateValue = useMemo<TransfersStateContextValue>(
    () => ({
      transfers,
      localTransfers,
      isLive,
      isOpen,
      activeCount,
      activeSummary,
    }),
    [transfers, localTransfers, isLive, isOpen, activeCount, activeSummary]
  );

  return (
    <TransfersActionsContext.Provider value={actionsValue}>
      <TransfersStateContext.Provider value={stateValue}>{children}</TransfersStateContext.Provider>
    </TransfersActionsContext.Provider>
  );
};

export function useTransfersActions(): TransfersActionsContextValue {
  return useContext(TransfersActionsContext);
}

export function useTransfersState(): TransfersStateContextValue {
  return useContext(TransfersStateContext);
}

export const ConnectedTransfersDrawer: React.FC<{ compactBottom?: boolean }> = React.memo(
  ({ compactBottom = false }) => {
    const state = useTransfersState();
    const actions = useTransfersActions();
    return (
      <TransfersDrawer
        isOpen={state.isOpen}
        onClose={actions.closeTransfers}
        transfers={state.transfers}
        localTransfers={state.localTransfers}
        isLive={state.isLive}
        compactBottom={compactBottom}
        onClearFinished={actions.clearFinishedTransfers}
        onDismissLocal={actions.dismissLocalTransfer}
        onPause={actions.pauseTransfer}
        onResume={actions.resumeTransfer}
        onCancel={actions.cancelTransfer}
        onPauseMany={actions.pauseMany}
        onResumeMany={actions.resumeMany}
        onCancelMany={actions.cancelMany}
      />
    );
  }
);

export const VaultTransfersButton: React.FC = React.memo(() => {
  const { activeCount } = useTransfersState();
  const { openTransfers } = useTransfersActions();
  return (
    <button
      type="button"
      onClick={openTransfers}
      className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-neutral-200 transition"
    >
      <span>Transfers</span>
      {activeCount > 0 && (
        <span className="px-1.5 py-0.5 rounded-full bg-violet-500 dc-on-dark text-white text-[10px] font-bold">
          {activeCount}
        </span>
      )}
    </button>
  );
});
