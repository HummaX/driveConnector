import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Clapperboard,
  Cloud,
  Download,
  Film,
  Folder,
  LayoutGrid,
  List,
  Mail,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { PlaylistItem, VideoItem } from '../types';
import { formatBytes, formatDisplayTitle, formatDuration, isCloudVideo } from '../utils/format';
import { inferSeriesName, isPlayableVideo } from '../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';
import { MediaCard } from './MediaCard';

export type FilterType = 'all' | 'REMOTE_ONLY' | 'LOCAL_READY' | 'favorites';
export type SortType = 'newest' | 'oldest' | 'title' | 'title_desc' | 'largest' | 'smallest';
export type ViewMode = 'grid' | 'list' | 'folders';

interface MediaLibraryProps {
  videos: VideoItem[];
  allLoadedVideos: VideoItem[];
  loading: boolean;
  isAdmin: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: FilterType;
  onFilterChange: (f: FilterType) => void;
  sortBy: SortType;
  onSortChange: (s: SortType) => void;
  viewMode: ViewMode;
  onViewModeChange: (v: ViewMode) => void;
  currentFolder: string;
  onSelectFolder: (folder: string) => void;
  playlists: PlaylistItem[];
  activePlaylistId: string | null;
  onTogglePlaylist: (id: string) => void;
  onDeletePlaylist: (id: string) => void;
  onOpenNewPlaylist: () => void;
  bulkMode: boolean;
  onToggleBulkMode: () => void;
  selectedIds: Set<string>;
  onToggleSelectId: (videoId: string) => void;
  page: number;
  totalPages: number;
  onPageChange: (p: number) => void;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  onLoadMore?: () => void;
  onPlay: (video: VideoItem) => void;
  onInspect?: (video: VideoItem) => void;
  onToggleFlag: (videoId: string, field: 'is_favorite' | 'watch_later', val: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDelete: (videoId: string, title: string) => void;
  onResetFilters: () => void;
  onConnectDrive: () => void;
  onScanLocal: () => void;
  driveAccounts?: Array<{
    account_id: string;
    email: string;
    display_name: string;
    is_primary?: boolean;
  }>;
  primaryDriveEmail?: string;
  onSyncDrives?: () => Promise<void> | void;
}

const FILTER_PILLS: Array<{ value: FilterType; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'LOCAL_READY', label: 'Ready' },
  { value: 'favorites', label: 'Favorites' },
];

