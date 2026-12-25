import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  ChevronRight,
  File as FileIcon,
  Folder,
  FolderPlus,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { formatBytes, formatEta } from '../utils/format';

interface ConnectedAccount {
  account_id: string;
  label: string;
  email: string;
  display_name: string;
  photo_url?: string | null;
  quota?: { limit?: number; usage?: number; free?: number } | null;
  auth_type: string;
  is_primary: boolean;
}

interface BrowseItem {
  id: string;
  name: string;
  mime_type: string;
  is_folder: boolean;
  is_workspace_doc?: boolean;
  size: number;
}

interface TransferJob {
  transfer_id: string;
  title: string;
  mode: string;
  source_label: string;
  dest_label: string;
  status: string;
  stage: string;
  percentage: number;
  downloaded_bytes: number;
  total_bytes: number;
  speed_mbs: number;
  eta_seconds: number;
  files_completed: number;
  files_total: number;
  current_file?: string;
}

interface Crumb {
  id: string;
  name: string;
}

const VIDEO_EXT_RE = /\.(mp4|mkv|webm|mov|avi|m4v|ts)$/i;

function isVideoBrowseItem(it: BrowseItem): boolean {
  if (it.is_folder || it.is_workspace_doc) return false;
  return String(it.mime_type || '').toLowerCase().startsWith('video/') || VIDEO_EXT_RE.test(it.name || '');
}

