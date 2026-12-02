import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Clapperboard,
  Clock,
  Film,
  Flame,
  Heart,
  Play,
  SlidersHorizontal,
  Sparkles,
  Tv,
  UploadCloud,
  Zap,
} from 'lucide-react';
import { api } from './api/client';
import {
  CatalogItem,
  ContinueWatchingItem,
  PlaylistItem,
  ToastMessage,
  TransferItem,
  UserSession,
  VideoItem,
} from './types';
import { useTheme } from './hooks/useTheme';
import { useTransfersSSE } from './hooks/useTransfersSSE';
import { formatDisplayTitle } from './utils/format';
import { AuthGate } from './components/AuthGate';
import { BrandLogo } from './components/BrandLogo';
import { Navbar, NavTab } from './components/Navbar';
import { HeroSpotlight } from './components/HeroSpotlight';
import { ContinueWatching } from './components/ContinueWatching';
import { MediaCard } from './components/MediaCard';
import { MediaDetailModal } from './components/MediaDetailModal';
import { FilterType, MediaLibrary, SortType, ViewMode } from './components/MediaLibrary';
import { TransfersDrawer } from './components/TransfersDrawer';
import { CommandPalette, ConfirmModal, PlaylistModal, ToastContainer } from './components/Dialogs';
import { OnboardingWelcome } from './components/OnboardingWelcome';
import { SeriesDetailModal } from './components/SeriesDetailModal';
import { ActiveDevicesModal } from './components/ActiveDevicesModal';
import { MobileAppBanner } from './components/MobileAppBanner';
import { SeriesGroup, buildSmartShelves, findNextEpisode } from './utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from './components/PlatformBadge';

const VideoPlayerModal = lazy(() =>
  import('./components/VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal }))
);
const AdminConsole = lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole }))
);
const DriveModal = lazy(() =>
  import('./components/DriveModal').then((m) => ({ default: m.DriveModal }))
);
const SourcesModal = lazy(() =>
  import('./components/SourcesModal').then((m) => ({ default: m.SourcesModal }))
);
const DiscoverSection = lazy(() =>
  import('./components/DiscoverSection').then((m) => ({ default: m.DiscoverSection }))
);

function renderShelfIcon(shelfId: string): React.ReactNode {
  if (shelfId === 'continue') {
    return (
      <span className="w-6 h-6 rounded-lg bg-violet-500/15 border border-violet-400/25 flex items-center justify-center shrink-0">
        <Play className="w-3.5 h-3.5 text-violet-400 fill-current" />
      </span>
    );
  }
  if (shelfId === 'recent') {
    return (
      <span className="w-6 h-6 rounded-lg bg-sky-500/15 border border-sky-400/25 flex items-center justify-center shrink-0">
        <Clock className="w-3.5 h-3.5 text-sky-400" />
      </span>
    );
  }
  if (shelfId === 'shows' || shelfId === 'library') {
    return (
      <span className="w-6 h-6 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center shrink-0">
        <Tv className="w-3.5 h-3.5 text-indigo-400" />
      </span>
    );
  }
  if (shelfId === 'movies') {
    return (
      <span className="w-6 h-6 rounded-lg bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
        <Film className="w-3.5 h-3.5 text-amber-400" />
      </span>
    );
  }
  if (shelfId === 'instant') {
    return (
      <span className="w-6 h-6 rounded-lg bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center shrink-0">
        <Zap className="w-3.5 h-3.5 text-emerald-400" />
      </span>
    );
  }
  if (shelfId === 'favorites') {
    return (
      <span className="w-6 h-6 rounded-lg bg-rose-500/15 border border-rose-400/25 flex items-center justify-center shrink-0">
        <Heart className="w-3.5 h-3.5 text-rose-400" />
      </span>
    );
  }
  return (
    <span className="w-6 h-6 rounded-lg bg-fuchsia-500/15 border border-fuchsia-400/25 flex items-center justify-center shrink-0">
      <Sparkles className="w-3.5 h-3.5 text-fuchsia-400" />
    </span>
  );
}