export const MediaLibrary: React.FC<MediaLibraryProps> = ({
  videos,
  allLoadedVideos,
  loading,
  isAdmin,
  searchQuery,
  onSearchChange,
  statusFilter,
  onFilterChange,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeChange,
  currentFolder,
  onSelectFolder,
  playlists,
  activePlaylistId,
  onTogglePlaylist,
  onDeletePlaylist,
  onOpenNewPlaylist,
  bulkMode,
  onToggleBulkMode,
  selectedIds,
  onToggleSelectId,
  page,
  totalPages,
  onPageChange,
  hasNextPage = false,
  isFetchingNextPage = false,
  onLoadMore,
  onPlay,
  onInspect,
  onToggleFlag,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDelete,
  onResetFilters,
  onConnectDrive,
  onScanLocal,
  driveAccounts = [],
  primaryDriveEmail = '',
  onSyncDrives,
}) => {
  const isFiltered = Boolean(searchQuery || statusFilter !== 'all' || activePlaylistId || currentFolder);
  const folderParts = currentFolder ? currentFolder.split('/').filter(Boolean) : [];

  const [activeSeriesKey, setActiveSeriesKey] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  // null = main library (with 1 Google Drive folder card), 'root' = email list, '<email>' = videos of that email
  const [driveView, setDriveView] = useState<'root' | string | null>(null);
  const [folderDriveEmail, setFolderDriveEmail] = useState<string | null>(null);
  const [syncingDrives, setSyncingDrives] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!currentFolder) setFolderDriveEmail(null);
  }, [currentFolder]);

  const cloudVideos = useMemo(() => videos.filter((v) => isCloudVideo(v)), [videos]);
  const localVideos = useMemo(() => videos.filter((v) => !isCloudVideo(v)), [videos]);

  const resolveDriveEmail = useCallback(
    (v: VideoItem): string => {
      const raw = (v.drive_account_email || '').trim().toLowerCase();
      if (raw) return raw;
      if (primaryDriveEmail) return primaryDriveEmail.trim().toLowerCase();
      return 'google-drive';
    },
    [primaryDriveEmail]
  );

  const emailGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; email: string; videos: VideoItem[]; totalBytes: number; poster?: string | null }
    >();
    const normalizeDisplayEmail = (key: string) => (key === 'google-drive' ? 'Primary Google Drive' : key);

    cloudVideos.forEach((v) => {
      const key = resolveDriveEmail(v);
      const existing = map.get(key);
      const sz = Number(v.file_size_bytes || 0);
      if (!existing) {
        map.set(key, {
          key,
          email: normalizeDisplayEmail(key),
          videos: [v],
          totalBytes: sz,
          poster: v.poster_url || null,
        });
      } else {
        existing.videos.push(v);
        existing.totalBytes += sz;
        if (!existing.poster && v.poster_url) existing.poster = v.poster_url;
      }
    });

    driveAccounts.forEach((acct) => {
      const em = (acct.email || '').trim().toLowerCase();
      if (!em || map.has(em)) return;
      map.set(em, {
        key: em,
        email: acct.email || em,
        videos: [],
        totalBytes: 0,
        poster: null,
      });
    });

    return Array.from(map.values()).sort((a, b) => a.email.localeCompare(b.email));
  }, [cloudVideos, driveAccounts, resolveDriveEmail]);

  const isDriveHierarchyActive =
    viewMode !== 'folders' &&
    !currentFolder &&
    !activePlaylistId &&
    statusFilter !== 'LOCAL_READY' &&
    statusFilter !== 'favorites';

  const effectiveDriveView: 'root' | string | null = useMemo(() => {
    if (!isDriveHierarchyActive) return null;
    if (searchQuery.trim()) {
      return driveView && driveView !== 'root' ? driveView : null;
    }
    if (statusFilter === 'REMOTE_ONLY') {
      return driveView && driveView !== 'root' ? driveView : 'root';
    }
    return driveView;
  }, [isDriveHierarchyActive, searchQuery, driveView, statusFilter]);

  const scopedVideosForEntries = useMemo(() => {
    if (folderDriveEmail && currentFolder) {
      return cloudVideos.filter((v) => resolveDriveEmail(v) === folderDriveEmail);
    }
    if (effectiveDriveView && effectiveDriveView !== 'root') {
      return cloudVideos.filter((v) => resolveDriveEmail(v) === effectiveDriveView);
    }
    if (effectiveDriveView === null && isDriveHierarchyActive && !searchQuery.trim() && statusFilter === 'all') {
      return localVideos;
    }
    return videos;
  }, [
    folderDriveEmail,
    currentFolder,
    effectiveDriveView,
    cloudVideos,
    resolveDriveEmail,
    isDriveHierarchyActive,
    searchQuery,
    statusFilter,
    localVideos,
    videos,
  ]);

  // Google Drive now lives in its own dedicated /drive workspace; never embed a Drive card in Home/Library.
  const showTopLevelDriveCard = false;

  const activeEmailGroup = useMemo(() => {
    if (!effectiveDriveView || effectiveDriveView === 'root') return null;
    return (
      emailGroups.find((g) => g.key === effectiveDriveView) || {
        key: effectiveDriveView,
        email: effectiveDriveView === 'google-drive' ? 'Primary Google Drive' : effectiveDriveView,
        videos: cloudVideos.filter((v) => resolveDriveEmail(v) === effectiveDriveView),
        totalBytes: 0,
        poster: null,
      }
    );
  }, [effectiveDriveView, emailGroups, cloudVideos, resolveDriveEmail]);

  const handleSyncClick = async () => {
    if (!onSyncDrives || syncingDrives) return;
    setSyncingDrives(true);
    try {
      await onSyncDrives();
    } finally {
      setSyncingDrives(false);
    }
  };

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !hasNextPage || !onLoadMore) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) {
          onLoadMore();
        }
      },
      { rootMargin: '280px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore]);

  // Group TV series episodes when browsing Grid view without active bulk/search
  const displayEntries = useMemo(() => {
    const seenIds = new Set<string>();
    const uniqueVideos = scopedVideosForEntries.filter((v) => {
      if (!v.video_id || seenIds.has(v.video_id)) return false;
      seenIds.add(v.video_id);
      return true;
    });

    const shouldGroup = viewMode === 'grid' && !bulkMode && !searchQuery.trim();
    if (!shouldGroup) {
      return uniqueVideos.map((v) => ({ kind: 'video' as const, video: v }));
    }

    const epRank = (v: VideoItem) =>
      (v.status === 'LOCAL_READY' || v.status === 'READY' ? 1000 : 0) +
      (v.poster_url ? 100 : 0) +
      (Number(v.last_position_seconds || 0) > 10 ? 10 : 0);

    const seriesBuckets = new Map<string, VideoItem[]>();
    uniqueVideos.forEach((v) => {
      const sName = inferSeriesName(v);
      if (sName) {
        const key = sName.toLowerCase();
        const arr = seriesBuckets.get(key) || [];
        if (v.season_number != null && v.episode_number != null) {
          const epIdx = arr.findIndex(
            (ex) =>
              ex.season_number != null &&
              ex.episode_number != null &&
              Number(ex.season_number) === Number(v.season_number) &&
              Number(ex.episode_number) === Number(v.episode_number)
          );
          if (epIdx >= 0) {
            const ex = arr[epIdx];
            if (
              epRank(v) > epRank(ex) ||
              (epRank(v) === epRank(ex) && Number(v.file_size_bytes || 0) > Number(ex.file_size_bytes || 0))
            ) {
              arr[epIdx] = v;
            }
            return;
          }
        }
        arr.push(v);
        seriesBuckets.set(key, arr);
      }
    });

    const emittedSeries = new Set<string>();
    const entries: Array<
      | { kind: 'video'; video: VideoItem }
      | { kind: 'series'; key: string; name: string; episodes: VideoItem[] }
    > = [];

    uniqueVideos.forEach((v) => {
      const sName = inferSeriesName(v);
      const key = sName.toLowerCase();
      const bucket = sName ? seriesBuckets.get(key) : undefined;
      if (bucket && (bucket.length >= 2 || v.season_number != null)) {
        if (!emittedSeries.has(key)) {
          emittedSeries.add(key);
          const sorted = [...bucket].sort(
            (a, b) =>
              Number(a.season_number || 1) - Number(b.season_number || 1) ||
              Number(a.episode_number || 0) - Number(b.episode_number || 0)
          );
          entries.push({ kind: 'series', key, name: sName, episodes: sorted });
        }
      } else {
        entries.push({ kind: 'video', video: v });
      }
    });
    return entries;
  }, [scopedVideosForEntries, viewMode, bulkMode, searchQuery]);

  const activeSeriesEntry = useMemo(() => {
    if (!activeSeriesKey) return null;
    const found = displayEntries.find(
      (e): e is { kind: 'series'; key: string; name: string; episodes: VideoItem[] } =>
        e.kind === 'series' && e.key === activeSeriesKey
    );
    return found || null;
  }, [activeSeriesKey, displayEntries]);

  const activeSeriesSeasons = useMemo(() => {
    if (!activeSeriesEntry) return [];
    return [...new Set(activeSeriesEntry.episodes.map((ep) => Number(ep.season_number || 1)))].sort(
      (a, b) => a - b
    );
  }, [activeSeriesEntry]);

  useEffect(() => {
    if (activeSeriesSeasons.length > 0 && !activeSeriesSeasons.includes(selectedSeason)) {
      setSelectedSeason(activeSeriesSeasons[0]);
    }
  }, [activeSeriesSeasons, selectedSeason]);

  useEffect(() => {
    if (!activeSeriesEntry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setActiveSeriesKey(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSeriesEntry]);

  // Build folder summary groups for folders view
  const folderGroups = React.useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        path: string;
        name: string;
        driveEmail: string | null;
        isRootOnly: boolean;
        count: number;
        poster?: string | null;
      }
    >();
    allLoadedVideos.forEach((v) => {
      const rawFp = (v.folder_path || '').trim();
      const cloud = isCloudVideo(v);
      const emailKey = cloud ? resolveDriveEmail(v) : null;
      const emailLabel = emailKey === 'google-drive' ? 'Primary' : emailKey;
      const fp = cloud
        ? rawFp
          ? `Google Drive / ${emailLabel} / ${rawFp}`
          : `Google Drive / ${emailLabel}`
        : !rawFp
        ? 'Root Library'
        : rawFp;
      const pathValue = !cloud && !rawFp ? '__ROOT__' : rawFp;
      const existing = map.get(fp);
      if (!existing) {
        map.set(fp, {
          key: fp,
          path: pathValue,
          name: fp,
          driveEmail: emailKey,
          isRootOnly: !cloud && !rawFp,
          count: 1,
          poster: v.poster_url,
        });
      } else {
        existing.count += 1;
        if (!existing.poster && v.poster_url) existing.poster = v.poster_url;
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allLoadedVideos, resolveDriveEmail]);

  return (
    <section className="space-y-5">
      {/* Studio Workspace Control Card */}
      <div className="dc-bento-card rounded-3xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center shrink-0">
            <Clapperboard className="w-4 h-4 text-amber-300" />
          </div>
          <div>
            <h1 className="font-display text-lg sm:text-xl font-extrabold text-white tracking-tight leading-none">
              Collection
            </h1>
            <p className="text-[11px] font-mono text-slate-400 mt-1">
              {videos.length} {videos.length === 1 ? 'item' : 'items'} available
            </p>
          </div>

          {currentFolder && (
            <div className="flex items-center gap-1 text-xs text-neutral-400 font-mono">
              <button
                type="button"
                onClick={() => {
                  setFolderDriveEmail(null);
                  onSelectFolder('');
                }}
                className="hover:text-white underline"
              >
                All
              </button>
              {currentFolder === '__ROOT__' ? (
                <>
                  <span>/</span>
                  <span className="text-white">Root Library</span>
                </>
              ) : (
                folderParts.map((part, idx) => {
                  const target = folderParts.slice(0, idx + 1).join('/');
                  return (
                    <React.Fragment key={target}>
                      <span>/</span>
                      <button type="button" onClick={() => onSelectFolder(target)} className="hover:text-white">
                        {part}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
          <button
            type="button"
            onClick={onOpenNewPlaylist}
            className="inline-flex items-center gap-1.5 h-9 sm:h-8 px-3 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Playlist</span>
          </button>

          <select
            aria-label="Sort media"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortType)}
            className="py-2 sm:py-1.5 px-3 sm:px-2.5 leading-normal rounded-xl bg-white/5 border border-white/10 text-xs text-neutral-200 focus:outline-none"
          >
            <option value="newest" className="bg-[#141210] text-white">Newest</option>
            <option value="oldest" className="bg-[#141210] text-white">Oldest</option>
            <option value="title" className="bg-[#141210] text-white">Name A–Z</option>
            <option value="title_desc" className="bg-[#141210] text-white">Name Z–A</option>
            <option value="largest" className="bg-[#141210] text-white">Largest</option>
            <option value="smallest" className="bg-[#141210] text-white">Smallest</option>
          </select>

          <button
            type="button"
            aria-pressed={bulkMode}
            onClick={onToggleBulkMode}
            className={`h-9 sm:h-8 px-3 rounded-xl text-xs font-medium border transition ${
              bulkMode
                ? 'btn-accent font-semibold'
                : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'
            }`}
          >
            Select
          </button>

          <div className="inline-flex items-center p-1 rounded-xl bg-white/5 border border-white/10">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              onClick={() => onViewModeChange('grid')}
              className={`p-1.5 rounded-lg transition ${
                viewMode === 'grid' ? 'bg-white/15 text-white' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              onClick={() => onViewModeChange('list')}
              className={`p-1.5 rounded-lg transition ${
                viewMode === 'list' ? 'bg-white/15 text-white' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <List className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Folder view"
              aria-pressed={viewMode === 'folders'}
              onClick={() => {
                setDriveView(null);
                onViewModeChange('folders');
              }}
              className={`p-1.5 rounded-lg transition ${
                viewMode === 'folders' ? 'bg-white/15 text-white' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Folder className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Unified Filter & Search Command Bar */}
      <div className="dc-surface p-1.5 rounded-2xl bg-[#141210]/80 backdrop-blur-xl border border-amber-400/15 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="grid grid-cols-4 sm:inline-flex items-center gap-1 w-full sm:w-auto">
          {FILTER_PILLS.map((pill) => {
            const active = statusFilter === pill.value;
            return (
              <button
                key={pill.value}
                type="button"
                onClick={() => {
                  if (pill.value === 'REMOTE_ONLY') setDriveView('root');
                  else setDriveView(null);
                  onFilterChange(pill.value);
                }}
                className={`whitespace-nowrap px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-xl text-xs text-center transition ${
                  active
                    ? 'btn-cinema font-semibold shadow-sm'
                    : 'font-medium text-slate-400 hover:text-white hover:bg-[#1c1916]/60'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-amber-400/75 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search your library..."
            className="w-full h-9 sm:h-8 pl-9 pr-8 rounded-xl bg-[#0e0c0a] border border-white/10/60 text-sm sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/60"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onSearchChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Row 3: Conditional Saved Playlists Strip */}
      {playlists.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {playlists.map((pl) => {
            const active = activePlaylistId === pl.playlist_id;
            return (
              <span
                key={pl.playlist_id}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs border transition ${
                  active
                    ? 'btn-accent font-semibold border-transparent'
                    : 'bg-white/5 border-white/10 text-neutral-300 hover:border-white/25'
                }`}
              >
                <button type="button" onClick={() => onTogglePlaylist(pl.playlist_id)}>
                  {pl.name} ({(pl.video_ids || []).length})
                </button>
                <button
                  type="button"
                  title="Delete playlist"
                  aria-label={`Delete playlist ${pl.name}`}
                  onClick={() => onDeletePlaylist(pl.playlist_id)}
                  className="opacity-70 hover:opacity-100"
                >
                  &times;
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Google Drive Folder Breadcrumb (when browsing Google Drive or an email account inside it) */}
      {effectiveDriveView !== null && (
        <div className="dc-surface px-3.5 py-2.5 rounded-2xl bg-white/[0.04] border border-white/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                if (effectiveDriveView !== 'root') {
                  setDriveView('root');
                } else {
                  setDriveView(null);
                  if (statusFilter === 'REMOTE_ONLY') onFilterChange('all');
                }
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-medium transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{effectiveDriveView !== 'root' ? 'Google Drive' : 'Library'}</span>
            </button>
            <ChevronRight className="w-3.5 h-3.5 text-neutral-500" />
            <button
              type="button"
              onClick={() => setDriveView('root')}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg transition ${
                effectiveDriveView === 'root' ? 'text-white font-semibold' : 'text-neutral-300 hover:text-white'
              }`}
            >
              <Cloud className="w-3.5 h-3.5 text-accent" />
              <span>Google Drive</span>
            </button>
            {activeEmailGroup && (
              <>
                <ChevronRight className="w-3.5 h-3.5 text-neutral-500" />
                <span className="inline-flex items-center gap-1.5 px-2 py-1 text-white font-semibold truncate max-w-[260px]">
                  <Mail className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span className="truncate">{activeEmailGroup.email}</span>
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onConnectDrive}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-neutral-200 transition"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Manage Drives</span>
            </button>
            {onSyncDrives && (
              <button
                type="button"
                disabled={syncingDrives}
                onClick={handleSyncClick}
                className="btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingDrives ? 'animate-spin' : ''}`} />
                <span>{syncingDrives ? 'Syncing...' : 'Sync Drives'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Skeleton Loader */}
      {loading && allLoadedVideos.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div key={idx} className="space-y-2">
              <div className="aspect-[2/3] rounded-2xl dc-skeleton" />
              <div className="h-3.5 w-3/4 rounded-md dc-skeleton" />
              <div className="h-2.5 w-1/2 rounded-md dc-skeleton" />
            </div>
          ))}
        </div>
      ) : viewMode === 'folders' && !currentFolder ? (
        folderGroups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-3">
            <Film className="w-8 h-8 mx-auto text-neutral-500" />
            <p className="text-sm font-semibold text-white">No folders yet</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {folderGroups.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  if (f.driveEmail) {
                    if (!f.path) {
                      setFolderDriveEmail(null);
                      setDriveView(f.driveEmail);
                      onSelectFolder('');
                    } else {
                      setFolderDriveEmail(f.driveEmail);
                      setDriveView(null);
                      onSelectFolder(f.path);
                    }
                  } else {
                    setFolderDriveEmail(null);
                    setDriveView(null);
                    onSelectFolder(f.path);
                  }
                  onViewModeChange('grid');
                }}
                className="cinema-card text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/25 overflow-hidden transition group"
              >
                <div className="aspect-video bg-neutral-900 relative flex items-center justify-center">
                  {f.poster ? (
                    <img
                      src={f.poster}
                      alt={f.name}
                      className="w-full h-full object-cover opacity-70 group-hover:opacity-90 transition"
                    />
                  ) : (
                    <Folder className="w-10 h-10 text-accent" />
                  )}
                  <span className="dc-poster-overlay-pill absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[11px] font-mono text-white">
                    {f.count} {f.count === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className="p-3 flex items-center gap-2">
                  <Folder className="w-4 h-4 text-accent shrink-0" />
                  <span className="text-sm font-semibold text-white truncate">{f.name}</span>
                </div>
              </button>
            ))}
          </div>
        )
      ) : effectiveDriveView === 'root' ? (
        emailGroups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-accent">
              <Cloud className="w-7 h-7" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h3 className="text-base font-semibold text-white">No Google Drive videos synced yet</h3>
              <p className="text-xs text-neutral-400">
                Connect your Google Drive accounts and sync them to browse videos grouped by email address.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onConnectDrive}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
              >
                Connect Google Drive
              </button>
              {onSyncDrives && (
                <button
                  type="button"
                  disabled={syncingDrives}
                  onClick={handleSyncClick}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
                >
                  Sync Now
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {emailGroups.map((grp) => (
              <button
                key={grp.key}
                type="button"
                onClick={() => setDriveView(grp.key)}
                className="cinema-card text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/25 overflow-hidden transition group"
              >
                <div className="aspect-video bg-neutral-900 relative flex items-center justify-center overflow-hidden">
                  {grp.poster ? (
                    <img
                      src={grp.poster}
                      alt={grp.email}
                      className="w-full h-full object-cover opacity-75 group-hover:opacity-95 transition"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-sky-300">
                      <Mail className="w-6 h-6" />
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 via-black/30 to-transparent pointer-events-none" />
                  <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/80 border border-white/20 text-[10px] font-semibold text-white">
                    <Cloud className="w-3 h-3 text-accent" />
                    <span>Drive Account</span>
                  </span>
                  <span className="dc-poster-overlay-pill absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/80 border border-white/15 text-[11px] font-mono text-white">
                    {grp.videos.length} {grp.videos.length === 1 ? 'video' : 'videos'}
                    {grp.totalBytes > 0 ? ` · ${formatBytes(grp.totalBytes)}` : ''}
                  </span>
                </div>
                <div className="p-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Mail className="w-4 h-4 text-sky-300 shrink-0" />
                    <span className="text-xs sm:text-sm font-semibold text-white truncate">{grp.email}</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-neutral-500 group-hover:text-white shrink-0 transition" />
                </div>
              </button>
            ))}
          </div>
        )
      ) : !showTopLevelDriveCard && scopedVideosForEntries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-accent">
            <Film className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-white">
              {activeEmailGroup
                ? `No videos found for ${activeEmailGroup.email}`
                : isFiltered
                ? searchQuery
                  ? `No results for "${searchQuery}"`
                  : 'No media matches the active filter'
                : 'No media in your library'}
            </h3>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {isFiltered && (
              <button
                type="button"
                onClick={() => {
                  setDriveView(null);
                  onResetFilters();
                }}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
              >
                Clear Filters
              </button>
            )}
            <button
              type="button"
              onClick={onConnectDrive}
              className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
            >
              Connect Google Drive
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={onScanLocal}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
              >
                Scan Server Folder
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          className={
            viewMode === 'list'
              ? 'flex flex-col gap-2.5'
              : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5'
          }
        >
          {showTopLevelDriveCard && (
            viewMode === 'list' ? (
              <button
                type="button"
                onClick={() => setDriveView('root')}
                className="dc-surface flex items-center justify-between gap-3 p-3 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/15 hover:border-white/30 text-left transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-accent shrink-0">
                    <Cloud className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white">Google Drive</h3>
                    <p className="text-xs text-neutral-400 truncate">
                      {cloudVideos.length} {cloudVideos.length === 1 ? 'video' : 'videos'} · {emailGroups.length}{' '}
                      {emailGroups.length === 1 ? 'email account' : 'email accounts'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>
            ) : (
              <article
                role="button"
                tabIndex={0}
                onClick={() => setDriveView('root')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setDriveView('root');
                  }
                }}
                className="cinema-card dc-card-enter group flex flex-col cursor-pointer select-none"
              >
                <div className="relative aspect-[2/3] w-full rounded-2xl bg-gradient-to-b from-neutral-800/80 to-neutral-950 overflow-hidden border border-white/15 group-hover:border-white/35 shadow-lg flex items-center justify-center">
                  {cloudVideos.find((v) => v.poster_url)?.poster_url ? (
                    <img
                      src={cloudVideos.find((v) => v.poster_url)?.poster_url || ''}
                      alt="Google Drive"
                      loading="lazy"
                      decoding="async"
                      className="card-poster w-full h-full object-cover opacity-55 group-hover:opacity-75 transition"
                    />
                  ) : null}
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-black/70 border border-white/20 backdrop-blur-md flex items-center justify-center text-accent shadow-lg">
                      <Cloud className="w-6 h-6" />
                    </div>
                  </div>
                  <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 via-black/25 to-transparent pointer-events-none" />
                  <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide backdrop-blur-md bg-black/80 text-white border-white/25">
                    <Folder className="w-3 h-3 text-amber-300" />
                    <span>FOLDER</span>
                  </span>
                  <span className="dc-poster-overlay-pill absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/80 text-[10px] font-mono text-white border border-white/20">
                    {emailGroups.length} {emailGroups.length === 1 ? 'Email' : 'Emails'} · {cloudVideos.length}
                  </span>
                </div>
                <div className="pt-2 px-0.5 space-y-0.5 min-w-0">
                  <h3 className="text-xs sm:text-sm font-semibold text-white truncate">Google Drive</h3>
                  <p className="text-[11px] text-neutral-400 truncate">
                    {cloudVideos.length} {cloudVideos.length === 1 ? 'video' : 'videos'} by email
                  </p>
                </div>
              </article>
            )
          )}
          {displayEntries.map((entry, idx) =>
            entry.kind === 'series' ? (
              <article
                key={`series-${entry.key}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  const seasons = [...new Set(entry.episodes.map((ep) => Number(ep.season_number || 1)))].sort(
                    (a, b) => a - b
                  );
                  setSelectedSeason(seasons[0] || 1);
                  setActiveSeriesKey(entry.key);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const seasons = [...new Set(entry.episodes.map((ep) => Number(ep.season_number || 1)))].sort(
                      (a, b) => a - b
                    );
                    setSelectedSeason(seasons[0] || 1);
                    setActiveSeriesKey(entry.key);
                  }
                }}
                className="cinema-card dc-card-enter group flex flex-col cursor-pointer select-none"
              >
                <div className="relative aspect-[2/3] w-full rounded-2xl bg-neutral-900 overflow-hidden border border-white/10 group-hover:border-white/30 shadow-lg flex items-center justify-center">
                  {entry.episodes.find((ep) => ep.poster_url)?.poster_url ? (
                    <img
                      src={entry.episodes.find((ep) => ep.poster_url)?.poster_url || ''}
                      alt={entry.name}
                      loading="lazy"
                      decoding="async"
                      className="card-poster w-full h-full object-cover"
                    />
                  ) : (
                    <Tv className="w-9 h-9 text-neutral-600" />
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none" />
                  <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide backdrop-blur-md bg-black/80 text-white border-white/25">
                    <Tv className="w-3 h-3" />
                    <span>SERIES</span>
                  </span>
                  {(() => {
                    const seriesNet =
                      entry.episodes.find((ep) => ep.network)?.network ||
                      inferNetworkFromTitle(entry.episodes[0]?.title || entry.name);
                    return seriesNet ? (
                      <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                        <PlatformBadge network={seriesNet} size="sm" />
                      </div>
                    ) : null;
                  })()}
                  <span className="dc-poster-overlay-pill absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/80 text-[10px] font-mono text-white border border-white/20">
                    {new Set(entry.episodes.map((ep) => Number(ep.season_number || 1))).size}S · {entry.episodes.length} Ep
                  </span>
                </div>
                <div className="pt-2 px-0.5 space-y-0.5 min-w-0">
                  <h3 className="text-xs sm:text-sm font-semibold text-white truncate">{entry.name}</h3>
                  <p className="text-[11px] text-neutral-400 truncate">
                    {[
                      entry.episodes[0]?.release_year ? String(entry.episodes[0].release_year) : '',
                      entry.episodes[0]?.imdb_rating ? `★ ${entry.episodes[0].imdb_rating}` : '',
                      entry.episodes.length === 1 ? '1 episode' : `${entry.episodes.length} episodes`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </article>
            ) : (
              <MediaCard
                key={entry.video.video_id}
                video={entry.video}
                index={idx}
                isAdmin={isAdmin}
                viewMode={viewMode === 'list' ? 'list' : 'grid'}
                bulkMode={bulkMode}
                selected={selectedIds.has(entry.video.video_id)}
                onToggleSelect={onToggleSelectId}
                onPlay={onPlay}
                onInspect={onInspect}
                onToggleFlag={onToggleFlag}
                onDownloadDevice={onDownloadDevice}
                onDownloadLocal={onDownloadLocal}
                onUploadToDrive={onUploadToDrive}
                onDelete={onDelete}
              />
            )
          )}
        </div>
      )}

      {/* Series Season/Episode Browser Modal */}
      {activeSeriesEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeSeriesEntry.name}
          className="!mt-0 fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-end sm:items-stretch sm:justify-end p-0 dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSeriesKey(null);
          }}
        >
          <div className="dc-modal-panel w-full sm:max-w-xl rounded-t-3xl sm:rounded-none sm:rounded-l-3xl bg-[#141210]/98 backdrop-blur-2xl border-t sm:border-t-0 sm:border-l border-amber-400/25 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-none sm:h-full flex flex-col">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-white truncate flex items-center gap-2">
                  <Tv className="w-4 h-4 text-accent shrink-0" />
                  <span className="truncate">{activeSeriesEntry.name}</span>
                </h2>
                <p className="text-[11px] font-mono text-neutral-400">
                  {activeSeriesSeasons.length} {activeSeriesSeasons.length === 1 ? 'Season' : 'Seasons'} •{' '}
                  {activeSeriesEntry.episodes.length}{' '}
                  {activeSeriesEntry.episodes.length === 1 ? 'Episode' : 'Episodes'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close series modal"
                onClick={() => setActiveSeriesKey(null)}
                className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeSeriesSeasons.length > 0 && (
              <div className="px-4 sm:px-5 pt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {activeSeriesSeasons.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSelectedSeason(s)}
                    className={`px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition ${
                      selectedSeason === s
                        ? 'btn-accent font-semibold'
                        : 'bg-white/5 text-neutral-300 hover:bg-white/10 border border-white/10'
                    }`}
                  >
                    Season {s}
                  </button>
                ))}
              </div>
            )}

            <div className="p-4 sm:p-5 space-y-2 overflow-y-auto">
              {activeSeriesEntry.episodes
                .filter((ep) => Number(ep.season_number || 1) === selectedSeason)
                .map((ep) => {
                  const epCode =
                    ep.episode_number != null
                      ? `E${String(ep.episode_number).padStart(2, '0')}`
                      : 'EP';
                  const playable = isPlayableVideo(ep);
                  const isFailed = ep.status === 'FAILED';
                  const isPending = ep.status === 'DOWNLOADING' || ep.status === 'PROCESSING';
                  const statusLabel =
                    ep.status === 'REMOTE_ONLY'
                      ? 'CLOUD'
                      : playable
                      ? 'LOCAL'
                      : ep.status || 'UNAVAILABLE';
                  return (
                    <div
                      key={ep.video_id}
                      className={`p-3 rounded-xl bg-white/[0.04] border flex items-center justify-between gap-3 ${
                        isFailed ? 'border-rose-500/25 opacity-85' : 'border-white/10'
                      }`}
                    >
                      <div
                        onClick={() => {
                          if (!playable) return;
                          setActiveSeriesKey(null);
                          onPlay(ep);
                        }}
                        className={`min-w-0 flex-1 ${playable ? 'cursor-pointer' : ''}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-2 py-0.5 rounded bg-white/10 border border-white/15 text-[10px] font-mono font-bold text-white shrink-0">
                            {epCode}
                          </span>
                          <p className="text-xs sm:text-sm font-medium text-white truncate">
                            {formatDisplayTitle(ep.title)}
                          </p>
                          {isFailed && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-400/35 text-[10px] font-mono font-bold uppercase shrink-0">
                              FAILED
                            </span>
                          )}
                          {isPending && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/35 text-[10px] font-mono font-bold uppercase shrink-0">
                              {ep.status === 'PROCESSING' ? 'PROCESSING' : 'DOWNLOADING'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-neutral-400 mt-1">
                          {[
                            statusLabel,
                            ep.file_size_bytes ? formatBytes(ep.file_size_bytes) : '',
                            formatDuration(ep.duration_seconds),
                          ]
                            .filter(Boolean)
                            .join(' • ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {playable ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveSeriesKey(null);
                                onPlay(ep);
                              }}
                              className="btn-accent inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>Play</span>
                            </button>
                            <button
                              type="button"
                              title="Download to device"
                              aria-label="Download episode to device"
                              onClick={() => onDownloadDevice(ep)}
                              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            title="Delete failed episode"
                            aria-label="Delete failed episode"
                            onClick={() => onDelete(ep.video_id, formatDisplayTitle(ep.title))}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-400/30 text-xs font-semibold transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Infinite Scroll Sentinel + Fallback */}
      {hasNextPage && (
        <div ref={loadMoreRef} className="pt-4 flex justify-center">
          <button
            type="button"
            disabled={isFetchingNextPage}
            onClick={onLoadMore}
            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-neutral-200 transition disabled:opacity-50"
          >
            {isFetchingNextPage ? 'Loading more...' : 'Load More Videos'}
          </button>
        </div>
      )}

      {/* Pagination (when single-page mode used) */}
      {!onLoadMore && totalPages > 1 && (
        <div className="pt-4 flex items-center justify-between border-t border-white/10 text-xs text-neutral-400">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-200 disabled:opacity-40 disabled:pointer-events-none transition"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-200 disabled:opacity-40 disabled:pointer-events-none transition"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
