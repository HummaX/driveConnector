import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import { Animated, AppState, AppStateStatus, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowDownToLine, Cloud, Compass, Flame, Globe, House, Play, X } from 'lucide-react-native';
import { AppTab, PlayerLaunchRequest, UserSession, VideoItem } from './types';
import { api, setApiUnauthorizedHandler } from './services/api';
import { loadAuthSession } from './services/authStorage';
import { getServerUrl, loadServerUrl } from './services/serverConfig';
import { downloadManager, useDownloads } from './services/downloadManager';
import { transferStream, useServerTransfers } from './services/transferStream';
import { AppUpdateStatus, checkForAppUpdate } from './services/updateChecker';
import {
  addNotificationTapListener,
  initNotifications,
  notifyDownloadComplete,
} from './services/notifications';
import { formatBytes, formatDisplayTitle, formatDuration, resolveAbsoluteUrl } from './utils/format';
import { canAccessFeature, getAllowedTabs } from './utils/permissions';
import { findNextEpisode } from './utils/libraryGrouping';
import { compileTransferPacks } from './utils/transferGrouping';
import { Image as ExpoImage } from 'expo-image';
import * as FileSystem from 'expo-file-system';
import { nativeBrowserBridge } from './services/nativeBrowserBridge';
import { rgPreloadCache } from './services/rgPreloadCache';
import {
  DEFAULT_PRIVACY_LOCK_PREFS,
  PrivacyLockPrefs,
  shouldRelockOnResume,
} from './utils/securityLock';
import { AppLockOverlay } from './components/AppLockOverlay';
import { LoginScreen } from './components/LoginScreen';
import { AppSplashIntro } from './components/AppSplashIntro';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { CinemaVideoPlayer } from './components/CinemaVideoPlayer';
import { UpdatePromptModal } from './components/UpdatePromptModal';
import { VaultVideosModal } from './components/VaultVideosModal';
import { CinemaScreen } from './screens/CinemaScreen';
import { DiscoverScreen } from './screens/DiscoverScreen';
import { DriveScreen } from './screens/DriveScreen';
import { RGScreen } from './screens/RGScreen';
import { BrowserScreen } from './screens/BrowserScreen';
import { DownloadsScreen } from './screens/DownloadsScreen';
import { FONTS, TABULAR_NUMS, useAppFonts } from './theme/typography';

const DISMISSED_UPDATE_KEY = 'cc_dismissed_update_commit_v1';
const PRIVACY_PREFS_KEY = 'cc_privacy_lock_v1';
const LEGACY_TRAVEL_PACK_KEY = 'cc_travel_pack_v1';

const DownloadsTabBadge = React.memo(({ enabled }: { enabled: boolean }) => {
  const { items: localDownloads } = useDownloads();
  const { transfers: cloudTransfers } = useServerTransfers(enabled);
  const activeLocalCount = localDownloads.filter((d) => d.status === 'downloading').length;
  const activeCloudCount = compileTransferPacks(cloudTransfers).filter((entry) => {
    const st = (entry.status || '').toUpperCase();
    return (
      st === 'DOWNLOADING' ||
      st === 'PROCESSING' ||
      st === 'UPLOADING' ||
      st === 'QUEUED' ||
      st === 'PAUSED'
    );
  }).length;
  const total = activeLocalCount + activeCloudCount;
  if (total <= 0) return null;
  return (
    <View style={styles.badge}>
      <Text style={styles.badgeText}>{total}</Text>
    </View>
  );
});

const ReadyToWatchBanner: React.FC<{
  banner: { videoId: string; title: string };
  onWatch: (videoId: string, title: string) => void;
  onDismiss: () => void;
}> = ({ banner, onWatch, onDismiss }) => {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.readyBanner, { top: Math.max(insets.top + 8, 12), zIndex: 60 }]}>
      <TouchableOpacity onPress={() => onWatch(banner.videoId, banner.title)} style={styles.readyBannerHit}>
        <View style={{ flex: 1 }}>
          <Text style={styles.readyBannerEyebrow}>READY TO WATCH</Text>
          <Text numberOfLines={1} style={styles.readyBannerTitle}>{banner.title}</Text>
        </View>
        <View style={styles.readyWatchBtn}>
          <Play size={12} color="#09090b" />
          <Text style={styles.readyWatchText}>Watch Now</Text>
        </View>
      </TouchableOpacity>
      <TouchableOpacity onPress={onDismiss} hitSlop={8} style={styles.readyDismissBtn} accessibilityLabel="Dismiss notification">
        <X size={15} color="#a1a1aa" />
      </TouchableOpacity>
    </View>
  );
};

