import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import WebView, { WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Ellipsis,
  EyeOff,
  Globe,
  House,
  Lock,
  Pencil,
  Play,
  Plus,
  RotateCw,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  X,
} from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import {
  buildAdblockAndSnifferScript,
  classifySniffedMediaKind,
  DESKTOP_CHROME_UA,
  isBlockedRequest,
  isEmbedPageUrl,
  isNoiseMediaUrl,
  MOBILE_CHROME_UA,
  rankAndDedupeSniffedMedia,
} from '../services/adblock';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { api } from '../services/api';
import {
  BrowserPrefs,
  buildSearchUrl,
  DEFAULT_BROWSER_PREFS,
  DEFAULT_SPEED_DIALS,
  makeShortBadge,
  SEARCH_ENGINES,
  SearchEngineId,
  shouldBlockStrictRedirect,
  SpeedDialItem,
} from '../utils/browserConfig';
import { formatBytes } from '../utils/format';
import {
  BookmarkItem,
  BrowserModals,
  getHostLabel,
  HistoryEntry,
  isNewTabUrl,
  NEWTAB_URL,
} from '../components/BrowserModals';

interface BrowserScreenProps {
  isActive?: boolean;
  externalNavRequest?: { url: string; nonce: number } | null;
  panicNonce?: number;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

const BOOKMARKS_KEY = 'cc_browser_bookmarks_v1';
const HISTORY_KEY = 'cc_browser_history_v1';
const BLOCKED_TOTAL_KEY = 'cc_browser_blocked_total_v1';
const PREFS_KEY = 'cc_browser_prefs_v1';
const SPEED_DIALS_KEY = 'cc_browser_speed_dials_v1';

function makeTab(url: string = NEWTAB_URL, isPrivate = false): BrowserTab {
  const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    initialUrl: url,
    url,
    title: isNewTabUrl(url) ? (isPrivate ? 'Private Tab' : 'New Tab') : getHostLabel(url),
    blockedCount: 0,
    adblockEnabled: true,
    canGoBack: false,
    canGoForward: false,
    loading: false,
    error: null,
    reloadNonce: 0,
    isPrivate,
    desktopMode: false,
    progress: 0,
  };
}

