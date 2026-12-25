import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Captions,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  File,
  FileAudio,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  HardDriveDownload,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  MoreVertical,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatBytes, formatDuration } from '../../utils/format';
import {
  DRIVE_SORT_OPTIONS,
  DRIVE_VIEW_LABELS,
  DriveAccountSummary,
  DriveBreadcrumb,
  DriveBrowserItem,
  DriveQuota,
  DriveSortOption,
  DriveViewMode,
  formatDriveDate,
  getItemAccountId,
  isDriveAudio,
  isDriveImage,
  isDriveVideo,
  sortDriveItems,
} from './driveTypes';
import { DriveSidebar } from './DriveSidebar';
import { DriveInspectorDrawer } from './DriveInspectorDrawer';
import { DriveStorageInsights } from './DriveStorageInsights';
import { DriveMoveModal } from './DriveMoveModal';
import { DriveMediaPlayerModal } from './DriveMediaPlayerModal';
import { GenerateSubtitlesModal } from '../GenerateSubtitlesModal';

interface DriveWorkspaceProps {
  canVault?: boolean;
  onBackToHome: () => void;
  onOpenDriveSettings: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
  }) => Promise<boolean>;
}

const MOBILE_VIEWS: DriveViewMode[] = [
  'my_drive',
  'recent',
  'starred',
  'shared_with_me',
  'shared_drives',
  'trash',
  'insights',
];

