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
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

interface SpeedDialItem {
  label: string;
  url: string;
  short: string;
  color: string;
}

const BOOKMARKS_KEY = 'cc_browser_bookmarks_v1';
const HISTORY_KEY = 'cc_browser_history_v1';
const BLOCKED_TOTAL_KEY = 'cc_browser_blocked_total_v1';

const SPEED_DIALS: SpeedDialItem[] = [
  { label: 'Google', url: 'https://www.google.com', short: 'G', color: '#3b82f6' },
  { label: 'YouTube', url: 'https://m.youtube.com', short: 'YT', color: '#ef4444' },
  { label: 'Pornhub', url: 'https://www.pornhub.com', short: 'PH', color: '#f97316' },
  { label: 'TrannyVideosX', url: 'https://trannyvideosx.com', short: 'TVX', color: '#ec4899' },
  { label: 'Trannyteca', url: 'https://www.trannyteca.com', short: 'TT', color: '#a855f7' },
  { label: 'Vimeo', url: 'https://vimeo.com', short: 'VM', color: '#06b6d4' },
];

function formatUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return NEWTAB_URL;
  if (isNewTabUrl(trimmed)) return NEWTAB_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.includes('.') && !trimmed.includes(' ')) return `https://${trimmed}`;
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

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

export function BrowserScreen({ isActive = true, onLaunchPlayer, onStartDownload, onNotify }: BrowserScreenProps) {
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
  const [sniffedByTab, setSniffedByTab] = useState<Record<string, SniffedMediaItem[]>>({});

  // Browser Modals & Drawers
  const [mediaSheetOpen, setMediaSheetOpen] = useState(false);
  const [shieldsOpen, setShieldsOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Find in page
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');

  // Persisted Browser data
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [lifetimeBlocked, setLifetimeBlocked] = useState(0);
  const storageHydratedRef = useRef(false);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const webViewRefs = useRef<Record<string, WebView | null>>({});
  const omniboxInputRef = useRef<TextInput | null>(null);
  const pageBaseByTabRef = useRef<Record<string, string>>({});
  const lastNativeBlockedRef = useRef<number>(0);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const onStartDownloadRef = useRef(onStartDownload);
  onStartDownloadRef.current = onStartDownload;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const lastInterceptedRef = useRef<{ url: string; at: number }>({ url: '', at: 0 });

  useEffect(() => {
    (async () => {
      try {
        const [bmRaw, hsRaw, blkRaw] = await Promise.all([
          AsyncStorage.getItem(BOOKMARKS_KEY),
          AsyncStorage.getItem(HISTORY_KEY),
          AsyncStorage.getItem(BLOCKED_TOTAL_KEY),
        ]);
        if (bmRaw) setBookmarks(JSON.parse(bmRaw));
        if (hsRaw) setHistory(JSON.parse(hsRaw));
        if (blkRaw) setLifetimeBlocked(Number(blkRaw) || 0);
      } catch {
        // ignore storage hydration failures
      } finally {
        storageHydratedRef.current = true;
      }
    })();
  }, []);

  useEffect(() => {
    if (!storageHydratedRef.current) return;
    AsyncStorage.setItem(BLOCKED_TOTAL_KEY, String(lifetimeBlocked)).catch(() => {});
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
      AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const navigateTab = useCallback(
    (tabId: string, rawTarget: string) => {
      const target = formatUrlInput(rawTarget);
      if (isNewTabUrl(target)) {
        updateTab(tabId, {
          url: NEWTAB_URL,
          initialUrl: NEWTAB_URL,
          title: activeTab?.isPrivate ? 'Private Tab' : 'New Tab',
          loading: false,
          error: null,
          canGoBack: false,
        });
        setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
        return;
      }
      setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
      const currentTab = tabsRef.current.find((t) => t.id === tabId);
      updateTab(tabId, {
        initialUrl: target,
        url: target,
        title: getHostLabel(target),
        error: null,
        loading: true,
        progress: 0.15,
        reloadNonce: (currentTab?.reloadNonce || 0) + 1,
      });
    },
    [activeTab?.isPrivate, updateTab]
  );

  const openNewTab = useCallback((url: string = NEWTAB_URL, isPrivate = false) => {
    const nt = makeTab(url, isPrivate);
    setTabs((prev) => [...prev, nt]);
    setActiveTabId(nt.id);
    setTabsModalOpen(false);
    setMenuOpen(false);
  }, []);

  const closeTab = useCallback(
    (id: string) => {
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
    AsyncStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next)).catch(() => {});
    onNotify(exists ? 'Bookmark removed' : 'Bookmarked page');
  }, [activeTab, onNotify]);

  const toggleAdblock = useCallback(
    (val: boolean) => {
      if (!activeTab) return;
      const reloadUrl = isNewTabUrl(activeTab.url) ? NEWTAB_URL : activeTab.url;
      updateTab(activeTab.id, {
        adblockEnabled: val,
        initialUrl: reloadUrl,
        reloadNonce: (activeTab.reloadNonce || 0) + 1,
      });
    },
    [activeTab, updateTab]
  );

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
      AsyncStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    AsyncStorage.removeItem(HISTORY_KEY).catch(() => {});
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
    [incrementBlocked, openNewTab, tabs]
  );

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

  const isHttps = Boolean(activeTab && /^https:\/\//i.test(activeTab.url));
  const isNtp = !activeTab || isNewTabUrl(activeTab.url);
  const estimatedDataSavedBytes = (lifetimeBlocked || 0) * 180 * 1024;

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
            placeholder={activeTab?.isPrivate ? 'Search privately or enter URL' : 'Search or enter website URL'}
            placeholderTextColor="#71717a"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="web-search"
            returnKeyType="go"
            selectTextOnFocus
            onFocus={() => {
              setOmniboxFocused(true);
              setOmniboxText(isNtp ? '' : activeTab.url);
            }}
            onBlur={() => setOmniboxFocused(false)}
            onChangeText={setOmniboxText}
            onSubmitEditing={() => {
              setOmniboxFocused(false);
              if (activeTab) navigateTab(activeTab.id, omniboxText);
            }}
          />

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
                {/* Privacy & Ad Shield Stats Strip */}
                <View style={[styles.shieldStatsCard, tab.isPrivate && styles.shieldStatsCardPrivate]}>
                  <View style={styles.shieldBrandHeader}>
                    <View style={[styles.shieldBadgeDot, tab.isPrivate && styles.shieldBadgeDotPrivate]}>
                      {tab.isPrivate ? (
                        <EyeOff size={15} color="#c084fc" />
                      ) : (
                        <ShieldCheck size={15} color="#a78bfa" />
                      )}
                    </View>
                    <Text style={styles.shieldWordmark}>
                      {tab.isPrivate ? 'Private Browsing' : 'Ad Shield'}
                    </Text>
                    <View style={styles.shieldFilterPill}>
                      <Text style={styles.shieldFilterPillText}>45K+ Filters</Text>
                    </View>
                  </View>
                  <View style={styles.shieldStatGrid}>
                    <View style={styles.shieldStatCell}>
                      <Text style={[styles.shieldStatValue, { color: '#a78bfa' }]}>
                        {lifetimeBlocked}
                      </Text>
                      <Text style={styles.shieldStatLabel}>Trackers &amp; ads blocked</Text>
                    </View>
                    <View style={styles.shieldStatDivider} />
                    <View style={styles.shieldStatCell}>
                      <Text style={[styles.shieldStatValue, { color: '#34d399' }]}>
                        {formatBytes(estimatedDataSavedBytes)}
                      </Text>
                      <Text style={styles.shieldStatLabel}>Est. data saved</Text>
                    </View>
                  </View>
                </View>

                {/* Speed Dial Top Sites */}
                <Text style={styles.ntpSectionTitle}>Top Sites</Text>
                <View style={styles.dialGrid}>
                  {SPEED_DIALS.map((dial) => (
                    <TouchableOpacity
                      key={dial.url}
                      style={styles.dialTile}
                      onPress={() => navigateTab(tab.id, dial.url)}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.dialAvatar, { backgroundColor: dial.color }]}>
                        <Text style={styles.dialAvatarText}>{dial.short}</Text>
                      </View>
                      <Text style={styles.dialLabel} numberOfLines={1}>
                        {dial.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Saved Bookmarks */}
                {bookmarks.length > 0 && (
                  <>
                    <Text style={styles.ntpSectionTitle}>Bookmarks</Text>
                    <View style={styles.dialGrid}>
                      {bookmarks.slice(0, 8).map((bm) => (
                        <TouchableOpacity
                          key={bm.id}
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
                injectedJavaScriptBeforeContentLoaded={buildAdblockAndSnifferScript(tab.adblockEnabled)}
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
                  if (!u || u.startsWith('http://') || u.startsWith('https://')) {
                    if (tab.adblockEnabled && isBlockedRequest(u, getHostLabel(tab.url))) {
                      incrementBlocked(tab.id);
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

        {/* Right-Side Circular Floating Download Count Button */}
        {rankedSniffed.length > 0 && (
          <TouchableOpacity
            testID="browser-download-fab"
            style={styles.downloadCircleFab}
            onPress={() => setMediaSheetOpen(true)}
            activeOpacity={0.85}
            accessibilityLabel={`${rankedSniffed.length} downloadable videos detected`}
          >
            <Download size={22} color="#ffffff" />
            <View style={styles.downloadFabCountBadge}>
              <Text style={styles.downloadFabCountText}>{rankedSniffed.length}</Text>
            </View>
          </TouchableOpacity>
        )}
      </View>

      {/* Bottom Navigation Toolbar */}
      <View style={[styles.bottomBar, activeTab?.isPrivate && styles.bottomBarPrivate]}>
        <TouchableOpacity
          style={styles.bottomBtn}
          disabled={!activeTab?.canGoBack && !isNtp}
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

      <BrowserModals
        tabs={tabs}
        activeTab={activeTab}
        lifetimeBlocked={lifetimeBlocked}
        sniffedByTab={sniffedByTab}
        rankedSniffed={rankedSniffed}
        bookmarks={bookmarks}
        history={history}
        isBookmarked={isBookmarked}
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
        onToggleAdblock={toggleAdblock}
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
    paddingBottom: 32,
    gap: 16,
  },
  shieldStatsCard: {
    borderRadius: 20,
    backgroundColor: '#13131d',
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.24)',
    gap: 14,
  },
  shieldStatsCardPrivate: {
    borderColor: 'rgba(192,132,252,0.28)',
    backgroundColor: '#191029',
  },
  shieldBrandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  shieldBadgeDot: {
    width: 28,
    height: 28,
    borderRadius: 10,
    backgroundColor: 'rgba(167,139,250,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shieldBadgeDotPrivate: {
    backgroundColor: 'rgba(192,132,252,0.16)',
  },
  shieldWordmark: {
    flex: 1,
    color: '#f4f4f5',
    fontSize: 14,
    fontWeight: '700',
  },
  shieldFilterPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(52,211,153,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.3)',
  },
  shieldFilterPillText: {
    color: '#6ee7b7',
    fontSize: 10,
    fontWeight: '800',
  },
  shieldStatGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  shieldStatCell: {
    flex: 1,
  },
  shieldStatDivider: {
    width: 1,
    height: 32,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  shieldStatValue: {
    fontSize: 22,
    fontWeight: '800',
  },
  shieldStatLabel: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 2,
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
    gap: 10,
  },
  dialTile: {
    width: '31%',
    paddingVertical: 13,
    paddingHorizontal: 6,
    borderRadius: 16,
    backgroundColor: '#13131d',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    gap: 8,
  },
  dialAvatar: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialAvatarText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800',
  },
  dialLabel: {
    color: '#e4e4e7',
    fontSize: 11.5,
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
  downloadCircleFab: {
    position: 'absolute',
    right: 16,
    bottom: 20,
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#7c3aed',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  downloadFabCountBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#10b981',
    borderWidth: 2,
    borderColor: '#0e0e14',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  downloadFabCountText: {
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