export const App: React.FC = () => {
  const { theme, toggleTheme } = useTheme();

  // Auth & Boot State
  const [bootChecked, setBootChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(true);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);

  // Client-side SPA route (/ vs /admin)
  const [routePath, setRoutePath] = useState<string>(() => window.location.pathname || '/');
  const navigateTo = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoutePath(nextPath);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPop = () => setRoutePath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const queryClient = useQueryClient();

  // Library State & Filters
  const [page, setPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterType>('all');
  const [sortBy, setSortBy] = useState<SortType>('newest');
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem('dc_view_mode');
    return saved === 'list' || saved === 'folders' ? saved : 'grid';
  });
  const [currentFolder, setCurrentFolder] = useState('');

  // Navigation Tabs & Inspected Detail Sheet
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [inspectedVideo, setInspectedVideo] = useState<VideoItem | null>(null);
  const [inspectedSeries, setInspectedSeries] = useState<SeriesGroup | null>(null);
  const [devicesModalOpen, setDevicesModalOpen] = useState(false);
  const [onboarded, setOnboarded] = useState<boolean>(() => localStorage.getItem('dc_onboarded_v1') === '1');
  const prewarmedRef = useRef<string | null>(null);

  // Playlists, Continue Watching, Spotlight
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);
  const [catalogMovies, setCatalogMovies] = useState<CatalogItem[]>([]);
  const [externalCatalogTitle, setExternalCatalogTitle] = useState<CatalogItem | null>(null);

  const serverStatusParam = ['REMOTE_ONLY', 'LOCAL_READY', 'DOWNLOADING'].includes(statusFilter)
    ? statusFilter
    : undefined;
  const mediaQueryKey = ['media', user?.username || '', serverStatusParam || 'all', searchQuery] as const;

  type MediaPage = Awaited<ReturnType<typeof api.listMedia>>;

  const {
    data: mediaInfinite,
    isLoading: loadingLibrary,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery<MediaPage>({
    queryKey: mediaQueryKey,
    enabled: Boolean(user),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.listMedia({
        page: Number(pageParam || 1),
        limit: 24,
        status: serverStatusParam,
        search: searchQuery || undefined,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined,
  });

  const { data: playlists = [] } = useQuery<PlaylistItem[]>({
    queryKey: ['playlists', user?.username || ''],
    enabled: Boolean(user),
    queryFn: () => api.getPlaylists(),
  });

  const { data: homeCatalogData } = useQuery<{ items: CatalogItem[] }>({
    queryKey: ['catalog-home'],
    enabled: Boolean(user),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [mRes, sRes] = await Promise.all([
        api.getCatalog({ type: 'movie', limit: 8 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.getCatalog({ type: 'series', limit: 8 }).catch(() => ({ items: [] as CatalogItem[] })),
      ]);
      const mixed: CatalogItem[] = [];
      const seen = new Set<string>();
      const mList = mRes.items || [];
      const sList = sRes.items || [];
      const maxLen = Math.max(mList.length, sList.length);
      for (let i = 0; i < maxLen; i++) {
        for (const it of [mList[i], sList[i]]) {
          if (!it) continue;
          const k = `${it.type}:${it.id}`;
          if (seen.has(k)) continue;
          seen.add(k);
          mixed.push(it);
        }
      }
      return { items: mixed };
    },
  });

  const heroCatalogMovies = useMemo(
    () => (catalogMovies.length > 0 ? catalogMovies : homeCatalogData?.items || []),
    [catalogMovies, homeCatalogData]
  );

  const selectCatalogTitle = useCallback((item: CatalogItem) => {
    setExternalCatalogTitle(item);
    setActiveTab('discover');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const allVideos = useMemo(
    () => (mediaInfinite?.pages || []).flatMap((p) => p.items || []),
    [mediaInfinite]
  );
  const totalPages = mediaInfinite?.pages?.[0]?.total_pages || 1;

  const loadLibrary = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['media'] });
  }, [queryClient]);

  const loadPlaylists = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['playlists'] });
  }, [queryClient]);

  const flagMutation = useMutation({
    mutationFn: ({
      videoId,
      field,
      val,
    }: {
      videoId: string;
      field: 'is_favorite' | 'watch_later';
      val: boolean;
    }) => api.setMediaFlags(videoId, { [field]: val }),
    onMutate: async ({ videoId, field, val }) => {
      await queryClient.cancelQueries({ queryKey: mediaQueryKey });
      const prev = queryClient.getQueryData<InfiniteData<MediaPage>>(mediaQueryKey);
      if (prev) {
        queryClient.setQueryData<InfiniteData<MediaPage>>(mediaQueryKey, {
          ...prev,
          pages: prev.pages.map((pg) => ({
            ...pg,
            items: pg.items.map((v) => (v.video_id === videoId ? { ...v, [field]: val } : v)),
          })),
        });
      }
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(mediaQueryKey, ctx.prev);
      showToast(err instanceof Error ? err.message : 'Failed to update', 'error');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['media'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (videoId: string) => api.deleteMedia(videoId),
    onMutate: async (videoId) => {
      await queryClient.cancelQueries({ queryKey: mediaQueryKey });
      const prev = queryClient.getQueryData<InfiniteData<MediaPage>>(mediaQueryKey);
      if (prev) {
        queryClient.setQueryData<InfiniteData<MediaPage>>(mediaQueryKey, {
          ...prev,
          pages: prev.pages.map((pg) => ({
            ...pg,
            items: pg.items.filter((v) => v.video_id !== videoId),
          })),
        });
      }
      return { prev };
    },
    onError: (err, _vid, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(mediaQueryKey, ctx.prev);
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    },
    onSuccess: (_res, videoId) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(videoId);
        return next;
      });
      showToast('Video removed', 'success');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['media'] });
    },
  });

  // Bulk Select
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals & Drawers
  const [isDriveOpen, setIsDriveOpen] = useState(false);
  const [isSourcesOpen, setIsSourcesOpen] = useState(false);
  const [sourcesTab, setSourcesTab] = useState<'url' | 'upload'>('url');
  const [isTransfersOpen, setIsTransfersOpen] = useState(false);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [pendingPlaylistVideoIds, setPendingPlaylistVideoIds] = useState<string[]>([]);
  const [isCmdOpen, setIsCmdOpen] = useState(false);
  const [activePlayerVideo, setActivePlayerVideo] = useState<VideoItem | null>(null);
  const [activeResumeSeconds, setActiveResumeSeconds] = useState(0);

  // Global Drag & Drop
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const hiddenFileInputRef = useRef<HTMLInputElement>(null);

  // Local browser upload transfers
  const [localTransfers, setLocalTransfers] = useState<TransferItem[]>([]);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const showToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Custom Confirm Dialog Promise Bridge
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmLabel: string;
  }>({ isOpen: false, title: '', message: '', confirmLabel: 'Confirm' });
  const confirmResolverRef = useRef<((accepted: boolean) => void) | null>(null);

  const requestConfirm = useCallback(
    (opts: { title: string; message: string; confirmLabel?: string }): Promise<boolean> => {
      return new Promise((resolve) => {
        if (confirmResolverRef.current) confirmResolverRef.current(false);
        confirmResolverRef.current = resolve;
        setConfirmState({
          isOpen: true,
          title: opts.title,
          message: opts.message,
          confirmLabel: opts.confirmLabel || 'Confirm',
        });
      });
    },
    []
  );

  const resolveConfirm = (accepted: boolean) => {
    setConfirmState((prev) => ({ ...prev, isOpen: false }));
    if (confirmResolverRef.current) {
      const fn = confirmResolverRef.current;
      confirmResolverRef.current = null;
      fn(accepted);
    }
  };

  const initSession = useCallback(async () => {
    try {
      const res = await api.registerClientSession({
        language: navigator.language || '',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
        platform: navigator.platform || '',
        screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      });
      setContinueWatching(Array.isArray(res.continue_watching) ? res.continue_watching : []);
    } catch {
      // ignore
    }
  }, []);

  // SSE Live Transfers (enabled once signed in)
  const { transfers, activeCount, isLive, clearFinished, refresh: refreshTransfers } = useTransfersSSE({
    enabled: Boolean(user),
    onTransferReady: useCallback(
      (title: string) => {
        showToast(`Ready to play: "${title}"`, 'success');
        loadLibrary();
      },
      [showToast, loadLibrary]
    ),
  });

  // Auth Bootstrap
  useEffect(() => {
    let active = true;
    const boot = async () => {
      let required = true;
      let codeReq = false;
      try {
        const st = await api.getAuthStatus();
        codeReq = Boolean(st?.web_code_required);
        required = Boolean(st?.auth_required) || codeReq;
      } catch {
        required = true;
      }
      if (!active) return;
      setAuthRequired(required);

      try {
        const me = await api.getMe(codeReq);
        if (!active) return;
        setUser(me);
      } catch {
        if (!active) return;
        if (!required) {
          setUser({ username: 'admin', role: 'admin', display_name: 'Admin' });
        } else {
          setUser(null);
        }
      } finally {
        if (active) setBootChecked(true);
      }
    };
    boot();

    const onUnauth = () => {
      setUser((prev) => {
        if (prev) setAuthMessage('Your session expired. Please sign in again.');
        return null;
      });
    };
    window.addEventListener('dc-unauthorized', onUnauth);
    return () => {
      active = false;
      window.removeEventListener('dc-unauthorized', onUnauth);
    };
  }, []);

  // Initial session registration once signed in
  useEffect(() => {
    if (!user) return;
    initSession();
  }, [user, initSession]);

  // Global keyboard shortcuts (Ctrl+K, /)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCmdOpen((o) => !o);
        return;
      }
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        setIsCmdOpen(true);
      } else if (e.key === 'Escape') {
        setIsCmdOpen(false);
        setIsDriveOpen(false);
        setIsSourcesOpen(false);
        setIsPlaylistModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Direct Upload Handler (multi-file XHR + local transfer progress)
  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;
      setIsTransfersOpen(true);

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
          await api.uploadFile(file, currentFolder, ({ loaded, total, speedBps }) => {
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
          showToast(`Uploaded "${file.name}"`, 'success');
          loadLibrary();
          refreshTransfers();
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setLocalTransfers((prev) =>
            prev.map((t) =>
              t.video_id === localId
                ? { ...t, status: 'FAILED', stage: 'Upload failed', error: msg }
                : t
            )
          );
          showToast(msg, 'error');
        }
      }
    },
    [currentFolder, showToast, loadLibrary, refreshTransfers]
  );

  // Global Window Drag-and-Drop Overlay
  useEffect(() => {
    if (!user) return;
    const onEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current += 1;
        setDraggingFiles(true);
      }
    };
    const onLeave = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDraggingFiles(false);
      }
    };
    const onOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDraggingFiles(false);
        handleUploadFiles(e.dataTransfer.files);
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [user, handleUploadFiles]);

  // Client-Side Filtering + Sorting
  const filteredVideos = useMemo(() => {
    let list = [...allVideos];
    if (statusFilter === 'favorites') list = list.filter((v) => v.is_favorite);

    if (activePlaylistId) {
      const pl = playlists.find((p) => p.playlist_id === activePlaylistId);
      const idSet = new Set(pl?.video_ids || []);
      list = list.filter((v) => idSet.has(v.video_id));
    }

    if (currentFolder) {
      list = list.filter((v) => {
        const fp = (v.folder_path || '').trim();
        return fp === currentFolder || fp.startsWith(`${currentFolder}/`);
      });
    }

    if (sortBy === 'title') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    } else if (sortBy === 'largest') {
      list.sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0));
    }
    return list;
  }, [allVideos, statusFilter, activePlaylistId, playlists, currentFolder, sortBy]);

  const smartShelves = useMemo(() => buildSmartShelves(allVideos), [allVideos]);

  // Sub-second startup pre-warming on top Continue Watching video
  useEffect(() => {
    const topId = continueWatching[0]?.item_id;
    if (!user || !topId || prewarmedRef.current === topId) return;
    prewarmedRef.current = topId;
    api.prewarmVideo(topId).catch(() => {});
  }, [user, continueWatching]);

  // Reset filters so synced videos show immediately
  const resetFiltersForAllMedia = useCallback(() => {
    setStatusFilter('all');
    setSearchQuery('');
    setActivePlaylistId(null);
    setCurrentFolder('');
    setPage(1);
    if (viewMode === 'folders') {
      setViewMode('grid');
      localStorage.setItem('dc_view_mode', 'grid');
    }
  }, [viewMode]);

  // Actions
  const handlePlay = async (video: VideoItem, explicitResume = 0) => {
    try {
      const fresh = await api.getMedia(video.video_id);
      setActiveResumeSeconds(explicitResume || Number(fresh.last_position_seconds || 0));
      setActivePlayerVideo(fresh);
    } catch {
      setActiveResumeSeconds(explicitResume || Number(video.last_position_seconds || 0));
      setActivePlayerVideo(video);
    }
  };

  const handleToggleFlag = (videoId: string, field: 'is_favorite' | 'watch_later', val: boolean) => {
    flagMutation.mutate({ videoId, field, val });
  };

  const handleDownloadToDevice = async (video: VideoItem) => {
    let downloadUrl = api.getDeviceDownloadUrl(video.video_id);
    if (authRequired) {
      try {
        const signed = await api.getSignedMediaUrls(video.video_id);
        if (signed.download_url) downloadUrl = signed.download_url;
      } catch {
        // fallback to session download URL
      }
    }
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = '';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast(`Downloading "${formatDisplayTitle(video.title)}" to your device...`, 'info');
  };

  const handleDownloadLocal = async (videoId: string) => {
    try {
      await api.downloadToLocal(videoId);
      showToast('Local download queued', 'info');
      setIsTransfersOpen(true);
      refreshTransfers();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to queue download', 'error');
    }
  };

  const handleUploadToDrive = async (videoId: string, title: string) => {
    try {
      await api.uploadToDrive(videoId);
      showToast(`Uploading "${title}" to Google Drive`, 'info');
      setIsTransfersOpen(true);
      refreshTransfers();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to start upload', 'error');
    }
  };

  const handleDeleteVideo = async (videoId: string, title: string) => {
    const ok = await requestConfirm({
      title: 'Delete Video',
      message: `Remove "${title}" from your Cloud Cinema library?`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    deleteMutation.mutate(videoId);
  };

  const handleScanLocal = async () => {
    try {
      const res = await api.scanLocal();
      showToast(`Scan complete (${res.added_count || 0} new)`, 'success');
      loadLibrary();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Scan failed', 'error');
    }
  };

  const handleBulkAction = async (action: string) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (action === 'delete') {
      const ok = await requestConfirm({
        title: 'Delete Selected Videos',
        message: `Delete ${ids.length} selected videos from your library?`,
        confirmLabel: 'Delete All',
      });
      if (!ok) return;
    }
    try {
      await api.bulkAction(action, ids);
      showToast(`Updated ${ids.length} items`, 'success');
      setSelectedIds(new Set());
      if (action === 'download') {
        setIsTransfersOpen(true);
        refreshTransfers();
      }
      loadLibrary();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const handleSavePlaylist = async (name: string) => {
    const ids = pendingPlaylistVideoIds;
    const existing = playlists.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing && ids.length > 0) {
      await api.updatePlaylistItems(existing.playlist_id, ids, 'add');
      showToast(`Added ${ids.length} items to "${existing.name}"`, 'success');
    } else {
      await api.createPlaylist(name, ids);
      showToast(`Saved playlist "${name}"`, 'success');
    }
    setPendingPlaylistVideoIds([]);
    loadPlaylists();
  };

  const activeTransferSummary = useMemo(() => {
    const running = [...localTransfers, ...transfers].find((t) =>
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
      title: formatDisplayTitle(running.title || running.video_id || 'Transfer'),
      pct: Number(running.percentage || 0),
      speedText: speedMb,
    };
  }, [localTransfers, transfers]);

  const syncedInspectedVideo = useMemo(() => {
    if (!inspectedVideo) return null;
    return allVideos.find((v) => v.video_id === inspectedVideo.video_id) || inspectedVideo;
  }, [inspectedVideo, allVideos]);

  if (!bootChecked) {
    return <div className="min-h-screen bg-[#09090b]" />;
  }

  const isAdminRoute = routePath.startsWith('/admin');
  const isAdmin = Boolean(user && user.role === 'admin');
  const combinedTransferCount = activeCount + localTransfers.filter((t) => t.status === 'DOWNLOADING').length;

  if (isAdminRoute) {
    if (!isAdmin) {
      return (
        <>
          <AuthGate
            mode="admin"
            initialError={
              user && user.role !== 'admin'
                ? 'Administrator access required for /admin.'
                : authMessage
            }
            onSuccess={(u) => {
              setAuthMessage(null);
              setUser(u);
            }}
            onBackToHome={() => navigateTo('/')}
          />
          <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        </>
      );
    }

    return (
      <>
        <Suspense fallback={<div className="min-h-screen bg-[#09090b]" />}>
          <AdminConsole
            theme={theme}
            onToggleTheme={toggleTheme}
            onBackToCinema={() => navigateTo('/')}
            onNotify={showToast}
            onRequestConfirm={requestConfirm}
          />
        </Suspense>
        <ConfirmModal
          isOpen={confirmState.isOpen}
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={() => resolveConfirm(true)}
          onCancel={() => resolveConfirm(false)}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (authRequired && !user) {
    return (
      <>
        <AuthGate
          mode="code"
          initialError={authMessage}
          onSuccess={(u) => {
            setAuthMessage(null);
            setUser(u);
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col pb-24 sm:pb-16">
      <input
        ref={hiddenFileInputRef}
        type="file"
        multiple
        accept=".mp4,.mkv,.webm,.mov,.avi,.m4v,.ts,video/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) handleUploadFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {draggingFiles && (
        <div className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-md border-4 border-dashed border-white/60 flex flex-col items-center justify-center gap-3 pointer-events-none">
          <div className="w-16 h-16 rounded-2xl bg-white/10 border border-white/30 flex items-center justify-center text-white">
            <UploadCloud className="w-8 h-8" />
          </div>
          <p className="text-lg font-bold text-white">Drop video files to upload</p>
          <p className="text-xs text-neutral-300">MP4, MKV, WebM, MOV, AVI, TS — streamed straight to your library</p>
        </div>
      )}

      <Navbar
        user={user}
        authRequired={authRequired}
        theme={theme}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        activeTransfersCount={combinedTransferCount}
        isTransfersLive={isLive}
        activeTransferSummary={activeTransferSummary}
        onOpenSearch={() => setIsCmdOpen(true)}
        onToggleTheme={toggleTheme}
        onOpenDrive={() => setIsDriveOpen(true)}
        onOpenUpload={() => hiddenFileInputRef.current?.click()}
        onOpenUrl={() => {
          setSourcesTab('url');
          setIsSourcesOpen(true);
        }}
        onScanLocal={handleScanLocal}
        onOpenTransfers={() => setIsTransfersOpen(true)}
        onOpenDevices={() => setDevicesModalOpen(true)}
        onNavigateAdmin={() => navigateTo('/admin')}
        onLogout={async () => {
          await api.logout();
          setUser(null);
          setContinueWatching([]);
          queryClient.clear();
        }}
      />

      <MobileAppBanner />

      <main className="flex-1 w-full">
        {activeTab === 'home' && (
          <>
            <HeroSpotlight
              videos={allVideos}
              catalogMovies={heroCatalogMovies}
              onPlayVideo={(v, sec) => handlePlay(v, sec)}
              onInspectVideo={(v) => setInspectedVideo(v)}
              onSelectCatalog={selectCatalogTitle}
              onToggleFavorite={(id, val) => handleToggleFlag(id, 'is_favorite', val)}
              onConnectDrive={() => setIsDriveOpen(true)}
            />

            <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 space-y-8 sm:space-y-10">
              {(!onboarded || allVideos.length === 0) && (
                <OnboardingWelcome
                  onOpenDiscover={() => {
                    localStorage.setItem('dc_onboarded_v1', '1');
                    setOnboarded(true);
                    setActiveTab('discover');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onDismiss={() => {
                    localStorage.setItem('dc_onboarded_v1', '1');
                    setOnboarded(true);
                  }}
                />
              )}

              <ContinueWatching
                items={continueWatching}
                libraryVideos={allVideos}
                onResume={(item) => {
                  const match = allVideos.find((v) => v.video_id === item.item_id);
                  if (match) {
                    handlePlay(match, item.position_seconds);
                  } else {
                    handlePlay(
                      {
                        video_id: item.item_id,
                        title: item.title,
                        poster_url: item.poster_url,
                        status: item.status || 'LOCAL_READY',
                        source: item.source,
                        drive_file_id: item.drive_file_id,
                        duration_seconds: item.duration_seconds,
                        last_position_seconds: item.position_seconds,
                      },
                      item.position_seconds
                    );
                  }
                }}
                onRemove={async (itemId) => {
                  try {
                    const items = await api.removeContinueWatching(itemId);
                    setContinueWatching(items);
                  } catch {
                    // ignore
                  }
                }}
              />

              {/* Smart Home Shelves */}
              {loadingLibrary && allVideos.length === 0 ? (
                <section className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-white tracking-tight inline-flex items-center gap-2">
                      <Clapperboard className="w-4 h-4 text-accent" />
                      <span>Your Library</span>
                    </h2>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div key={idx} className="space-y-2">
                        <div className="aspect-[2/3] rounded-2xl dc-skeleton" />
                        <div className="h-3.5 w-3/4 rounded dc-skeleton" />
                        <div className="h-2.5 w-1/2 rounded dc-skeleton" />
                      </div>
                    ))}
                  </div>
                </section>
              ) : smartShelves.length === 0 ? (
                <section className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center space-y-3">
                  <p className="text-sm font-semibold text-white">Your library is ready for movies and shows</p>
                  <p className="text-xs text-neutral-400">
                    Connect Google Drive or drop video files anywhere to build your collection.
                  </p>
                </section>
              ) : (
                smartShelves.map((shelf, sIdx) => (
                  <section key={shelf.id} className="space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base sm:text-lg font-bold text-white tracking-tight inline-flex items-center gap-2.5">
                        {renderShelfIcon(shelf.id)}
                        <span>{shelf.title}</span>
                      </h2>
                      {sIdx === 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('library');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-300 hover:text-white transition"
                        >
                          <span>Browse All</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {shelf.kind === 'mixed' && shelf.entries ? (
                      <div className="flex gap-3.5 sm:gap-5 overflow-x-auto pb-2 snap-x">
                        {shelf.entries.map((entry) =>
                          entry.kind === 'series' ? (
                            <button
                              key={`${shelf.id}-s-${entry.series.key}`}
                              type="button"
                              onClick={() => setInspectedSeries(entry.series)}
                              className="shrink-0 w-36 sm:w-44 snap-start group text-left space-y-2 focus:outline-none"
                            >
                              <div className="relative aspect-[2/3] w-full rounded-2xl bg-neutral-900 overflow-hidden border border-white/10 group-hover:border-white/35 shadow-lg flex items-center justify-center">
                                {entry.series.posterUrl ? (
                                  <img
                                    src={entry.series.posterUrl}
                                    alt={entry.series.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                                  />
                                ) : (
                                  <Film className="w-8 h-8 text-neutral-600" />
                                )}
                                <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-sky-500/85 text-[10px] font-bold uppercase text-white border border-sky-300/40 backdrop-blur-md">
                                  Series · {entry.series.totalCount} {entry.series.totalCount === 1 ? 'Ep' : 'Eps'}
                                </span>
                                {(entry.series.network || inferNetworkFromTitle(entry.series.episodes[0]?.title || entry.series.name)) && (
                                  <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                                    <PlatformBadge
                                      network={entry.series.network || inferNetworkFromTitle(entry.series.episodes[0]?.title || entry.series.name)}
                                      size="sm"
                                    />
                                  </div>
                                )}
                              </div>
                              <div className="px-0.5 space-y-0.5 min-w-0">
                                <p className="text-xs sm:text-sm font-semibold text-white truncate">{entry.series.name}</p>
                                <p className="text-[11px] text-neutral-400 truncate">
                                  {entry.series.seasons.length} {entry.series.seasons.length === 1 ? 'Season' : 'Seasons'}
                                  {entry.series.watchedCount > 0 ? ` · ${entry.series.watchedCount}/${entry.series.totalCount} watched` : ''}
                                </p>
                              </div>
                            </button>
                          ) : (
                            <div key={`${shelf.id}-v-${entry.video.video_id}`} className="shrink-0 w-36 sm:w-44 snap-start">
                              <MediaCard
                                video={entry.video}
                                index={0}
                                isAdmin={isAdmin}
                                viewMode="grid"
                                bulkMode={false}
                                selected={false}
                                onToggleSelect={() => {}}
                                onPlay={(vid) => handlePlay(vid)}
                                onInspect={(vid) => setInspectedVideo(vid)}
                                onToggleFlag={handleToggleFlag}
                                onDownloadDevice={handleDownloadToDevice}
                                onDownloadLocal={handleDownloadLocal}
                                onUploadToDrive={handleUploadToDrive}
                                onDelete={handleDeleteVideo}
                              />
                            </div>
                          )
                        )}
                      </div>
                    ) : shelf.kind === 'series' && shelf.series ? (
                      <div className="flex gap-3.5 sm:gap-5 overflow-x-auto pb-2 snap-x">
                        {shelf.series.map((sg) => (
                          <button
                            key={sg.key}
                            type="button"
                            onClick={() => setInspectedSeries(sg)}
                            className="shrink-0 w-36 sm:w-44 snap-start group text-left space-y-2 focus:outline-none"
                          >
                            <div className="relative aspect-[2/3] w-full rounded-2xl bg-neutral-900 overflow-hidden border border-white/10 group-hover:border-white/35 shadow-lg flex items-center justify-center">
                              {sg.posterUrl ? (
                                <img
                                  src={sg.posterUrl}
                                  alt={sg.name}
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                                />
                              ) : (
                                <Film className="w-8 h-8 text-neutral-600" />
                              )}
                              <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/80 text-[10px] font-semibold text-white border border-white/15">
                                {sg.totalCount} {sg.totalCount === 1 ? 'Ep' : 'Eps'}
                              </span>
                              {(sg.network || inferNetworkFromTitle(sg.episodes[0]?.title || sg.name)) && (
                                <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                                  <PlatformBadge
                                    network={sg.network || inferNetworkFromTitle(sg.episodes[0]?.title || sg.name)}
                                    size="sm"
                                  />
                                </div>
                              )}
                            </div>
                            <div className="px-0.5 space-y-0.5 min-w-0">
                              <p className="text-xs sm:text-sm font-semibold text-white truncate">{sg.name}</p>
                              <p className="text-[11px] text-neutral-400 truncate">
                                {sg.seasons.length} {sg.seasons.length === 1 ? 'Season' : 'Seasons'}
                                {sg.watchedCount > 0 ? ` · ${sg.watchedCount}/${sg.totalCount} watched` : ''}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="flex gap-3.5 sm:gap-5 overflow-x-auto pb-2 snap-x">
                        {(shelf.videos || []).map((v, idx) => (
                          <div key={`${shelf.id}-${v.video_id}`} className="shrink-0 w-36 sm:w-44 snap-start">
                            <MediaCard
                              video={v}
                              index={idx}
                              isAdmin={isAdmin}
                              viewMode="grid"
                              bulkMode={false}
                              selected={false}
                              onToggleSelect={() => {}}
                              onPlay={(vid) => handlePlay(vid)}
                              onInspect={(vid) => setInspectedVideo(vid)}
                              onToggleFlag={handleToggleFlag}
                              onDownloadDevice={handleDownloadToDevice}
                              onDownloadLocal={handleDownloadLocal}
                              onUploadToDrive={handleUploadToDrive}
                              onDelete={handleDeleteVideo}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                ))
              )}

              {/* Trending Discover Shelf */}
              {heroCatalogMovies.length > 0 && (
                <section className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-white tracking-tight inline-flex items-center gap-2.5">
                      <span className="w-6 h-6 rounded-lg bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
                        <Flame className="w-3.5 h-3.5 text-amber-400" />
                      </span>
                      <span>Trending to Discover</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('discover');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-300 hover:text-white transition"
                    >
                      <span>Explore Catalog</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
                    {heroCatalogMovies.slice(0, 6).map((item, idx) => (
                      <button
                        key={`${item.type}-${item.id}`}
                        type="button"
                        onClick={() => selectCatalogTitle(item)}
                        style={{ animationDelay: `${Math.min(idx, 6) * 20}ms` }}
                        className="explore-card dc-card-enter group text-left flex flex-col select-none"
                      >
                        <div className="relative aspect-[2/3] w-full rounded-2xl bg-neutral-900 overflow-hidden border border-white/10 group-hover:border-white/35 shadow-lg">
                          {item.poster ? (
                            <img
                              src={item.poster}
                              alt={item.name}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-neutral-600">
                              <Film className="w-8 h-8" />
                            </div>
                          )}
                          <span
                            className={`dc-poster-overlay-pill absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border backdrop-blur-md ${
                              item.type === 'series'
                                ? 'bg-sky-500/85 text-white border-sky-300/40'
                                : 'bg-violet-500/85 text-white border-violet-300/40'
                            }`}
                          >
                            {item.type === 'series' ? 'Series' : 'Movie'}
                          </span>
                          {item.network && (
                            <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                              <PlatformBadge network={item.network} size="sm" />
                            </div>
                          )}
                        </div>
                        <div className="pt-2 px-0.5 space-y-0.5 w-full min-w-0">
                          <p className="text-xs sm:text-sm font-semibold text-white truncate">{item.name}</p>
                          <p className="text-[11px] text-neutral-400 truncate">
                            {[item.release_info, item.imdb_rating ? `★ ${item.imdb_rating}` : '']
                              .filter(Boolean)
                              .join(' · ') || item.type.toUpperCase()}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </>
        )}

        {activeTab === 'library' && (
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6">
            <MediaLibrary
              videos={filteredVideos}
              allLoadedVideos={allVideos}
              loading={loadingLibrary}
              isAdmin={isAdmin}
              searchQuery={searchQuery}
              onSearchChange={(q) => {
                setSearchQuery(q);
                setPage(1);
              }}
              statusFilter={statusFilter}
              onFilterChange={(f) => {
                setStatusFilter(f);
                setPage(1);
              }}
              sortBy={sortBy}
              onSortChange={setSortBy}
              viewMode={viewMode}
              onViewModeChange={(vm) => {
                setViewMode(vm);
                localStorage.setItem('dc_view_mode', vm);
                if (vm === 'folders') setCurrentFolder('');
              }}
              currentFolder={currentFolder}
              onSelectFolder={setCurrentFolder}
              playlists={playlists}
              activePlaylistId={activePlaylistId}
              onTogglePlaylist={(id) => setActivePlaylistId((prev) => (prev === id ? null : id))}
              onDeletePlaylist={async (id) => {
                try {
                  await api.deletePlaylist(id);
                  if (activePlaylistId === id) setActivePlaylistId(null);
                  loadPlaylists();
                } catch (err: unknown) {
                  showToast(err instanceof Error ? err.message : 'Failed to delete playlist', 'error');
                }
              }}
              onOpenNewPlaylist={() => {
                setPendingPlaylistVideoIds([]);
                setIsPlaylistModalOpen(true);
              }}
              bulkMode={bulkMode}
              onToggleBulkMode={() => {
                setBulkMode((prev) => {
                  if (prev) setSelectedIds(new Set());
                  return !prev;
                });
              }}
              selectedIds={selectedIds}
              onToggleSelectId={(vid) => {
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(vid)) next.delete(vid);
                  else next.add(vid);
                  return next;
                });
              }}
              page={page}
              totalPages={totalPages}
              onPageChange={setPage}
              hasNextPage={Boolean(hasNextPage)}
              isFetchingNextPage={isFetchingNextPage}
              onLoadMore={() => fetchNextPage()}
              onPlay={(v) => handlePlay(v)}
              onInspect={(v) => setInspectedVideo(v)}
              onToggleFlag={handleToggleFlag}
              onDownloadDevice={handleDownloadToDevice}
              onDownloadLocal={handleDownloadLocal}
              onUploadToDrive={handleUploadToDrive}
              onDelete={handleDeleteVideo}
              onResetFilters={resetFiltersForAllMedia}
              onConnectDrive={() => setIsDriveOpen(true)}
              onScanLocal={handleScanLocal}
            />
          </div>
        )}

        {activeTab === 'discover' && (
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6">
            <Suspense fallback={<div className="h-64 rounded-2xl dc-skeleton" />}>
              <DiscoverSection
                externalSelectedTitle={externalCatalogTitle}
                onClearExternalTitle={() => setExternalCatalogTitle(null)}
                onCatalogLoaded={setCatalogMovies}
                onStreamQueued={(title) => {
                  showToast(`Added "${title}" to downloads`, 'success');
                  setIsTransfersOpen(true);
                  refreshTransfers();
                  loadLibrary();
                }}
                onNotify={showToast}
                user={user}
                libraryVideos={allVideos}
                onPlayLibraryVideo={(v) => handlePlay(v)}
              />
            </Suspense>
          </div>
        )}
      </main>

      {/* Monochrome Footer */}
      <footer className="border-t border-white/10 bg-[#09090b]/80 mt-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-300">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <BrandLogo className="w-4 h-4 text-white" />
              <span>Cloud Cinema</span>
            </span>
            <span className="text-neutral-500">•</span>
            <span className="text-[11px] text-neutral-400">Personal Cloud Media &amp; Drive</span>
          </div>
          {isAdmin && (
            <a
              href="/admin"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
                  e.preventDefault();
                  navigateTo('/admin');
                }
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-mono text-neutral-200 transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Admin Console</span>
            </a>
          )}
        </div>
      </footer>

      {/* Bulk Floating Action Bar */}
      {selectedIds.size > 0 && (
        <div className="dc-drawer-spring dc-surface fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl bg-[#111114]/95 backdrop-blur-xl border border-white/20 shadow-2xl flex items-center gap-1.5 whitespace-nowrap max-w-[calc(100vw-1.5rem)] overflow-x-auto no-scrollbar text-xs">
          <span className="font-semibold text-white mr-1 shrink-0">{selectedIds.size} selected</span>
          <button
            type="button"
            onClick={() => handleBulkAction('favorite')}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-100 shrink-0"
          >
            Favorite
          </button>
          <button
            type="button"
            onClick={() => handleBulkAction('download')}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-100 shrink-0"
          >
            Download
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingPlaylistVideoIds(Array.from(selectedIds));
              setIsPlaylistModalOpen(true);
            }}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-100 shrink-0"
          >
            + Playlist
          </button>
          <button
            type="button"
            onClick={() => handleBulkAction('delete')}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-neutral-200 border border-white/15 shrink-0"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={() => {
              setBulkMode(false);
              setSelectedIds(new Set());
            }}
            className="px-2 py-1 rounded-lg text-neutral-400 hover:text-white shrink-0"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Modals & Drawers */}
      <Suspense fallback={null}>
        {isDriveOpen && (
          <DriveModal
            isOpen={isDriveOpen}
            onClose={() => setIsDriveOpen(false)}
            onRequestConfirm={requestConfirm}
            onSyncComplete={(count) => {
              resetFiltersForAllMedia();
              loadLibrary();
              if (count > 0) {
                showToast(`Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive`, 'success');
              }
            }}
          />
        )}

        {isSourcesOpen && (
          <SourcesModal
            isOpen={isSourcesOpen}
            defaultTab={sourcesTab}
            onClose={() => setIsSourcesOpen(false)}
            onFilesSelected={handleUploadFiles}
            onJobQueued={(msg) => {
              showToast(msg, 'success');
              setIsTransfersOpen(true);
              refreshTransfers();
              loadLibrary();
            }}
          />
        )}
      </Suspense>

      <TransfersDrawer
        isOpen={isTransfersOpen}
        onClose={() => setIsTransfersOpen(false)}
        transfers={transfers}
        localTransfers={localTransfers}
        isLive={isLive}
        onClearFinished={async () => {
          setLocalTransfers((prev) => prev.filter((t) => t.status === 'DOWNLOADING'));
          await clearFinished();
        }}
        onPause={async (vid) => {
          await api.pauseTransfer(vid).catch(() => {});
          refreshTransfers();
        }}
        onResume={async (vid) => {
          await api.resumeTransfer(vid).catch(() => {});
          refreshTransfers();
        }}
        onCancel={async (vid) => {
          await api.cancelTransfer(vid).catch(() => {});
          refreshTransfers();
        }}
      />

      {activePlayerVideo && (
        <Suspense fallback={null}>
          <VideoPlayerModal
            video={activePlayerVideo}
            resumeSeconds={activeResumeSeconds}
            nextEpisode={findNextEpisode(activePlayerVideo, allVideos)}
            onPlayNext={(nextVid) => handlePlay(nextVid, 0)}
            onClose={() => {
              setActivePlayerVideo(null);
              api.getContinueWatching().then(setContinueWatching).catch(() => {});
              loadLibrary();
            }}
            onVideoUpdated={(updated) => {
              queryClient.setQueryData<InfiniteData<MediaPage>>(mediaQueryKey, (prev) =>
                prev
                  ? {
                      ...prev,
                      pages: prev.pages.map((pg) => ({
                        ...pg,
                        items: pg.items.map((v) => (v.video_id === updated.video_id ? updated : v)),
                      })),
                    }
                  : prev
              );
            }}
            onDownloadDevice={handleDownloadToDevice}
            onDownloadLocal={handleDownloadLocal}
            onNotify={showToast}
          />
        </Suspense>
      )}

      <PlaylistModal
        isOpen={isPlaylistModalOpen}
        selectedCount={pendingPlaylistVideoIds.length}
        onClose={() => {
          setIsPlaylistModalOpen(false);
          setPendingPlaylistVideoIds([]);
        }}
        onSave={handleSavePlaylist}
      />

      <CommandPalette
        isOpen={isCmdOpen}
        videos={allVideos}
        catalogItems={heroCatalogMovies}
        onClose={() => setIsCmdOpen(false)}
        onPlayVideo={(v) => handlePlay(v)}
        onSelectCatalog={selectCatalogTitle}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenDrive={() => setIsDriveOpen(true)}
        onOpenUpload={() => hiddenFileInputRef.current?.click()}
        onOpenUrl={() => {
          setSourcesTab('url');
          setIsSourcesOpen(true);
        }}
        onOpenTransfers={() => setIsTransfersOpen(true)}
      />

      <MediaDetailModal
        video={syncedInspectedVideo}
        allVideos={allVideos}
        isAdmin={isAdmin}
        onClose={() => setInspectedVideo(null)}
        onPlay={(v, sec) => handlePlay(v, sec)}
        onSelectVideo={(v) => setInspectedVideo(v)}
        onVideoUpdated={(updated) => {
          setInspectedVideo(updated);
          queryClient.setQueryData<InfiniteData<MediaPage>>(mediaQueryKey, (prev) =>
            prev
              ? {
                  ...prev,
                  pages: prev.pages.map((pg) => ({
                    ...pg,
                    items: pg.items.map((v) => (v.video_id === updated.video_id ? updated : v)),
                  })),
                }
              : prev
          );
          loadLibrary();
        }}
        onNotify={showToast}
        onToggleFavorite={(id, val) => handleToggleFlag(id, 'is_favorite', val)}
        onDownloadDevice={handleDownloadToDevice}
        onDownloadLocal={handleDownloadLocal}
        onUploadToDrive={handleUploadToDrive}
        onDelete={handleDeleteVideo}
      />

      <SeriesDetailModal
        series={inspectedSeries}
        onClose={() => setInspectedSeries(null)}
        onPlay={(ep, sec) => {
          setInspectedSeries(null);
          handlePlay(ep, sec);
        }}
        onDelete={handleDeleteVideo}
      />

      <ActiveDevicesModal
        isOpen={devicesModalOpen}
        onClose={() => setDevicesModalOpen(false)}
        onNotify={showToast}
        onCurrentDeviceSignedOut={async () => {
          setDevicesModalOpen(false);
          await api.logout();
          setUser(null);
          setContinueWatching([]);
          queryClient.clear();
        }}
      />

      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        onConfirm={() => resolveConfirm(true)}
        onCancel={() => resolveConfirm(false)}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