export default function App() {
  const [booted, setBooted] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const [user, setUser] = useState<UserSession | null>(null);
  const fontsLoaded = useAppFonts();
  const [activeTab, setActiveTab] = useState<AppTab>('cinema');
  const allowedTabs = useMemo(() => getAllowedTabs(user), [user]);
  const canCinema = canAccessFeature(user, 'library');
  const canDiscover = canAccessFeature(user, 'discover');
  const canDrive = canAccessFeature(user, 'drive');
  const canRg = canAccessFeature(user, 'rg');
  const canBrowser = canAccessFeature(user, 'browser');
  const canDownloads = canAccessFeature(user, 'downloads');
  const canVault = canAccessFeature(user, 'vault');

  const [visitedTabs, setVisitedTabs] = useState<Record<AppTab, boolean>>({
    cinema: true,
    discover: false,
    drive: false,
    rg: false,
    browser: false,
    downloads: false,
  });

  useEffect(() => {
    if (user && !allowedTabs.includes(activeTab) && allowedTabs[0]) {
      const next = allowedTabs[0];
      setActiveTab(next);
      setVisitedTabs((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
    }
  }, [user, activeTab, allowedTabs]);
  const [downloadsNavRequest, setDownloadsNavRequest] = useState<{
    subTab: 'phone' | 'server';
    nonce: number;
  } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [playerRequest, setPlayerRequest] = useState<PlayerLaunchRequest | null>(null);
  const [minimizedPlayer, setMinimizedPlayer] = useState<PlayerLaunchRequest | null>(null);
  const [externalBrowserNav, setExternalBrowserNav] = useState<{ url: string; nonce: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [readyBanner, setReadyBanner] = useState<{ videoId: string; title: string } | null>(null);
  useEffect(() => {
    if (!readyBanner) return;
    const t = setTimeout(() => setReadyBanner(null), 6000);
    return () => clearTimeout(t);
  }, [readyBanner]);
  useEffect(() => {
    if (playerRequest) setReadyBanner(null);
  }, [playerRequest]);
  const activeTransfersMapRef = useRef<
    Map<string, { title: string; representativeVideoId: string; itemIds: string[]; count: number }>
  >(new Map());
  const notifiedPacksRef = useRef<Set<string>>(new Set());
  const [appUpdate, setAppUpdate] = useState<AppUpdateStatus | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [privacyPrefs, setPrivacyPrefs] = useState<PrivacyLockPrefs>(DEFAULT_PRIVACY_LOCK_PREFS);
  const [isLocked, setIsLocked] = useState(false);
  const [pinSetupOpen, setPinSetupOpen] = useState(false);
  const [panicNonce, setPanicNonce] = useState(0);
  const backgroundedAtRef = useRef<number | null>(null);
  const lastHomeTapRef = useRef<{ at: number; fromOtherTab: boolean }>({ at: 0, fromOtherTab: false });
  const hasUnlockedRef = useRef(false);
  const privacyPrefsRef = useRef(privacyPrefs);
  privacyPrefsRef.current = privacyPrefs;
  const userRef = useRef(user);
  userRef.current = user;
  const isLockedRef = useRef(isLocked);
  isLockedRef.current = isLocked;
  const localPrivacyDirtyRef = useRef(false);
  const pendingNotificationVideoRef = useRef<{ videoId: string; title?: string } | null>(null);
  const tabPopAnim = useRef(new Animated.Value(1)).current;

  const switchTab = useCallback((tab: AppTab) => {
    Haptics.selectionAsync().catch(() => {});
    tabPopAnim.setValue(0.88);
    Animated.spring(tabPopAnim, {
      toValue: 1,
      friction: 6,
      tension: 190,
      useNativeDriver: true,
    }).start();
    setActiveTab(tab);
    setVisitedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  }, [tabPopAnim]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const resetSessionState = useCallback(() => {
    setUser(null);
    setAccountOpen(false);
    setVaultOpen(false);
    setPlayerRequest(null);
    setMinimizedPlayer(null);
    setReadyBanner(null);
    setUpdateModalOpen(false);
    setAppUpdate(null);
    setPinSetupOpen(false);
    setIsLocked(false);
    setExternalBrowserNav(null);
    setDownloadsNavRequest(null);
    setPrivacyPrefs(DEFAULT_PRIVACY_LOCK_PREFS);
    localPrivacyDirtyRef.current = false;
    hasUnlockedRef.current = false;
    setActiveTab('cinema');
    // Purge sensitive session caches on logout so a subsequent user never sees previous caches
    AsyncStorage.removeItem(PRIVACY_PREFS_KEY).catch(() => {});
    rgPreloadCache.clearAll().catch(() => {});
    ExpoImage.clearMemoryCache().catch(() => {});
    ExpoImage.clearDiskCache().catch(() => {});
    if (FileSystem.documentDirectory) {
      FileSystem.deleteAsync(`${FileSystem.documentDirectory}transcripts`, { idempotent: true }).catch(() => {});
    }
    nativeBrowserBridge.setCustomBlockedDomains([]);
    setVisitedTabs({
      cinema: true,
      discover: false,
      drive: false,
      rg: false,
      browser: false,
      downloads: false,
    });
    nativeBrowserBridge.setSecureWindow(false);
    nativeBrowserBridge.setKeepScreenOn(false);
  }, []);

  useEffect(() => {
    setApiUnauthorizedHandler(resetSessionState);
    return () => setApiUnauthorizedHandler(null);
  }, [resetSessionState]);

  const launchPlayerClean = useCallback((req: PlayerLaunchRequest | null) => {
    if (req) setMinimizedPlayer(null);
    setPlayerRequest(req);
  }, []);

  const launchVideoById = useCallback(async (videoId: string, fallbackTitle?: string) => {
    try {
      const serverBase = getServerUrl();
      const [found, mediaListRes] = await Promise.all([
        api.getMediaItem(videoId).catch(() => null),
        api.listMedia({ page: 1, limit: 100 }).catch(() => ({ items: [] as VideoItem[] })),
      ]);
      const list = mediaListRes.items || [];
      const resolved = found || list.find((v) => v.video_id === videoId);
      if (resolved) {
        const isCloudStream =
          resolved.status === 'REMOTE_ONLY' ||
          (resolved.source === 'GDRIVE' && resolved.status !== 'LOCAL_READY');
        launchPlayerClean({
          uri: api.getStreamUrl(resolved.video_id),
          title: formatDisplayTitle(resolved.title),
          subtitle: `${resolved.resolution_tag || 'HD'} · ${formatBytes(resolved.file_size_bytes)}`,
          videoId: resolved.video_id,
          subtitleSource: { sourceType: resolved.is_hidden ? 'vault' : 'local', sourceId: resolved.video_id },
          resumeSeconds: Number(resolved.last_position_seconds || 0),
          durationSeconds: Number(resolved.duration_seconds || 0) || undefined,
          posterUrl: resolveAbsoluteUrl(serverBase, resolved.poster_url),
          isCloudStream,
          fileSizeBytes: Number(resolved.file_size_bytes || 0),
          downloadUrl: api.getDeviceDownloadUrl(resolved.video_id),
          audioTracks: resolved.audio_tracks || [],
          subtitleTracks: resolved.subtitle_tracks || [],
          nextEpisode: findNextEpisode(resolved, list),
          onPlayNext: (nxt) => launchVideoById(nxt.video_id, nxt.title),
        });
        return;
      }
      launchPlayerClean({
        uri: api.getStreamUrl(videoId),
        title: formatDisplayTitle(fallbackTitle || 'Video'),
        videoId,
        downloadUrl: api.getDeviceDownloadUrl(videoId),
      });
    } catch {
      launchPlayerClean({
        uri: api.getStreamUrl(videoId),
        title: formatDisplayTitle(fallbackTitle || 'Video'),
        videoId,
        downloadUrl: api.getDeviceDownloadUrl(videoId),
      });
    }
  }, [launchPlayerClean]);

  useEffect(() => {
    initNotifications();
    const unsub = addNotificationTapListener((videoId, title) => {
      setReadyBanner(null);
      if (!userRef.current || isLockedRef.current) {
        pendingNotificationVideoRef.current = { videoId, title };
        return;
      }
      launchVideoById(videoId, title);
    });
    return unsub;
  }, [launchVideoById]);

  useEffect(() => {
    (async () => {
      await downloadManager.init();
      await loadServerUrl();
      const [rawPriv, savedAuth] = await Promise.all([
        AsyncStorage.getItem(PRIVACY_PREFS_KEY).catch(() => null),
        loadAuthSession(),
      ]);

      let legacyPriv: PrivacyLockPrefs | null = null;
      if (rawPriv) {
        try {
          const parsed = JSON.parse(rawPriv) as Partial<PrivacyLockPrefs>;
          legacyPriv = { ...DEFAULT_PRIVACY_LOCK_PREFS, ...parsed };
        } catch {
          // ignore corrupted legacy privacy prefs
        }
      }

      let fetchedRemotePriv = false;
      if (savedAuth.token && savedAuth.user) {
        setUser(savedAuth.user);
        // Fail closed immediately on boot using locally persisted privacy lock prefs before any network call
        if (legacyPriv) {
          setPrivacyPrefs(legacyPriv);
          nativeBrowserBridge.setSecureWindow(Boolean(legacyPriv.recentsBlackout));
          if (legacyPriv.lockEnabled && legacyPriv.pinHash) {
            setIsLocked(true);
            setIntroDone(true);
            setPinSetupOpen(false);
          }
        }
        // Sync latest privacy lock prefs from MongoDB with short timeout and persist locally for offline fail-closed boot
        const remotePriv = await Promise.race([
          api.getPrivacyPrefs().catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ]);
        if (remotePriv && !localPrivacyDirtyRef.current) {
          fetchedRemotePriv = true;
          const hasRemoteLock = Boolean(remotePriv.lock_enabled || remotePriv.pin_hash || remotePriv.recents_blackout);
          if (!hasRemoteLock && legacyPriv && (legacyPriv.lockEnabled || legacyPriv.pinHash || legacyPriv.recentsBlackout)) {
            await api.savePrivacyPrefs({
              lock_enabled: legacyPriv.lockEnabled,
              pin_hash: legacyPriv.pinHash,
              biometric_enabled: legacyPriv.biometricEnabled,
              recents_blackout: legacyPriv.recentsBlackout,
              panic_enabled: legacyPriv.panicEnabled,
            }).catch(() => {});
          } else {
            const nextPriv: PrivacyLockPrefs = {
              lockEnabled: Boolean(remotePriv.lock_enabled),
              pinHash: String(remotePriv.pin_hash || ''),
              biometricEnabled: Boolean(remotePriv.biometric_enabled),
              recentsBlackout: Boolean(remotePriv.recents_blackout),
              panicEnabled: remotePriv.panic_enabled !== false,
            };
            setPrivacyPrefs(nextPriv);
            AsyncStorage.setItem(PRIVACY_PREFS_KEY, JSON.stringify(nextPriv)).catch(() => {});
            nativeBrowserBridge.setSecureWindow(nextPriv.recentsBlackout);
            if (nextPriv.lockEnabled && nextPriv.pinHash) {
              setIsLocked(true);
              setIntroDone(true);
              setPinSetupOpen(false);
            }
          }
          AsyncStorage.removeItem(LEGACY_TRAVEL_PACK_KEY).catch(() => {});
        }
      }
      setBooted(true);
      if (savedAuth.token) {
        try {
          const freshUser = await api.getMe();
          setUser(freshUser);
          if (!localPrivacyDirtyRef.current && !fetchedRemotePriv) {
            const remotePriv = await api.getPrivacyPrefs().catch(() => null);
            if (remotePriv) {
              const nextPriv: PrivacyLockPrefs = {
                lockEnabled: Boolean(remotePriv.lock_enabled),
                pinHash: String(remotePriv.pin_hash || ''),
                biometricEnabled: Boolean(remotePriv.biometric_enabled),
                recentsBlackout: Boolean(remotePriv.recents_blackout),
                panicEnabled: remotePriv.panic_enabled !== false,
              };
              setPrivacyPrefs(nextPriv);
              nativeBrowserBridge.setSecureWindow(nextPriv.recentsBlackout);
              if (nextPriv.lockEnabled && nextPriv.pinHash && !hasUnlockedRef.current) {
                setIsLocked(true);
                setIntroDone(true);
                setPinSetupOpen(false);
              }
              AsyncStorage.multiRemove([PRIVACY_PREFS_KEY, LEGACY_TRAVEL_PACK_KEY]).catch(() => {});
            }
          }
        } catch {
          // Leave cached session intact if temporarily offline; 401 handler clears invalid sessions
        }
      }
    })();
  }, []);

  // Subscribe to real-time SSE cloud transfers to notify once per finished movie or season pack
  useEffect(() => {
    if (!user) {
      activeTransfersMapRef.current.clear();
      notifiedPacksRef.current.clear();
      transferStream.stop();
      return;
    }
    let mounted = true;
    const checkingDisappearedRef = { active: false };
    const unsub = transferStream.subscribe(({ transfers }) => {
      if (!mounted) return;
      const prev = activeTransfersMapRef.current;
      const compiled = compileTransferPacks(transfers);
      const nextMap = new Map<
        string,
        { title: string; representativeVideoId: string; itemIds: string[]; count: number }
      >();

      for (const entry of compiled) {
        const status = (entry.status || '').toUpperCase();
        const repId = entry.videoIds[0] || entry.id;
        if (!entry.id || !repId) continue;

        const hasHidden = entry.children.some((c) => Boolean((c as { is_hidden?: boolean }).is_hidden));
        if (hasHidden) continue;

        const isRunning =
          status === 'DOWNLOADING' || status === 'PROCESSING' || status === 'UPLOADING' || status === 'QUEUED';

        if (isRunning) {
          nextMap.set(entry.id, {
            title: entry.title || 'Media',
            representativeVideoId: repId,
            itemIds: entry.videoIds,
            count: entry.children.length,
          });
        } else if (status === 'LOCAL_READY' && prev.has(entry.id) && !notifiedPacksRef.current.has(entry.id)) {
          notifiedPacksRef.current.add(entry.id);
          const cleanBase = formatDisplayTitle(entry.title || prev.get(entry.id)?.title || 'Video');
          const label =
            entry.isPack && entry.children.length > 1
              ? `${cleanBase} (${entry.children.length} episodes)`
              : cleanBase;
          notifyDownloadComplete(repId, label);
          setReadyBanner({ videoId: repId, title: label });
        }
      }

      // Verify packs that left active transfers finished cleanly before notifying once per pack
      const compiledIds = new Set(compiled.map((e) => e.id));
      const disappeared = Array.from(prev.entries()).filter(
        ([packId]) => !compiledIds.has(packId) && !notifiedPacksRef.current.has(packId)
      );
      activeTransfersMapRef.current = nextMap;

      if (disappeared.length > 0 && !checkingDisappearedRef.active) {
        checkingDisappearedRef.active = true;
        api
          .listMedia({ page: 1, limit: 100 })
          .then((mediaRes) => {
            if (!mounted) return;
            const mediaById = new Map((mediaRes.items || []).map((m) => [m.video_id, m]));
            for (const [packId, info] of disappeared) {
              const matches = info.itemIds.map((vid) => mediaById.get(vid)).filter(Boolean);
              if (matches.length === 0) continue;
              const allFinished =
                matches.length === info.itemIds.length &&
                matches.every((m) => {
                  const st = (m?.status || '').toUpperCase();
                  return st === 'LOCAL_READY' || st === 'READY';
                });
              if (allFinished) {
                notifiedPacksRef.current.add(packId);
                const cleanBase = formatDisplayTitle(info.title || matches[0]?.title || 'Video');
                const label = info.count > 1 ? `${cleanBase} (${info.count} episodes)` : cleanBase;
                const repVid = matches[0]?.video_id || info.representativeVideoId;
                notifyDownloadComplete(repVid, label);
                setReadyBanner({ videoId: repVid, title: label });
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            checkingDisappearedRef.active = false;
          });
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [user]);

  useEffect(() => {
    if (!booted || !user) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await checkForAppUpdate();
        if (!active || !res.updateAvailable) return;
        setAppUpdate(res);
        const key = res.checkedCommit || res.latestLabel;
        const [appPrefs, legacyDismissed] = await Promise.all([
          api.getAppPrefs().catch(() => null),
          AsyncStorage.getItem(DISMISSED_UPDATE_KEY).catch(() => null),
        ]);
        let dismissed = appPrefs?.dismissed_update_commit || '';
        if (appPrefs && !dismissed && legacyDismissed) {
          dismissed = legacyDismissed;
          await api.saveAppPrefs({ dismissed_update_commit: legacyDismissed }).catch(() => {});
        }
        if (appPrefs) {
          AsyncStorage.removeItem(DISMISSED_UPDATE_KEY).catch(() => {});
        } else if (legacyDismissed) {
          dismissed = legacyDismissed;
        }
        if (active && dismissed !== key) {
          setUpdateModalOpen(true);
        }
      } catch {
        // silent offline failure
      }
    }, 1500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [booted, user]);

  useEffect(() => {
    nativeBrowserBridge.setSecureWindow(Boolean(privacyPrefs.recentsBlackout));
  }, [privacyPrefs.recentsBlackout]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'background' || nextState === 'inactive') {
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
      } else if (nextState === 'active') {
        const cur = privacyPrefsRef.current;
        if (
          userRef.current &&
          cur.lockEnabled &&
          cur.pinHash &&
          shouldRelockOnResume(backgroundedAtRef.current, Date.now(), 3000)
        ) {
          setPlayerRequest(null);
          setMinimizedPlayer(null);
          setReadyBanner(null);
          setVaultOpen(false);
          nativeBrowserBridge.setKeepScreenOn(false);
          setIsLocked(true);
          setPinSetupOpen(false);
        }
        backgroundedAtRef.current = null;
      }
    });
    return () => sub.remove();
  }, []);

  const updatePrivacyPrefs = useCallback(
    (patch: Partial<PrivacyLockPrefs>) => {
      localPrivacyDirtyRef.current = true;
      const next: PrivacyLockPrefs = { ...privacyPrefsRef.current, ...patch };
      setPrivacyPrefs(next);
      AsyncStorage.setItem(PRIVACY_PREFS_KEY, JSON.stringify(next)).catch(() => {});
      nativeBrowserBridge.setSecureWindow(Boolean(next.recentsBlackout));
      if (user) {
        api.savePrivacyPrefs({
          lock_enabled: next.lockEnabled,
          pin_hash: next.pinHash,
          biometric_enabled: next.biometricEnabled,
          recents_blackout: next.recentsBlackout,
          panic_enabled: next.panicEnabled,
        }).catch(() => {});
      }
    },
    [user]
  );

  const handleOpenAccount = useCallback(() => setAccountOpen(true), []);
  const handleOpenVault = useCallback(() => setVaultOpen(true), []);
  const handleOpenDiscoverTab = useCallback(() => switchTab('discover'), [switchTab]);
  const handleDiscoverPlay = useCallback((v: VideoItem) => launchVideoById(v.video_id, v.title), [launchVideoById]);
  const handleDiscoverQueued = useCallback(
    (title: string) => {
      notify(`Queued "${title}"`);
      setDownloadsNavRequest({ subTab: 'server', nonce: Date.now() });
      switchTab('downloads');
    },
    [notify, switchTab]
  );
  const handleOpenBrowserUrl = useCallback(
    (url: string) => {
      setExternalBrowserNav({ url, nonce: Date.now() });
      switchTab('browser');
    },
    [switchTab]
  );

  const triggerPanic = useCallback(() => {
    setPanicNonce((n) => n + 1);
    setPlayerRequest(null);
    setMinimizedPlayer(null);
    setReadyBanner(null);
    setAccountOpen(false);
    setVaultOpen(false);
    rgPreloadCache.clearAll().catch(() => {});
    ExpoImage.clearMemoryCache().catch(() => {});
    switchTab(allowedTabs[0] || 'cinema');
    nativeBrowserBridge.setKeepScreenOn(false);
  }, [switchTab, allowedTabs]);

  const handleDismissUpdateModal = useCallback(() => {
    setUpdateModalOpen(false);
    const key = appUpdate?.checkedCommit || appUpdate?.latestLabel;
    if (key) {
      api.saveAppPrefs({ dismissed_update_commit: key }).catch(() => {});
    }
  }, [appUpdate]);

  const handleLogout = useCallback(async () => {
    resetSessionState();
    await api.logout();
    notify('Signed out');
  }, [notify, resetSessionState]);

  const handleStartPhoneDownload = useCallback(
    async (
      url: string,
      title: string,
      headers?: Record<string, string>,
      opts?: { switchToDownloads?: boolean }
    ) => {
      try {
        await downloadManager.startDownload(url, title, headers);
        notify(`Downloading "${title}"`);
        if (opts?.switchToDownloads === true) {
          setDownloadsNavRequest({ subTab: 'phone', nonce: Date.now() });
          switchTab('downloads');
        }
      } catch (err: unknown) {
        notify(err instanceof Error ? err.message : 'Download failed to start');
      }
    },
    [notify, switchTab]
  );

  return (
    <SafeAreaProvider>
      <StatusBar style="light" hidden={false} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {!booted ? (
          <View style={styles.content} />
        ) : !user ? (
          <LoginScreen
            onSuccess={(signedIn) => {
              hasUnlockedRef.current = true;
              setUser(signedIn);
              notify(`Welcome back, ${signedIn.display_name || signedIn.username}`);
              api
                .getPrivacyPrefs()
                .then((remotePriv) => {
                  if (!remotePriv || localPrivacyDirtyRef.current) return;
                  const nextPriv: PrivacyLockPrefs = {
                    lockEnabled: Boolean(remotePriv.lock_enabled),
                    pinHash: String(remotePriv.pin_hash || ''),
                    biometricEnabled: Boolean(remotePriv.biometric_enabled),
                    recentsBlackout: Boolean(remotePriv.recents_blackout),
                    panicEnabled: remotePriv.panic_enabled !== false,
                  };
                  setPrivacyPrefs(nextPriv);
                  nativeBrowserBridge.setSecureWindow(nextPriv.recentsBlackout);
                })
                .catch(() => {});
              if (pendingNotificationVideoRef.current) {
                const pend = pendingNotificationVideoRef.current;
                pendingNotificationVideoRef.current = null;
                launchVideoById(pend.videoId, pend.title);
              }
            }}
          />
        ) : (
          <>
            <View style={styles.content}>
              {(canCinema || allowedTabs[0] === 'cinema') && visitedTabs.cinema && (
                <View style={activeTab === 'cinema' ? { flex: 1 } : { display: 'none' }}>
                  <CinemaScreen
                    isActive={activeTab === 'cinema' && !isLocked && !playerRequest && !vaultOpen}
                    hasAppUpdate={Boolean(appUpdate?.updateAvailable)}
                    canVault={canVault}
                    onOpenAccount={handleOpenAccount}
                    onOpenVault={handleOpenVault}
                    onOpenDiscover={handleOpenDiscoverTab}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onNotify={notify}
                  />
                </View>
              )}
              {canDiscover && visitedTabs.discover && (
                <View style={activeTab === 'discover' ? { flex: 1 } : { display: 'none' }}>
                  <DiscoverScreen
                    onPlayLibraryVideo={handleDiscoverPlay}
                    onQueued={handleDiscoverQueued}
                    onNotify={notify}
                  />
                </View>
              )}
              {canDrive && visitedTabs.drive && (
                <View style={activeTab === 'drive' ? { flex: 1 } : { display: 'none' }}>
                  <DriveScreen
                    isActive={activeTab === 'drive' && !isLocked && !pinSetupOpen && !playerRequest && !vaultOpen}
                    canVault={canVault}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onOpenBrowserUrl={handleOpenBrowserUrl}
                    onNotify={notify}
                  />
                </View>
              )}
              {canRg && visitedTabs.rg && (
                <View style={activeTab === 'rg' ? { flex: 1 } : { display: 'none' }}>
                  <RGScreen
                    isActive={activeTab === 'rg' && !isLocked && !pinSetupOpen && !playerRequest}
                    panicNonce={panicNonce}
                    onOpenBrowserUrl={handleOpenBrowserUrl}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onNotify={notify}
                  />
                </View>
              )}
              {canBrowser && (visitedTabs.browser || Boolean(externalBrowserNav)) && (
                <View style={activeTab === 'browser' ? { flex: 1 } : { display: 'none' }}>
                  <BrowserScreen
                    isActive={activeTab === 'browser' && !isLocked && !pinSetupOpen && !playerRequest}
                    externalNavRequest={externalBrowserNav}
                    panicNonce={panicNonce}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onNotify={notify}
                  />
                </View>
              )}
              {canDownloads && visitedTabs.downloads && (
                <View style={activeTab === 'downloads' ? { flex: 1 } : { display: 'none' }}>
                  <DownloadsScreen
                    isActive={activeTab === 'downloads' && !isLocked && !playerRequest && !vaultOpen}
                    canVault={canVault}
                    initialSubTab={downloadsNavRequest}
                    onLaunchPlayer={launchPlayerClean}
                    onNotify={notify}
                  />
                </View>
              )}
            </View>

            {/* Collapsible Mini-Player Bar */}
            {minimizedPlayer && !playerRequest && (
              <View style={styles.miniPlayerBar}>
                <TouchableOpacity
                  onPress={() => {
                    setPlayerRequest(minimizedPlayer);
                    setMinimizedPlayer(null);
                  }}
                  style={styles.miniPlayerHit}
                  activeOpacity={0.85}
                >
                  {minimizedPlayer.posterUrl ? (
                    <Image
                      source={{ uri: minimizedPlayer.posterUrl }}
                      style={styles.miniPoster}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.miniPosterFallback}>
                      <Play size={14} color="#38bdf8" fill="#38bdf8" />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={styles.miniTitle}>
                      {minimizedPlayer.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.miniSub}>
                      {(minimizedPlayer.resumeSeconds || 0) > 0
                        ? `Paused at ${formatDuration(minimizedPlayer.resumeSeconds || 0)} · Tap to resume`
                        : minimizedPlayer.subtitle || 'Tap to resume playback'}
                    </Text>
                  </View>
                  <View style={styles.miniResumeBtn}>
                    <Play size={12} color="#09090b" fill="#09090b" />
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setMinimizedPlayer(null)}
                  hitSlop={10}
                  style={styles.readyDismissBtn}
                  accessibilityLabel="Dismiss mini player"
                >
                  <X size={15} color="#a1a1aa" />
                </TouchableOpacity>
              </View>
            )}

            {/* Floating Expanding Capsule Island Dock (filtered by user role/permissions) */}
            <View style={styles.tabBarOuter}>
              <View style={styles.tabBar}>
                {(canCinema || allowedTabs[0] === 'cinema') && (
                <TouchableOpacity
                  onPress={() => {
                    const now = Date.now();
                    const prev = lastHomeTapRef.current;
                    if (
                      privacyPrefs.panicEnabled &&
                      prev.fromOtherTab &&
                      now - prev.at <= 450
                    ) {
                      lastHomeTapRef.current = { at: 0, fromOtherTab: false };
                      triggerPanic();
                      return;
                    }
                    lastHomeTapRef.current = { at: now, fromOtherTab: activeTab !== 'cinema' };
                    switchTab('cinema');
                  }}
                  style={[styles.tabPill, activeTab === 'cinema' && styles.tabWrapHome]}
                  activeOpacity={0.8}
                  accessibilityLabel="Home"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'cinema' && { transform: [{ scale: tabPopAnim }] }]}>
                    <House
                      size={19}
                      color={activeTab === 'cinema' ? '#38bdf8' : '#71717a'}
                      fill={activeTab === 'cinema' ? 'rgba(56,189,248,0.22)' : 'none'}
                      strokeWidth={activeTab === 'cinema' ? 2.25 : 1.8}
                    />
                    {activeTab === 'cinema' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelHome]}>
                        Home
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canDiscover && (
                <TouchableOpacity
                  onPress={() => switchTab('discover')}
                  style={[styles.tabPill, activeTab === 'discover' && styles.tabWrapDiscover]}
                  activeOpacity={0.8}
                  accessibilityLabel="Discover"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'discover' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Compass
                      size={19}
                      color={activeTab === 'discover' ? '#818cf8' : '#71717a'}
                      fill={activeTab === 'discover' ? 'rgba(129,140,248,0.22)' : 'none'}
                      strokeWidth={activeTab === 'discover' ? 2.25 : 1.8}
                    />
                    {activeTab === 'discover' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.05} style={[styles.tabLabel, styles.tabLabelDiscover]}>
                        Explore
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canDrive && (
                <TouchableOpacity
                  onPress={() => switchTab('drive')}
                  style={[styles.tabPill, activeTab === 'drive' && styles.tabWrapDrive]}
                  activeOpacity={0.8}
                  accessibilityLabel="Google Drive"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'drive' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Cloud
                      size={19}
                      color={activeTab === 'drive' ? '#60a5fa' : '#71717a'}
                      fill={activeTab === 'drive' ? 'rgba(96,165,250,0.22)' : 'none'}
                      strokeWidth={activeTab === 'drive' ? 2.25 : 1.8}
                    />
                    {activeTab === 'drive' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelDrive]}>
                        Drive
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canRg && (
                <TouchableOpacity
                  onPress={() => switchTab('rg')}
                  style={[styles.tabPill, activeTab === 'rg' && styles.tabWrapRg]}
                  activeOpacity={0.8}
                  accessibilityLabel="RG"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'rg' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Flame
                      size={19}
                      color={activeTab === 'rg' ? '#fb7185' : '#71717a'}
                      fill={activeTab === 'rg' ? 'rgba(251,113,133,0.26)' : 'none'}
                      strokeWidth={activeTab === 'rg' ? 2.25 : 1.8}
                    />
                    {activeTab === 'rg' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelRg]}>
                        RG
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canBrowser && (
                <TouchableOpacity
                  onPress={() => switchTab('browser')}
                  style={[styles.tabPill, activeTab === 'browser' && styles.tabWrapBrowser]}
                  activeOpacity={0.8}
                  accessibilityLabel="Browser"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'browser' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Globe
                      size={19}
                      color={activeTab === 'browser' ? '#22d3ee' : '#71717a'}
                      fill={activeTab === 'browser' ? 'rgba(34,211,238,0.22)' : 'none'}
                      strokeWidth={activeTab === 'browser' ? 2.25 : 1.8}
                    />
                    {activeTab === 'browser' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelBrowser]}>
                        Web
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canDownloads && (
                <TouchableOpacity
                  onPress={() => switchTab('downloads')}
                  style={[styles.tabPill, activeTab === 'downloads' && styles.tabWrapDownloads]}
                  activeOpacity={0.8}
                  accessibilityLabel="Downloads"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'downloads' && { transform: [{ scale: tabPopAnim }] }]}>
                    <View style={{ position: 'relative' }}>
                      <ArrowDownToLine
                        size={19}
                        color={activeTab === 'downloads' ? '#fbbf24' : '#71717a'}
                        strokeWidth={activeTab === 'downloads' ? 2.25 : 1.8}
                      />
                      <DownloadsTabBadge enabled={Boolean(user)} />
                    </View>
                    {activeTab === 'downloads' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelDownloads]}>
                        Queue
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
              </View>
            </View>
          </>
        )}

        {/* Interactive Download-Complete Watch Now Banner */}
        {readyBanner && (
          <ReadyToWatchBanner
            banner={readyBanner}
            onWatch={(videoId, title) => {
              setReadyBanner(null);
              launchVideoById(videoId, title);
            }}
            onDismiss={() => setReadyBanner(null)}
          />
        )}

        {/* Subtle Floating Toast */}
        {toast && (
          <View
            style={[
              styles.toast,
              minimizedPlayer && !playerRequest && { bottom: 148 },
            ]}
            pointerEvents="none"
          >
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        )}

        {/* Account & Settings Modal (Login on Browser + Sign Out) */}
        <AccountSettingsModal
          visible={accountOpen}
          user={user}
          canVault={canVault}
          initialUpdateInfo={appUpdate}
          privacyPrefs={privacyPrefs}
          onUpdatePrivacyPrefs={updatePrivacyPrefs}
          onOpenPinSetup={() => setPinSetupOpen(true)}
          onOpenVault={handleOpenVault}
          onUpdateFound={setAppUpdate}
          onTriggerUpdate={() => {
            setAccountOpen(false);
            setUpdateModalOpen(true);
          }}
          onClose={() => setAccountOpen(false)}
          onLogout={handleLogout}
        />

        {/* Native In-App Private Vault Videos Modal */}
        <VaultVideosModal
          visible={vaultOpen && !isLocked}
          panicNonce={panicNonce}
          onClose={() => setVaultOpen(false)}
          onLaunchPlayer={launchPlayerClean}
          onStartDownload={handleStartPhoneDownload}
          onNotify={notify}
        />

        {/* In-App APK Update Prompt */}
        <UpdatePromptModal
          visible={updateModalOpen}
          updateInfo={appUpdate}
          onDismiss={handleDismissUpdateModal}
          onNotify={notify}
        />

        {/* Video Player Modal (mounted only while playing so ExoPlayer resets cleanly) */}
        {playerRequest ? (
          <CinemaVideoPlayer
            request={playerRequest}
            onClose={() => setPlayerRequest(null)}
            onMinimize={(curPos) => {
              if (playerRequest) {
                setMinimizedPlayer({
                  ...playerRequest,
                  resumeSeconds: Math.max(0, Math.floor(curPos)),
                });
              }
              setPlayerRequest(null);
            }}
            onStartDownload={handleStartPhoneDownload}
          />
        ) : null}

        {/* App PIN / Biometric Lock Overlay */}
        <AppLockOverlay
          visible={booted && Boolean(user) && (isLocked || pinSetupOpen)}
          mode={isLocked ? 'unlock' : 'setup'}
          expectedPinHash={privacyPrefs.pinHash}
          biometricEnabled={privacyPrefs.biometricEnabled}
          onUnlocked={() => {
            hasUnlockedRef.current = true;
            setIsLocked(false);
            if (pendingNotificationVideoRef.current) {
              const pend = pendingNotificationVideoRef.current;
              pendingNotificationVideoRef.current = null;
              launchVideoById(pend.videoId, pend.title);
            }
          }}
          onPinCreated={(pinHash) => {
            setPinSetupOpen(false);
            updatePrivacyPrefs({ lockEnabled: true, pinHash });
            notify('App Lock PIN saved');
          }}
          onCancelSetup={() => setPinSetupOpen(false)}
        />

        {/* Startup Splash Reveal */}
        {!introDone && !(booted && isLocked) && (
          <AppSplashIntro ready={booted && fontsLoaded} onFinish={() => setIntroDone(true)} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#090a0c' },
  content: { flex: 1 },
  tabBarOuter: {
    backgroundColor: '#090a0c',
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 10,
  },
  tabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#131519',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.18)',
    paddingVertical: 5,
    paddingHorizontal: 5,
    gap: 3,
    elevation: 14,
    shadowColor: '#020617',
    shadowOpacity: 0.72,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  tabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 42,
    paddingHorizontal: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  tabWrapHome: { flex: 1.45, backgroundColor: 'rgba(56,189,248,0.16)', borderColor: 'rgba(56,189,248,0.4)' },
  tabWrapDiscover: { flex: 1.55, backgroundColor: 'rgba(129,140,248,0.18)', borderColor: 'rgba(129,140,248,0.42)' },
  tabWrapDrive: { flex: 1.45, backgroundColor: 'rgba(96,165,250,0.16)', borderColor: 'rgba(96,165,250,0.42)' },
  tabWrapRg: { flex: 1.32, backgroundColor: 'rgba(244,63,94,0.16)', borderColor: 'rgba(251,113,133,0.4)' },
  tabWrapBrowser: { flex: 1.38, backgroundColor: 'rgba(34,211,238,0.16)', borderColor: 'rgba(34,211,238,0.42)' },
  tabWrapDownloads: { flex: 1.48, backgroundColor: 'rgba(251,191,36,0.16)', borderColor: 'rgba(251,191,36,0.4)' },
  tabLabel: { fontSize: 11, color: '#71717a', fontFamily: FONTS.bold, letterSpacing: 0.05 },
  tabLabelHome: { color: '#e0f2fe', fontFamily: FONTS.extrabold },
  tabLabelDiscover: { color: '#c7d2fe', fontFamily: FONTS.extrabold },
  tabLabelDrive: { color: '#dbeafe', fontFamily: FONTS.extrabold },
  tabLabelRg: { color: '#fecdd3', fontFamily: FONTS.extrabold },
  tabLabelBrowser: { color: '#cffafe', fontFamily: FONTS.extrabold },
  tabLabelDownloads: { color: '#fef3c7', fontFamily: FONTS.extrabold },
  badge: {
    position: 'absolute',
    top: -6,
    right: -8,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#e5e7eb',
    borderWidth: 1.5,
    borderColor: '#131519',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: '#090a0c', fontSize: 9.5, fontFamily: FONTS.extrabold, ...TABULAR_NUMS },
  toast: {
    position: 'absolute',
    bottom: 92,
    alignSelf: 'center',
    backgroundColor: '#16191f',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.28)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    maxWidth: '90%',
    elevation: 8,
  },
  toastText: { color: '#f4f6f8', fontSize: 12, fontFamily: FONTS.semibold },
  readyBanner: {
    position: 'absolute',
    top: 10,
    left: 14,
    right: 14,
    backgroundColor: '#16191f',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.26)',
    borderRadius: 16,
    paddingLeft: 14,
    paddingRight: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    elevation: 10,
  },
  readyBannerHit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  readyDismissBtn: {
    padding: 4,
  },
  readyBannerEyebrow: { color: '#38bdf8', fontSize: 10, fontFamily: FONTS.extrabold, letterSpacing: 0.6 },
  readyBannerTitle: { color: '#f8fafc', fontSize: 13, fontFamily: FONTS.bold },
  readyWatchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#e5e7eb',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
  },
  readyWatchText: { color: '#090a0c', fontSize: 11, fontFamily: FONTS.extrabold },
  miniPlayerBar: {
    marginHorizontal: 12,
    marginBottom: 4,
    backgroundColor: '#16191f',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.26)',
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniPlayerHit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  miniPoster: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: '#090a0c',
  },
  miniPosterFallback: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: 'rgba(56,189,248,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniTitle: { color: '#f8fafc', fontSize: 12.5, fontFamily: FONTS.bold },
  miniSub: { color: '#94a3b8', fontSize: 10.5 },
  miniResumeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#e5e7eb',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 1,
  },
});
