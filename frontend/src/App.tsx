import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Clapperboard,
  Clock,
  CloudUpload,
  Film,
  Grid2x2,
  Heart,
  LayoutGrid,
  Lock,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Tv,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import { api } from './api/client';
import {
  CatalogItem,
  ContinueWatchingItem,
  PlaylistItem,
  ToastMessage,
  UserSession,
  VideoItem,
} from './types';
import { Theme, useTheme } from './hooks/useTheme';
import { canAccessFeature } from './utils/permissions';
import { clearSignedMediaUrlCache } from './hooks/useSignedMediaUrls';
import {
  ConnectedTransfersDrawer,
  TransfersProvider,
  VaultTransfersButton,
  useTransfersActions,
} from './contexts/TransfersContext';
import { formatDisplayTitle, isCloudVideo } from './utils/format';
import { AuthGate } from './components/AuthGate';
import { BrandLogo } from './components/BrandLogo';
import { HomeSpotlightHero } from './components/HomeSpotlightHero';
import { Navbar, NavTab } from './components/Navbar';
import { MediaCard } from './components/MediaCard';
import { MediaDetailModal } from './components/MediaDetailModal';
import { FilterType, MediaLibrary, SortType, ViewMode } from './components/MediaLibrary';
import { CommandPalette, ConfirmModal, PlaylistModal, ToastContainer } from './components/Dialogs';
import { SeriesDetailModal } from './components/SeriesDetailModal';
import { ActiveDevicesModal } from './components/ActiveDevicesModal';
import { MobileAppBanner } from './components/MobileAppBanner';
import { VaultReelsView, VaultSplitWallView, VaultViewMode } from './components/VaultViews';
import {
  buildSmartShelves,
  findNextEpisode,
  groupSeriesFromVideos,
  inferSeriesName,
  isPlayableVideo,
} from './utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from './components/PlatformBadge';

const VideoPlayerModal = lazy(() =>
  import('./components/VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal }))
);
const DriveWorkspace = lazy(() =>
  import('./components/drive/DriveWorkspace').then((m) => ({ default: m.DriveWorkspace }))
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
      <span className="w-7 h-7 rounded-xl bg-cyan-400/15 border border-cyan-400/30 flex items-center justify-center shrink-0">
        <Play className="w-3.5 h-3.5 text-cyan-300 fill-current" />
      </span>
    );
  }
  if (shelfId === 'recent') {
    return (
      <span className="w-7 h-7 rounded-xl bg-sky-400/15 border border-sky-400/30 flex items-center justify-center shrink-0">
        <Clock className="w-3.5 h-3.5 text-sky-300" />
      </span>
    );
  }
  if (shelfId === 'shows' || shelfId === 'library') {
    return (
      <span className="w-7 h-7 rounded-xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center shrink-0">
        <Tv className="w-3.5 h-3.5 text-indigo-300" />
      </span>
    );
  }
  if (shelfId === 'movies') {
    return (
      <span className="w-7 h-7 rounded-xl bg-blue-500/15 border border-blue-400/30 flex items-center justify-center shrink-0">
        <Film className="w-3.5 h-3.5 text-blue-300" />
      </span>
    );
  }
  if (shelfId === 'instant') {
    return (
      <span className="w-7 h-7 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
        <Zap className="w-3.5 h-3.5 text-emerald-300" />
      </span>
    );
  }
  if (shelfId === 'favorites') {
    return (
      <span className="w-7 h-7 rounded-xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center shrink-0">
        <Heart className="w-3.5 h-3.5 text-rose-300" />
      </span>
    );
  }
  return (
    <span className="w-7 h-7 rounded-xl bg-cyan-400/15 border border-indigo-400/30 flex items-center justify-center shrink-0">
      <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
    </span>
  );
}

interface AppContentProps {
  theme: Theme;
  setThemeValue: (val: Theme) => void;
  toggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  user: UserSession | null;
  setUser: React.Dispatch<React.SetStateAction<UserSession | null>>;
  routePath: string;
  navigateTo: (nextPath: string) => void;
  isAdminRoute: boolean;
  isVaultRoute: boolean;
  isDriveRoute: boolean;
  toasts: ToastMessage[];
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: string) => void;
  loadLibrary: () => Promise<void>;
}