export function BrowserScreen({
  isActive = true,
  externalNavRequest = null,
  panicNonce = 0,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}: BrowserScreenProps) {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [makeTab(NEWTAB_URL, false)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => '');
  const resolvedActiveId = useMemo(
    () => (tabs.some((t) => t.id === activeTabId) ? activeTabId : tabs[0]?.id || ''),
    [tabs, activeTabId]
  );
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === resolvedActiveId) || tabs[0],
    [tabs, resolvedActiveId]
  );

  const [omniboxText, setOmniboxText] = useState('');
  const [omniboxFocused, setOmniboxFocused] = useState(false);
  const [bottomBarHidden, setBottomBarHidden] = useState(false);
  const [sniffedByTab, setSniffedByTab] = useState<Record<string, SniffedMediaItem[]>>({});

  // Browser Modals & Drawers
  const [mediaSheetOpen, setMediaSheetOpen] = useState(false);
  const [shieldsOpen, setShieldsOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [addDialOpen, setAddDialOpen] = useState(false);

  // Find in page
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');

  // Persisted Browser data & custom comfort preferences
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [lifetimeBlocked, setLifetimeBlocked] = useState(0);
  const [browserPrefs, setBrowserPrefs] = useState<BrowserPrefs>(DEFAULT_BROWSER_PREFS);
  const [speedDials, setSpeedDials] = useState<SpeedDialItem[]>(DEFAULT_SPEED_DIALS);
  const [selectedFolder, setSelectedFolder] = useState<string>('All');
  const [editingDials, setEditingDials] = useState(false);
  const [quickSearchSiteHost, setQuickSearchSiteHost] = useState<string | null>(null);
  const [blockedRedirect, setBlockedRedirect] = useState<{ url: string; host: string } | null>(null);
  const storageHydratedRef = useRef(false);
  const omniboxBlurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const browserPrefsRef = useRef(browserPrefs);
  browserPrefsRef.current = browserPrefs;
  const webViewRefs = useRef<Record<string, WebView | null>>({});
  const omniboxInputRef = useRef<TextInput | null>(null);
  const pageBaseByTabRef = useRef<Record<string, string>>({});
  const playingByTabRef = useRef<Record<string, boolean>>({});
  const lastNativeBlockedRef = useRef<number>(0);
  const lastIntentionalNavRef = useRef<number>(0);
  const allowOnceUrlRef = useRef<string | null>(null);
  const redirectBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockedSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lifetimeBlockedRef = useRef(0);
  lifetimeBlockedRef.current = lifetimeBlocked;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const onStartDownloadRef = useRef(onStartDownload);
  onStartDownloadRef.current = onStartDownload;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const lastInterceptedRef = useRef<{ url: string; at: number }>({ url: '', at: 0 });

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [remote, legacy] = await Promise.all([
          api.getBrowserData().catch(() => null),
          Promise.all([
            AsyncStorage.getItem(BOOKMARKS_KEY).catch(() => null),
            AsyncStorage.getItem(HISTORY_KEY).catch(() => null),
            AsyncStorage.getItem(BLOCKED_TOTAL_KEY).catch(() => null),
            AsyncStorage.getItem(PREFS_KEY).catch(() => null),
            AsyncStorage.getItem(SPEED_DIALS_KEY).catch(() => null),
          ]),
        ]);
        if (!mounted) return;
        const [bmRaw, hsRaw, blkRaw, prefsRaw, dialsRaw] = legacy;

        const parseLegacy = () => {
          const patch: {
            bookmarks?: BookmarkItem[];
            history?: HistoryEntry[];
            lifetime_blocked?: number;
            prefs?: BrowserPrefs;
            speed_dials?: SpeedDialItem[];
          } = {};
          try {
            if (bmRaw) {
              const parsed = JSON.parse(bmRaw);
              if (Array.isArray(parsed) && parsed.length > 0) patch.bookmarks = parsed;
            }
            if (hsRaw) {
              const parsed = JSON.parse(hsRaw);
              if (Array.isArray(parsed) && parsed.length > 0) patch.history = parsed;
            }
            if (blkRaw && Number(blkRaw) > 0) patch.lifetime_blocked = Number(blkRaw);
            if (prefsRaw) {
              const parsed = JSON.parse(prefsRaw);
              if (parsed && typeof parsed === 'object') {
                patch.prefs = { ...DEFAULT_BROWSER_PREFS, ...parsed };
              }
            }
            if (dialsRaw) {
              const parsed = JSON.parse(dialsRaw);
              if (Array.isArray(parsed) && parsed.length > 0) patch.speed_dials = parsed;
            }
          } catch {
            // ignore corrupted legacy data
          }
          return patch;
        };

        if (remote) {
          if (!remote.has_saved) {
            const legacyPatch = parseLegacy();
            if (Object.keys(legacyPatch).length > 0) {
              if (legacyPatch.bookmarks) setBookmarks(legacyPatch.bookmarks);
              if (legacyPatch.history) setHistory(legacyPatch.history);
              if (legacyPatch.lifetime_blocked !== undefined) {
                setLifetimeBlocked(legacyPatch.lifetime_blocked);
              }
              if (legacyPatch.prefs) setBrowserPrefs(legacyPatch.prefs);
              if (legacyPatch.speed_dials) setSpeedDials(legacyPatch.speed_dials);
              await api.saveBrowserData(legacyPatch).catch(() => {});
            }
          } else {
            if (Array.isArray(remote.bookmarks)) setBookmarks(remote.bookmarks);
            if (Array.isArray(remote.history)) setHistory(remote.history);
            if (typeof remote.lifetime_blocked === 'number') {
              setLifetimeBlocked(remote.lifetime_blocked);
            }
            if (remote.prefs && typeof remote.prefs === 'object') {
              setBrowserPrefs({
                ...DEFAULT_BROWSER_PREFS,
                ...remote.prefs,
                searchEngine: (remote.prefs.searchEngine ||
                  DEFAULT_BROWSER_PREFS.searchEngine) as BrowserPrefs['searchEngine'],
              });
            }
            if (Array.isArray(remote.speed_dials) && remote.speed_dials.length > 0) {
              setSpeedDials(remote.speed_dials);
            }
          }
          // Purge local browser DB keys now that MongoDB holds them
          AsyncStorage.multiRemove([
            BOOKMARKS_KEY,
            HISTORY_KEY,
            BLOCKED_TOTAL_KEY,
            PREFS_KEY,
            SPEED_DIALS_KEY,
          ]).catch(() => {});
        } else {
          // Temporary offline fallback only if legacy keys haven't been purged yet
          const fallback = parseLegacy();
          if (fallback.bookmarks) setBookmarks(fallback.bookmarks);
          if (fallback.history) setHistory(fallback.history);
          if (fallback.lifetime_blocked !== undefined) {
            setLifetimeBlocked(fallback.lifetime_blocked);
          }
          if (fallback.prefs) setBrowserPrefs(fallback.prefs);
          if (fallback.speed_dials) setSpeedDials(fallback.speed_dials);
        }
      } catch {
        // ignore storage hydration failures
      } finally {
        storageHydratedRef.current = true;
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!storageHydratedRef.current) return;
    if (blockedSaveTimerRef.current) clearTimeout(blockedSaveTimerRef.current);
    blockedSaveTimerRef.current = setTimeout(() => {
      api.saveBrowserData({ lifetime_blocked: lifetimeBlockedRef.current }).catch(() => {});
    }, 2500);
  }, [lifetimeBlocked]);

  useEffect(() => {
    if (!omniboxFocused && activeTab) {
      setOmniboxText(isNewTabUrl(activeTab.url) ? '' : activeTab.url);
    }
  }, [activeTab?.id, activeTab?.url, omniboxFocused]);

  const updateTab = useCallback((id: string, patch: Partial<BrowserTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const incrementBlocked = useCallback((tabId: string, delta: number = 1) => {
    const amount = Math.max(1, Math.floor(delta));
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, blockedCount: (t.blockedCount || 0) + amount } : t))
    );
    setLifetimeBlocked((prev) => prev + amount);
  }, []);

  const syncNativeBlockedDelta = useCallback(
    async (tabId: string) => {
      if (!nativeBrowserBridge.isAvailable()) return;
      const total = await nativeBrowserBridge.getNativeBlockedCount();
      const delta = total - lastNativeBlockedRef.current;
      if (delta > 0) {
        lastNativeBlockedRef.current = total;
        incrementBlocked(tabId, delta);
      } else if (lastNativeBlockedRef.current === 0 && total > 0) {
        lastNativeBlockedRef.current = total;
      }
    },
    [incrementBlocked]
  );

  useEffect(() => {
    nativeBrowserBridge.setAdblockEnabled(activeTab?.adblockEnabled ?? true);
  }, [activeTab?.id, activeTab?.adblockEnabled]);

  const syncScreenAwake = useCallback(() => {
    const cur = activeTabRef.current;
    const shouldStayAwake = Boolean(
      isActive && cur && !isNewTabUrl(cur.url) && playingByTabRef.current[cur.id]
    );
    nativeBrowserBridge.setKeepScreenOn(shouldStayAwake);
  }, [isActive]);

  useEffect(() => {
    Object.entries(webViewRefs.current).forEach(([tabId, wv]) => {
      if (!wv) return;
      if (!isActive || tabId !== activeTab?.id) {
        try {
          wv.injectJavaScript(
            'try{document.querySelectorAll("video,audio").forEach(function(e){e.pause();});}catch(e){};true;'
          );
          playingByTabRef.current[tabId] = false;
        } catch {
          // ignore unmounted WebView
        }
      }
    });
    syncScreenAwake();
    return () => {
      nativeBrowserBridge.setKeepScreenOn(false);
    };
  }, [syncScreenAwake, isActive, activeTab?.id, activeTab?.url]);

  useEffect(() => {
    return () => {
      if (redirectBannerTimerRef.current) clearTimeout(redirectBannerTimerRef.current);
      if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
      if (blockedSaveTimerRef.current) {
        clearTimeout(blockedSaveTimerRef.current);
        if (storageHydratedRef.current) {
          api.saveBrowserData({ lifetime_blocked: lifetimeBlockedRef.current }).catch(() => {});
        }
      }
    };
  }, []);

  useEffect(() => {
    if (panicNonce <= 0) return;
    Object.values(webViewRefs.current).forEach((wv) => {
      try {
        wv?.injectJavaScript(
          'try{document.querySelectorAll("video,audio").forEach(function(e){e.muted=true;e.pause();});}catch(e){};true;'
        );
      } catch {
        // ignore unmounted WebView
      }
    });
    playingByTabRef.current = {};
    pageBaseByTabRef.current = {};
    nativeBrowserBridge.setKeepScreenOn(false);
    setMediaSheetOpen(false);
    setShieldsOpen(false);
    setTabsModalOpen(false);
    setMenuOpen(false);
    setBookmarksOpen(false);
    setHistoryOpen(false);
    setAddDialOpen(false);
    setFindOpen(false);
    setSniffedByTab({});
    setTabs((prev) =>
      prev.map((t) => ({
        ...t,
        url: NEWTAB_URL,
        initialUrl: NEWTAB_URL,
        title: t.isPrivate ? 'Private Tab' : 'New Tab',
        loading: false,
        error: null,
        canGoBack: false,
        canGoForward: false,
      }))
    );
  }, [panicNonce]);

  const navigateTabRef = useRef<(tabId: string, rawTarget: string, siteHost?: string) => void>(null as never);
  const lastExtNavNonceRef = useRef(0);
  useEffect(() => {
    if (!externalNavRequest || !externalNavRequest.url || externalNavRequest.nonce === lastExtNavNonceRef.current) {
      return;
    }
    lastExtNavNonceRef.current = externalNavRequest.nonce;
    const targetTabId = activeTabRef.current?.id || tabsRef.current[0]?.id;
    if (targetTabId) {
      navigateTabRef.current(targetTabId, externalNavRequest.url);
    }
  }, [externalNavRequest]);

  useEffect(() => {
    if (!isActive || !activeTab || isNewTabUrl(activeTab.url)) return;
    syncNativeBlockedDelta(activeTab.id);
    const iv = setInterval(() => {
      syncNativeBlockedDelta(activeTab.id);
    }, 2000);
    return () => clearInterval(iv);
  }, [isActive, activeTab?.id, activeTab?.url, syncNativeBlockedDelta]);

  const incrementBlockedRef = useRef(incrementBlocked);
  incrementBlockedRef.current = incrementBlocked;

  useEffect(() => {
    return nativeBrowserBridge.addWebViewDownloadListener((ev) => {
      const url = (ev.url || '').trim();
      if (!url) return;
      if (!/^https?:\/\//i.test(url)) {
        onNotifyRef.current('Direct blob download unsupported — use the video download button');
        return;
      }
      const now = Date.now();
      if (lastInterceptedRef.current.url === url && now - lastInterceptedRef.current.at < 1500) {
        return;
      }
      lastInterceptedRef.current = { url, at: now };

      const curTab = activeTabRef.current;
      const pageUrl = (ev.pageUrl || curTab?.url || '').trim();
      if ((curTab?.adblockEnabled ?? true) && isBlockedRequest(url, getHostLabel(pageUrl))) {
        if (curTab?.id) incrementBlockedRef.current(curTab.id);
        return;
      }

      const ua =
        (ev.userAgent || '').trim() ||
        (curTab?.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA);
      const dlHeaders: Record<string, string> = {
        'User-Agent': ua,
        Accept: '*/*',
      };
      if (pageUrl && /^https?:\/\//i.test(pageUrl)) {
        dlHeaders.Referer = pageUrl;
        try {
          dlHeaders.Origin = new URL(pageUrl).origin;
        } catch {
          // ignore malformed page URL
        }
      }

      const rawName = (ev.fileName || '').trim();
      const genericName = /^(?:download(?:file)?(?:\.\w+)?|index\.html?|videoplayback(?:\.\w+)?|file(?:\.\w+)?)$/i.test(
        rawName
      );
      const extMatch = rawName.match(/\.(mp4|mkv|webm|mov|m4v|ts|zip|pdf|apk)$/i);
      const pageTitle = (ev.pageTitle || curTab?.title || '').trim();
      let cleanTitle = rawName && !genericName ? rawName : pageTitle || rawName || 'Download';
      if (genericName && pageTitle && extMatch && !cleanTitle.toLowerCase().endsWith(extMatch[0].toLowerCase())) {
        cleanTitle = `${cleanTitle}${extMatch[0]}`;
      }

      onStartDownloadRef.current(url, cleanTitle, dlHeaders);
    });
  }, []);

  useEffect(() => {
    return nativeBrowserBridge.addWebViewMediaListener((ev) => {
      const url = (ev.url || '').trim();
      if (!url || isNoiseMediaUrl(url) || isEmbedPageUrl(url)) return;
      const curTab = activeTabRef.current;
      if (!curTab || isNewTabUrl(curTab.url)) return;
      const refUrl = (ev.referer || curTab.url || '').trim();
      if ((curTab.adblockEnabled ?? true) && isBlockedRequest(url, getHostLabel(refUrl))) {
        return;
      }
      let origin = (ev.origin || '').trim();
      if (!origin && refUrl) {
        try {
          origin = new URL(refUrl).origin;
        } catch {
          origin = '';
        }
      }
      const headers: Record<string, string> = {
        'User-Agent':
          (ev.userAgent || '').trim() ||
          (curTab.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA),
        Accept: '*/*',
      };
      if (refUrl && /^https?:\/\//i.test(refUrl)) {
        headers.Referer = refUrl;
      }
      if (origin) {
        headers.Origin = origin;
      }
      const item: SniffedMediaItem = {
        url,
        kind: ev.kind,
        title: (curTab.title || getHostLabel(curTab.url) || 'Web Video').trim(),
        pageUrl: refUrl || curTab.url,
        detectedAt: Date.now(),
        headers,
        isPrimaryPlayer: true,
      };
      setSniffedByTab((prev) => {
        const existing = prev[curTab.id] || [];
        if (existing.some((x) => x.url === item.url)) return prev;
        return { ...prev, [curTab.id]: [...existing, item] };
      });
    });
  }, []);

  const pushHistory = useCallback((url: string, title: string, isPrivate?: boolean) => {
    if (isPrivate || isNewTabUrl(url) || !/^https?:/i.test(url)) return;
    setHistory((prev) => {
      const cleanTitle = (title || getHostLabel(url) || url).trim();
      const filtered = prev.filter((h) => h.url !== url);
      const next: HistoryEntry[] = [
        { id: `h-${Date.now()}`, url, title: cleanTitle, visitedAt: Date.now() },
        ...filtered,
      ].slice(0, 100);
      api.saveBrowserData({ history: next }).catch(() => {});
      return next;
    });
  }, []);

  const showBlockedRedirectBanner = useCallback((url: string) => {
    if (redirectBannerTimerRef.current) clearTimeout(redirectBannerTimerRef.current);
    setBlockedRedirect({ url, host: getHostLabel(url) || url });
    redirectBannerTimerRef.current = setTimeout(() => {
      setBlockedRedirect(null);
    }, 4200);
  }, []);

  const navigateTab = useCallback(
    (tabId: string, rawTarget: string, siteHost?: string) => {
      lastIntentionalNavRef.current = Date.now();
      playingByTabRef.current[tabId] = false;
      setBottomBarHidden(false);
      const currentTab = tabsRef.current.find((t) => t.id === tabId);
      const isPrivateTab = Boolean(currentTab?.isPrivate);
      const target = buildSearchUrl(rawTarget, browserPrefsRef.current.searchEngine, siteHost);
      if (isNewTabUrl(target)) {
        updateTab(tabId, {
          url: NEWTAB_URL,
          initialUrl: NEWTAB_URL,
          title: isPrivateTab ? 'Private Tab' : 'New Tab',
          loading: false,
          error: null,
          canGoBack: false,
          canGoForward: false,
        });
        setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
        syncScreenAwake();
        return;
      }
      setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
      const existingWv = currentTab && !isNewTabUrl(currentTab.url) ? webViewRefs.current[tabId] : null;
      if (existingWv) {
        updateTab(tabId, {
          url: target,
          title: getHostLabel(target),
          error: null,
          loading: true,
          progress: 0.15,
        });
        try {
          existingWv.injectJavaScript(`window.location.assign(${JSON.stringify(target)});true;`);
        } catch {
          updateTab(tabId, {
            initialUrl: target,
            reloadNonce: (currentTab?.reloadNonce || 0) + 1,
          });
        }
        return;
      }
      updateTab(tabId, {
        initialUrl: target,
        url: target,
        title: getHostLabel(target),
        error: null,
        loading: true,
        progress: 0.15,
      });
    },
    [syncScreenAwake, updateTab]
  );

  navigateTabRef.current = navigateTab;

  const openNewTab = useCallback((url: string = NEWTAB_URL, isPrivate = false) => {
    const nt = makeTab(url, isPrivate);
    setTabs((prev) => [...prev, nt]);
    setActiveTabId(nt.id);
    setBottomBarHidden(false);
    setTabsModalOpen(false);
    setMenuOpen(false);
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      delete webViewRefs.current[id];
      delete pageBaseByTabRef.current[id];
      delete playingByTabRef.current[id];
      setSniffedByTab((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      const current = tabsRef.current;
      if (current.length === 1) {
        const fresh = makeTab(NEWTAB_URL, current[0].isPrivate);
        setTabs([fresh]);
        setActiveTabId(fresh.id);
        return;
      }
      const idx = current.findIndex((t) => t.id === id);
      const remaining = current.filter((t) => t.id !== id);
      setTabs(remaining);
      if (id === resolvedActiveId) {
        const nextTab = remaining[Math.max(0, idx - 1)] || remaining[0];
        if (nextTab) setActiveTabId(nextTab.id);
      }
    },
    [resolvedActiveId]
  );

  const isBookmarked = useMemo(() => {
    if (!activeTab || isNewTabUrl(activeTab.url)) return false;
    return bookmarks.some((b) => b.url === activeTab.url);
  }, [activeTab, bookmarks]);

  const toggleBookmark = useCallback(() => {
    if (!activeTab || isNewTabUrl(activeTab.url)) {
      onNotify('Open a webpage first');
      return;
    }
    const current = bookmarksRef.current;
    const exists = current.some((b) => b.url === activeTab.url);
    const next = exists
      ? current.filter((b) => b.url !== activeTab.url)
      : [
          {
            id: `bm-${Date.now()}`,
            url: activeTab.url,
            title: activeTab.title || getHostLabel(activeTab.url),
            addedAt: Date.now(),
          },
          ...current,
        ];
    setBookmarks(next);
    api.saveBrowserData({ bookmarks: next }).catch(() => {});
    onNotify(exists ? 'Bookmark removed' : 'Bookmarked page');
  }, [activeTab, onNotify]);

  const toggleAdblock = useCallback(
    (val: boolean) => {
      if (!activeTab) return;
      const reloadUrl = isNewTabUrl(activeTab.url) ? NEWTAB_URL : activeTab.url;
      lastIntentionalNavRef.current = Date.now();
      updateTab(activeTab.id, {
        adblockEnabled: val,
        initialUrl: reloadUrl,
        reloadNonce: (activeTab.reloadNonce || 0) + 1,
      });
    },
    [activeTab, updateTab]
  );

  const updatePrefs = useCallback(
    (patch: Partial<BrowserPrefs>) => {
      const prev = browserPrefsRef.current;
      const next: BrowserPrefs = { ...prev, ...patch };
      setBrowserPrefs(next);
      api.saveBrowserData({ prefs: next }).catch(() => {});

      const scriptChanged =
        prev.autoMute !== next.autoMute ||
        prev.autoSkipGates !== next.autoSkipGates ||
        prev.strictPopupLock !== next.strictPopupLock;
      if (scriptChanged && activeTab && !isNewTabUrl(activeTab.url)) {
        lastIntentionalNavRef.current = Date.now();
        updateTab(activeTab.id, {
          initialUrl: activeTab.url,
          reloadNonce: (activeTab.reloadNonce || 0) + 1,
        });
      }
    },
    [activeTab, updateTab]
  );

  const addSpeedDial = useCallback(
    (dial: Omit<SpeedDialItem, 'id' | 'short'>) => {
      const entry: SpeedDialItem = {
        ...dial,
        id: `dial-${Date.now()}`,
        short: makeShortBadge(dial.label),
      };
      setSpeedDials((prev) => {
        const next = [...prev, entry];
        api.saveBrowserData({ speed_dials: next }).catch(() => {});
        return next;
      });
      onNotify(`Added "${entry.label}"`);
    },
    [onNotify]
  );

  const removeSpeedDial = useCallback((id: string) => {
    setSpeedDials((prev) => {
      const next = prev.filter((d) => d.id !== id);
      api.saveBrowserData({ speed_dials: next }).catch(() => {});
      return next;
    });
  }, []);

  const moveSpeedDial = useCallback((id: string, delta: -1 | 1) => {
    setSpeedDials((prev) => {
      const idx = prev.findIndex((d) => d.id === id);
      if (idx < 0) return prev;
      const targetIdx = idx + delta;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      api.saveBrowserData({ speed_dials: next }).catch(() => {});
      return next;
    });
  }, []);

  const toggleDesktopMode = useCallback(() => {
    if (!activeTab) return;
    const nextDesktop = !activeTab.desktopMode;
    const reloadUrl = isNewTabUrl(activeTab.url) ? NEWTAB_URL : activeTab.url;
    updateTab(activeTab.id, {
      desktopMode: nextDesktop,
      initialUrl: reloadUrl,
      reloadNonce: (activeTab.reloadNonce || 0) + 1,
    });
    onNotify(nextDesktop ? 'Desktop site enabled' : 'Mobile site enabled');
  }, [activeTab, onNotify, updateTab]);

  const removeBookmark = useCallback((id: string) => {
    setBookmarks((prev) => {
      const next = prev.filter((b) => b.id !== id);
      api.saveBrowserData({ bookmarks: next }).catch(() => {});
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    api.saveBrowserData({ history: [] }).catch(() => {});
    onNotify('Browsing history cleared');
  }, [onNotify]);

  // Hardware back button handling
  useEffect(() => {
    if (!isActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mediaSheetOpen) {
        setMediaSheetOpen(false);
        return true;
      }
      if (shieldsOpen) {
        setShieldsOpen(false);
        return true;
      }
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (tabsModalOpen) {
        setTabsModalOpen(false);
        return true;
      }
      if (bookmarksOpen) {
        setBookmarksOpen(false);
        return true;
      }
      if (historyOpen) {
        setHistoryOpen(false);
        return true;
      }
      if (findOpen) {
        setFindOpen(false);
        return true;
      }
      if (activeTab && !isNewTabUrl(activeTab.url) && activeTab.canGoBack) {
        webViewRefs.current[activeTab.id]?.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [
    isActive,
    activeTab,
    mediaSheetOpen,
    shieldsOpen,
    menuOpen,
    tabsModalOpen,
    bookmarksOpen,
    historyOpen,
    findOpen,
  ]);

  const rankedSniffed = useMemo(() => {
    if (!activeTab || isNewTabUrl(activeTab.url)) return [];
    return rankAndDedupeSniffedMedia(sniffedByTab[activeTab.id] || []);
  }, [activeTab, sniffedByTab]);

  const handleWebViewMessage = useCallback(
    (tabId: string, desktopMode: boolean | undefined, tabUrl: string, ev: WebViewMessageEvent) => {
      try {
        const msg = JSON.parse(ev.nativeEvent.data);
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'BLOCKED') {
          incrementBlocked(tabId);
          return;
        }
        if (msg.type === 'BLOCKED_REDIRECT' && typeof msg.url === 'string') {
          incrementBlocked(tabId);
          showBlockedRedirectBanner(msg.url);
          return;
        }
        if (msg.type === 'SCROLL_DIR') {
          if (tabId === activeTabRef.current?.id) {
            setBottomBarHidden(Boolean(msg.hidden));
          }
          return;
        }
        if (msg.type === 'VIDEO_STATE') {
          playingByTabRef.current[tabId] = Boolean(msg.playing);
          syncScreenAwake();
          return;
        }
        if (msg.type === 'OPEN_TAB' && typeof msg.url === 'string') {
          openNewTab(msg.url, Boolean(tabs.find((t) => t.id === tabId)?.isPrivate));
          return;
        }
        if (msg.type === 'MEDIA_FOUND' && typeof msg.url === 'string') {
          const kind = msg.kind || classifySniffedMediaKind(msg.url);
          if (!kind) return;
          const ua = desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;
          const resolvedPageUrl = String(msg.pageUrl || tabUrl);
          let resolvedOrigin = typeof msg.pageOrigin === 'string' ? msg.pageOrigin : '';
          if (!resolvedOrigin) {
            try {
              resolvedOrigin = new URL(resolvedPageUrl).origin;
            } catch {
              resolvedOrigin = '';
            }
          }
          const headers: Record<string, string> = {
            Referer: resolvedPageUrl,
            'User-Agent': ua,
            Accept: '*/*',
          };
          if (resolvedOrigin) {
            headers.Origin = resolvedOrigin;
          }
          const item: SniffedMediaItem = {
            url: msg.url,
            kind,
            title: String(msg.title || getHostLabel(tabUrl) || 'Web Video'),
            pageUrl: resolvedPageUrl,
            detectedAt: Date.now(),
            headers,
            height: typeof msg.height === 'number' ? msg.height : undefined,
            qualityLabel: typeof msg.qualityLabel === 'string' ? msg.qualityLabel : undefined,
            bitrateKbps: typeof msg.bitrateKbps === 'number' ? msg.bitrateKbps : undefined,
            sizeBytes: typeof msg.sizeBytes === 'number' ? msg.sizeBytes : undefined,
            isMaster: typeof msg.isMaster === 'boolean' ? msg.isMaster : undefined,
            isPrimaryPlayer: Boolean(msg.isPrimaryPlayer),
          };
          setSniffedByTab((prev) => {
            const existing = prev[tabId] || [];
            if (existing.some((x) => x.url === item.url)) return prev;
            return { ...prev, [tabId]: [...existing, item] };
          });
        }
      } catch {
        // ignore non-JSON WebView messages
      }
    },
    [incrementBlocked, openNewTab, showBlockedRedirectBanner, syncScreenAwake, tabs]
  );

  const folderTabs = useMemo(() => {
    const names = new Set<string>(['All']);
    for (const d of speedDials) {
      if (d.folder?.trim()) names.add(d.folder.trim());
    }
    return Array.from(names);
  }, [speedDials]);

  const hasCustomFolders = useMemo(
    () => folderTabs.some((f) => f !== 'All' && f !== 'Videos' && f !== 'General'),
    [folderTabs]
  );

  const visibleSpeedDials = useMemo(() => {
    if (!hasCustomFolders || selectedFolder === 'All') return speedDials;
    return speedDials.filter((d) => (d.folder || 'General') === selectedFolder);
  }, [hasCustomFolders, selectedFolder, speedDials]);

  const runFind = useCallback(
    (backward: boolean) => {
      if (!activeTab || !findQuery.trim()) return;
      const safe = JSON.stringify(findQuery);
      webViewRefs.current[activeTab.id]?.injectJavaScript(
        `try { window.find(${safe}, false, ${backward ? 'true' : 'false'}, true, false, false, false); } catch(e) {}; true;`
      );
    },
    [activeTab, findQuery]
  );

  const injectedScriptOn = useMemo(
    () =>
      buildAdblockAndSnifferScript({
        adblockEnabled: true,
        autoMute: browserPrefs.autoMute,
        autoSkipGates: browserPrefs.autoSkipGates,
        strictPopupLock: browserPrefs.strictPopupLock,
      }),
    [browserPrefs.autoMute, browserPrefs.autoSkipGates, browserPrefs.strictPopupLock]
  );

  const injectedScriptOff = useMemo(
    () =>
      buildAdblockAndSnifferScript({
        adblockEnabled: false,
        autoMute: browserPrefs.autoMute,
        autoSkipGates: browserPrefs.autoSkipGates,
        strictPopupLock: browserPrefs.strictPopupLock,
      }),
    [browserPrefs.autoMute, browserPrefs.autoSkipGates, browserPrefs.strictPopupLock]
  );

  const isHttps = Boolean(activeTab && /^https:\/\//i.test(activeTab.url));
  const isNtp = !activeTab || isNewTabUrl(activeTab.url);
  const estimatedDataSavedBytes = (lifetimeBlocked || 0) * 180 * 1024;

  useEffect(() => {
    setBottomBarHidden(false);
  }, [resolvedActiveId, isNtp]);

  return (
    <View style={styles.root}>
      {/* Unified Browser Omnibox Header */}
      <View style={[styles.omniboxRow, activeTab?.isPrivate && styles.omniboxRowPrivate]}>
        <View
          style={[
            styles.omniboxPill,
            omniboxFocused && styles.omniboxPillFocused,
            activeTab?.isPrivate && styles.omniboxPillPrivate,
          ]}
        >
          <View style={styles.omniboxLeadingIcon}>
            {activeTab?.isPrivate ? (
              <EyeOff size={15} color="#c084fc" />
            ) : isNtp ? (
              <Search size={15} color="#7dd3fc" />
            ) : isHttps ? (
              <Lock size={14} color="#34d399" />
            ) : (
              <Globe size={14} color="#f59e0b" />
            )}
          </View>

          <TextInput
            ref={omniboxInputRef}
            style={styles.omniboxInput}
            value={omniboxFocused ? omniboxText : isNtp ? '' : getHostLabel(activeTab.url)}
            placeholder={
              quickSearchSiteHost
                ? `Search ${quickSearchSiteHost}...`
                : activeTab?.isPrivate
                ? 'Search privately or enter URL'
                : `Search (${SEARCH_ENGINES[browserPrefs.searchEngine]?.short || 'DDG'}) or enter URL`
            }
            placeholderTextColor="#71717a"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="web-search"
            returnKeyType="go"
            selectTextOnFocus
            onFocus={() => {
              if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
              setOmniboxFocused(true);
              setOmniboxText(isNtp ? '' : activeTab.url);
            }}
            onBlur={() => {
              if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
              omniboxBlurTimerRef.current = setTimeout(() => setOmniboxFocused(false), 160);
            }}
            onChangeText={setOmniboxText}
            onSubmitEditing={() => {
              setOmniboxFocused(false);
              if (activeTab && omniboxText.trim()) {
                navigateTab(activeTab.id, omniboxText, quickSearchSiteHost || undefined);
              }
            }}
          />

          {quickSearchSiteHost && (omniboxFocused || isNtp) ? (
            <TouchableOpacity
              onPress={() => setQuickSearchSiteHost(null)}
              style={styles.siteScopeBadge}
              hitSlop={6}
            >
              <Text style={styles.siteScopeBadgeText} numberOfLines={1}>
                {quickSearchSiteHost.replace(/^www\./, '').split('.')[0]} ×
              </Text>
            </TouchableOpacity>
          ) : null}

          {omniboxFocused && omniboxText.length > 0 ? (
            <TouchableOpacity onPress={() => setOmniboxText('')} style={styles.omniboxActionBtn}>
              <X size={15} color="#a1a1aa" />
            </TouchableOpacity>
          ) : !isNtp ? (
            <TouchableOpacity
              onPress={() => {
                if (!activeTab) return;
                if (activeTab.loading) {
                  webViewRefs.current[activeTab.id]?.stopLoading();
                  updateTab(activeTab.id, { loading: false });
                } else {
                  webViewRefs.current[activeTab.id]?.reload();
                }
              }}
              style={styles.omniboxActionBtn}
            >
              {activeTab.loading ? (
                <X size={15} color="#e4e4e7" />
              ) : (
                <RotateCw size={14} color="#a1a1aa" />
              )}
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Ad Shield Button */}
        <TouchableOpacity
          onPress={() => setShieldsOpen(true)}
          style={[
            styles.shieldsBtn,
            activeTab?.adblockEnabled ? styles.shieldsBtnOn : styles.shieldsBtnOff,
          ]}
          accessibilityLabel="Ad Shield"
        >
          {activeTab?.adblockEnabled ? (
            <Shield size={18} color="#a78bfa" fill="rgba(167,139,250,0.22)" />
          ) : (
            <ShieldOff size={18} color="#71717a" />
          )}
          {(activeTab?.blockedCount || 0) > 0 && (
            <View style={styles.shieldsCountPill}>
              <Text style={styles.shieldsCountText}>
                {activeTab.blockedCount > 99 ? '99+' : activeTab.blockedCount}
              </Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* Focus-Only Search Engine & Site Scope Chips */}
      {omniboxFocused && (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          style={styles.focusChipScroll}
          contentContainerStyle={styles.focusChipRow}
        >
          {(['ddg', 'yandex', 'bing', 'google'] as SearchEngineId[]).map((engId) => {
            const active = browserPrefs.searchEngine === engId;
            return (
              <TouchableOpacity
                key={engId}
                onPress={() => {
                  if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
                  updatePrefs({ searchEngine: engId });
                  omniboxInputRef.current?.focus();
                }}
                style={[styles.enginePill, active && styles.enginePillActive]}
              >
                <Text style={[styles.enginePillText, active && styles.enginePillTextActive]}>
                  {SEARCH_ENGINES[engId].short}
                </Text>
              </TouchableOpacity>
            );
          })}
          <View style={styles.engineDivider} />
          <TouchableOpacity
            onPress={() => {
              if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
              setQuickSearchSiteHost(null);
              omniboxInputRef.current?.focus();
            }}
            style={[styles.enginePill, !quickSearchSiteHost && styles.enginePillSiteActive]}
          >
            <Text style={[styles.enginePillText, !quickSearchSiteHost && styles.enginePillSiteTextActive]}>
              All Web
            </Text>
          </TouchableOpacity>
          {speedDials.slice(0, 5).map((d) => {
            const host = getHostLabel(d.url);
            const isSel = quickSearchSiteHost === host;
            return (
              <TouchableOpacity
                key={d.id}
                onPress={() => {
                  if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
                  setQuickSearchSiteHost(isSel ? null : host);
                  omniboxInputRef.current?.focus();
                }}
                style={[styles.enginePill, isSel && styles.enginePillSiteActive]}
              >
                <Text style={[styles.enginePillText, isSel && styles.enginePillSiteTextActive]}>
                  {d.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Thin Violet Load Progress */}
      {activeTab?.loading && !isNtp && (
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${Math.max(8, Math.min(100, Math.round((activeTab.progress || 0.2) * 100)))}%` },
            ]}
          />
        </View>
      )}

      {/* Find in Page Bar */}
      {findOpen && (
        <View style={styles.findBar}>
          <Search size={14} color="#a1a1aa" />
          <TextInput
            style={styles.findInput}
            value={findQuery}
            onChangeText={setFindQuery}
            placeholder="Find in page..."
            placeholderTextColor="#71717a"
            autoFocus
            returnKeyType="search"
            onSubmitEditing={() => runFind(false)}
          />
          <TouchableOpacity onPress={() => runFind(true)} style={styles.findBtn}>
            <ChevronUp size={16} color="#e4e4e7" />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => runFind(false)} style={styles.findBtn}>
            <ChevronDown size={16} color="#e4e4e7" />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setFindOpen(false)} style={styles.findBtn}>
            <X size={16} color="#a1a1aa" />
          </TouchableOpacity>
        </View>
      )}

      {/* Main Content Stage: Speed Dial New Tab OR Live WebView(s) */}
      <View style={styles.webStage}>
        {tabs.map((tab) => {
          const isCurrent = tab.id === activeTab?.id;
          const tabIsNtp = isNewTabUrl(tab.url);

          if (tabIsNtp) {
            if (!isCurrent) return null;
            return (
              <ScrollView
                key={tab.id}
                style={[styles.ntpCanvas, tab.isPrivate && styles.ntpCanvasPrivate]}
                contentContainerStyle={styles.ntpContent}
                showsVerticalScrollIndicator={false}
              >
                {/* Slim 1-Line Ad Shield Pill */}
                <TouchableOpacity
                  onPress={() => setShieldsOpen(true)}
                  activeOpacity={0.8}
                  style={[styles.shieldSlimPill, tab.isPrivate && styles.shieldSlimPillPrivate]}
                >
                  {tab.isPrivate ? (
                    <EyeOff size={14} color="#c084fc" />
                  ) : (
                    <ShieldCheck size={14} color="#a78bfa" />
                  )}
                  <Text style={styles.shieldSlimTitle}>
                    {tab.isPrivate ? 'Private' : 'Ad Shield'}
                  </Text>
                  <Text style={styles.shieldSlimStats} numberOfLines={1}>
                    {lifetimeBlocked} blocked · {formatBytes(estimatedDataSavedBytes)} saved
                  </Text>
                  <ChevronRight size={14} color="#71717a" />
                </TouchableOpacity>

                {/* Clean 4-Column Top Sites Grid */}
                <View style={styles.ntpHeaderRow}>
                  <Text style={styles.ntpSectionTitle}>Top Sites</Text>
                  <TouchableOpacity
                    onPress={() => setEditingDials((v) => !v)}
                    style={[styles.ntpActionBtn, editingDials && styles.ntpActionBtnActive]}
                  >
                    {editingDials ? (
                      <Check size={12} color="#ffffff" />
                    ) : (
                      <Pencil size={12} color="#a1a1aa" />
                    )}
                    <Text
                      style={[
                        styles.ntpActionText,
                        editingDials && { color: '#ffffff' },
                      ]}
                    >
                      {editingDials ? 'Done' : 'Edit'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {hasCustomFolders && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.folderPillRow}
                  >
                    {folderTabs.map((fname) => {
                      const active = selectedFolder === fname;
                      return (
                        <TouchableOpacity
                          key={fname}
                          onPress={() => setSelectedFolder(fname)}
                          style={[styles.folderPill, active && styles.folderPillActive]}
                        >
                          <Text style={[styles.folderPillText, active && styles.folderPillTextActive]}>
                            {fname}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}

                <View style={styles.dialGrid}>
                  {visibleSpeedDials.map((dial) => (
                    <View key={dial.id} style={styles.dialTileWrap}>
                      <TouchableOpacity
                        style={styles.dialTile}
                        onPress={() => {
                          if (!editingDials) navigateTab(tab.id, dial.url);
                        }}
                        onLongPress={() => setEditingDials(true)}
                        activeOpacity={0.8}
                      >
                        <View style={[styles.dialAvatar, { backgroundColor: dial.color }]}>
                          <Text style={styles.dialAvatarText}>{dial.short}</Text>
                        </View>
                        <Text style={styles.dialLabel} numberOfLines={1}>
                          {dial.label}
                        </Text>
                      </TouchableOpacity>

                      {editingDials && (
                        <>
                          <TouchableOpacity
                            onPress={() => removeSpeedDial(dial.id)}
                            style={styles.dialRemoveBtn}
                            hitSlop={6}
                          >
                            <X size={11} color="#ffffff" />
                          </TouchableOpacity>
                          <View style={styles.dialOrderBar}>
                            <TouchableOpacity
                              onPress={() => moveSpeedDial(dial.id, -1)}
                              style={styles.dialOrderBtn}
                              hitSlop={6}
                            >
                              <ChevronLeft size={12} color="#e4e4e7" />
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => moveSpeedDial(dial.id, 1)}
                              style={styles.dialOrderBtn}
                              hitSlop={6}
                            >
                              <ChevronRight size={12} color="#e4e4e7" />
                            </TouchableOpacity>
                          </View>
                        </>
                      )}
                    </View>
                  ))}

                  <View style={styles.dialTileWrap}>
                    <TouchableOpacity
                      style={[styles.dialTile, styles.dialAddTile]}
                      onPress={() => setAddDialOpen(true)}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.dialAvatar, styles.dialAddAvatar]}>
                        <Plus size={20} color="#c4b5fd" />
                      </View>
                      <Text style={[styles.dialLabel, { color: '#c4b5fd' }]} numberOfLines={1}>
                        Add Site
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Saved Bookmarks */}
                {bookmarks.length > 0 && (
                  <>
                    <Text style={styles.ntpSectionTitle}>Bookmarks</Text>
                    <View style={styles.dialGrid}>
                      {bookmarks.slice(0, 8).map((bm) => (
                        <View key={bm.id} style={styles.dialTileWrap}>
                          <TouchableOpacity
                            style={styles.dialTile}
                            onPress={() => navigateTab(tab.id, bm.url)}
                            activeOpacity={0.8}
                          >
                            <View style={[styles.dialAvatar, { backgroundColor: '#27273a' }]}>
                              <Bookmark size={18} color="#a78bfa" />
                            </View>
                            <Text style={styles.dialLabel} numberOfLines={1}>
                              {bm.title}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  </>
                )}
              </ScrollView>
            );
          }

          return (
            <View
              key={`${tab.id}-${tab.reloadNonce || 0}`}
              style={[styles.webWrap, !isCurrent && styles.hiddenWebView]}
              pointerEvents={isCurrent ? 'auto' : 'none'}
            >
              <WebView
                ref={(el) => {
                  webViewRefs.current[tab.id] = el;
                }}
                source={{ uri: tab.initialUrl }}
                userAgent={tab.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA}
                incognito={Boolean(tab.isPrivate)}
                javaScriptEnabled
                domStorageEnabled
                allowsInlineMediaPlayback
                allowsFullscreenVideo
                mediaPlaybackRequiresUserAction={false}
                mixedContentMode="compatibility"
                setSupportMultipleWindows={false}
                injectedJavaScriptBeforeContentLoaded={
                  tab.adblockEnabled ? injectedScriptOn : injectedScriptOff
                }
                injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
                injectedJavaScriptForMainFrameOnly={false}
                onLoadStart={() => updateTab(tab.id, { loading: true, error: null, progress: 0.15 })}
                onLoadProgress={(ev) =>
                  updateTab(tab.id, { progress: ev.nativeEvent.progress || 0.3 })
                }
                onLoadEnd={() => {
                  updateTab(tab.id, { loading: false, progress: 1 });
                  syncNativeBlockedDelta(tab.id);
                }}
                onError={(ev) =>
                  updateTab(tab.id, {
                    loading: false,
                    error: ev.nativeEvent.description || 'Failed to load page',
                  })
                }
                onNavigationStateChange={(nav: WebViewNavigation) => {
                  const nextBase = (nav.url || '').split('#')[0];
                  const prevBase = pageBaseByTabRef.current[tab.id];
                  if (nextBase && prevBase && nextBase !== prevBase) {
                    setSniffedByTab((prev) =>
                      prev[tab.id]?.length ? { ...prev, [tab.id]: [] } : prev
                    );
                  }
                  if (nextBase) pageBaseByTabRef.current[tab.id] = nextBase;

                  const cleanTitle = nav.title || getHostLabel(nav.url);
                  updateTab(tab.id, {
                    url: nav.url,
                    title: cleanTitle,
                    canGoBack: nav.canGoBack,
                    canGoForward: nav.canGoForward,
                    loading: nav.loading,
                  });
                  if (!nav.loading && nav.url && !isNewTabUrl(nav.url)) {
                    pushHistory(nav.url, cleanTitle, tab.isPrivate);
                  }
                }}
                onShouldStartLoadWithRequest={(req) => {
                  const u = req.url || '';
                  if (allowOnceUrlRef.current && allowOnceUrlRef.current === u) {
                    allowOnceUrlRef.current = null;
                    return true;
                  }
                  if (!u || u.startsWith('http://') || u.startsWith('https://')) {
                    if (tab.adblockEnabled && isBlockedRequest(u, getHostLabel(tab.url))) {
                      incrementBlocked(tab.id);
                      return false;
                    }
                    const isIntentional = Date.now() - lastIntentionalNavRef.current < 4000;
                    const isTopFrame = req.isTopFrame !== false;
                    if (
                      isTopFrame &&
                      shouldBlockStrictRedirect(u, tab.url, {
                        strictMode: browserPrefsRef.current.strictPopupLock,
                        isIntentionalNav: isIntentional,
                      })
                    ) {
                      incrementBlocked(tab.id);
                      showBlockedRedirectBanner(u);
                      return false;
                    }
                    return true;
                  }
                  if (u.startsWith('about:') || u.startsWith('blob:') || u.startsWith('data:')) {
                    return true;
                  }
                  return false;
                }}
                onFileDownload={({ nativeEvent }) => {
                  const dlUrl = nativeEvent?.downloadUrl;
                  if (dlUrl) {
                    const ua = tab.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;
                    let origin = '';
                    try {
                      origin = new URL(tab.url).origin;
                    } catch {
                      origin = '';
                    }
                    const dlHeaders: Record<string, string> = {
                      Referer: tab.url,
                      'User-Agent': ua,
                      Accept: '*/*',
                    };
                    if (origin) dlHeaders.Origin = origin;
                    onStartDownload(dlUrl, tab.title || 'Download', dlHeaders);
                    onNotify('Download queued');
                  }
                }}
                onMessage={(ev) => handleWebViewMessage(tab.id, tab.desktopMode, tab.url, ev)}
              />

              {tab.error && (
                <View style={styles.errorBanner}>
                  <Text style={styles.errorText} numberOfLines={2}>
                    {tab.error}
                  </Text>
                  <TouchableOpacity
                    onPress={() => webViewRefs.current[tab.id]?.reload()}
                    style={styles.retryBtn}
                  >
                    <Text style={styles.retryBtnText}>Reload</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })}

        {/* Blocked Cross-Domain Redirect Banner */}
        {blockedRedirect && (
          <View
            style={[
              styles.redirectBanner,
              rankedSniffed.length > 0 && { bottom: 68, right: 12 },
            ]}
          >
            <Lock size={14} color="#c4b5fd" />
            <Text style={styles.redirectBannerText} numberOfLines={1}>
              Blocked redirect to {blockedRedirect.host}
            </Text>
            <TouchableOpacity
              onPress={() => {
                const target = blockedRedirect.url;
                setBlockedRedirect(null);
                allowOnceUrlRef.current = target;
                if (activeTab) navigateTab(activeTab.id, target);
              }}
              style={styles.redirectOpenBtn}
            >
              <Text style={styles.redirectOpenText}>Open</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setBlockedRedirect(null)} hitSlop={8}>
              <X size={14} color="#a1a1aa" />
            </TouchableOpacity>
          </View>
        )}

        {/* Combined Floating Media Split Pill (Play in App | Download Sheet) */}
        {rankedSniffed.length > 0 && (
          <View style={styles.mediaSplitPill}>
            <TouchableOpacity
              style={styles.mediaSplitPlayHalf}
              activeOpacity={0.85}
              onPress={async () => {
                const top = rankedSniffed[0];
                if (!top) return;
                const cookieStr = await nativeBrowserBridge.getCookiesForUrl(top.pageUrl || top.url);
                const headers: Record<string, string> = { ...(top.headers || {}) };
                if (cookieStr) headers.Cookie = cookieStr;
                onLaunchPlayer({
                  uri: top.url,
                  title: top.title || 'Web Video',
                  subtitle: top.qualityLabel || top.kind.toUpperCase(),
                  downloadUrl: top.url,
                  headers,
                });
              }}
              accessibilityLabel="Watch detected video in native App Player"
            >
              <Play size={13} color="#09090b" fill="#09090b" />
              <Text style={styles.mediaSplitPlayText}>
                {rankedSniffed[0]?.qualityLabel ? `Watch ${rankedSniffed[0].qualityLabel}` : 'Play'}
              </Text>
            </TouchableOpacity>
            <View style={styles.mediaSplitDivider} />
            <TouchableOpacity
              testID="browser-download-fab"
              style={styles.mediaSplitDlHalf}
              onPress={() => setMediaSheetOpen(true)}
              activeOpacity={0.85}
              accessibilityLabel={`${rankedSniffed.length} downloadable videos detected`}
            >
              <Download size={16} color="#ffffff" />
              <View style={styles.mediaSplitCountBadge}>
                <Text style={styles.mediaSplitCountText}>{rankedSniffed.length}</Text>
              </View>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Bottom Navigation Toolbar (auto-hides on downward scroll on live pages) */}
      {(!bottomBarHidden || isNtp) && (
        <View style={[styles.bottomBar, activeTab?.isPrivate && styles.bottomBarPrivate]}>
          <TouchableOpacity
            style={styles.bottomBtn}
            disabled={!activeTab?.canGoBack}
            onPress={() => {
              if (activeTab?.canGoBack) webViewRefs.current[activeTab.id]?.goBack();
            }}
          >
            <ChevronLeft size={22} color={activeTab?.canGoBack ? '#f4f4f5' : '#52525b'} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.bottomBtn}
            disabled={!activeTab?.canGoForward}
            onPress={() => webViewRefs.current[activeTab.id]?.goForward()}
          >
            <ChevronRight size={22} color={activeTab?.canGoForward ? '#f4f4f5' : '#52525b'} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.bottomBtn}
            onPress={() => activeTab && navigateTab(activeTab.id, NEWTAB_URL)}
          >
            <House size={20} color="#e4e4e7" />
          </TouchableOpacity>

          {/* Tab Switcher Counter */}
          <TouchableOpacity
            style={styles.bottomBtn}
            onPress={() => setTabsModalOpen(true)}
            accessibilityLabel="Open tabs"
          >
            <View
              style={[
                styles.tabCountSquare,
                activeTab?.isPrivate && { borderColor: '#c084fc' },
              ]}
            >
              <Text
                style={[
                  styles.tabCountSquareText,
                  activeTab?.isPrivate && { color: '#e9d5ff' },
                ]}
              >
                {tabs.length}
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.bottomBtn}
            onPress={() => setMenuOpen(true)}
            accessibilityLabel="Browser menu"
          >
            <Ellipsis size={21} color="#e4e4e7" />
          </TouchableOpacity>
        </View>
      )}

      <BrowserModals
        tabs={tabs}
        activeTab={activeTab}
        lifetimeBlocked={lifetimeBlocked}
        sniffedByTab={sniffedByTab}
        rankedSniffed={rankedSniffed}
        bookmarks={bookmarks}
        history={history}
        isBookmarked={isBookmarked}
        browserPrefs={browserPrefs}
        shieldsOpen={shieldsOpen}
        onCloseShields={() => setShieldsOpen(false)}
        tabsModalOpen={tabsModalOpen}
        onCloseTabsModal={() => setTabsModalOpen(false)}
        menuOpen={menuOpen}
        onCloseMenu={() => setMenuOpen(false)}
        bookmarksOpen={bookmarksOpen}
        onCloseBookmarks={() => setBookmarksOpen(false)}
        historyOpen={historyOpen}
        onCloseHistory={() => setHistoryOpen(false)}
        mediaSheetOpen={mediaSheetOpen}
        onCloseMediaSheet={() => setMediaSheetOpen(false)}
        addDialOpen={addDialOpen}
        onCloseAddDial={() => setAddDialOpen(false)}
        onToggleAdblock={toggleAdblock}
        onUpdatePrefs={updatePrefs}
        onAddSpeedDial={addSpeedDial}
        onToggleDesktopMode={toggleDesktopMode}
        onSelectTab={setActiveTabId}
        onOpenNewTab={openNewTab}
        onCloseTab={closeTab}
        onToggleBookmark={toggleBookmark}
        onOpenBookmarks={() => setBookmarksOpen(true)}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenFind={() => setFindOpen(true)}
        onNavigateTab={navigateTab}
        onRemoveBookmark={removeBookmark}
        onClearHistory={clearHistory}
        onLaunchPlayer={onLaunchPlayer}
        onStartDownload={onStartDownload}
        onNotify={onNotify}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#09090d',
  },
  omniboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#09090d',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  omniboxRowPrivate: {
    backgroundColor: '#120a1e',
  },
  omniboxPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 15,
    backgroundColor: '#151520',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  omniboxPillFocused: {
    borderColor: 'rgba(56,189,248,0.5)',
    backgroundColor: '#191926',
  },
  omniboxPillPrivate: {
    backgroundColor: '#221634',
    borderColor: 'rgba(192,132,252,0.35)',
  },
  omniboxLeadingIcon: {
    marginRight: 8,
  },
  omniboxInput: {
    flex: 1,
    color: '#fafafa',
    fontSize: 13.5,
    paddingVertical: 0,
  },
  omniboxActionBtn: {
    padding: 5,
    marginLeft: 4,
  },
  shieldsBtn: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    borderWidth: 1,
  },
  shieldsBtnOn: {
    backgroundColor: 'rgba(167,139,250,0.14)',
    borderColor: 'rgba(167,139,250,0.32)',
  },
  shieldsBtnOff: {
    backgroundColor: '#151520',
    borderColor: 'rgba(255,255,255,0.08)',
  },
  shieldsCountPill: {
    position: 'absolute',
    top: 1,
    right: 0,
    minWidth: 16,
    height: 15,
    borderRadius: 8,
    backgroundColor: '#7c3aed',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  shieldsCountText: {
    color: '#ffffff',
    fontSize: 9,
    fontWeight: '800',
  },
  progressTrack: {
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#a78bfa',
  },
  findBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#1c1c26',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  findInput: {
    flex: 1,
    color: '#fafafa',
    fontSize: 13,
    paddingVertical: 2,
  },
  findBtn: {
    padding: 4,
  },
  webStage: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#09090d',
  },
  webWrap: {
    ...StyleSheet.absoluteFillObject,
  },
  hiddenWebView: {
    opacity: 0,
    zIndex: -1,
  },
  ntpCanvas: {
    flex: 1,
    backgroundColor: '#09090d',
  },
  ntpCanvasPrivate: {
    backgroundColor: '#120a1e',
  },
  ntpContent: {
    padding: 16,
    paddingBottom: 28,
    gap: 14,
  },
  siteScopeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(16,185,129,0.2)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.45)',
    marginRight: 4,
    maxWidth: 88,
  },
  siteScopeBadgeText: {
    color: '#a7f3d0',
    fontSize: 10.5,
    fontWeight: '800',
  },
  focusChipScroll: {
    maxHeight: 42,
    backgroundColor: '#0c0c12',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  focusChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  shieldSlimPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: '#13131d',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.24)',
  },
  shieldSlimPillPrivate: {
    backgroundColor: '#191029',
    borderColor: 'rgba(192,132,252,0.32)',
  },
  shieldSlimTitle: {
    color: '#fafafa',
    fontSize: 12.5,
    fontWeight: '800',
  },
  shieldSlimStats: {
    flex: 1,
    color: '#a1a1aa',
    fontSize: 11.5,
    fontWeight: '600',
  },
  ntpSectionTitle: {
    color: '#d4d4d8',
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginTop: 2,
  },
  dialGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dialTileWrap: {
    width: '23%',
    position: 'relative',
  },
  dialTile: {
    width: '100%',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 14,
    backgroundColor: '#13131d',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    gap: 6,
  },
  dialAddTile: {
    borderStyle: 'dashed',
    borderColor: 'rgba(167,139,250,0.3)',
    backgroundColor: 'rgba(167,139,250,0.05)',
  },
  dialAddAvatar: {
    backgroundColor: 'rgba(167,139,250,0.14)',
  },
  dialRemoveBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#ef4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialOrderBar: {
    position: 'absolute',
    top: 6,
    left: 6,
    flexDirection: 'row',
    gap: 2,
  },
  dialOrderBtn: {
    width: 20,
    height: 20,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ntpHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ntpActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  ntpActionBtnActive: {
    backgroundColor: '#7c3aed',
  },
  ntpActionText: {
    color: '#a1a1aa',
    fontSize: 11,
    fontWeight: '700',
  },
  enginePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  enginePillActive: {
    backgroundColor: 'rgba(124,58,237,0.28)',
    borderColor: 'rgba(167,139,250,0.55)',
  },
  enginePillText: {
    color: '#a1a1aa',
    fontSize: 11,
    fontWeight: '700',
  },
  enginePillTextActive: {
    color: '#ede9fe',
  },
  enginePillSiteActive: {
    backgroundColor: 'rgba(16,185,129,0.2)',
    borderColor: 'rgba(52,211,153,0.45)',
  },
  enginePillSiteTextActive: {
    color: '#a7f3d0',
  },
  engineDivider: {
    width: 1,
    height: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    marginHorizontal: 2,
  },
  folderPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  folderPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#13131d',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  folderPillActive: {
    backgroundColor: 'rgba(167,139,250,0.22)',
    borderColor: 'rgba(167,139,250,0.5)',
  },
  folderPillText: {
    color: '#a1a1aa',
    fontSize: 11.5,
    fontWeight: '700',
  },
  folderPillTextActive: {
    color: '#f4f4f5',
  },
  redirectBanner: {
    position: 'absolute',
    left: 12,
    right: 78,
    bottom: 20,
    backgroundColor: '#1b182a',
    borderColor: 'rgba(167,139,250,0.45)',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    elevation: 6,
  },
  redirectBannerText: {
    flex: 1,
    color: '#e4e4e7',
    fontSize: 11.5,
    fontWeight: '600',
  },
  redirectOpenBtn: {
    backgroundColor: 'rgba(167,139,250,0.22)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  redirectOpenText: {
    color: '#ddd6fe',
    fontSize: 11,
    fontWeight: '800',
  },
  dialAvatar: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialAvatarText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '800',
  },
  dialLabel: {
    color: '#e4e4e7',
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  errorBanner: {
    position: 'absolute',
    left: 12,
    right: 12,
    top: 12,
    backgroundColor: '#271316',
    borderColor: 'rgba(248,113,113,0.45)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  errorText: {
    flex: 1,
    color: '#fecaca',
    fontSize: 12,
  },
  retryBtn: {
    backgroundColor: '#ef4444',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  retryBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  mediaSplitPill: {
    position: 'absolute',
    right: 14,
    bottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 22,
    backgroundColor: '#161622',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.45)',
    overflow: 'hidden',
    elevation: 7,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  mediaSplitPlayHalf: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fafafa',
    height: '100%',
    paddingLeft: 14,
    paddingRight: 12,
  },
  mediaSplitPlayText: {
    color: '#09090b',
    fontSize: 12,
    fontWeight: '800',
  },
  mediaSplitDivider: {
    width: 1,
    height: '100%',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  mediaSplitDlHalf: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#7c3aed',
    height: '100%',
    paddingLeft: 12,
    paddingRight: 13,
  },
  mediaSplitCountBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#10b981',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  mediaSplitCountText: {
    color: '#052e16',
    fontSize: 11,
    fontWeight: '900',
  },
  bottomBar: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    backgroundColor: '#0f0f17',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  bottomBarPrivate: {
    backgroundColor: '#160d24',
  },
  bottomBtn: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabCountSquare: {
    width: 21,
    height: 21,
    borderRadius: 5,
    borderWidth: 1.8,
    borderColor: '#e4e4e7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabCountSquareText: {
    color: '#f4f4f5',
    fontSize: 11,
    fontWeight: '800',
  },
});