export const DriveTransferPanel: React.FC<{
  oauthConfigured: boolean;
  onSyncComplete?: (count: number) => void;
  onRequestConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel: string;
  }) => Promise<boolean>;
}> = ({ oauthConfigured, onSyncComplete, onRequestConfirm }) => {
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [addingAccount, setAddingAccount] = useState(false);
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);

  const [srcAccountId, setSrcAccountId] = useState('');
  const [dstAccountId, setDstAccountId] = useState('');

  const [srcPath, setSrcPath] = useState<Crumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [srcSearch, setSrcSearch] = useState('');
  const [debouncedSrcSearch, setDebouncedSrcSearch] = useState('');
  const [srcItems, setSrcItems] = useState<BrowseItem[]>([]);
  const [srcLoading, setSrcLoading] = useState(false);
  const [srcLoadingMore, setSrcLoadingMore] = useState(false);
  const [srcNextPageToken, setSrcNextPageToken] = useState<string | null>(null);
  const [selectedMap, setSelectedMap] = useState<Record<string, BrowseItem>>({});

  const [dstPath, setDstPath] = useState<Crumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [dstItems, setDstItems] = useState<BrowseItem[]>([]);
  const [dstLoading, setDstLoading] = useState(false);
  const [dstLoadingMore, setDstLoadingMore] = useState(false);
  const [dstNextPageToken, setDstNextPageToken] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const [mode, setMode] = useState<'copy' | 'move'>('copy');
  const [startingTransfer, setStartingTransfer] = useState(false);
  const [jobs, setJobs] = useState<TransferJob[]>([]);
  const [feedback, setFeedback] = useState<{ msg: string; ok: boolean } | null>(null);

  const srcReqSeqRef = useRef(0);
  const dstReqSeqRef = useRef(0);
  const jobsInitRef = useRef(false);
  const completedJobsRef = useRef<Set<string>>(new Set());
  const addPopupWatchRef = useRef<number | null>(null);

  const clearAddPopupWatch = useCallback(() => {
    if (addPopupWatchRef.current !== null) {
      window.clearInterval(addPopupWatchRef.current);
      addPopupWatchRef.current = null;
    }
  }, []);

  useEffect(() => () => clearAddPopupWatch(), [clearAddPopupWatch]);

  const currentSrcFolder = srcPath[srcPath.length - 1] || { id: 'root', name: 'My Drive' };
  const currentDstFolder = dstPath[dstPath.length - 1] || { id: 'root', name: 'My Drive' };

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSrcSearch(srcSearch);
    }, 250);
    return () => window.clearTimeout(t);
  }, [srcSearch]);

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    try {
      const list = await api.listDriveAccounts();
      setAccounts(list);
      setSrcAccountId((prev) => (prev && list.some((a) => a.account_id === prev) ? prev : list[0]?.account_id || ''));
      setDstAccountId((prev) => {
        if (prev && list.some((a) => a.account_id === prev)) return prev;
        return list[1]?.account_id || list[0]?.account_id || '';
      });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to load Drive accounts', ok: false });
    } finally {
      setLoadingAccounts(false);
    }
  }, []);

  const loadSourceFolder = useCallback(async () => {
    const seq = ++srcReqSeqRef.current;
    if (!srcAccountId) {
      setSrcItems([]);
      setSrcNextPageToken(null);
      return;
    }
    setSrcLoading(true);
    try {
      const res = await api.browseDriveAccount(srcAccountId, currentSrcFolder.id, debouncedSrcSearch, '', true);
      if (seq !== srcReqSeqRef.current) return;
      setSrcItems(res.items || []);
      setSrcNextPageToken(res.next_page_token || null);
    } catch (err: unknown) {
      if (seq !== srcReqSeqRef.current) return;
      setFeedback({ msg: err instanceof Error ? err.message : 'Could not browse source Drive', ok: false });
      setSrcItems([]);
      setSrcNextPageToken(null);
    } finally {
      if (seq === srcReqSeqRef.current) setSrcLoading(false);
    }
  }, [srcAccountId, currentSrcFolder.id, debouncedSrcSearch]);

  const loadMoreSourceItems = async () => {
    if (!srcAccountId || !srcNextPageToken || srcLoadingMore) return;
    const seq = srcReqSeqRef.current;
    setSrcLoadingMore(true);
    try {
      const res = await api.browseDriveAccount(srcAccountId, currentSrcFolder.id, debouncedSrcSearch, srcNextPageToken, false);
      if (seq !== srcReqSeqRef.current) return;
      setSrcItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const extra = (res.items || []).filter((x) => !seen.has(x.id));
        return [...prev, ...extra];
      });
      setSrcNextPageToken(res.next_page_token || null);
    } catch (err: unknown) {
      if (seq !== srcReqSeqRef.current) return;
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to load remaining files', ok: false });
    } finally {
      if (seq === srcReqSeqRef.current) setSrcLoadingMore(false);
    }
  };

  const loadDestFolder = useCallback(async () => {
    const seq = ++dstReqSeqRef.current;
    if (!dstAccountId) {
      setDstItems([]);
      setDstNextPageToken(null);
      return;
    }
    setDstLoading(true);
    try {
      const res = await api.browseDriveAccount(dstAccountId, currentDstFolder.id, '', '', true);
      if (seq !== dstReqSeqRef.current) return;
      setDstItems(res.items || []);
      setDstNextPageToken(res.next_page_token || null);
    } catch (err: unknown) {
      if (seq !== dstReqSeqRef.current) return;
      setFeedback({ msg: err instanceof Error ? err.message : 'Could not browse destination Drive', ok: false });
      setDstItems([]);
      setDstNextPageToken(null);
    } finally {
      if (seq === dstReqSeqRef.current) setDstLoading(false);
    }
  }, [dstAccountId, currentDstFolder.id]);

  const loadMoreDestItems = async () => {
    if (!dstAccountId || !dstNextPageToken || dstLoadingMore) return;
    const seq = dstReqSeqRef.current;
    setDstLoadingMore(true);
    try {
      const res = await api.browseDriveAccount(dstAccountId, currentDstFolder.id, '', dstNextPageToken, false);
      if (seq !== dstReqSeqRef.current) return;
      setDstItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const extra = (res.items || []).filter((x) => !seen.has(x.id));
        return [...prev, ...extra];
      });
      setDstNextPageToken(res.next_page_token || null);
    } catch {
      // ignore incremental pagination error
    } finally {
      if (seq === dstReqSeqRef.current) setDstLoadingMore(false);
    }
  };

  const loadSourceRef = useRef(loadSourceFolder);
  loadSourceRef.current = loadSourceFolder;
  const loadDestRef = useRef(loadDestFolder);
  loadDestRef.current = loadDestFolder;

  const loadJobs = useCallback(async () => {
    try {
      const list = await api.getDriveTransferJobs();
      setJobs(list);
      const finishedIds = list.filter((j) => j.status === 'LOCAL_READY').map((j) => j.transfer_id);
      if (!jobsInitRef.current) {
        jobsInitRef.current = true;
        finishedIds.forEach((id) => completedJobsRef.current.add(id));
      } else {
        let newlyDone = false;
        for (const id of finishedIds) {
          if (!completedJobsRef.current.has(id)) {
            completedJobsRef.current.add(id);
            newlyDone = true;
          }
        }
        if (newlyDone) {
          loadSourceRef.current();
          loadDestRef.current();
        }
      }
    } catch {
      // ignore transient polling errors
    }
  }, []);

  useEffect(() => {
    loadAccounts();
    loadJobs();
  }, [loadAccounts, loadJobs]);

  useEffect(() => {
    loadSourceFolder();
  }, [loadSourceFolder]);

  useEffect(() => {
    loadDestFolder();
  }, [loadDestFolder]);

  const hasRunningJobs = useMemo(
    () => jobs.some((j) => ['DOWNLOADING', 'QUEUED', 'PROCESSING', 'UPLOADING'].includes(j.status)),
    [jobs]
  );

  useEffect(() => {
    if (!hasRunningJobs) return;
    const iv = window.setInterval(loadJobs, 1500);
    return () => window.clearInterval(iv);
  }, [hasRunningJobs, loadJobs]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'GDRIVE_OAUTH_SUCCESS' && ev.data.target_slot === 'additional') {
        clearAddPopupWatch();
        setAddingAccount(false);
        setFeedback({ msg: 'Google Drive account linked! Ready to transfer.', ok: true });
        loadAccounts();
      } else if (ev.data.type === 'GDRIVE_OAUTH_ERROR') {
        clearAddPopupWatch();
        setAddingAccount(false);
        setFeedback({ msg: String(ev.data.error || 'Could not add Google Drive account'), ok: false });
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [loadAccounts, clearAddPopupWatch]);

  const handleAddAccount = async () => {
    if (!oauthConfigured) {
      setFeedback({
        msg: 'Save your Google OAuth Client JSON in the Drive Sync tab first to add multiple Google Drives.',
        ok: false,
      });
      return;
    }
    clearAddPopupWatch();
    setAddingAccount(true);
    setFeedback(null);
    try {
      const res = await api.startGoogleOAuth(null, 'additional');
      const parsedAuth = new URL(res.auth_url);
      if (parsedAuth.protocol !== 'https:' || parsedAuth.hostname !== 'accounts.google.com') {
        throw new Error('Unexpected OAuth redirect origin.');
      }
      const popup = window.open(parsedAuth.toString(), 'cc_google_oauth_add', 'width=520,height=660');
      if (!popup) {
        window.location.href = parsedAuth.toString();
        return;
      }
      addPopupWatchRef.current = window.setInterval(() => {
        if (popup.closed) {
          clearAddPopupWatch();
          setAddingAccount(false);
        }
      }, 500);
    } catch (err: unknown) {
      clearAddPopupWatch();
      setAddingAccount(false);
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to start account sign-in', ok: false });
    }
  };

  const selectedItems = useMemo(() => Object.values(selectedMap), [selectedMap]);
  const selectedTotalBytes = useMemo(
    () => selectedItems.reduce((acc, it) => acc + Number(it.size || 0), 0),
    [selectedItems]
  );

  const selectableSrcItems = useMemo(() => srcItems.filter((it) => !it.is_workspace_doc), [srcItems]);
  const videoSrcItems = useMemo(() => selectableSrcItems.filter(isVideoBrowseItem), [selectableSrcItems]);
  const allSelectableChecked =
    selectableSrcItems.length > 0 && selectableSrcItems.every((it) => Boolean(selectedMap[it.id]));

  const toggleSelectItem = (item: BrowseItem) => {
    setSelectedMap((prev) => {
      const copy = { ...prev };
      if (copy[item.id]) delete copy[item.id];
      else copy[item.id] = item;
      return copy;
    });
  };

  const toggleSelectAll = () => {
    if (selectableSrcItems.length === 0) return;
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (allSelectableChecked) {
        selectableSrcItems.forEach((it) => {
          delete next[it.id];
        });
      } else {
        selectableSrcItems.forEach((it) => {
          next[it.id] = it;
        });
      }
      return next;
    });
  };

  const selectAllVideos = () => {
    if (videoSrcItems.length === 0) return;
    setSelectedMap((prev) => {
      const next = { ...prev };
      videoSrcItems.forEach((it) => {
        next[it.id] = it;
      });
      return next;
    });
  };

  const handleSyncAccount = async (acct: ConnectedAccount) => {
    setSyncingAccountId(acct.account_id);
    setFeedback(null);
    try {
      const res = await api.triggerSync(null, acct.account_id);
      const count = Number(res.total_cataloged || 0);
      setFeedback({
        msg: `Synced ${count} ${count === 1 ? 'video' : 'videos'} from ${acct.email || acct.display_name}.`,
        ok: true,
      });
      onSyncComplete?.(count);
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Sync failed', ok: false });
    } finally {
      setSyncingAccountId(null);
    }
  };

  const handleStartTransfer = async () => {
    if (selectedItems.length === 0) return;
    if (!srcAccountId || !dstAccountId || srcAccountId === dstAccountId) {
      setFeedback({ msg: 'Select two different Google Drive accounts for Source and Destination.', ok: false });
      return;
    }
    setStartingTransfer(true);
    setFeedback(null);
    try {
      await api.startDriveTransfer({
        sourceAccountId: srcAccountId,
        destAccountId: dstAccountId,
        items: selectedItems.map((it) => ({
          id: it.id,
          name: it.name,
          mime_type: it.mime_type,
          size: it.size,
          is_folder: it.is_folder,
        })),
        destFolderId: currentDstFolder.id,
        mode,
      });
      setSelectedMap({});
      setFeedback({
        msg: `Started zero-disk ${mode === 'move' ? 'Move' : 'Copy'} of ${selectedItems.length} item(s).`,
        ok: true,
      });
      loadJobs();
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Could not start transfer', ok: false });
    } finally {
      setStartingTransfer(false);
    }
  };

  const handleCreateDestFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || !dstAccountId) return;
    try {
      await api.createDriveAccountFolder(dstAccountId, clean, currentDstFolder.id);
      setNewFolderName('');
      setNewFolderOpen(false);
      loadDestFolder();
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to create folder', ok: false });
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Connected Accounts Strip */}
      <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-white">Connected Google Drives ({accounts.length})</span>
          <button
            type="button"
            disabled={addingAccount}
            onClick={handleAddAccount}
            className="btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold transition disabled:opacity-60"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{addingAccount ? 'Waiting for Google...' : 'Add Google Drive'}</span>
          </button>
        </div>

        {loadingAccounts ? (
          <div className="py-2 flex items-center gap-2 text-neutral-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Loading connected accounts...</span>
          </div>
        ) : accounts.length < 2 ? (
          <p className="text-[11px] text-neutral-400">
            Connect at least 2 Google Drive accounts (click <span className="text-white font-semibold">Add Google Drive</span>) to stream files and folders directly between them without using server disk space.
          </p>
        ) : null}

        {accounts.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {accounts.map((a) => (
              <div
                key={a.account_id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/30 border border-white/10"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-white truncate">{a.email || a.display_name}</span>
                    {a.is_primary && (
                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] text-neutral-200 shrink-0">
                        Primary
                      </span>
                    )}
                  </div>
                  {a.quota?.limit ? (
                    <p className="text-[10px] text-neutral-400">
                      {formatBytes(a.quota.free || 0)} free of {formatBytes(a.quota.limit)}
                    </p>
                  ) : (
                    <p className="text-[10px] text-neutral-400">{a.display_name}</p>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={syncingAccountId !== null}
                    title="Sync videos from this Drive into Media Library"
                    onClick={() => handleSyncAccount(a)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-[10px] text-neutral-200 transition disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingAccountId === a.account_id ? 'animate-spin' : ''}`} />
                    <span>Sync</span>
                  </button>
                  {!a.is_primary && (
                    <button
                      type="button"
                      title="Remove account"
                      onClick={async () => {
                        const label = a.email || a.display_name || 'this Drive account';
                        if (onRequestConfirm) {
                          const ok = await onRequestConfirm({
                            title: 'Remove Google Drive Account',
                            message: `Remove ${label} and clear its cloud videos from your library?`,
                            confirmLabel: 'Remove Account',
                          });
                          if (!ok) return;
                        }
                        try {
                          await api.removeDriveAccount(a.account_id);
                          if (srcAccountId === a.account_id) setSelectedMap({});
                          setFeedback({ msg: `Removed ${label}.`, ok: true });
                          onSyncComplete?.(0);
                          loadAccounts();
                        } catch (err: unknown) {
                          setFeedback({
                            msg: err instanceof Error ? err.message : `Failed to remove ${label}`,
                            ok: false,
                          });
                        }
                      }}
                      className="p-1.5 rounded-lg hover:bg-red-500/20 text-neutral-400 hover:text-red-300 transition shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Dual-Pane Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Source Pane */}
        <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
              Source Drive {srcItems.length > 0 ? `(${srcItems.length})` : ''}
            </span>
            <button
              type="button"
              onClick={loadSourceFolder}
              className="p-1 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300"
              title="Refresh source"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${srcLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <select
            aria-label="Source Drive"
            value={srcAccountId}
            onChange={(e) => {
              setSrcAccountId(e.target.value);
              setSrcPath([{ id: 'root', name: 'My Drive' }]);
              setSrcNextPageToken(null);
              setSelectedMap({});
            }}
            className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white"
          >
            {accounts.map((a) => (
              <option key={a.account_id} value={a.account_id}>
                {a.email || a.display_name} {a.is_primary ? '(Primary)' : ''}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-black/30 border border-white/10">
            <Search className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
            <input
              type="text"
              value={srcSearch}
              onChange={(e) => setSrcSearch(e.target.value)}
              placeholder="Search files on source Drive..."
              className="flex-1 bg-transparent text-xs text-white placeholder-neutral-500 focus:outline-none"
            />
            {srcSearch && (
              <button type="button" onClick={() => setSrcSearch('')} className="text-neutral-400 hover:text-white">
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1 text-[11px] text-neutral-400">
              {srcPath.map((c, idx) => (
                <React.Fragment key={c.id}>
                  {idx > 0 && <ChevronRight className="w-3 h-3 text-neutral-600" />}
                  <button
                    type="button"
                    onClick={() => {
                      setSrcSearch('');
                      setSrcPath((prev) => prev.slice(0, idx + 1));
                    }}
                    className={`hover:text-white ${idx === srcPath.length - 1 ? 'text-white font-semibold' : ''}`}
                  >
                    {c.name}
                  </button>
                </React.Fragment>
              ))}
            </div>

            {selectableSrcItems.length > 0 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/15 text-[10px] font-medium text-white transition"
                >
                  {allSelectableChecked ? <CheckSquare className="w-3 h-3 text-violet-300" /> : <Square className="w-3 h-3" />}
                  <span>{allSelectableChecked ? 'Deselect All' : `Select All (${selectableSrcItems.length})`}</span>
                </button>
                {videoSrcItems.length > 0 && videoSrcItems.length < selectableSrcItems.length && (
                  <button
                    type="button"
                    onClick={selectAllVideos}
                    className="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-white/15 text-[10px] font-medium text-sky-200 transition"
                  >
                    Videos ({videoSrcItems.length})
                  </button>
                )}
                {selectedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMap({})}
                    className="px-1.5 py-0.5 rounded-lg bg-white/5 hover:bg-white/15 text-[10px] text-neutral-400 hover:text-white transition"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="h-56 overflow-y-auto space-y-1 pr-1">
            {srcLoading ? (
              <div className="h-full flex items-center justify-center text-neutral-400">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            ) : srcItems.length === 0 ? (
              <p className="text-center text-neutral-500 py-8">No files or folders here.</p>
            ) : (
              srcItems.map((it) => {
                const checked = Boolean(selectedMap[it.id]);
                return (
                  <div
                    key={it.id}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border transition ${
                      checked
                        ? 'bg-violet-500/15 border-violet-400/40'
                        : 'bg-black/25 border-white/5 hover:border-white/15'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={Boolean(it.is_workspace_doc)}
                      onClick={() => toggleSelectItem(it)}
                      className="text-neutral-300 hover:text-white disabled:opacity-30 shrink-0"
                    >
                      {checked ? <CheckSquare className="w-4 h-4 text-violet-300" /> : <Square className="w-4 h-4" />}
                    </button>

                    {it.is_folder ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSrcSearch('');
                          setSrcPath((prev) => [...prev, { id: it.id, name: it.name }]);
                        }}
                        className="flex-1 flex items-center gap-2 min-w-0 text-left"
                      >
                        <Folder className="w-4 h-4 text-sky-300 shrink-0" />
                        <span className="text-white font-medium truncate">{it.name}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(it.is_workspace_doc)}
                        onClick={() => toggleSelectItem(it)}
                        className="flex-1 flex items-center justify-between gap-2 min-w-0 text-left disabled:opacity-50"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileIcon className="w-4 h-4 text-sky-300 shrink-0" />
                          <span className="text-neutral-200 truncate">{it.name}</span>
                        </div>
                        <span className="text-[10px] font-mono text-neutral-400 shrink-0">
                          {it.is_workspace_doc ? 'Google Doc' : formatBytes(it.size)}
                        </span>
                      </button>
                    )}
                  </div>
                );
              })
            )}
            {srcNextPageToken && !srcLoading && (
              <button
                type="button"
                disabled={srcLoadingMore}
                onClick={loadMoreSourceItems}
                className="w-full py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-[11px] text-neutral-300 font-medium transition disabled:opacity-50"
              >
                {srcLoadingMore ? 'Loading more...' : 'Load more files'}
              </button>
            )}
          </div>
        </div>

        {/* Destination Pane */}
        <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
              Destination Drive
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setNewFolderOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-neutral-200"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>New Folder</span>
              </button>
              <button
                type="button"
                onClick={loadDestFolder}
                className="p-1 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300"
                title="Refresh destination"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${dstLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <select
            aria-label="Destination Drive"
            value={dstAccountId}
            onChange={(e) => {
              setDstAccountId(e.target.value);
              setDstPath([{ id: 'root', name: 'My Drive' }]);
              setDstNextPageToken(null);
            }}
            className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white"
          >
            {accounts.map((a) => (
              <option key={a.account_id} value={a.account_id}>
                {a.email || a.display_name} {a.is_primary ? '(Primary)' : ''}
              </option>
            ))}
          </select>

          {newFolderOpen && (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateDestFolder();
                }}
                className="flex-1 px-2.5 py-1.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCreateDestFolder}
                className="btn-accent px-3 py-1.5 rounded-xl text-[11px] font-semibold"
              >
                Create
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1 text-[11px] text-neutral-400 pt-1">
            {dstPath.map((c, idx) => (
              <React.Fragment key={c.id}>
                {idx > 0 && <ChevronRight className="w-3 h-3 text-neutral-600" />}
                <button
                  type="button"
                  onClick={() => setDstPath((prev) => prev.slice(0, idx + 1))}
                  className={`hover:text-white ${idx === dstPath.length - 1 ? 'text-white font-semibold' : ''}`}
                >
                  {c.name}
                </button>
              </React.Fragment>
            ))}
          </div>

          <div className="h-56 overflow-y-auto space-y-1 pr-1">
            {dstLoading ? (
              <div className="h-full flex items-center justify-center text-neutral-400">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            ) : dstItems.length === 0 ? (
              <p className="text-center text-neutral-500 py-8">Empty folder — transfers will save here.</p>
            ) : (
              dstItems.map((it) =>
                it.is_folder ? (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setDstPath((prev) => [...prev, { id: it.id, name: it.name }])}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-black/25 border border-white/5 hover:border-white/20 text-left transition"
                  >
                    <Folder className="w-4 h-4 text-sky-300 shrink-0" />
                    <span className="text-white font-medium truncate">{it.name}</span>
                  </button>
                ) : (
                  <div
                    key={it.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-black/15 border border-white/5 opacity-75"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileIcon className="w-4 h-4 text-neutral-400 shrink-0" />
                      <span className="text-neutral-300 truncate">{it.name}</span>
                    </div>
                    <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                      {formatBytes(it.size)}
                    </span>
                  </div>
                )
              )
            )}
            {dstNextPageToken && !dstLoading && (
              <button
                type="button"
                disabled={dstLoadingMore}
                onClick={loadMoreDestItems}
                className="w-full py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-[11px] text-neutral-300 font-medium transition disabled:opacity-50"
              >
                {dstLoadingMore ? 'Loading more...' : 'Load more folders'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-white/[0.04] border border-white/10">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl bg-black/40 border border-white/10 p-0.5">
            <button
              type="button"
              onClick={() => setMode('copy')}
              className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                mode === 'copy' ? 'bg-white text-black' : 'text-neutral-300 hover:text-white'
              }`}
            >
              Copy
            </button>
            <button
              type="button"
              onClick={() => setMode('move')}
              className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                mode === 'move' ? 'bg-sky-400 text-black' : 'text-neutral-300 hover:text-white'
              }`}
            >
              Move (Trash source)
            </button>
          </div>
          <span className="text-[11px] text-neutral-300">
            {selectedItems.length} selected
            {selectedTotalBytes > 0 ? ` (${formatBytes(selectedTotalBytes)})` : ''}
          </span>
        </div>

        <button
          type="button"
          disabled={startingTransfer || selectedItems.length === 0 || srcAccountId === dstAccountId}
          onClick={handleStartTransfer}
          className="btn-accent inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition disabled:opacity-50"
        >
          <span>{startingTransfer ? 'Starting...' : `${mode === 'move' ? 'Move' : 'Copy'} to Destination`}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs border ${
            feedback.ok
              ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200'
              : 'bg-red-500/10 border-red-400/30 text-red-200'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Jobs Progress List */}
      {jobs.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
            Drive-to-Drive Transfers ({jobs.length})
          </p>
          <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
            {jobs.map((j) => {
              const running = ['DOWNLOADING', 'QUEUED', 'PROCESSING', 'UPLOADING'].includes(j.status);
              const paused = j.status === 'PAUSED';
              const failedOrCancelled = j.status === 'FAILED' || j.status === 'CANCELLED';
              return (
                <div key={j.transfer_id} className="p-3 rounded-xl bg-black/35 border border-white/10 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white truncate">{j.title}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-white">
                        {j.status === 'LOCAL_READY' ? 'DONE' : j.status}
                      </span>
                      {running && (
                        <button
                          type="button"
                          onClick={() => api.pauseDriveTransfer(j.transfer_id).then(loadJobs).catch(() => {})}
                          className="p-1 rounded-md hover:bg-white/15 text-neutral-300 hover:text-white"
                          title="Pause transfer"
                        >
                          <Pause className="w-3 h-3" />
                        </button>
                      )}
                      {paused && (
                        <button
                          type="button"
                          onClick={() => api.resumeDriveTransfer(j.transfer_id).then(loadJobs).catch(() => {})}
                          className="p-1 rounded-md hover:bg-sky-400/18 text-sky-300"
                          title="Resume transfer"
                        >
                          <Play className="w-3 h-3 fill-current" />
                        </button>
                      )}
                      {failedOrCancelled && (
                        <button
                          type="button"
                          onClick={() => api.retryDriveTransfer(j.transfer_id).then(loadJobs).catch(() => {})}
                          className="p-1 rounded-md hover:bg-sky-400/18 text-sky-300"
                          title="Retry transfer"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                      {(running || paused) && (
                        <button
                          type="button"
                          onClick={() => api.cancelDriveTransfer(j.transfer_id).then(loadJobs).catch(() => {})}
                          className="p-1 rounded-md hover:bg-red-500/20 text-neutral-400 hover:text-red-300"
                          title="Cancel transfer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] text-neutral-300 truncate">{j.stage}</p>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-accent-fill transition-all"
                      style={{ width: `${Math.min(100, Math.max(0, Number(j.percentage || 0)))}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-neutral-400">
                    <span>
                      {j.files_completed}/{j.files_total} files · {formatBytes(j.downloaded_bytes)} /{' '}
                      {formatBytes(j.total_bytes)}
                    </span>
                    <span className="text-white">
                      {j.speed_mbs > 0
                        ? [`${j.speed_mbs.toFixed(2)} MB/s`, formatEta(j.eta_seconds)].filter(Boolean).join(' · ')
                        : `${Math.round(j.percentage || 0)}%`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