const AppContent: React.FC<AppContentProps> = ({
  theme,
  setThemeValue,
  toggleTheme,
  user,
  setUser,
  routePath,
  navigateTo,
  isAdminRoute,
  isVaultRoute,
  isDriveRoute,
  toasts,
  showToast,
  dismissToast,
  loadLibrary,
}) => {
  const queryClient = useQueryClient();
  const {
    openTransfers,
    closeIfOpen,
    refreshTransfers,
    resetLocalTransfers,
    uploadFiles,
  } = useTransfersActions();

  // Auth & Boot State
  const [bootChecked, setBootChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(true);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [discoverSearch, setDiscoverSearch] = useState('');

  // Library State & Filters
  const [page, setPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [vaultSearch, setVaultSearch] = useState('');
  const [debouncedVaultSearch, setDebouncedVaultSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterType>('all');
  const [sortBy, setSortBy] = useState<SortType>('newest');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [autoplayNext, setAutoplayNext] = useState<boolean>(true);
  const [currentFolder, setCurrentFolder] = useState('');

  useEffect(() => {
    if (!searchQuery.trim()) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (!vaultSearch.trim()) {
      setDebouncedVaultSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedVaultSearch(vaultSearch.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [vaultSearch]);

  // Navigation Tabs & Inspected Detail Sheet
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const canDiscover = !user || canAccessFeature(user, 'discover');
  const canVault = !user || canAccessFeature(user, 'vault');
  const canDrive = !user || canAccessFeature(user, 'drive');
  const canUploads = !user || canAccessFeature(user, 'uploads');
  const canDownloads = !user || canAccessFeature(user, 'downloads');
  useEffect(() => {
    if (activeTab === 'discover' && !canDiscover) setActiveTab('home');
  }, [activeTab, canDiscover]);
  const [inspectedVideo, setInspectedVideo] = useState<VideoItem | null>(null);
  const [inspectedSeriesKey, setInspectedSeriesKey] = useState<string | null>(null);
  const [devicesModalOpen, setDevicesModalOpen] = useState(false);
  const [vaultViewMode, setVaultViewMode] = useState<VaultViewMode>('grid');
  const [dedupingVault, setDedupingVault] = useState(false);
  const prewarmedRef = useRef<string | null>(null);
  const playSeqRef = useRef(0);
  const userRef = useRef<UserSession | null>(null);
  userRef.current = user;

  // Playlists, Continue Watching, Spotlight
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);
  const [catalogMovies, setCatalogMovies] = useState<CatalogItem[]>([]);
  const [externalCatalogTitle, setExternalCatalogTitle] = useState<CatalogItem | null>(null);

  const serverStatusParam = ['REMOTE_ONLY', 'LOCAL_READY', 'DOWNLOADING'].includes(statusFilter)
    ? statusFilter
    : undefined;
  const activeQuerySearch = isVaultRoute ? debouncedVaultSearch : debouncedSearch;
  const baseMediaQueryKey = ['media', user?.username || '', 'all', '', 'main'] as const;
  const mediaQueryKey = [
    'media',
    user?.username || '',
    isVaultRoute ? 'all' : serverStatusParam || 'all',
    activeQuerySearch,
    isVaultRoute ? 'vault' : 'main',
  ] as const;
  const isSameAsBase = !isVaultRoute && !serverStatusParam && !debouncedSearch;

  type MediaPage = Awaited<ReturnType<typeof api.listMedia>>;

  const {
    data: mediaInfinite,
    isLoading: loadingLibrary,
    isError: mediaError,
    refetch: refetchMedia,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery<MediaPage>({
    queryKey: mediaQueryKey,
    enabled: Boolean(user) && !isAdminRoute && !isDriveRoute,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.listMedia(
        {
          page: Number(pageParam || 1),
          limit: 200,
          status: isVaultRoute ? undefined : serverStatusParam,
          search: activeQuerySearch || undefined,
          only_hidden: isVaultRoute || undefined,
          exclude_source: isVaultRoute ? undefined : 'GDRIVE',
        },
        signal
      ),
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined,
  });

  const { data: baseMediaInfinite } = useInfiniteQuery<MediaPage>({
    queryKey: baseMediaQueryKey,
    enabled: Boolean(user) && !isAdminRoute && !isVaultRoute && !isDriveRoute && !isSameAsBase,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.listMedia(
        {
          page: Number(pageParam || 1),
          limit: 200,
          exclude_source: 'GDRIVE',
        },
        signal
      ),
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined,
  });

  const { data: driveAccounts = [] } = useQuery({
    queryKey: ['drive-accounts', user?.username || ''],
    enabled: Boolean(user) && !isAdminRoute && !isVaultRoute,
    staleTime: 60_000,
    queryFn: () => api.listDriveAccounts().catch(() => []),
  });

  const primaryDriveEmail = useMemo(() => {
    const p = driveAccounts.find((a) => a.is_primary) || driveAccounts[0];
    return (p?.email || '').trim().toLowerCase();
  }, [driveAccounts]);

  const { data: playlists = [] } = useQuery<PlaylistItem[]>({
    queryKey: ['playlists', user?.username || ''],
    enabled: Boolean(user) && !isAdminRoute && !isVaultRoute,
    queryFn: () => api.getPlaylists(),
  });

  const { data: homeCatalogData } = useQuery<{ items: CatalogItem[] }>({
    queryKey: ['catalog-home'],
    enabled: Boolean(user) && canDiscover && !isAdminRoute && !isVaultRoute,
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
  const allMainVideos = useMemo(() => {
    const src = isSameAsBase ? mediaInfinite : baseMediaInfinite;
    const loaded = (src?.pages || []).flatMap((p) => p.items || []);
    return loaded.length > 0 || isSameAsBase ? loaded : allVideos;
  }, [isSameAsBase, mediaInfinite, baseMediaInfinite, allVideos]);
  const totalPages = mediaInfinite?.pages?.[0]?.total_pages || 1;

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
      const capturedKey = mediaQueryKey;
      const capturedBaseKey = !isSameAsBase && !isVaultRoute ? baseMediaQueryKey : null;
      await queryClient.cancelQueries({ queryKey: capturedKey });
      if (capturedBaseKey) await queryClient.cancelQueries({ queryKey: capturedBaseKey });
      const prev = queryClient.getQueryData<InfiniteData<MediaPage>>(capturedKey);
      const prevBase = capturedBaseKey
        ? queryClient.getQueryData<InfiniteData<MediaPage>>(capturedBaseKey)
        : undefined;
      const patchPage = (data: InfiniteData<MediaPage>): InfiniteData<MediaPage> => ({
        ...data,
        pages: data.pages.map((pg) => ({
          ...pg,
          items: pg.items.map((v) => (v.video_id === videoId ? { ...v, [field]: val } : v)),
        })),
      });
      if (prev) queryClient.setQueryData<InfiniteData<MediaPage>>(capturedKey, patchPage(prev));
      if (capturedBaseKey && prevBase) {
        queryClient.setQueryData<InfiniteData<MediaPage>>(capturedBaseKey, patchPage(prevBase));
      }
      return { prev, capturedKey, prevBase, capturedBaseKey };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev && ctx?.capturedKey) queryClient.setQueryData(ctx.capturedKey, ctx.prev);
      if (ctx?.prevBase && ctx?.capturedBaseKey) queryClient.setQueryData(ctx.capturedBaseKey, ctx.prevBase);
      showToast(err instanceof Error ? err.message : 'Failed to update', 'error');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['media'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (videoId: string) => api.deleteMedia(videoId),
    onMutate: async (videoId) => {
      const capturedKey = mediaQueryKey;
      const capturedBaseKey = !isSameAsBase && !isVaultRoute ? baseMediaQueryKey : null;
      await queryClient.cancelQueries({ queryKey: capturedKey });
      if (capturedBaseKey) await queryClient.cancelQueries({ queryKey: capturedBaseKey });
      const prev = queryClient.getQueryData<InfiniteData<MediaPage>>(capturedKey);
      const prevBase = capturedBaseKey
        ? queryClient.getQueryData<InfiniteData<MediaPage>>(capturedBaseKey)
        : undefined;
      const stripPage = (data: InfiniteData<MediaPage>): InfiniteData<MediaPage> => ({
        ...data,
        pages: data.pages.map((pg) => ({
          ...pg,
          items: pg.items.filter((v) => v.video_id !== videoId),
        })),
      });
      if (prev) queryClient.setQueryData<InfiniteData<MediaPage>>(capturedKey, stripPage(prev));
      if (capturedBaseKey && prevBase) {
        queryClient.setQueryData<InfiniteData<MediaPage>>(capturedBaseKey, stripPage(prevBase));
      }
      return { prev, capturedKey, prevBase, capturedBaseKey };
    },
    onError: (err, _vid, ctx) => {
      if (ctx?.prev && ctx?.capturedKey) queryClient.setQueryData(ctx.capturedKey, ctx.prev);
      if (ctx?.prevBase && ctx?.capturedBaseKey) queryClient.setQueryData(ctx.capturedBaseKey, ctx.prevBase);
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
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [pendingPlaylistVideoIds, setPendingPlaylistVideoIds] = useState<string[]>([]);
  const [isCmdOpen, setIsCmdOpen] = useState(false);
  const [activePlayerVideo, setActivePlayerVideo] = useState<VideoItem | null>(null);
  const [activeResumeSeconds, setActiveResumeSeconds] = useState(0);

  // Global Drag & Drop
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);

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

  const clearClientSessionState = useCallback(
    (expiredMessage?: string) => {
      playSeqRef.current += 1;
      prewarmedRef.current = null;
      dragDepthRef.current = 0;
      setDraggingFiles(false);
      setUser(null);
      if (expiredMessage) setAuthMessage(expiredMessage);
      setDiscoverSearch('');
      setContinueWatching([]);
      resetLocalTransfers();
      clearSignedMediaUrlCache();
      setActivePlayerVideo(null);
      setInspectedVideo(null);
      setInspectedSeriesKey(null);
      setIsDriveOpen(false);
      setIsSourcesOpen(false);
      setIsPlaylistModalOpen(false);
      setPendingPlaylistVideoIds([]);
      setIsCmdOpen(false);
      setDevicesModalOpen(false);
      setSelectedIds(new Set());
      setBulkMode(false);
      queryClient.clear();
    },
    [queryClient, resetLocalTransfers, setUser]
  );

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
      const hadUser = Boolean(userRef.current);
      clearClientSessionState(hadUser ? 'Your session expired. Please sign in again.' : undefined);
    };
    window.addEventListener('dc-unauthorized', onUnauth);
    return () => {
      active = false;
      window.removeEventListener('dc-unauthorized', onUnauth);
    };
  }, [clearClientSessionState]);

  // Reset open overlays & drag state when navigating routes
  useEffect(() => {
    playSeqRef.current += 1;
    dragDepthRef.current = 0;
    setDraggingFiles(false);
    setIsCmdOpen(false);
    setIsDriveOpen(false);
    setIsSourcesOpen(false);
    setIsPlaylistModalOpen(false);
    setPendingPlaylistVideoIds([]);
    setInspectedVideo(null);
    setInspectedSeriesKey(null);
    setDevicesModalOpen(false);
    setActivePlayerVideo(null);
  }, [routePath]);

  // Initial session registration + MongoDB preference hydration once signed in
  useEffect(() => {
    if (!user) return;
    initSession();
    let active = true;
    api.getAppPrefs()
      .then((prefs) => {
        if (!active) return;
        const legacyVm = localStorage.getItem('dc_view_mode');
        const legacyAuto = localStorage.getItem('dc_autoplay_next');
        const legacyTheme = localStorage.getItem('dc_theme');
        if (!prefs.has_saved && (legacyVm || legacyAuto !== null || legacyTheme)) {
          const patch: {
            web_view_mode?: 'grid' | 'list' | 'folders';
            web_autoplay_next?: boolean;
            web_theme?: 'dark' | 'light';
          } = {};
          if (legacyVm === 'grid' || legacyVm === 'list' || legacyVm === 'folders') {
            patch.web_view_mode = legacyVm;
            setViewMode(legacyVm);
          }
          if (legacyAuto !== null) {
            patch.web_autoplay_next = legacyAuto !== '0';
            setAutoplayNext(legacyAuto !== '0');
          }
          if (legacyTheme === 'dark' || legacyTheme === 'light') {
            patch.web_theme = legacyTheme;
            setThemeValue(legacyTheme);
          }
          if (Object.keys(patch).length > 0) {
            api.saveAppPrefs(patch).catch(() => {});
          }
        } else {
          if (prefs.web_view_mode === 'grid' || prefs.web_view_mode === 'list' || prefs.web_view_mode === 'folders') {
            setViewMode(prefs.web_view_mode);
          }
          setAutoplayNext(prefs.web_autoplay_next !== false);
          if (prefs.web_theme === 'dark' || prefs.web_theme === 'light') {
            setThemeValue(prefs.web_theme);
          }
        }
        localStorage.removeItem('dc_view_mode');
        localStorage.removeItem('dc_autoplay_next');
        localStorage.removeItem('dc_theme');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, initSession, setThemeValue]);

  // Global keyboard shortcuts (Ctrl+K, /, Escape priority stack)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = document.activeElement as HTMLElement | null;
      const tag = (target?.tagName || '').toUpperCase();
      const isEditable =
        Boolean(target?.isContentEditable) || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !isAdminRoute &&
        !isVaultRoute &&
        !activePlayerVideo &&
        !confirmState.isOpen &&
        !devicesModalOpen
      ) {
        e.preventDefault();
        setIsCmdOpen((o) => !o);
        return;
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !isEditable &&
        !isAdminRoute &&
        !isVaultRoute &&
        !activePlayerVideo &&
        !confirmState.isOpen &&
        !devicesModalOpen
      ) {
        e.preventDefault();
        setIsCmdOpen(true);
        return;
      }
      if (e.key === 'Escape') {
        if (activePlayerVideo || confirmState.isOpen) return;
        if (isCmdOpen) setIsCmdOpen(false);
        else if (devicesModalOpen) setDevicesModalOpen(false);
        else if (isPlaylistModalOpen) {
          setIsPlaylistModalOpen(false);
          setPendingPlaylistVideoIds([]);
        } else if (isSourcesOpen) setIsSourcesOpen(false);
        else if (isDriveOpen) setIsDriveOpen(false);
        else if (closeIfOpen()) return;
        else if (inspectedSeriesKey) setInspectedSeriesKey(null);
        else if (inspectedVideo) setInspectedVideo(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isAdminRoute,
    isVaultRoute,
    activePlayerVideo,
    confirmState.isOpen,
    devicesModalOpen,
    isCmdOpen,
    isPlaylistModalOpen,
    isSourcesOpen,
    isDriveOpen,
    closeIfOpen,
    inspectedSeriesKey,
    inspectedVideo,
  ]);

  // Global Window Drag-and-Drop Overlay (disabled on admin, vault, non-upload roles, or open upload modals)
  useEffect(() => {
    if (!user || !canUploads || isAdminRoute || isVaultRoute || isSourcesOpen || isDriveOpen || Boolean(activePlayerVideo)) {
      dragDepthRef.current = 0;
      setDraggingFiles(false);
      return;
    }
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
        uploadFiles(e.dataTransfer.files, currentFolder);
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
  }, [user, canUploads, isAdminRoute, isVaultRoute, isSourcesOpen, isDriveOpen, activePlayerVideo, uploadFiles, currentFolder]);

  // Client-Side Filtering + Sorting
  const filteredVideos = useMemo(() => {
    let list = [...allVideos];
    if (!isVaultRoute && statusFilter === 'favorites') list = list.filter((v) => v.is_favorite);

    if (!isVaultRoute && activePlaylistId) {
      const pl = playlists.find((p) => p.playlist_id === activePlaylistId);
      const idSet = new Set(pl?.video_ids || []);
      list = list.filter((v) => idSet.has(v.video_id));
    }

    if (!isVaultRoute && currentFolder === '__ROOT__') {
      list = list.filter((v) => !isCloudVideo(v) && !(v.folder_path || '').trim());
    } else if (!isVaultRoute && currentFolder) {
      list = list.filter((v) => {
        const fp = (v.folder_path || '').trim();
        return fp === currentFolder || fp.startsWith(`${currentFolder}/`);
      });
    }

    if (sortBy === 'title') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    } else if (sortBy === 'title_desc') {
      list.sort((a, b) => (b.title || '').localeCompare(a.title || ''));
    } else if (sortBy === 'largest') {
      list.sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0));
    } else if (sortBy === 'smallest') {
      list.sort((a, b) => Number(a.file_size_bytes || 0) - Number(b.file_size_bytes || 0));
    } else if (sortBy === 'oldest') {
      list.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    } else {
      list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    }
    return list;
  }, [allVideos, isVaultRoute, statusFilter, activePlaylistId, playlists, currentFolder, sortBy]);

  const smartShelves = useMemo(() => buildSmartShelves(allMainVideos), [allMainVideos]);
  const featuredSpotlightVideo = useMemo(() => {
    if (allMainVideos.length === 0) return null;
    return (
      allMainVideos.find((v) => Boolean(v.poster_url) && isPlayableVideo(v)) ||
      allMainVideos.find((v) => isPlayableVideo(v)) ||
      allMainVideos.find((v) => Boolean(v.poster_url)) ||
      allMainVideos[0]
    );
  }, [allMainVideos]);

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
    setDebouncedSearch('');
    setActivePlaylistId(null);
    setCurrentFolder('');
    setPage(1);
    if (viewMode === 'folders') {
      setViewMode('grid');
      api.saveAppPrefs({ web_view_mode: 'grid' }).catch(() => {});
    }
  }, [viewMode]);

  // Actions
  const handlePlay = async (video: VideoItem, explicitResume = 0) => {
    const seq = ++playSeqRef.current;
    try {
      const fresh = await api.getMedia(video.video_id);
      if (playSeqRef.current !== seq) return;
      setActiveResumeSeconds(explicitResume || Number(fresh.last_position_seconds || 0));
      setActivePlayerVideo(fresh);
    } catch {
      if (playSeqRef.current !== seq) return;
      setActiveResumeSeconds(explicitResume || Number(video.last_position_seconds || 0));
      setActivePlayerVideo(video);
    }
  };

  const handleToggleFlag = (videoId: string, field: 'is_favorite' | 'watch_later', val: boolean) => {
    flagMutation.mutate({ videoId, field, val });
  };

  const handleToggleVaultVisibility = async (videoId: string, hideInVault: boolean) => {
    try {
      await api.setMediaFlags(videoId, { is_hidden: hideInVault });
      showToast(
        hideInVault ? 'Moved video to Private Vault' : 'Allowed video on main Website & App',
        'success'
      );
      await loadLibrary();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update visibility', 'error');
    }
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
      openTransfers();
      refreshTransfers();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to queue download', 'error');
    }
  };

  const handleUploadToDrive = async (videoId: string, title: string) => {
    try {
      await api.uploadToDrive(videoId);
      showToast(`Uploading "${title}" to Google Drive`, 'info');
      openTransfers();
      refreshTransfers();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to start upload', 'error');
    }
  };

  const handleDeleteVideo = async (videoId: string, title: string) => {
    const ok = await requestConfirm({
      title: 'Delete Video',
      message: `Remove "${title}" from your Lumio library?`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    deleteMutation.mutate(videoId);
  };

  const handleSyncDrives = useCallback(async () => {
    try {
      const res = await api.triggerSync(null);
      const count = Number(res.total_cataloged || 0);
      await queryClient.invalidateQueries({ queryKey: ['drive-accounts'] });
      await loadLibrary();
      showToast(`Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive`, 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Google Drive sync failed', 'error');
    }
  }, [loadLibrary, queryClient, showToast]);

  const handleScanLocal = async () => {
    try {
      const res = await api.scanLocal();
      showToast(`Scan complete (${res.added ?? res.added_count ?? 0} new)`, 'success');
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
      const res = await api.bulkAction(action, ids);
      const count = res.processed ?? ids.length;
      const failedCount = res.failed?.length ?? 0;
      showToast(
        failedCount > 0 ? `Updated ${count} items (${failedCount} failed)` : `Updated ${count} items`,
        failedCount > 0 && count === 0 ? 'error' : 'success'
      );
      setSelectedIds(new Set());
      if (action === 'download') {
        openTransfers();
        refreshTransfers();
      }
      loadLibrary();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const handleSavePlaylist = async (name: string) => {
    const ids = pendingPlaylistVideoIds;
    try {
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
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save playlist', 'error');
      throw err;
    }
  };

  const dedupedContinueWatching = useMemo(() => {
    const seen = new Set<string>();
    const playableSet = new Set(allMainVideos.filter((v) => isPlayableVideo(v)).map((v) => v.video_id));
    const nonPlayableSet = new Set(allMainVideos.filter((v) => !isPlayableVideo(v)).map((v) => v.video_id));
    const matchById = new Map(allMainVideos.map((v) => [v.video_id, v]));
    const out: ContinueWatchingItem[] = [];
    for (const item of continueWatching) {
      if (nonPlayableSet.has(item.item_id) && !playableSet.has(item.item_id)) continue;
      const match = matchById.get(item.item_id);
      const rawShow = match
        ? inferSeriesName(match)
        : (item.title || '').match(/^(.+?)[.\s_-]+S\d{1,2}[\s._-]*E\d{1,3}\b/i)?.[1]?.replace(/[._]+/g, ' ').trim() || '';
      const key = rawShow ? `series:${rawShow.toLowerCase()}` : `item:${item.item_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }, [continueWatching, allMainVideos]);

  const inspectedSeries = useMemo(() => {
    if (!inspectedSeriesKey) return null;
    return groupSeriesFromVideos(allMainVideos).find((s) => s.key === inspectedSeriesKey) || null;
  }, [inspectedSeriesKey, allMainVideos]);

  const syncedInspectedVideo = useMemo(() => {
    if (!inspectedVideo) return null;
    return (
      allVideos.find((v) => v.video_id === inspectedVideo.video_id) ||
      allMainVideos.find((v) => v.video_id === inspectedVideo.video_id) ||
      inspectedVideo
    );
  }, [inspectedVideo, allVideos, allMainVideos]);

  const nextEpisode = useMemo(() => {
    if (!activePlayerVideo) return null;
    return findNextEpisode(activePlayerVideo, allMainVideos);
  }, [activePlayerVideo, allMainVideos]);

  if (!bootChecked) {
    return <div className="min-h-screen" />;
  }

  const isAdmin = Boolean(user && user.role === 'admin');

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
        <Suspense fallback={<div className="min-h-screen" />}>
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

  if (isVaultRoute) {
    if (!canVault) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-sm w-full rounded-2xl bg-white/[0.04] border border-white/10 p-6 text-center space-y-3">
            <h2 className="text-base font-bold text-white">Private Vault Restricted</h2>
            <p className="text-xs text-neutral-400">
              Your account role does not have access to the Private Vault. Ask an admin to enable it.
            </p>
            <button
              type="button"
              onClick={() => navigateTo('/')}
              className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
            >
              Back to Cinema
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-screen flex flex-col">
        <header className="sticky top-0 z-30 border-b border-cyan-400/15 bg-[#050814]/[0.88] backdrop-blur-2xl">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-cyan-400/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4 text-cyan-300" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-extrabold tracking-tight truncate">Private Vault</h1>
                <p className="text-[11px] text-neutral-400">
                  {filteredVideos.length} {filteredVideos.length === 1 ? 'item' : 'items'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                aria-label="Refresh vault"
                onClick={() => {
                  loadLibrary();
                  refreshTransfers();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-neutral-200 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <VaultTransfersButton />
              <button
                type="button"
                onClick={() => navigateTo('/')}
                className="btn-accent inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Back to Library</span>
                <span className="sm:hidden">Back</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={vaultSearch}
                onChange={(e) => setVaultSearch(e.target.value)}
                placeholder="Search private vault..."
                className="dc-surface w-full pl-10 pr-9 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-neutral-100 placeholder:text-neutral-500 focus:outline-none focus:border-violet-400/50"
              />
              {vaultSearch && (
                <button
                  type="button"
                  aria-label="Clear vault search"
                  onClick={() => {
                    setVaultSearch('');
                    setDebouncedVaultSearch('');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-neutral-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-white/5 border border-white/10 p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setVaultViewMode('grid')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                    vaultViewMode === 'grid'
                      ? 'bg-violet-500/30 text-white'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Grid</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVaultViewMode('reels')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                    vaultViewMode === 'reels'
                      ? 'bg-violet-500/30 text-white'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Reels</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVaultViewMode('wall')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                    vaultViewMode === 'wall'
                      ? 'bg-violet-500/30 text-white'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <Grid2x2 className="w-3.5 h-3.5" />
                  <span>2×2 Wall</span>
                </button>
              </div>

              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-neutral-300">
                <ArrowUpDown className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                <select
                  aria-label="Sort vault videos"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortType)}
                  className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                >
                  <option value="newest" className="bg-[#0b1124] text-white">Newest</option>
                  <option value="oldest" className="bg-[#0b1124] text-white">Oldest</option>
                  <option value="title" className="bg-[#0b1124] text-white">Name A–Z</option>
                  <option value="title_desc" className="bg-[#0b1124] text-white">Name Z–A</option>
                  <option value="largest" className="bg-[#0b1124] text-white">Largest</option>
                  <option value="smallest" className="bg-[#0b1124] text-white">Smallest</option>
                </select>
              </label>

              <button
                type="button"
                disabled={dedupingVault}
                onClick={async () => {
                  setDedupingVault(true);
                  try {
                    const res = await api.deduplicateMedia(true);
                    showToast(
                      res.removed_count > 0
                        ? `Removed ${res.removed_count} duplicate ${res.removed_count === 1 ? 'copy' : 'copies'}`
                        : 'No duplicates found',
                      res.removed_count > 0 ? 'success' : 'info'
                    );
                    if (res.removed_count > 0) loadLibrary();
                  } catch (err: unknown) {
                    showToast(err instanceof Error ? err.message : 'Deduplication failed', 'error');
                  } finally {
                    setDedupingVault(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                <span>{dedupingVault ? 'Deduplicating...' : 'Dedupe'}</span>
              </button>
            </div>
          </div>

          {loadingLibrary && filteredVideos.length === 0 ? (
            <div className="py-16 text-center text-sm text-neutral-400">Loading private vault...</div>
          ) : mediaError && filteredVideos.length === 0 ? (
            <div className="rounded-2xl border border-rose-500/25 bg-rose-500/5 p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-white">Failed to load Private Vault</p>
              <button
                type="button"
                onClick={() => refetchMedia()}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          ) : filteredVideos.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-10 text-center space-y-2.5">
              {debouncedVaultSearch ? (
                <>
                  <p className="text-sm font-semibold text-neutral-200">
                    No private videos match &ldquo;{debouncedVaultSearch}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setVaultSearch('');
                      setDebouncedVaultSearch('');
                    }}
                    className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
                  >
                    Clear Search
                  </button>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-neutral-200">No private videos saved yet</p>
                  <p className="text-xs text-neutral-400">
                    Videos saved to Cloud from the mobile browser appear here and stay hidden from the main library.
                  </p>
                </>
              )}
            </div>
          ) : vaultViewMode === 'reels' ? (
            <VaultReelsView
              videos={filteredVideos}
              suspended={Boolean(activePlayerVideo)}
              onPlay={(item) => handlePlay(item)}
              onDownloadDevice={handleDownloadToDevice}
              onDelete={handleDeleteVideo}
            />
          ) : vaultViewMode === 'wall' ? (
            <VaultSplitWallView
              videos={filteredVideos}
              suspended={Boolean(activePlayerVideo)}
              onPlay={(item) => handlePlay(item)}
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {filteredVideos.map((v, idx) => (
                <div key={v.video_id} className="space-y-1.5">
                  <MediaCard
                    video={v}
                    isAdmin={isAdmin}
                    viewMode="grid"
                    bulkMode={false}
                    selected={false}
                    index={idx}
                    onToggleSelect={() => {}}
                    onPlay={(item) => handlePlay(item)}
                    onInspect={(item) => setInspectedVideo(item)}
                    onToggleFlag={handleToggleFlag}
                    onDownloadDevice={handleDownloadToDevice}
                    onDownloadLocal={handleDownloadLocal}
                    onUploadToDrive={handleUploadToDrive}
                    onDelete={handleDeleteVideo}
                  />
                  <div className="flex items-center gap-1.5">
                    {canDrive && v.source !== 'GDRIVE' && (
                      <button
                        type="button"
                        onClick={() => handleUploadToDrive(v.video_id, formatDisplayTitle(v.title))}
                        title="Upload to Google Drive"
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-[11px] font-semibold text-sky-200 transition"
                      >
                        <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Drive</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleToggleVaultVisibility(v.video_id, false)}
                      title="Allow on Main Web"
                      className="flex-1 py-1.5 px-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-[11px] font-semibold text-emerald-300 transition truncate"
                    >
                      Main Web
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteVideo(v.video_id, formatDisplayTitle(v.title))}
                      title="Delete from Vault"
                      className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 transition shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {hasNextPage && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={isFetchingNextPage}
                onClick={() => fetchNextPage()}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition disabled:opacity-50"
              >
                {isFetchingNextPage ? 'Loading more...' : 'Load More'}
              </button>
            </div>
          )}
        </main>

        <ConnectedTransfersDrawer compactBottom />

        {activePlayerVideo && (
          <Suspense fallback={null}>
            <VideoPlayerModal
              key={activePlayerVideo.video_id}
              video={activePlayerVideo}
              resumeSeconds={activeResumeSeconds}
              nextEpisode={null}
              autoplayNext={autoplayNext}
              onClose={() => {
                playSeqRef.current += 1;
                setActivePlayerVideo(null);
                loadLibrary();
              }}
              onVideoUpdated={(updated) => {
                queryClient.setQueriesData<InfiniteData<MediaPage>>({ queryKey: ['media'] }, (prev) =>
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

        <MediaDetailModal
          video={syncedInspectedVideo}
          allVideos={allMainVideos}
          isAdmin={isAdmin}
          canVault={canVault}
          onClose={() => setInspectedVideo(null)}
          onPlay={(v, sec) => handlePlay(v, sec)}
          onSelectVideo={(v) => setInspectedVideo(v)}
          onVideoUpdated={(updated) => {
            setInspectedVideo(updated);
            loadLibrary();
          }}
          onNotify={showToast}
          onToggleFavorite={(id, val) => handleToggleFlag(id, 'is_favorite', val)}
          onToggleVaultVisibility={handleToggleVaultVisibility}
          onDownloadDevice={handleDownloadToDevice}
          onDownloadLocal={handleDownloadLocal}
          onUploadToDrive={handleUploadToDrive}
          onDelete={handleDeleteVideo}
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
  }

  if (isDriveRoute) {
    if (!canDrive) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/10 bg-[#0b1124] p-6 text-center space-y-3">
            <h2 className="text-base font-bold text-white">Google Drive access restricted</h2>
            <p className="text-xs text-slate-400">Your account does not have permission to open Google Drive.</p>
            <button
              type="button"
              onClick={() => navigateTo('/')}
              className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
            >
              Back to Library
            </button>
          </div>
        </div>
      );
    }

    return (
      <>
        <Suspense fallback={<div className="min-h-screen" />}>
          <DriveWorkspace
            onBackToHome={() => navigateTo('/')}
            onOpenDriveSettings={() => setIsDriveOpen(true)}
            onNotify={showToast}
            onRequestConfirm={requestConfirm}
          />
        </Suspense>

        <Suspense fallback={null}>
          <DriveModal
            isOpen={isDriveOpen}
            onClose={() => setIsDriveOpen(false)}
            onSyncComplete={() => {
              queryClient.invalidateQueries({ queryKey: ['drive-accounts'] });
            }}
            onRequestConfirm={requestConfirm}
          />
        </Suspense>

        <ConnectedTransfersDrawer compactBottom />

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

  return (
    <div className="min-h-screen flex flex-col pb-28 md:pb-12 md:pl-[78px] xl:pl-[248px]">
      {draggingFiles && (
        <div className="dc-on-dark fixed inset-0 z-[75] bg-[#050814]/[0.88] backdrop-blur-xl border-4 border-dashed border-cyan-400/60 flex flex-col items-center justify-center gap-3 pointer-events-none">
          <div className="w-16 h-16 rounded-2xl bg-cyan-400/15 border border-cyan-300/35 flex items-center justify-center text-cyan-200 shadow-lg shadow-cyan-500/20">
            <UploadCloud className="w-8 h-8" />
          </div>
          <p className="text-lg font-bold text-white">Drop video files to upload</p>
          <p className="text-xs text-slate-300">MP4, MKV, WebM, MOV, AVI, TS — streamed straight to your library</p>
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
        onOpenSearch={() => setIsCmdOpen(true)}
        onToggleTheme={toggleTheme}
        onOpenDrive={() => navigateTo('/drive')}
        onOpenUpload={() => {
          setSourcesTab('upload');
          setIsSourcesOpen(true);
        }}
        onOpenUrl={() => {
          setSourcesTab('url');
          setIsSourcesOpen(true);
        }}
        onScanLocal={handleScanLocal}
        onOpenDevices={() => setDevicesModalOpen(true)}
        onNavigateAdmin={() => navigateTo('/admin')}
        onLogout={async () => {
          await api.logout();
          clearClientSessionState();
        }}
      />

      <MobileAppBanner />

      {/* Minimal Desktop Canvas Context Header */}
      <div className="hidden md:flex items-center justify-between gap-4 max-w-[1440px] w-full mx-auto px-6 lg:px-10 pt-6 pb-1">
        <div className="flex items-baseline gap-3 min-w-0">
          <h2 className="font-display text-2xl font-extrabold tracking-tight text-white">
            {activeTab === 'home' ? 'Studio Home' : activeTab === 'library' ? 'Media Library' : 'Discover Cinema'}
          </h2>
          <span className="text-xs font-mono text-slate-400">
            {activeTab === 'home'
              ? `${allMainVideos.length} ${allMainVideos.length === 1 ? 'title' : 'titles'}`
              : activeTab === 'library'
              ? `${filteredVideos.length} shown`
              : 'Movies & Series'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {canUploads && activeTab !== 'discover' && (
            <button
              type="button"
              onClick={() => {
                setSourcesTab('upload');
                setIsSourcesOpen(true);
              }}
              className="btn-cinema h-9 px-4 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Upload</span>
            </button>
          )}
          {canDrive && (
            <a
              href="/drive"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/drive');
              }}
              className="h-9 px-3.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 transition"
            >
              <span>Google Drive</span>
            </a>
          )}
        </div>
      </div>

      <main className="flex-1 w-full">
        {activeTab === 'home' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-5 sm:py-6 space-y-10 sm:space-y-12">
            <HomeSpotlightHero
              featuredVideo={featuredSpotlightVideo}
              fallbackCatalog={!loadingLibrary && canDiscover ? heroCatalogMovies[0] || null : null}
              continueItems={dedupedContinueWatching}
              libraryVideos={allMainVideos}
              onPlayVideo={(vid, sec) => handlePlay(vid, sec)}
              onInspectVideo={(vid) => setInspectedVideo(vid)}
              onResumeItem={(item) => {
                const match = allMainVideos.find((v) => v.video_id === item.item_id);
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
              onRemoveContinue={async (itemId) => {
                try {
                  const items = await api.removeContinueWatching(itemId);
                  setContinueWatching(items);
                } catch {
                  // ignore
                }
              }}
              onSelectCatalog={canDiscover ? selectCatalogTitle : undefined}
              onOpenLibrary={() => {
                setActiveTab('library');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />

            {loadingLibrary && allMainVideos.length === 0 ? (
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
            ) : mediaError && allMainVideos.length === 0 ? (
              <section className="rounded-2xl border border-rose-500/25 bg-rose-500/5 p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-white">Could not load your media library.</p>
                <button
                  type="button"
                  onClick={() => refetchMedia()}
                  className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  Retry
                </button>
              </section>
            ) : smartShelves.length === 0 ? (
              <section className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center">
                <p className="text-sm font-semibold text-white">No media in your library yet.</p>
              </section>
            ) : (
              smartShelves
                .filter((shelf) => !(shelf.id === 'continue' && dedupedContinueWatching.length > 0))
                .map((shelf) => (
                  <section key={shelf.id} className="space-y-3.5">
                    <div className="flex items-center justify-between gap-2 pb-1">
                      <h2 className="font-display text-lg sm:text-xl font-extrabold text-white tracking-tight inline-flex items-center gap-2.5">
                        {renderShelfIcon(shelf.id)}
                        <span>{shelf.title}</span>
                      </h2>
                      {shelf.id === 'library' && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('library');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-slate-200 hover:text-white transition"
                        >
                          <span>View Library</span>
                          <ArrowRight className="w-3.5 h-3.5 text-cyan-300" />
                        </button>
                      )}
                    </div>

                    {shelf.kind === 'mixed' && shelf.entries ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 sm:gap-6">
                        {shelf.entries.map((entry) =>
                          entry.kind === 'series' ? (
                            <button
                              key={`${shelf.id}-s-${entry.series.key}`}
                              type="button"
                              onClick={() => setInspectedSeriesKey(entry.series.key)}
                              className="group text-left space-y-2 focus:outline-none"
                            >
                              <div className="relative aspect-[2/3] w-full rounded-2xl bg-[#0b1124] overflow-hidden border border-slate-700/50 group-hover:border-cyan-400/50 shadow-lg flex items-center justify-center transition">
                                {entry.series.posterUrl ? (
                                  <img
                                    src={entry.series.posterUrl}
                                    alt={entry.series.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                                  />
                                ) : (
                                  <Film className="w-8 h-8 text-slate-600" />
                                )}
                                <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-indigo-500/85 text-[10px] font-bold uppercase text-white border border-indigo-300/40 backdrop-blur-md">
                                  Series · {entry.series.totalCount} {entry.series.totalCount === 1 ? 'Ep' : 'Eps'}
                                </span>
                                {(entry.series.network ||
                                  inferNetworkFromTitle(entry.series.episodes[0]?.title || entry.series.name)) && (
                                  <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                                    <PlatformBadge
                                      network={
                                        entry.series.network ||
                                        inferNetworkFromTitle(entry.series.episodes[0]?.title || entry.series.name)
                                      }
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
                            <MediaCard
                              key={`${shelf.id}-v-${entry.video.video_id}`}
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
                          )
                        )}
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
          </div>
        )}

        {activeTab === 'library' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-5 sm:py-6">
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
                api.saveAppPrefs({ web_view_mode: vm }).catch(() => {});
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
              driveAccounts={driveAccounts}
              primaryDriveEmail={primaryDriveEmail}
              onSyncDrives={handleSyncDrives}
            />
          </div>
        )}

        {activeTab === 'discover' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-5 sm:py-6">
            <Suspense fallback={<div className="h-64 rounded-2xl dc-skeleton" />}>
              <DiscoverSection
                externalSelectedTitle={externalCatalogTitle}
                onClearExternalTitle={() => setExternalCatalogTitle(null)}
                onCatalogLoaded={setCatalogMovies}
                onStreamQueued={(title) => {
                  showToast(`Added "${title}" to downloads`, 'success');
                  openTransfers();
                  refreshTransfers();
                  loadLibrary();
                }}
                onNotify={showToast}
                user={user}
                libraryVideos={allMainVideos}
                onPlayLibraryVideo={(v) => handlePlay(v)}
                searchQuery={discoverSearch}
                onSearchChange={setDiscoverSearch}
              />
            </Suspense>
          </div>
        )}
      </main>

      {/* Midnight Glass Footer */}
      <footer className="border-t border-cyan-400/10 bg-[#050814]/80 mt-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 font-bold text-white">
              <BrandLogo className="w-4 h-4 text-white" />
              <span>Lumio</span>
            </span>
            <span className="text-slate-600">•</span>
            <span className="text-[11px] text-slate-400">Personal Cloud Cinema</span>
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-cyan-400/20 text-[11px] font-mono text-cyan-200 transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
              <span>Admin Console</span>
            </a>
          )}
        </div>
      </footer>

      {/* Bulk Floating Action Bar */}
      {selectedIds.size > 0 && (
        <div className="dc-drawer-spring dc-surface fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl bg-[#0b1124]/95 backdrop-blur-2xl border border-cyan-400/30 shadow-2xl flex items-center gap-1.5 whitespace-nowrap max-w-[calc(100vw-1.5rem)] overflow-x-auto no-scrollbar text-xs">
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
              queryClient.invalidateQueries({ queryKey: ['drive-accounts'] });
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
            onFilesSelected={(files) => uploadFiles(files, currentFolder)}
            onJobQueued={(msg) => {
              showToast(msg, 'success');
              openTransfers();
              refreshTransfers();
              loadLibrary();
            }}
          />
        )}
      </Suspense>

      <ConnectedTransfersDrawer />

      {activePlayerVideo && (
        <Suspense fallback={null}>
          <VideoPlayerModal
            key={activePlayerVideo.video_id}
            video={activePlayerVideo}
            resumeSeconds={activeResumeSeconds}
            nextEpisode={nextEpisode}
            autoplayNext={autoplayNext}
            onPlayNext={(nextVid) => handlePlay(nextVid, 0)}
            onClose={() => {
              playSeqRef.current += 1;
              setActivePlayerVideo(null);
              api.getContinueWatching().then(setContinueWatching).catch(() => {});
              loadLibrary();
            }}
            onVideoUpdated={(updated) => {
              queryClient.setQueriesData<InfiniteData<MediaPage>>({ queryKey: ['media'] }, (prev) =>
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
        videos={allMainVideos}
        catalogItems={canDiscover ? heroCatalogMovies : []}
        canDiscover={canDiscover}
        onClose={() => setIsCmdOpen(false)}
        onPlayVideo={(v) => handlePlay(v)}
        onSelectCatalog={canDiscover ? selectCatalogTitle : undefined}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenDrive={canDrive ? () => setIsDriveOpen(true) : undefined}
        onOpenUpload={
          canUploads
            ? () => {
                setSourcesTab('upload');
                setIsSourcesOpen(true);
              }
            : undefined
        }
        onOpenUrl={
          canDownloads
            ? () => {
                setSourcesTab('url');
                setIsSourcesOpen(true);
              }
            : undefined
        }
        onOpenTransfers={canDownloads || canUploads ? openTransfers : undefined}
      />

      <MediaDetailModal
        video={syncedInspectedVideo}
        allVideos={allMainVideos}
        isAdmin={isAdmin}
        canVault={canVault}
        onClose={() => setInspectedVideo(null)}
        onPlay={(v, sec) => handlePlay(v, sec)}
        onSelectVideo={(v) => setInspectedVideo(v)}
        onVideoUpdated={(updated) => {
          setInspectedVideo(updated);
          queryClient.setQueriesData<InfiniteData<MediaPage>>({ queryKey: ['media'] }, (prev) =>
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
        onToggleVaultVisibility={handleToggleVaultVisibility}
        onDownloadDevice={handleDownloadToDevice}
        onDownloadLocal={handleDownloadLocal}
        onUploadToDrive={handleUploadToDrive}
        onDelete={handleDeleteVideo}
      />

      <SeriesDetailModal
        series={inspectedSeries}
        onClose={() => setInspectedSeriesKey(null)}
        onPlay={(ep, sec) => {
          setInspectedSeriesKey(null);
          handlePlay(ep, sec);
        }}
        onDelete={handleDeleteVideo}
      />

      <ActiveDevicesModal
        isOpen={devicesModalOpen}
        onClose={() => setDevicesModalOpen(false)}
        onNotify={showToast}
        autoplayNext={autoplayNext}
        onToggleAutoplayNext={(next) => {
          setAutoplayNext(next);
          api.saveAppPrefs({ web_autoplay_next: next }).catch(() => {});
        }}
        onCurrentDeviceSignedOut={async () => {
          setDevicesModalOpen(false);
          await api.logout();
          clearClientSessionState();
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

export const App: React.FC = () => {
  const [user, setUser] = useState<UserSession | null>(null);
  const appUserRef = useRef<UserSession | null>(null);
  appUserRef.current = user;
  const handleThemeChanged = useCallback((next: Theme) => {
    if (appUserRef.current) {
      api.saveAppPrefs({ web_theme: next }).catch(() => {});
    }
  }, []);
  const { theme, setThemeValue, toggleTheme } = useTheme(handleThemeChanged);
  const [routePath, setRoutePath] = useState<string>(() => window.location.pathname || '/');
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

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

  const loadLibrary = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['media'] });
  }, [queryClient]);

  const isAdminRoute = routePath.startsWith('/admin');
  const isVaultRoute = routePath.startsWith('/v/');
  const isDriveRoute = routePath === '/drive' || routePath.startsWith('/drive/');

  const handleTransferReady = useCallback(
    (title: string) => {
      showToast(`Ready to play: "${title}"`, 'success');
      loadLibrary();
    },
    [showToast, loadLibrary]
  );

  return (
    <TransfersProvider
      enabled={Boolean(user) && !isAdminRoute}
      includeHidden={isVaultRoute}
      onTransferReady={handleTransferReady}
      onUploadComplete={loadLibrary}
      onNotify={showToast}
    >
      <AppContent
        theme={theme}
        setThemeValue={setThemeValue}
        toggleTheme={toggleTheme}
        user={user}
        setUser={setUser}
        routePath={routePath}
        navigateTo={navigateTo}
        isAdminRoute={isAdminRoute}
        isVaultRoute={isVaultRoute}
        isDriveRoute={isDriveRoute}
        toasts={toasts}
        showToast={showToast}
        dismissToast={dismissToast}
        loadLibrary={loadLibrary}
      />
    </TransfersProvider>
  );
};
