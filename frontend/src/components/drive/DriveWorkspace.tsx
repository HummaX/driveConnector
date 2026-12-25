import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronRight,
  Cloud,
  Download,
  File,
  FileAudio,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  HardDriveDownload,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatBytes, formatDuration } from '../../utils/format';
import {
  DRIVE_SORT_OPTIONS,
  DriveAccountSummary,
  DriveBreadcrumb,
  DriveBrowserItem,
  DriveSortOption,
  formatDriveDate,
  isDriveAudio,
  isDriveImage,
  isDriveVideo,
  sortDriveItems,
} from './driveTypes';
import { DriveMoveModal } from './DriveMoveModal';
import { DriveMediaPlayerModal } from './DriveMediaPlayerModal';

interface DriveWorkspaceProps {
  onBackToHome: () => void;
  onOpenDriveSettings: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
  }) => Promise<boolean>;
}

export const DriveWorkspace: React.FC<DriveWorkspaceProps> = ({
  onBackToHome,
  onOpenDriveSettings,
  onNotify,
  onRequestConfirm,
}) => {
  const [accounts, setAccounts] = useState<DriveAccountSummary[]>([]);
  const [accountId, setAccountId] = useState<string>('');
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [crumbs, setCrumbs] = useState<DriveBreadcrumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [items, setItems] = useState<DriveBrowserItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortBy, setSortBy] = useState<DriveSortOption>('name_asc');
  const [typeFilter, setTypeFilter] = useState<'all' | 'folders' | 'videos' | 'images'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [uploading, setUploading] = useState(false);

  // Action dialogs
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameItem, setRenameItem] = useState<DriveBrowserItem | null>(null);
  const [renameText, setRenameText] = useState('');
  const [moveItem, setMoveItem] = useState<DriveBrowserItem | null>(null);
  const [playItem, setPlayItem] = useState<DriveBrowserItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeFolder = crumbs[crumbs.length - 1] || { id: 'root', name: 'My Drive' };

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 260);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    try {
      const list = await api.listDriveAccounts();
      setAccounts(list);
      if (list.length > 0) {
        setAccountId((prev) => (prev && list.some((a) => a.account_id === prev) ? prev : list[0].account_id));
      } else {
        setAccountId('');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Drive accounts', 'error');
    } finally {
      setLoadingAccounts(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const loadFolder = useCallback(
    async (acctId: string, folderId: string, q: string) => {
      if (!acctId) return;
      setLoadingItems(true);
      try {
        const res = await api.browseDriveAccount(acctId, folderId, q, '', true);
        setItems(res.items || []);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to load Google Drive folder', 'error');
      } finally {
        setLoadingItems(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!accountId) return;
    loadFolder(accountId, activeFolder.id, debouncedSearch);
  }, [accountId, activeFolder.id, debouncedSearch, loadFolder]);

  const sortedItems = useMemo(() => {
    const filtered =
      typeFilter === 'all'
        ? items
        : typeFilter === 'folders'
        ? items.filter((i) => i.is_folder)
        : typeFilter === 'videos'
        ? items.filter((i) => isDriveVideo(i))
        : items.filter((i) => isDriveImage(i));
    return sortDriveItems(filtered, sortBy);
  }, [items, sortBy, typeFilter]);

  const handleOpenFolder = (folder: DriveBrowserItem) => {
    setSearch('');
    setDebouncedSearch('');
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleJumpCrumb = (idx: number) => {
    setSearch('');
    setDebouncedSearch('');
    setCrumbs((prev) => prev.slice(0, idx + 1));
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || !accountId) return;
    try {
      await api.createDriveAccountFolder(accountId, clean, activeFolder.id);
      setNewFolderName('');
      setNewFolderOpen(false);
      onNotify(`Created folder "${clean}"`, 'success');
      loadFolder(accountId, activeFolder.id, debouncedSearch);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create folder', 'error');
    }
  };

  const handleConfirmRename = async () => {
    const clean = renameText.trim();
    if (!clean || !renameItem || !accountId) return;
    try {
      await api.renameDriveFile(accountId, renameItem.id, clean);
      setRenameItem(null);
      onNotify(`Renamed to "${clean}"`, 'success');
      loadFolder(accountId, activeFolder.id, debouncedSearch);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rename failed', 'error');
    }
  };

  const handleDelete = async (item: DriveBrowserItem) => {
    if (!accountId) return;
    const ok = await onRequestConfirm({
      title: `Move "${item.name}" to Trash?`,
      message: item.is_folder
        ? 'This folder and its contents will be moved to your Google Drive Trash.'
        : 'This file will be moved to your Google Drive Trash.',
      confirmLabel: 'Move to Trash',
    });
    if (!ok) return;
    try {
      await api.deleteDriveFile(accountId, item.id, false);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      onNotify(`Moved "${item.name}" to Trash`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleDownloadFile = async (item: DriveBrowserItem) => {
    if (!accountId) return;
    try {
      const urls = await api.getDriveFileSignedUrls(accountId, item.id);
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

  const handleImportToServer = async (item: DriveBrowserItem) => {
    if (!accountId) return;
    try {
      await api.importDriveFileToServer(accountId, item.id);
      onNotify(`Saving "${item.name}" to your Lumio Server Library`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Server import failed', 'error');
    }
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !accountId) return;
    setUploading(true);
    let okCount = 0;
    try {
      for (const f of Array.from(fileList)) {
        await api.uploadFileToDriveFolder(accountId, f, activeFolder.id);
        okCount += 1;
      }
      onNotify(`Uploaded ${okCount} ${okCount === 1 ? 'file' : 'files'} to ${activeFolder.name}`, 'success');
      loadFolder(accountId, activeFolder.id, debouncedSearch);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Drive upload failed', 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const renderFileIcon = (item: DriveBrowserItem, sizeClass = 'w-8 h-8') => {
    if (item.is_folder) return <Folder className={`${sizeClass} text-amber-300 fill-amber-300/20`} />;
    if (isDriveVideo(item)) return <Film className={`${sizeClass} text-amber-300`} />;
    if (isDriveImage(item)) return <ImageIcon className={`${sizeClass} text-emerald-300`} />;
    if (isDriveAudio(item)) return <FileAudio className={`${sizeClass} text-violet-300`} />;
    return <File className={`${sizeClass} text-slate-400`} />;
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Drive Atelier Header */}
      <header className="sticky top-0 z-30 dc-topbar">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToHome}
              className="p-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 transition shrink-0"
              aria-label="Return to Lumio Showcase"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
                Drive Atelier
              </h1>
              <p className="text-[11px] font-mono text-stone-400 truncate">
                {sortedItems.length} {sortedItems.length === 1 ? 'item' : 'items'} · {activeFolder.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {accounts.length > 1 && (
              <select
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
                  setCrumbs([{ id: 'root', name: 'My Drive' }]);
                }}
                aria-label="Switch Google Drive account"
                className="max-w-[160px] sm:max-w-[220px] px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-stone-100 focus:outline-none focus:border-amber-400/50"
              >
                {accounts.map((a) => (
                  <option key={a.account_id} value={a.account_id} className="bg-[#141210] text-white">
                    {a.email || a.display_name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={onOpenDriveSettings}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-stone-200 transition"
            >
              <Settings2 className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">Accounts &amp; Transfer</span>
            </button>
            <button
              type="button"
              onClick={() => accountId && loadFolder(accountId, activeFolder.id, debouncedSearch)}
              className="p-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 transition"
              aria-label="Refresh Drive folder"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingItems ? 'animate-spin text-amber-300' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-5">
        {loadingAccounts ? (
          <div className="py-20 flex items-center justify-center gap-2 text-sm text-stone-400">
            <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
            <span>Connecting to Google Drive...</span>
          </div>
        ) : accounts.length === 0 ? (
          <div className="dc-bento-card max-w-lg mx-auto my-12 rounded-3xl p-8 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center">
              <Cloud className="w-7 h-7 text-amber-300" />
            </div>
            <h2 className="font-display text-2xl font-bold text-white">Link Your Google Drive</h2>
            <p className="text-xs text-stone-400 leading-relaxed">
              Sign in with Google to browse folders, stream Drive videos directly, rename, create folders, move files, and transfer across accounts in one dedicated workspace.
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
            {/* Left Drive Atelier Rail (Desktop) */}
            <aside className="hidden lg:flex lg:col-span-3 dc-bento-card rounded-3xl p-4 flex-col gap-4 sticky top-20">
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-cinema w-full h-10 px-4 rounded-2xl inline-flex items-center justify-center gap-2 text-xs font-bold disabled:opacity-50"
                >
                  {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  <span>{uploading ? 'Uploading...' : 'Upload to Folder'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewFolderName('');
                    setNewFolderOpen(true);
                  }}
                  className="w-full h-10 px-4 rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 inline-flex items-center justify-center gap-2 text-xs font-semibold text-stone-100 transition"
                >
                  <FolderPlus className="w-4 h-4 text-amber-300" />
                  <span>New Folder</span>
                </button>
              </div>

              <div className="pt-2 border-t border-white/[0.08] space-y-1">
                <p className="px-2 pb-1 text-[10px] font-mono uppercase tracking-[0.18em] text-stone-500">
                  Filter View
                </p>
                {(
                  [
                    { id: 'all', label: 'All Files & Folders' },
                    { id: 'folders', label: 'Folders Only' },
                    { id: 'videos', label: 'Videos' },
                    { id: 'images', label: 'Photos & Images' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTypeFilter(f.id)}
                    className={`w-full px-3 py-2 rounded-xl text-left text-xs font-semibold transition ${
                      typeFilter === f.id
                        ? 'bg-amber-400/15 border border-amber-400/35 text-amber-200'
                        : 'text-stone-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                <p className="px-2 pb-1 text-[10px] font-mono uppercase tracking-[0.18em] text-stone-500">
                  Linked Drives
                </p>
                {accounts.map((a) => (
                  <button
                    key={a.account_id}
                    type="button"
                    onClick={() => {
                      setAccountId(a.account_id);
                      setCrumbs([{ id: 'root', name: 'My Drive' }]);
                    }}
                    className={`w-full px-3 py-2 rounded-xl text-left text-xs truncate border transition ${
                      a.account_id === accountId
                        ? 'bg-white/[0.08] border-amber-400/35 text-white font-semibold'
                        : 'border-transparent text-stone-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    {a.email || a.display_name}
                  </button>
                ))}
              </div>
            </aside>

            {/* Right Main Drive File Canvas */}
            <div className="lg:col-span-9 space-y-4">
            {/* Breadcrumb + Mobile Action Row */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar text-xs">
                {crumbs.map((c, idx) => (
                  <React.Fragment key={c.id}>
                    {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-stone-500 shrink-0" />}
                    <button
                      type="button"
                      onClick={() => handleJumpCrumb(idx)}
                      className={`px-2.5 py-1.5 rounded-full whitespace-nowrap transition ${
                        idx === crumbs.length - 1
                          ? 'bg-amber-400/15 border border-amber-400/35 text-amber-200 font-bold'
                          : 'text-stone-400 hover:text-white hover:bg-white/5'
                      }`}
                    >
                      {c.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              <div className="flex lg:hidden flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewFolderName('');
                    setNewFolderOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/30 text-xs font-semibold text-amber-200 transition"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>New Folder</span>
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-cinema inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold disabled:opacity-50"
                >
                  {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{uploading ? 'Uploading...' : 'Upload'}</span>
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => handleUploadFiles(e.target.files)}
              />
            </div>

            {/* Search + Sort + Grid/List Row */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search inside Google Drive..."
                  className="dc-surface w-full pl-10 pr-9 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400/50"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300">
                  <ArrowUpDown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as DriveSortOption)}
                    aria-label="Sort Drive files"
                    className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                  >
                    {DRIVE_SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} className="bg-[#141210] text-white">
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
                    className={`p-1.5 rounded-lg transition ${viewMode === 'grid' ? 'bg-amber-400/20 text-amber-200' : 'text-slate-400 hover:text-white'}`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="List view"
                    className={`p-1.5 rounded-lg transition ${viewMode === 'list' ? 'bg-amber-400/20 text-amber-200' : 'text-slate-400 hover:text-white'}`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Content Grid / List */}
            {loadingItems && sortedItems.length === 0 ? (
              <div className="py-20 flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                <span>Loading folder contents...</span>
              </div>
            ) : sortedItems.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-12 text-center space-y-2">
                <p className="text-sm font-semibold text-white">
                  {debouncedSearch ? `No files match "${debouncedSearch}"` : 'This folder is empty'}
                </p>
                <p className="text-xs text-slate-400">
                  Create a new folder or upload files right into Google Drive.
                </p>
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {sortedItems.map((item) => {
                  const canPlay = isDriveVideo(item) || isDriveImage(item) || isDriveAudio(item);
                  const durStr = item.duration_ms ? formatDuration(item.duration_ms / 1000) : '';
                  return (
                    <div
                      key={item.id}
                      className="group rounded-2xl bg-[#141210]/85 hover:bg-[#1c1916] border border-white/10/45 hover:border-amber-400/35 overflow-hidden flex flex-col transition"
                    >
                      <button
                        type="button"
                        onClick={() => (item.is_folder ? handleOpenFolder(item) : canPlay ? setPlayItem(item) : handleDownloadFile(item))}
                        className="relative aspect-video bg-[#141210]/90 flex items-center justify-center overflow-hidden w-full text-left"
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
                        {isDriveVideo(item) && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 group-hover:opacity-100 transition">
                            <span className="w-10 h-10 rounded-full bg-amber-400/90 text-slate-950 flex items-center justify-center shadow-lg">
                              <Play className="w-4 h-4 fill-current ml-0.5" />
                            </span>
                          </span>
                        )}
                        {durStr && (
                          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                            {durStr}
                          </span>
                        )}
                      </button>

                      <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                        <div className="min-w-0">
                          <p title={item.name} className="text-xs font-semibold text-white truncate">
                            {item.name}
                          </p>
                          <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                            {item.is_folder ? 'Folder' : formatBytes(item.size)} · {formatDriveDate(item.modified_time)}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-white/[0.06]">
                          <div className="flex items-center gap-1">
                            {canPlay && (
                              <button
                                type="button"
                                onClick={() => setPlayItem(item)}
                                title="Play"
                                className="p-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/30 text-amber-200 transition"
                              >
                                <Play className="w-3 h-3 fill-current" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setRenameItem(item);
                                setRenameText(item.name);
                              }}
                              title="Rename"
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white transition"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setMoveItem(item)}
                              title="Move to folder"
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white transition"
                            >
                              <FolderInput className="w-3 h-3" />
                            </button>
                            {!item.is_folder && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadFile(item)}
                                  title="Download"
                                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white transition"
                                >
                                  <Download className="w-3 h-3" />
                                </button>
                                {isDriveVideo(item) && (
                                  <button
                                    type="button"
                                    onClick={() => handleImportToServer(item)}
                                    title="Save to Server Library"
                                    className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-emerald-300 transition"
                                  >
                                    <HardDriveDownload className="w-3 h-3" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            title="Move to Trash"
                            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-300 transition"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-1.5">
                {sortedItems.map((item) => {
                  const canPlay = isDriveVideo(item) || isDriveImage(item) || isDriveAudio(item);
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[#141210]/80 hover:bg-[#1c1916] border border-white/10/40 hover:border-amber-400/30 transition"
                    >
                      <button
                        type="button"
                        onClick={() => (item.is_folder ? handleOpenFolder(item) : canPlay ? setPlayItem(item) : handleDownloadFile(item))}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <div className="w-11 h-8 rounded-lg bg-[#141210] overflow-hidden flex items-center justify-center shrink-0 border border-white/10">
                          {item.thumbnail_url ? (
                            <img src={item.thumbnail_url} alt={item.name} loading="lazy" className="w-full h-full object-cover" />
                          ) : (
                            renderFileIcon(item, 'w-4 h-4')
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-semibold text-white truncate">{item.name}</p>
                          <p className="text-[11px] font-mono text-slate-400">
                            {item.is_folder ? 'Folder' : formatBytes(item.size)} · {formatDriveDate(item.modified_time)}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {canPlay && (
                          <button
                            type="button"
                            onClick={() => setPlayItem(item)}
                            title="Play"
                            className="p-2 rounded-lg bg-amber-400/15 hover:bg-amber-400/30 text-amber-200"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setRenameItem(item);
                            setRenameText(item.name);
                          }}
                          title="Rename"
                          className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMoveItem(item)}
                          title="Move"
                          className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                        </button>
                        {!item.is_folder && (
                          <button
                            type="button"
                            onClick={() => handleDownloadFile(item)}
                            title="Download"
                            className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(item)}
                          title="Delete"
                          className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            </div>
          </div>
        )}
      </main>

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
          <div className="dc-surface w-full max-w-sm rounded-2xl bg-[#141210] border border-amber-400/25 p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">New Folder in {activeFolder.name}</h3>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateFolder();
              }}
              placeholder="Folder name..."
              autoFocus
              className="w-full px-3.5 py-2 rounded-xl bg-[#141210] border border-white/15 text-sm text-white focus:outline-none focus:border-amber-400/60"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="px-3.5 py-2 rounded-xl bg-white/5 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateFolder}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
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
          <div className="dc-surface w-full max-w-sm rounded-2xl bg-[#141210] border border-amber-400/25 p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">Rename Item</h3>
            <input
              type="text"
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirmRename();
              }}
              autoFocus
              className="w-full px-3.5 py-2 rounded-xl bg-[#141210] border border-white/15 text-sm text-white focus:outline-none focus:border-amber-400/60"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameItem(null)}
                className="px-3.5 py-2 rounded-xl bg-white/5 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRename}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
              >
                Save Name
              </button>
            </div>
          </div>
        </div>
      )}

      <DriveMoveModal
        isOpen={Boolean(moveItem)}
        accountId={accountId}
        item={moveItem}
        currentFolderId={activeFolder.id}
        onClose={() => setMoveItem(null)}
        onMoved={(targetName) => {
          onNotify(`Moved "${moveItem?.name}" to ${targetName}`, 'success');
          loadFolder(accountId, activeFolder.id, debouncedSearch);
        }}
        onNotify={onNotify}
      />

      <DriveMediaPlayerModal
        accountId={accountId}
        item={playItem}
        onClose={() => setPlayItem(null)}
      />
    </div>
  );
};