export const DriveWorkspace: React.FC<DriveWorkspaceProps> = ({
  canVault = false,
  onBackToHome,
  onOpenDriveSettings,
  onNotify,
  onRequestConfirm,
}) => {
  const [accounts, setAccounts] = useState<DriveAccountSummary[]>([]);
  const [combinedQuota, setCombinedQuota] = useState<DriveQuota | null>(null);
  const [accountId, setAccountId] = useState<string>('');
  const [loadingAccounts, setLoadingAccounts] = useState(true);

  const [activeView, setActiveView] = useState<DriveViewMode>('my_drive');
  const [crumbs, setCrumbs] = useState<DriveBreadcrumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [items, setItems] = useState<DriveBrowserItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Search & Smart Filters
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [fileType, setFileType] = useState<string>('all');
  const [minSize, setMinSize] = useState<number>(0);
  const [modifiedDays, setModifiedDays] = useState<number>(0);
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<DriveSortOption>('name_asc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Selection & Drag/Drop & Context Menu
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [uploading, setUploading] = useState(false);
  const [externalDragOver, setExternalDragOver] = useState(false);
  const [draggedItem, setDraggedItem] = useState<DriveBrowserItem | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: DriveBrowserItem;
  } | null>(null);

  // Modals & Inspector
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameItem, setRenameItem] = useState<DriveBrowserItem | null>(null);
  const [renameText, setRenameText] = useState('');
  const [moveTargets, setMoveTargets] = useState<{ accountId: string; items: DriveBrowserItem[] } | null>(null);
  const [playTarget, setPlayTarget] = useState<{ accountId: string; item: DriveBrowserItem } | null>(null);
  const [inspectTarget, setInspectTarget] = useState<{ accountId: string; item: DriveBrowserItem } | null>(null);
  const [subtitleTarget, setSubtitleTarget] = useState<{ accountId: string; item: DriveBrowserItem } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const browseSeqRef = useRef(0);

  const activeFolder = crumbs[crumbs.length - 1] || { id: 'root', name: DRIVE_VIEW_LABELS[activeView] };
  const isUnified = accountId === 'all';
  const activeFiltersCount =
    (fileType !== 'all' ? 1 : 0) +
    (minSize > 0 ? 1 : 0) +
    (modifiedDays > 0 ? 1 : 0) +
    (ownerFilter !== 'all' ? 1 : 0);

  const dragDepthRef = useRef(0);

  useEffect(() => {
    const resetDrag = () => {
      dragDepthRef.current = 0;
      setExternalDragOver(false);
    };
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('drop', resetDrag);
    return () => {
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('drop', resetDrag);
    };
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 260);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadAccountsAndQuotas = useCallback(
    async (forceQuota = false) => {
      setLoadingAccounts(true);
      try {
        const res = await api.getDriveAccountQuotas(forceQuota).catch(async () => {
          const fallback = await api.listDriveAccounts();
          return {
            accounts: fallback.map((a) => ({ ...a, quota: null })),
            combined_quota: null,
          };
        });
        const list = res.accounts || [];
        setAccounts(list);
        setCombinedQuota(res.combined_quota || null);
        if (list.length > 0) {
          setAccountId((prev) => {
            if (prev === 'all' && list.length > 1) return 'all';
            if (prev && list.some((a) => a.account_id === prev)) return prev;
            return list[0].account_id;
          });
        } else {
          setAccountId('');
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to load Drive accounts', 'error');
      } finally {
        setLoadingAccounts(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    loadAccountsAndQuotas(false);
  }, [loadAccountsAndQuotas]);

  const loadItems = useCallback(
    async (appendToken?: string) => {
      if (!accountId || activeView === 'insights') return;
      const seq = ++browseSeqRef.current;
      if (appendToken) setLoadingMore(true);
      else {
        setLoadingItems(true);
        setSelectedIds(new Set());
      }
      try {
        const res = await api.browseDriveAccount(
          accountId,
          activeFolder.id,
          debouncedSearch,
          appendToken || '',
          false,
          {
            view: activeView,
            fileType,
            minSize,
            modifiedDays,
            owner: ownerFilter,
            pageSize: 100,
          }
        );
        if (seq !== browseSeqRef.current) return;
        const incoming = res.items || [];
        setNextPageToken(res.next_page_token || null);
        if (appendToken) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => `${x.account_id || accountId}:${x.id}`));
            const fresh = incoming.filter((x) => !seen.has(`${x.account_id || accountId}:${x.id}`));
            return [...prev, ...fresh];
          });
        } else {
          setItems(incoming);
        }
      } catch (err) {
        if (seq === browseSeqRef.current) {
          onNotify(err instanceof Error ? err.message : 'Failed to load Google Drive', 'error');
        }
      } finally {
        if (seq === browseSeqRef.current) {
          setLoadingItems(false);
          setLoadingMore(false);
        }
      }
    },
    [accountId, activeView, activeFolder.id, debouncedSearch, fileType, minSize, modifiedDays, ownerFilter, onNotify]
  );

  useEffect(() => {
    if (!accountId || activeView === 'insights') return;
    loadItems();
  }, [accountId, activeView, activeFolder.id, debouncedSearch, fileType, minSize, modifiedDays, ownerFilter, loadItems]);

  // Infinite scroll sentinel
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !nextPageToken || loadingMore || loadingItems) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && nextPageToken && !loadingMore) {
          loadItems(nextPageToken);
        }
      },
      { rootMargin: '260px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [nextPageToken, loadingMore, loadingItems, loadItems]);

  // Close context menu on any click / scroll
  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    window.addEventListener('click', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [contextMenu]);

  const sortedItems = useMemo(() => sortDriveItems(items, sortBy), [items, sortBy]);

  const selectedItemsList = useMemo(
    () => sortedItems.filter((it) => selectedIds.has(`${getItemAccountId(it, accountId)}:${it.id}`)),
    [sortedItems, selectedIds, accountId]
  );

  const itemKey = (it: DriveBrowserItem) => `${getItemAccountId(it, accountId)}:${it.id}`;

  const switchView = (next: DriveViewMode) => {
    setActiveView(next);
    setCrumbs([{ id: 'root', name: DRIVE_VIEW_LABELS[next] }]);
    setSearch('');
    setDebouncedSearch('');
    setSelectedIds(new Set());
  };

  const switchAccount = (nextAcctId: string) => {
    setAccountId(nextAcctId);
    setCrumbs([{ id: 'root', name: DRIVE_VIEW_LABELS[activeView] }]);
    setSelectedIds(new Set());
  };

  const handleOpenFolder = (folder: DriveBrowserItem) => {
    // If browsing unified All Accounts, switch cleanly into that folder's owning account so navigation stays exact
    if (isUnified && folder.account_id) {
      setAccountId(folder.account_id);
    }
    setSearch('');
    setDebouncedSearch('');
    setSelectedIds(new Set());
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleJumpCrumb = (idx: number) => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedIds(new Set());
    setCrumbs((prev) => prev.slice(0, idx + 1));
  };

  const toggleSelect = (it: DriveBrowserItem) => {
    const k = itemKey(it);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || !accountId || isUnified) return;
    try {
      await api.createDriveAccountFolder(accountId, clean, activeFolder.id);
      setNewFolderName('');
      setNewFolderOpen(false);
      onNotify(`Created folder "${clean}"`, 'success');
      loadItems();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create folder', 'error');
    }
  };

  const handleConfirmRename = async () => {
    const clean = renameText.trim();
    if (!clean || !renameItem) return;
    const aid = getItemAccountId(renameItem, accountId);
    try {
      await api.renameDriveFile(aid, renameItem.id, clean);
      setRenameItem(null);
      onNotify(`Renamed to "${clean}"`, 'success');
      setItems((prev) => prev.map((x) => (x.id === renameItem.id ? { ...x, name: clean } : x)));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rename failed', 'error');
    }
  };

  const handleToggleStar = async (item: DriveBrowserItem) => {
    const aid = getItemAccountId(item, accountId);
    const nextStar = !item.starred;
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, starred: nextStar } : x)));
    try {
      await api.starDriveFile(aid, item.id, nextStar);
      if (activeView === 'starred' && !nextStar) {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
      }
      onNotify(nextStar ? `Starred "${item.name}"` : `Unstarred "${item.name}"`, 'success');
    } catch (err) {
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, starred: !nextStar } : x)));
      onNotify(err instanceof Error ? err.message : 'Unable to update star', 'error');
    }
  };

  const handleDuplicate = async (item: DriveBrowserItem) => {
    if (item.is_folder) return;
    const aid = getItemAccountId(item, accountId);
    try {
      await api.copyDriveFile(aid, item.id, { name: `Copy of ${item.name}` });
      onNotify(`Duplicated "${item.name}"`, 'success');
      loadItems();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Duplicate failed', 'error');
    }
  };

  const handleRestore = async (item: DriveBrowserItem) => {
    const aid = getItemAccountId(item, accountId);
    try {
      await api.restoreDriveFile(aid, item.id);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      onNotify(`Restored "${item.name}"`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Restore failed', 'error');
    }
  };

  const handleDelete = async (item: DriveBrowserItem, permanent = false) => {
    const aid = getItemAccountId(item, accountId);
    const ok = await onRequestConfirm({
      title: permanent ? `Permanently delete "${item.name}"?` : `Move "${item.name}" to Trash?`,
      message: permanent
        ? 'This cannot be undone. The file will be permanently removed from Google Drive.'
        : 'You can restore this item later from the Trash view.',
      confirmLabel: permanent ? 'Delete Forever' : 'Move to Trash',
    });
    if (!ok) return;
    try {
      await api.deleteDriveFile(aid, item.id, permanent);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(itemKey(item));
        return next;
      });
      onNotify(permanent ? `Permanently deleted "${item.name}"` : `Moved "${item.name}" to Trash`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleEmptyTrash = async () => {
    if (!accountId || isUnified) {
      onNotify('Select a specific account to empty its Trash', 'info');
      return;
    }
    const ok = await onRequestConfirm({
      title: 'Empty Google Drive Trash?',
      message: 'All items in this account’s Trash will be permanently deleted forever.',
      confirmLabel: 'Empty Trash',
    });
    if (!ok) return;
    try {
      await api.emptyDriveTrash(accountId);
      setItems([]);
      setSelectedIds(new Set());
      onNotify('Trash emptied permanently', 'success');
      loadAccountsAndQuotas(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to empty Trash', 'error');
    }
  };

  const runBatchByAccount = async (
    action: 'star' | 'unstar' | 'trash' | 'restore' | 'delete' | 'copy',
    targets: DriveBrowserItem[],
    permanent = false
  ) => {
    if (targets.length === 0) return;
    if (action === 'trash' || action === 'delete') {
      const ok = await onRequestConfirm({
        title: permanent
          ? `Permanently delete ${targets.length} items?`
          : `Move ${targets.length} items to Trash?`,
        message: permanent
          ? 'This permanently removes all selected items from Google Drive.'
          : 'Selected items will be moved to Google Drive Trash.',
        confirmLabel: permanent ? 'Delete Forever' : 'Move to Trash',
      });
      if (!ok) return;
    }

    const byAcct = new Map<string, string[]>();
    for (const t of targets) {
      if (action === 'copy' && t.is_folder) continue;
      const aid = getItemAccountId(t, accountId);
      const arr = byAcct.get(aid) || [];
      arr.push(t.id);
      byAcct.set(aid, arr);
    }

    let processed = 0;
    try {
      for (const [aid, fileIds] of byAcct.entries()) {
        if (fileIds.length === 0) continue;
        const res = await api.batchDriveAction(aid, { action, fileIds, permanent });
        processed += res.processed;
      }
      onNotify(`Updated ${processed} ${processed === 1 ? 'item' : 'items'}`, 'success');
      setSelectedIds(new Set());
      loadItems();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch action failed', 'error');
    }
  };

  const handleDownloadFile = async (item: DriveBrowserItem) => {
    const aid = getItemAccountId(item, accountId);
    try {
      const urls = await api.getDriveFileSignedUrls(aid, item.id);
      const a = document.createElement('a');
      a.href = urls.download_url;
      a.download = item.name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onNotify(`Downloading "${item.name}"...`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed', 'error');
    }
  };

  const handleImportToServer = async (item: DriveBrowserItem, isHidden = false) => {
    const aid = getItemAccountId(item, accountId);
    try {
      await api.importDriveFileToServer(aid, item.id, { isHidden });
      onNotify(
        isHidden
          ? `Saving "${item.name}" to your Private Vault`
          : `Saving "${item.name}" to your Lumio Library`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Server import failed', 'error');
    }
  };

  const handleUploadFiles = async (fileList: FileList | File[] | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;
    const targetAcct = isUnified ? accounts[0]?.account_id || '' : accountId;
    if (!targetAcct) return;
    setUploading(true);
    let okCount = 0;
    try {
      for (const f of files) {
        await api.uploadFileToDriveFolder(targetAcct, f, activeFolder.id);
        okCount += 1;
      }
      onNotify(`Uploaded ${okCount} ${okCount === 1 ? 'file' : 'files'} to ${activeFolder.name}`, 'success');
      loadItems();
      loadAccountsAndQuotas(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Drive upload failed', 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDropMoveIntoFolder = async (targetFolderId: string, targetFolderName: string) => {
    if (!draggedItem || draggedItem.id === targetFolderId) {
      setDraggedItem(null);
      setDropTargetId(null);
      return;
    }
    const aid = getItemAccountId(draggedItem, accountId);
    const batch = selectedItemsList.some((x) => x.id === draggedItem.id)
      ? selectedItemsList.filter((x) => getItemAccountId(x, accountId) === aid && x.id !== targetFolderId)
      : [draggedItem];

    setDraggedItem(null);
    setDropTargetId(null);
    try {
      if (batch.length === 1) {
        await api.moveDriveFile(aid, batch[0].id, targetFolderId, activeFolder.id);
      } else {
        await api.batchDriveAction(aid, {
          action: 'move',
          fileIds: batch.map((x) => x.id),
          targetFolderId,
          sourceFolderId: activeFolder.id,
        });
      }
      onNotify(
        `Moved ${batch.length === 1 ? `"${batch[0].name}"` : `${batch.length} items`} to ${targetFolderName}`,
        'success'
      );
      setSelectedIds(new Set());
      loadItems();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Move failed', 'error');
    }
  };

  // Keyboard shortcuts (/, N, Ctrl/Cmd+A, Delete, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      );
      if (playTarget || inspectTarget || moveTargets || renameItem || newFolderOpen) return;

      if (e.key === '/' && !inInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && !inInput && activeView !== 'insights') {
        e.preventDefault();
        setSelectedIds(new Set(sortedItems.map((it) => `${getItemAccountId(it, accountId)}:${it.id}`)));
      } else if (e.key.toLowerCase() === 'n' && !inInput && !e.metaKey && !e.ctrlKey && !isUnified && activeView !== 'trash') {
        e.preventDefault();
        setNewFolderName('');
        setNewFolderOpen(true);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !inInput && selectedItemsList.length > 0) {
        e.preventDefault();
        runBatchByAccount(activeView === 'trash' ? 'delete' : 'trash', selectedItemsList, activeView === 'trash');
      } else if (e.key === 'Escape') {
        setSelectedIds(new Set());
        setContextMenu(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playTarget, inspectTarget, moveTargets, renameItem, newFolderOpen, activeView, sortedItems, accountId, isUnified, selectedItemsList]);

  const renderFileIcon = (item: DriveBrowserItem, sizeClass = 'w-8 h-8') => {
    if (item.is_folder) return <Folder className={`${sizeClass} text-sky-300 fill-green-300/20`} />;
    if (isDriveVideo(item)) return <Film className={`${sizeClass} text-sky-300`} />;
    if (isDriveImage(item)) return <ImageIcon className={`${sizeClass} text-emerald-300`} />;
    if (isDriveAudio(item)) return <FileAudio className={`${sizeClass} text-violet-300`} />;
    return <File className={`${sizeClass} text-zinc-400`} />;
  };

  return (
    <div
      className="min-h-screen flex flex-col relative"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          dragDepthRef.current += 1;
          setExternalDragOver(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          if (!externalDragOver) setExternalDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setExternalDragOver(false);
        }
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0;
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          setExternalDragOver(false);
          handleUploadFiles(e.dataTransfer.files);
        } else {
          setExternalDragOver(false);
        }
      }}
    >
      {/* Full-Canvas Drag-and-Drop Upload Overlay */}
      {externalDragOver && (
        <div className="dc-on-dark fixed inset-0 z-[90] bg-[#090a0b]/90 backdrop-blur-xl border-4 border-dashed border-sky-400/70 flex flex-col items-center justify-center gap-3 pointer-events-none">
          <div className="w-16 h-16 rounded-2xl bg-sky-400/15 border border-white/25 flex items-center justify-center">
            <Upload className="w-8 h-8 text-sky-300" />
          </div>
          <p className="font-display text-xl font-bold text-white">Drop files to upload to {activeFolder.name}</p>
          <p className="text-xs text-zinc-400">Uploaded straight into your Google Drive folder</p>
        </div>
      )}

      {/* Top Drive Header */}
      <header className="sticky top-0 z-30 dc-topbar">
        <div className="max-w-[1480px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToHome}
              className="p-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 transition shrink-0"
              aria-label="Return to Lumio Showcase"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="w-9 h-9 rounded-xl bg-sky-400/15 border border-white/22 flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4 text-sky-300" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
                Drive Studio
              </h1>
              <p className="text-[11px] font-mono text-zinc-400 truncate">
                {activeView === 'insights'
                  ? 'Storage & Duplicate Analyzer'
                  : `${sortedItems.length} ${sortedItems.length === 1 ? 'item' : 'items'} · ${activeFolder.name}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {accounts.length > 0 && (
              <select
                value={accountId}
                onChange={(e) => switchAccount(e.target.value)}
                aria-label="Switch Google Drive account"
                className="lg:hidden max-w-[140px] px-2.5 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-zinc-100 focus:outline-none"
              >
                {accounts.length > 1 && (
                  <option value="all" className="bg-[#121416] text-white">
                    All Accounts ({accounts.length})
                  </option>
                )}
                {accounts.map((a) => (
                  <option key={a.account_id} value={a.account_id} className="bg-[#121416] text-white">
                    {a.email || a.display_name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={onOpenDriveSettings}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 transition"
            >
              <Settings2 className="w-3.5 h-3.5 text-sky-300" />
              <span className="hidden sm:inline">Accounts &amp; Transfer</span>
            </button>
            <button
              type="button"
              onClick={() => {
                loadAccountsAndQuotas(true);
                if (activeView !== 'insights') loadItems();
              }}
              className="p-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 transition"
              aria-label="Refresh Drive"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingItems ? 'animate-spin text-sky-300' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1480px] w-full mx-auto px-3 sm:px-6 py-5">
        {loadingAccounts ? (
          <div className="py-20 flex items-center justify-center gap-2 text-sm text-zinc-400">
            <Loader2 className="w-5 h-5 animate-spin text-sky-300" />
            <span>Connecting to Google Drive...</span>
          </div>
        ) : accounts.length === 0 ? (
          <div className="dc-bento-card max-w-lg mx-auto my-12 rounded-3xl p-8 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-sky-400/15 border border-white/22 flex items-center justify-center">
              <Cloud className="w-7 h-7 text-sky-300" />
            </div>
            <h2 className="font-display text-2xl font-bold text-white">Link Your Google Drive</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Connect one or multiple Google accounts for unified search, cinema-grade direct video streaming, drag-and-drop organization, link sharing, and duplicate cleanup.
            </p>
            <button
              type="button"
              onClick={onOpenDriveSettings}
              className="btn-cinema px-6 py-2.5 rounded-full text-xs font-bold"
            >
              Connect Google Account
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Desktop Sidebar */}
            <DriveSidebar
              accounts={accounts}
              accountId={accountId}
              activeView={activeView}
              uploading={uploading}
              combinedQuota={combinedQuota}
              onSelectView={switchView}
              onSelectAccount={switchAccount}
              onTriggerUpload={() => fileInputRef.current?.click()}
              onTriggerNewFolder={() => {
                setNewFolderName('');
                setNewFolderOpen(true);
              }}
              onOpenSettings={onOpenDriveSettings}
            />

            {/* Main Drive Canvas */}
            <div className="lg:col-span-9 xl:col-span-10 space-y-4">
              {/* Mobile View Switcher Pills */}
              <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {MOBILE_VIEWS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => switchView(v)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                      activeView === v
                        ? 'bg-sky-400/15 border-white/25 text-sky-200'
                        : 'bg-white/[0.04] border-white/10 text-zinc-400'
                    }`}
                  >
                    {DRIVE_VIEW_LABELS[v]}
                  </button>
                ))}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => handleUploadFiles(e.target.files)}
              />

              {activeView === 'insights' ? (
                <DriveStorageInsights
                  accountScope={accountId || 'all'}
                  onPlayItem={(it) => setPlayTarget({ accountId: getItemAccountId(it, accountId), item: it })}
                  onTrashItem={(it) => handleDelete(it, false)}
                  onNotify={onNotify}
                />
              ) : (
                <>
                  {/* Breadcrumbs + Mobile Create/Upload Row */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar text-xs">
                      {crumbs.map((c, idx) => (
                        <React.Fragment key={`${c.id}-${idx}`}>
                          {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />}
                          <button
                            type="button"
                            onClick={() => handleJumpCrumb(idx)}
                            onDragOver={(e) => {
                              if (draggedItem && activeView === 'my_drive') {
                                e.preventDefault();
                                setDropTargetId(c.id);
                              }
                            }}
                            onDragLeave={() => setDropTargetId(null)}
                            onDrop={(e) => {
                              if (draggedItem && activeView === 'my_drive') {
                                e.preventDefault();
                                handleDropMoveIntoFolder(c.id, c.name);
                              }
                            }}
                            className={`px-2.5 py-1.5 rounded-full whitespace-nowrap transition ${
                              dropTargetId === c.id
                                ? 'bg-sky-400/30 border border-sky-400 text-white font-bold'
                                : idx === crumbs.length - 1
                                ? 'bg-sky-400/15 border border-white/22 text-sky-200 font-bold'
                                : 'text-zinc-400 hover:text-white hover:bg-white/5'
                            }`}
                          >
                            {c.name}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>

                    <div className="flex lg:hidden items-center gap-2">
                      {!isUnified && activeView !== 'trash' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setNewFolderName('');
                              setNewFolderOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sky-400/15 border border-white/18 text-xs font-semibold text-sky-200"
                          >
                            <FolderPlus className="w-3.5 h-3.5" />
                            <span>Folder</span>
                          </button>
                          <button
                            type="button"
                            disabled={uploading}
                            onClick={() => fileInputRef.current?.click()}
                            className="btn-cinema inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold disabled:opacity-50"
                          >
                            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                            <span>Upload</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Trash Banner */}
                  {activeView === 'trash' && (
                    <div className="rounded-2xl bg-rose-500/[0.08] border border-rose-400/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-rose-100">
                        Items in Trash can be restored anytime or permanently deleted to free Google Drive storage.
                      </p>
                      <button
                        type="button"
                        onClick={handleEmptyTrash}
                        disabled={items.length === 0 || isUnified}
                        className="px-3.5 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-bold text-rose-200 disabled:opacity-40 transition"
                      >
                        Empty Trash
                      </button>
                    </div>
                  )}

                  {/* Unified Search + Smart Filters + Sort + View Mode Bar */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="relative flex-1 min-w-[200px] max-w-lg">
                        <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          ref={searchInputRef}
                          type="text"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder={
                            isUnified
                              ? 'Search across ALL connected Google Drives... (/)'
                              : `Search ${DRIVE_VIEW_LABELS[activeView]}... (/)`
                          }
                          className="dc-surface w-full pl-10 pr-9 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/45"
                        />
                        {search && (
                          <button
                            type="button"
                            onClick={() => setSearch('')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setFiltersOpen((v) => !v)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                            filtersOpen || activeFiltersCount > 0
                              ? 'bg-sky-400/15 border-white/25 text-sky-200'
                              : 'bg-white/5 border-white/10 text-zinc-300 hover:text-white'
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Filters{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ''}</span>
                        </button>

                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-zinc-300">
                          <ArrowUpDown className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                          <select
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value as DriveSortOption)}
                            aria-label="Sort Drive files"
                            className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                          >
                            {DRIVE_SORT_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value} className="bg-[#121416] text-white">
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <div className="inline-flex rounded-xl bg-white/5 border border-white/10 p-1 gap-0.5">
                          <button
                            type="button"
                            onClick={() => setViewMode('grid')}
                            aria-label="Grid view"
                            className={`p-1.5 rounded-lg transition ${
                              viewMode === 'grid' ? 'bg-sky-400/18 text-sky-200' : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            <LayoutGrid className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            aria-label="List view"
                            className={`p-1.5 rounded-lg transition ${
                              viewMode === 'list' ? 'bg-sky-400/18 text-sky-200' : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            <List className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Smart Filter Drawer Row */}
                    {filtersOpen && (
                      <div className="p-3 rounded-2xl bg-[#121416] border border-white/10 flex flex-wrap items-center gap-2.5 text-xs">
                        <select
                          value={fileType}
                          onChange={(e) => setFileType(e.target.value)}
                          aria-label="Filter by type"
                          className="px-2.5 py-1.5 rounded-xl bg-[#090a0b] border border-white/10 text-zinc-200"
                        >
                          <option value="all">All Types</option>
                          <option value="folders">Folders</option>
                          <option value="videos">Videos</option>
                          <option value="images">Images</option>
                          <option value="audio">Audio</option>
                          <option value="documents">Documents &amp; PDFs</option>
                          <option value="archives">Archives (ZIP/RAR)</option>
                        </select>

                        <select
                          value={minSize}
                          onChange={(e) => setMinSize(Number(e.target.value))}
                          aria-label="Filter by minimum size"
                          className="px-2.5 py-1.5 rounded-xl bg-[#090a0b] border border-white/10 text-zinc-200"
                        >
                          <option value={0}>Any Size</option>
                          <option value={50 * 1024 * 1024}>Larger than 50 MB</option>
                          <option value={250 * 1024 * 1024}>Larger than 250 MB</option>
                          <option value={1024 * 1024 * 1024}>Larger than 1 GB</option>
                        </select>

                        <select
                          value={modifiedDays}
                          onChange={(e) => setModifiedDays(Number(e.target.value))}
                          aria-label="Filter by modified date"
                          className="px-2.5 py-1.5 rounded-xl bg-[#090a0b] border border-white/10 text-zinc-200"
                        >
                          <option value={0}>Any Date</option>
                          <option value={7}>Last 7 Days</option>
                          <option value={30}>Last 30 Days</option>
                          <option value={365}>Last Year</option>
                        </select>

                        <select
                          value={ownerFilter}
                          onChange={(e) => setOwnerFilter(e.target.value)}
                          aria-label="Filter by owner"
                          className="px-2.5 py-1.5 rounded-xl bg-[#090a0b] border border-white/10 text-zinc-200"
                        >
                          <option value="all">Any Owner</option>
                          <option value="me">Owned by Me</option>
                          <option value="others">Shared by Others</option>
                        </select>

                        {activeFiltersCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setFileType('all');
                              setMinSize(0);
                              setModifiedDays(0);
                              setOwnerFilter('all');
                            }}
                            className="ml-auto text-xs font-semibold text-sky-300 hover:underline"
                          >
                            Reset Filters
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Content Grid / List */}
                  {loadingItems && sortedItems.length === 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                      {Array.from({ length: 10 }).map((_, idx) => (
                        <div key={idx} className="space-y-2">
                          <div className="aspect-video rounded-2xl dc-skeleton" />
                          <div className="h-3.5 w-3/4 rounded dc-skeleton" />
                        </div>
                      ))}
                    </div>
                  ) : sortedItems.length === 0 ? (
                    <div className="rounded-3xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-2">
                      <p className="text-sm font-semibold text-white">
                        {debouncedSearch
                          ? `No files match "${debouncedSearch}"`
                          : activeView === 'trash'
                          ? 'Trash is empty'
                          : activeView === 'starred'
                          ? 'No starred items yet'
                          : 'This folder is empty'}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {activeView === 'my_drive'
                          ? 'Drop files anywhere here to upload or press N to create a new folder.'
                          : 'Try adjusting your filters or switching views.'}
                      </p>
                    </div>
                  ) : viewMode === 'grid' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
                      {sortedItems.map((item) => {
                        const k = itemKey(item);
                        const selected = selectedIds.has(k);
                        const aid = getItemAccountId(item, accountId);
                        const canPlay = isDriveVideo(item) || isDriveImage(item) || isDriveAudio(item);
                        const durStr = item.duration_ms ? formatDuration(item.duration_ms / 1000) : '';
                        const isDropTarget = item.is_folder && dropTargetId === item.id;

                        return (
                          <div
                            key={k}
                            draggable={activeView === 'my_drive' && !item.is_shared_drive}
                            onDragStart={() => setDraggedItem(item)}
                            onDragEnd={() => {
                              setDraggedItem(null);
                              setDropTargetId(null);
                            }}
                            onDragOver={(e) => {
                              if (draggedItem && item.is_folder && draggedItem.id !== item.id) {
                                e.preventDefault();
                                setDropTargetId(item.id);
                              }
                            }}
                            onDragLeave={() => {
                              if (dropTargetId === item.id) setDropTargetId(null);
                            }}
                            onDrop={(e) => {
                              if (draggedItem && item.is_folder && draggedItem.id !== item.id) {
                                e.preventDefault();
                                handleDropMoveIntoFolder(item.id, item.name);
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setContextMenu({
                                x: Math.min(e.clientX, window.innerWidth - 220),
                                y: Math.min(e.clientY, window.innerHeight - 320),
                                item,
                              });
                            }}
                            className={`group relative rounded-2xl bg-[#121416]/90 hover:bg-[#1a1d20] border overflow-hidden flex flex-col transition ${
                              isDropTarget
                                ? 'border-sky-400 ring-2 ring-sky-400/40 scale-[1.02]'
                                : selected
                                ? 'border-sky-400/70 ring-1 ring-sky-400/35'
                                : 'border-white/10 hover:border-white/22'
                            }`}
                          >
                            {/* Selection Checkbox */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelect(item);
                              }}
                              aria-label={`Select ${item.name}`}
                              className={`absolute top-2 left-2 z-10 w-6 h-6 rounded-lg border flex items-center justify-center transition ${
                                selected
                                  ? 'bg-sky-400 border-green-200 text-zinc-950'
                                  : 'bg-black/65 border-white/25 text-transparent opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            </button>

                            {/* Quick Star Badge */}
                            {activeView !== 'trash' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleStar(item);
                                }}
                                aria-label={item.starred ? 'Unstar' : 'Star'}
                                className={`absolute top-2 right-2 z-10 p-1.5 rounded-lg border transition ${
                                  item.starred
                                    ? 'bg-black/75 border-amber-300/50 text-amber-300'
                                    : 'bg-black/65 border-white/20 text-zinc-300 opacity-0 group-hover:opacity-100 hover:text-amber-300'
                                }`}
                              >
                                <Star className={`w-3 h-3 ${item.starred ? 'fill-current' : ''}`} />
                              </button>
                            )}

                            {/* Thumbnail / Preview Area */}
                            <button
                              type="button"
                              onClick={(e) => {
                                if (e.ctrlKey || e.metaKey || e.shiftKey || selectedIds.size > 0) {
                                  toggleSelect(item);
                                  return;
                                }
                                if (activeView === 'trash') {
                                  setInspectTarget({ accountId: aid, item });
                                  return;
                                }
                                if (item.is_folder) handleOpenFolder(item);
                                else if (canPlay) setPlayTarget({ accountId: aid, item });
                                else setInspectTarget({ accountId: aid, item });
                              }}
                              className="relative aspect-video bg-[#0d0f11] flex items-center justify-center overflow-hidden w-full text-left"
                            >
                              {item.thumbnail_url ? (
                                <img
                                  src={item.thumbnail_url}
                                  alt={item.name}
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                                />
                              ) : (
                                renderFileIcon(item, 'w-9 h-9')
                              )}
                              {isDriveVideo(item) && activeView !== 'trash' && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 group-hover:opacity-100 transition">
                                  <span className="w-10 h-10 rounded-full bg-sky-400/90 text-zinc-950 flex items-center justify-center shadow-lg">
                                    <Play className="w-4 h-4 fill-current ml-0.5" />
                                  </span>
                                </span>
                              )}
                              {durStr && (
                                <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                                  {durStr}
                                </span>
                              )}
                              {isUnified && item.account_email && (
                                <span className="absolute bottom-1.5 left-1.5 max-w-[65%] truncate px-1.5 py-0.5 rounded bg-black/80 border border-white/15 text-[9px] font-mono text-sky-200">
                                  {item.account_email.split('@')[0]}
                                </span>
                              )}
                            </button>

                            {/* Card Footer */}
                            <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                              <div className="flex items-start justify-between gap-1.5 min-w-0">
                                <div className="min-w-0">
                                  <p title={item.name} className="text-xs font-semibold text-white truncate">
                                    {item.name}
                                  </p>
                                  <p className="text-[10px] font-mono text-zinc-400 truncate mt-0.5">
                                    {item.is_folder ? 'Folder' : formatBytes(item.size)} · {formatDriveDate(item.modified_time)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    setContextMenu({
                                      x: Math.min(rect.left - 160, window.innerWidth - 220),
                                      y: Math.min(rect.bottom + 6, window.innerHeight - 320),
                                      item,
                                    });
                                  }}
                                  aria-label="More actions"
                                  className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white shrink-0"
                                >
                                  <MoreVertical className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    /* List View */
                    <div className="rounded-2xl border border-white/10 bg-[#121416]/85 divide-y divide-white/[0.06] overflow-hidden">
                      {sortedItems.map((item) => {
                        const k = itemKey(item);
                        const selected = selectedIds.has(k);
                        const aid = getItemAccountId(item, accountId);
                        const canPlay = isDriveVideo(item) || isDriveImage(item) || isDriveAudio(item);
                        return (
                          <div
                            key={k}
                            draggable={activeView === 'my_drive' && !item.is_shared_drive}
                            onDragStart={() => setDraggedItem(item)}
                            onDragEnd={() => {
                              setDraggedItem(null);
                              setDropTargetId(null);
                            }}
                            onDragOver={(e) => {
                              if (draggedItem && item.is_folder && draggedItem.id !== item.id) {
                                e.preventDefault();
                                setDropTargetId(item.id);
                              }
                            }}
                            onDrop={(e) => {
                              if (draggedItem && item.is_folder && draggedItem.id !== item.id) {
                                e.preventDefault();
                                handleDropMoveIntoFolder(item.id, item.name);
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setContextMenu({
                                x: Math.min(e.clientX, window.innerWidth - 220),
                                y: Math.min(e.clientY, window.innerHeight - 320),
                                item,
                              });
                            }}
                            className={`px-3.5 py-2.5 flex items-center justify-between gap-3 transition ${
                              dropTargetId === item.id
                                ? 'bg-sky-400/15'
                                : selected
                                ? 'bg-sky-400/[0.08]'
                                : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => toggleSelect(item)}
                                aria-label={`Select ${item.name}`}
                                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                                  selected
                                    ? 'bg-sky-400 border-green-200 text-zinc-950'
                                    : 'border-white/20 text-transparent hover:border-sky-400/45'
                                }`}
                              >
                                <Check className="w-3 h-3 stroke-[3]" />
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (activeView === 'trash') {
                                    setInspectTarget({ accountId: aid, item });
                                  } else if (item.is_folder) {
                                    handleOpenFolder(item);
                                  } else if (canPlay) {
                                    setPlayTarget({ accountId: aid, item });
                                  } else {
                                    setInspectTarget({ accountId: aid, item });
                                  }
                                }}
                                className="flex items-center gap-3 min-w-0 flex-1 text-left"
                              >
                                <div className="w-10 h-8 rounded-lg bg-[#090a0b] border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                                  {item.thumbnail_url ? (
                                    <img src={item.thumbnail_url} alt={item.name} className="w-full h-full object-cover" />
                                  ) : (
                                    renderFileIcon(item, 'w-4 h-4')
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold text-white truncate">{item.name}</p>
                                  <p className="text-[10px] font-mono text-zinc-400 truncate">
                                    {item.is_folder ? 'Folder' : formatBytes(item.size)} · {formatDriveDate(item.modified_time)}
                                    {isUnified && item.account_email ? ` · ${item.account_email}` : ''}
                                  </p>
                                </div>
                              </button>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {activeView === 'trash' ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleRestore(item)}
                                    className="px-2.5 py-1 rounded-lg bg-sky-400/15 hover:bg-sky-400/25 text-[11px] font-semibold text-sky-200"
                                  >
                                    Restore
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(item, true)}
                                    className="p-1.5 rounded-lg hover:bg-rose-500/20 text-rose-300"
                                    title="Delete permanently"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleStar(item)}
                                    className={`p-1.5 rounded-lg transition ${
                                      item.starred ? 'text-amber-300' : 'text-zinc-500 hover:text-amber-300'
                                    }`}
                                    title={item.starred ? 'Unstar' : 'Star'}
                                  >
                                    <Star className={`w-3.5 h-3.5 ${item.starred ? 'fill-current' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setInspectTarget({ accountId: aid, item })}
                                    className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white"
                                    title="Details & Sharing"
                                  >
                                    <Info className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      setContextMenu({
                                        x: Math.min(rect.left - 160, window.innerWidth - 220),
                                        y: Math.min(rect.bottom + 6, window.innerHeight - 320),
                                        item,
                                      });
                                    }}
                                    className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white"
                                    title="More"
                                  >
                                    <MoreVertical className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Infinite Scroll Sentinel / Load More */}
                  {nextPageToken && (
                    <div ref={loadMoreRef} className="pt-2 flex justify-center">
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() => loadItems(nextPageToken)}
                        className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 disabled:opacity-50"
                      >
                        {loadingMore ? 'Loading more...' : 'Load More Files'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Multi-Select Floating Batch Action Bar */}
      {selectedItemsList.length > 0 && (
        <div className="dc-surface fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-white/22 shadow-2xl flex items-center gap-1.5 max-w-[calc(100vw-1.5rem)] overflow-x-auto no-scrollbar text-xs">
          <span className="font-bold text-sky-200 mr-1.5 shrink-0">{selectedItemsList.length} selected</span>
          {activeView === 'trash' ? (
            <>
              <button
                type="button"
                onClick={() => runBatchByAccount('restore', selectedItemsList)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-400/15 hover:bg-sky-400/25 text-sky-200 font-semibold shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore</span>
              </button>
              <button
                type="button"
                onClick={() => runBatchByAccount('delete', selectedItemsList, true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Forever</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => runBatchByAccount('star', selectedItemsList)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 shrink-0"
              >
                <Star className="w-3.5 h-3.5 text-amber-300" />
                <span>Star</span>
              </button>
              {!isUnified && (
                <button
                  type="button"
                  onClick={() => setMoveTargets({ accountId, items: selectedItemsList })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 shrink-0"
                >
                  <FolderInput className="w-3.5 h-3.5 text-sky-300" />
                  <span>Move</span>
                </button>
              )}
              {selectedItemsList.some((x) => !x.is_folder) && (
                <button
                  type="button"
                  onClick={() => runBatchByAccount('copy', selectedItemsList)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 shrink-0"
                >
                  <Copy className="w-3.5 h-3.5 text-sky-300" />
                  <span>Duplicate</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => runBatchByAccount('trash', selectedItemsList)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/25 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Trash</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="px-2 py-1.5 rounded-lg text-zinc-400 hover:text-white shrink-0"
          >
            Clear
          </button>
        </div>
      )}

      {/* Right-Click / Overflow Context Menu */}
      {contextMenu && (
        <div
          style={{
            left: Math.max(12, Math.min(contextMenu.x, window.innerWidth - 224)),
            top: Math.max(12, Math.min(contextMenu.y, Math.max(12, window.innerHeight - 360))),
          }}
          onClick={(e) => e.stopPropagation()}
          className="dc-glass-popover fixed z-[88] w-52 max-h-[calc(100dvh-24px)] overflow-y-auto rounded-2xl bg-[#121416]/98 backdrop-blur-2xl border border-white/15 shadow-2xl py-1.5 text-xs"
        >
          {(() => {
            const it = contextMenu.item;
            const aid = getItemAccountId(it, accountId);
            const canPlay = isDriveVideo(it) || isDriveImage(it) || isDriveAudio(it);
            return activeView === 'trash' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    handleRestore(it);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-sky-200 hover:bg-white/[0.06]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore from Trash</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    handleDelete(it, true);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-rose-300 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Permanently</span>
                </button>
              </>
            ) : (
              <>
                {canPlay && (
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setPlayTarget({ accountId: aid, item: it });
                    }}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-white font-semibold hover:bg-white/[0.06]"
                  >
                    <Play className="w-3.5 h-3.5 text-sky-300" />
                    <span>Stream / Preview</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    setInspectTarget({ accountId: aid, item: it });
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-zinc-200 hover:bg-white/[0.06]"
                >
                  <Info className="w-3.5 h-3.5 text-sky-300" />
                  <span>Details &amp; Sharing</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    handleToggleStar(it);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-zinc-200 hover:bg-white/[0.06]"
                >
                  <Star className={`w-3.5 h-3.5 ${it.starred ? 'text-amber-300 fill-current' : 'text-zinc-400'}`} />
                  <span>{it.starred ? 'Remove Star' : 'Add to Starred'}</span>
                </button>
                <div className="my-1 border-t border-white/10" />
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    setRenameItem(it);
                    setRenameText(it.name);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-zinc-200 hover:bg-white/[0.06]"
                >
                  <Pencil className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    setMoveTargets({ accountId: aid, items: [it] });
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-zinc-200 hover:bg-white/[0.06]"
                >
                  <FolderInput className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Move to Folder</span>
                </button>
                {!it.is_folder && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        handleDuplicate(it);
                      }}
                      className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-zinc-200 hover:bg-white/[0.06]"
                    >
                      <Copy className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Make a Copy</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        handleDownloadFile(it);
                      }}
                      className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-zinc-200 hover:bg-white/[0.06]"
                    >
                      <Download className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Download</span>
                    </button>
                    {isDriveVideo(it) && (
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          setSubtitleTarget({ accountId: aid, item: it });
                        }}
                        className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-sky-200 hover:bg-white/[0.06]"
                      >
                        <Captions className="w-3.5 h-3.5 text-sky-300" />
                        <span>Generate Subtitles (GPU)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        handleImportToServer(it, false);
                      }}
                      className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-sky-200 hover:bg-white/[0.06]"
                    >
                      <HardDriveDownload className="w-3.5 h-3.5" />
                      <span>Save to Server Library</span>
                    </button>
                    {canVault && isDriveVideo(it) && (
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          handleImportToServer(it, true);
                        }}
                        className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-violet-200 hover:bg-white/[0.06]"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Save to Private Vault</span>
                      </button>
                    )}
                  </>
                )}
                <div className="my-1 border-t border-white/10" />
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    handleDelete(it, false);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-rose-300 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Move to Trash</span>
                </button>
              </>
            );
          })()}
        </div>
      )}

      {/* New Folder Dialog */}
      {newFolderOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewFolderOpen(false);
          }}
        >
          <div className="dc-modal-panel w-full max-w-sm rounded-2xl bg-[#121416] border border-white/15 p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">New Folder in {activeFolder.name}</h3>
            <input
              autoFocus
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateFolder();
                if (e.key === 'Escape') setNewFolderOpen(false);
              }}
              placeholder="Folder name"
              className="w-full px-3.5 py-2 rounded-xl bg-[#090a0b] border border-white/15 text-sm text-white focus:outline-none focus:border-sky-400/55"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="px-3.5 py-1.5 rounded-xl bg-white/5 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateFolder}
                className="btn-cinema px-4 py-1.5 rounded-xl text-xs font-bold"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Dialog */}
      {renameItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRenameItem(null);
          }}
        >
          <div className="dc-modal-panel w-full max-w-sm rounded-2xl bg-[#121416] border border-white/15 p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">Rename Item</h3>
            <input
              autoFocus
              type="text"
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirmRename();
                if (e.key === 'Escape') setRenameItem(null);
              }}
              className="w-full px-3.5 py-2 rounded-xl bg-[#090a0b] border border-white/15 text-sm text-white focus:outline-none focus:border-sky-400/55"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameItem(null)}
                className="px-3.5 py-1.5 rounded-xl bg-white/5 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRename}
                className="btn-cinema px-4 py-1.5 rounded-xl text-xs font-bold"
              >
                Save Name
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move Modal (Single or Batch) */}
      <DriveMoveModal
        isOpen={Boolean(moveTargets)}
        accountId={moveTargets?.accountId || accountId}
        item={moveTargets?.items[0] || null}
        items={moveTargets?.items}
        currentFolderId={activeFolder.id}
        onClose={() => setMoveTargets(null)}
        onMoved={(targetName) => {
          onNotify(`Moved to ${targetName}`, 'success');
          setSelectedIds(new Set());
          loadItems();
        }}
        onNotify={onNotify}
      />

      {/* Inspector & Link Sharing Drawer */}
      <DriveInspectorDrawer
        accountId={inspectTarget?.accountId || accountId}
        item={inspectTarget?.item || null}
        canVault={canVault}
        onClose={() => setInspectTarget(null)}
        onPlay={(it) => {
          const aid = inspectTarget?.accountId || getItemAccountId(it, accountId);
          setInspectTarget(null);
          setPlayTarget({ accountId: aid, item: it });
        }}
        onDownload={handleDownloadFile}
        onImportToServer={handleImportToServer}
        onToggleStar={handleToggleStar}
        onNotify={onNotify}
      />

      {/* Cinema-Grade Direct Drive Media Player */}
      <DriveMediaPlayerModal
        accountId={playTarget?.accountId || accountId}
        item={playTarget?.item || null}
        canVault={canVault}
        onImportToServer={handleImportToServer}
        onClose={() => setPlayTarget(null)}
      />

      {/* GPU Subtitle Generator Modal */}
      {subtitleTarget && (
        <GenerateSubtitlesModal
          isOpen
          sourceType="drive"
          sourceId={subtitleTarget.item.id}
          accountId={subtitleTarget.accountId}
          title={subtitleTarget.item.name}
          onClose={() => setSubtitleTarget(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
