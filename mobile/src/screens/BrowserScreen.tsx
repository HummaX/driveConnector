import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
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
  CircleCheck,
  Cloud,
  Download,
  Ellipsis,
  EyeOff,
  Flame,
  Globe,
  History,
  House,
  Lock,
  Monitor,
  Play,
  Plus,
  RotateCw,
  Search,
  Share2,
  Shield,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X,
} from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import {
  buildAdblockAndSnifferScript,
  classifySniffedMediaKind,
  DESKTOP_CHROME_UA,
  isBlockedRequest,
  MOBILE_CHROME_UA,
  rankAndDedupeSniffedMedia,
} from '../services/adblock';
import { api } from '../services/api';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { formatBytes } from '../utils/format';

interface BrowserScreenProps {
  isActive?: boolean;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

interface BookmarkItem {
  id: string;
  url: string;
  title: string;
  addedAt: number;
}

interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  visitedAt: number;
}

interface SpeedDialItem {
  label: string;
  url: string;
  short: string;
  color: string;
}

const BRAVE_NEWTAB_URL = 'brave://newtab';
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

function isNewTabUrl(u?: string): boolean {
  const s = (u || '').trim().toLowerCase();
  return !s || s === 'about:blank' || s === BRAVE_NEWTAB_URL;
}

function getHostLabel(u: string): string {
  if (isNewTabUrl(u)) return '';
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
}

function formatUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return BRAVE_NEWTAB_URL;
  if (trimmed.toLowerCase() === BRAVE_NEWTAB_URL || trimmed.toLowerCase() === 'about:blank') {
    return BRAVE_NEWTAB_URL;
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.includes('.') && !trimmed.includes(' ')) return `https://${trimmed}`;
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function makeTab(url: string = BRAVE_NEWTAB_URL, isPrivate = false): BrowserTab {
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
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [makeTab(BRAVE_NEWTAB_URL, false)]);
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

  // Brave Browser Modals & Drawers
  const [mediaSheetOpen, setMediaSheetOpen] = useState(false);
  const [shieldsOpen, setShieldsOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Find in page
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');

  // Persisted Brave data
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [lifetimeBlocked, setLifetimeBlocked] = useState(0);
  const [ingestingUrl, setIngestingUrl] = useState<string | null>(null);
  const [ingestedUrls, setIngestedUrls] = useState<Record<string, boolean>>({});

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
      }
    })();
  }, []);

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
    setLifetimeBlocked((prev) => {
      const next = prev + amount;
      AsyncStorage.setItem(BLOCKED_TOTAL_KEY, String(next)).catch(() => {});
      return next;
    });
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
          url: BRAVE_NEWTAB_URL,
          initialUrl: BRAVE_NEWTAB_URL,
          title: activeTab?.isPrivate ? 'Private Tab' : 'New Tab',
          loading: false,
          error: null,
          canGoBack: false,
        });
        setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
        return;
      }
      setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
      updateTab(tabId, {
        initialUrl: target,
        url: target,
        title: getHostLabel(target),
        error: null,
        loading: true,
        progress: 0.15,
        reloadNonce: (tabs.find((t) => t.id === tabId)?.reloadNonce || 0) + 1,
      });
    },
    [activeTab?.isPrivate, tabs, updateTab]
  );

  const openNewTab = useCallback((url: string = BRAVE_NEWTAB_URL, isPrivate = false) => {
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
      setTabs((prev) => {
        if (prev.length === 1) {
          const fresh = makeTab(BRAVE_NEWTAB_URL, prev[0].isPrivate);
          setActiveTabId(fresh.id);
          return [fresh];
        }
        const idx = prev.findIndex((t) => t.id === id);
        const remaining = prev.filter((t) => t.id !== id);
        if (id === resolvedActiveId) {
          const nextTab = remaining[Math.max(0, idx - 1)] || remaining[0];
          if (nextTab) setActiveTabId(nextTab.id);
        }
        return remaining;
      });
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
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.url === activeTab.url);
      const next = exists
        ? prev.filter((b) => b.url !== activeTab.url)
        : [
            {
              id: `bm-${Date.now()}`,
              url: activeTab.url,
              title: activeTab.title || getHostLabel(activeTab.url),
              addedAt: Date.now(),
            },
            ...prev,
          ];
      AsyncStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next)).catch(() => {});
      onNotify(exists ? 'Bookmark removed' : 'Bookmarked page');
      return next;
    });
  }, [activeTab, onNotify]);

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
      {/* Unified Brave Omnibox Header */}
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

        {/* Brave Lion Shield Button */}
        <TouchableOpacity
          onPress={() => setShieldsOpen(true)}
          style={[
            styles.shieldsBtn,
            activeTab?.adblockEnabled ? styles.shieldsBtnOn : styles.shieldsBtnOff,
          ]}
          accessibilityLabel="Brave Shields"
        >
          {activeTab?.adblockEnabled ? (
            <Shield size={18} color="#FB542B" fill="rgba(251,84,43,0.22)" />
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

      {/* Thin Brave Orange Load Progress */}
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
                {/* Brave Privacy Stats Strip */}
                <View style={[styles.braveStatsCard, tab.isPrivate && styles.braveStatsCardPrivate]}>
                  <View style={styles.braveBrandHeader}>
                    <View style={[styles.braveLionDot, tab.isPrivate && styles.braveLionDotPrivate]}>
                      {tab.isPrivate ? (
                        <EyeOff size={15} color="#c084fc" />
                      ) : (
                        <Flame size={15} color="#FB542B" />
                      )}
                    </View>
                    <Text style={styles.braveWordmark}>
                      {tab.isPrivate ? 'Private Browsing' : 'Brave Shields'}
                    </Text>
                    <View style={styles.braveFilterPill}>
                      <Text style={styles.braveFilterPillText}>45K+ Filters</Text>
                    </View>
                  </View>
                  <View style={styles.braveStatGrid}>
                    <View style={styles.braveStatCell}>
                      <Text style={[styles.braveStatValue, { color: '#FB542B' }]}>
                        {lifetimeBlocked}
                      </Text>
                      <Text style={styles.braveStatLabel}>Trackers &amp; ads blocked</Text>
                    </View>
                    <View style={styles.braveStatDivider} />
                    <View style={styles.braveStatCell}>
                      <Text style={[styles.braveStatValue, { color: '#a855f7' }]}>
                        {formatBytes(estimatedDataSavedBytes)}
                      </Text>
                      <Text style={styles.braveStatLabel}>Est. data saved</Text>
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
                            <Bookmark size={18} color="#fb923c" />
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

      {/* Brave Bottom Navigation Toolbar */}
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
          onPress={() => activeTab && navigateTab(activeTab.id, BRAVE_NEWTAB_URL)}
        >
          <House size={20} color="#e4e4e7" />
        </TouchableOpacity>

        {/* Brave Square Tab Switcher Counter */}
        <TouchableOpacity
          style={styles.bottomBtn}
          onPress={() => setTabsModalOpen(true)}
          accessibilityLabel="Open tabs"
        >
          <View
            style={[
              styles.braveTabSquare,
              activeTab?.isPrivate && { borderColor: '#c084fc' },
            ]}
          >
            <Text
              style={[
                styles.braveTabSquareText,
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

      {/* Brave Shields Panel Modal */}
      <Modal
        visible={shieldsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setShieldsOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setShieldsOpen(false)}>
          <Pressable style={styles.sheetCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <View style={styles.shieldsTitleRow}>
                {activeTab?.adblockEnabled ? (
                  <ShieldCheck size={20} color="#FB542B" />
                ) : (
                  <ShieldOff size={20} color="#71717a" />
                )}
                <Text style={styles.sheetTitle}>
                  Brave Shields {activeTab?.adblockEnabled ? 'UP' : 'DOWN'}
                </Text>
              </View>
              <Switch
                value={Boolean(activeTab?.adblockEnabled)}
                onValueChange={(val) => {
                  if (!activeTab) return;
                  updateTab(activeTab.id, {
                    adblockEnabled: val,
                    reloadNonce: (activeTab.reloadNonce || 0) + 1,
                  });
                }}
                trackColor={{ false: '#3f3f46', true: '#FB542B' }}
                thumbColor="#ffffff"
              />
            </View>

            <View style={styles.shieldsMetricBox}>
              <Text style={styles.shieldsMetricNum}>{activeTab?.blockedCount || 0}</Text>
              <Text style={styles.shieldsMetricSub}>
                Trackers, ads & popups blocked on this tab ({lifetimeBlocked} total)
              </Text>
            </View>

            <TouchableOpacity
              style={styles.shieldToggleRow}
              onPress={() => {
                if (!activeTab) return;
                const nextDesktop = !activeTab.desktopMode;
                updateTab(activeTab.id, {
                  desktopMode: nextDesktop,
                  reloadNonce: (activeTab.reloadNonce || 0) + 1,
                });
                setShieldsOpen(false);
                onNotify(nextDesktop ? 'Desktop site enabled' : 'Mobile site enabled');
              }}
            >
              <Monitor size={17} color="#e4e4e7" />
              <Text style={styles.shieldToggleText}>Desktop site mode</Text>
              <Text style={styles.shieldToggleState}>
                {activeTab?.desktopMode ? 'ON' : 'OFF'}
              </Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Brave Tab Switcher Modal */}
      <Modal
        visible={tabsModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setTabsModalOpen(false)}
      >
        <View style={styles.fullscreenModal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Tabs ({tabs.length})</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity
                onPress={() => openNewTab(BRAVE_NEWTAB_URL, true)}
                style={[styles.tabCreatePill, { borderColor: 'rgba(192,132,252,0.4)' }]}
              >
                <EyeOff size={14} color="#c084fc" />
                <Text style={{ color: '#e9d5ff', fontSize: 12, fontWeight: '700' }}>Private</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => openNewTab(BRAVE_NEWTAB_URL, false)}
                style={[styles.tabCreatePill, { backgroundColor: '#FB542B', borderColor: '#FB542B' }]}
              >
                <Plus size={14} color="#ffffff" />
                <Text style={{ color: '#ffffff', fontSize: 12, fontWeight: '700' }}>New Tab</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setTabsModalOpen(false)} style={styles.closeIconBtn}>
                <X size={20} color="#e4e4e7" />
              </TouchableOpacity>
            </View>
          </View>

          <FlatList
            data={tabs}
            keyExtractor={(t) => t.id}
            numColumns={2}
            columnWrapperStyle={{ gap: 10 }}
            contentContainerStyle={{ padding: 14, gap: 10 }}
            renderItem={({ item }) => {
              const selected = item.id === activeTab?.id;
              return (
                <TouchableOpacity
                  onPress={() => {
                    setActiveTabId(item.id);
                    setTabsModalOpen(false);
                  }}
                  style={[
                    styles.tabCard,
                    selected && styles.tabCardActive,
                    item.isPrivate && styles.tabCardPrivate,
                  ]}
                >
                  <View style={styles.tabCardTop}>
                    {item.isPrivate ? (
                      <EyeOff size={14} color="#c084fc" />
                    ) : (
                      <Globe size={14} color="#fb923c" />
                    )}
                    <Text style={styles.tabCardTitle} numberOfLines={1}>
                      {item.title || 'New Tab'}
                    </Text>
                    <TouchableOpacity onPress={() => closeTab(item.id)} hitSlop={8}>
                      <X size={15} color="#a1a1aa" />
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.tabCardUrl} numberOfLines={2}>
                    {isNewTabUrl(item.url) ? (item.isPrivate ? 'Private New Tab' : 'Speed Dial') : item.url}
                  </Text>
                  {(sniffedByTab[item.id]?.length || 0) > 0 && (
                    <View style={styles.tabMediaTag}>
                      <Download size={11} color="#34d399" />
                      <Text style={styles.tabMediaTagText}>
                        {rankAndDedupeSniffedMedia(sniffedByTab[item.id] || []).length} files
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            }}
          />
        </View>
      </Modal>

      {/* Brave ••• Browser Menu Modal */}
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setMenuOpen(false)}>
          <Pressable style={styles.menuCard} onPress={(e) => e.stopPropagation()}>
            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => openNewTab(BRAVE_NEWTAB_URL, false)}
            >
              <Plus size={18} color="#e4e4e7" />
              <Text style={styles.menuRowText}>New tab</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => openNewTab(BRAVE_NEWTAB_URL, true)}
            >
              <EyeOff size={18} color="#c084fc" />
              <Text style={styles.menuRowText}>New private tab</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                setMenuOpen(false);
                toggleBookmark();
              }}
            >
              <Bookmark size={18} color={isBookmarked ? '#FB542B' : '#e4e4e7'} />
              <Text style={styles.menuRowText}>
                {isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                setMenuOpen(false);
                setBookmarksOpen(true);
              }}
            >
              <Bookmark size={18} color="#fb923c" />
              <Text style={styles.menuRowText}>Bookmarks ({bookmarks.length})</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                setMenuOpen(false);
                setHistoryOpen(true);
              }}
            >
              <History size={18} color="#38bdf8" />
              <Text style={styles.menuRowText}>History ({history.length})</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                setMenuOpen(false);
                setFindOpen(true);
              }}
            >
              <Search size={18} color="#e4e4e7" />
              <Text style={styles.menuRowText}>Find in page</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                if (!activeTab) return;
                const nextDesktop = !activeTab.desktopMode;
                updateTab(activeTab.id, {
                  desktopMode: nextDesktop,
                  reloadNonce: (activeTab.reloadNonce || 0) + 1,
                });
                setMenuOpen(false);
                onNotify(nextDesktop ? 'Desktop site enabled' : 'Mobile site enabled');
              }}
            >
              <Monitor size={18} color={activeTab?.desktopMode ? '#34d399' : '#e4e4e7'} />
              <Text style={styles.menuRowText}>
                Desktop site {activeTab?.desktopMode ? '(On)' : ''}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={async () => {
                setMenuOpen(false);
                if (!activeTab || isNewTabUrl(activeTab.url)) return;
                try {
                  await Share.share({ message: activeTab.url, title: activeTab.title });
                } catch {
                  // ignore share dismissal
                }
              }}
            >
              <Share2 size={18} color="#e4e4e7" />
              <Text style={styles.menuRowText}>Share link</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Bookmarks Modal */}
      <Modal
        visible={bookmarksOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setBookmarksOpen(false)}
      >
        <View style={styles.fullscreenModal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Bookmarks</Text>
            <TouchableOpacity onPress={() => setBookmarksOpen(false)} style={styles.closeIconBtn}>
              <X size={20} color="#e4e4e7" />
            </TouchableOpacity>
          </View>
          <FlatList
            data={bookmarks}
            keyExtractor={(b) => b.id}
            contentContainerStyle={{ padding: 14, gap: 10 }}
            ListEmptyComponent={<Text style={styles.emptyListText}>No bookmarks saved yet</Text>}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.listRowCard}
                onPress={() => {
                  setBookmarksOpen(false);
                  if (activeTab) navigateTab(activeTab.id, item.url);
                }}
              >
                <Bookmark size={16} color="#fb923c" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.listRowTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.listRowUrl} numberOfLines={1}>
                    {item.url}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => removeBookmark(item.id)} hitSlop={8}>
                  <Trash2 size={16} color="#a1a1aa" />
                </TouchableOpacity>
              </TouchableOpacity>
            )}
          />
        </View>
      </Modal>

      {/* History Modal */}
      <Modal
        visible={historyOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setHistoryOpen(false)}
      >
        <View style={styles.fullscreenModal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>History</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {history.length > 0 && (
                <TouchableOpacity onPress={clearHistory}>
                  <Text style={{ color: '#f87171', fontSize: 13, fontWeight: '700' }}>Clear</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => setHistoryOpen(false)} style={styles.closeIconBtn}>
                <X size={20} color="#e4e4e7" />
              </TouchableOpacity>
            </View>
          </View>
          <FlatList
            data={history}
            keyExtractor={(h) => h.id}
            contentContainerStyle={{ padding: 14, gap: 10 }}
            ListEmptyComponent={<Text style={styles.emptyListText}>No browsing history</Text>}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.listRowCard}
                onPress={() => {
                  setHistoryOpen(false);
                  if (activeTab) navigateTab(activeTab.id, item.url);
                }}
              >
                <History size={16} color="#38bdf8" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.listRowTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.listRowUrl} numberOfLines={1}>
                    {item.url}
                  </Text>
                </View>
              </TouchableOpacity>
            )}
          />
        </View>
      </Modal>

      {/* Detected Media Downloader Sheet */}
      <Modal
        visible={mediaSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setMediaSheetOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setMediaSheetOpen(false)}>
          <Pressable style={styles.mediaSheetCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                Detected Files ({rankedSniffed.length})
              </Text>
              <TouchableOpacity onPress={() => setMediaSheetOpen(false)} style={styles.closeIconBtn}>
                <X size={18} color="#a1a1aa" />
              </TouchableOpacity>
            </View>

            <FlatList
              data={rankedSniffed}
              keyExtractor={(it) => it.url}
              style={{ maxHeight: 420 }}
              contentContainerStyle={{ gap: 10, paddingBottom: 12 }}
              renderItem={({ item }) => {
                const isSaving = ingestingUrl === item.url;
                const isSaved = Boolean(ingestedUrls[item.url]);
                return (
                  <View
                    style={[
                      styles.mediaRow,
                      item.isRecommended && styles.mediaRowRecommended,
                    ]}
                  >
                    <View style={styles.mediaMetaRow}>
                      <View style={styles.mediaTagsRow}>
                        {item.isRecommended && (
                          <View style={styles.bestTag}>
                            <Text style={styles.bestTagText}>BEST</Text>
                          </View>
                        )}
                        {item.qualityLabel ? (
                          <View style={styles.qualityTag}>
                            <Text style={styles.qualityTagText}>{item.qualityLabel}</Text>
                          </View>
                        ) : null}
                        <View style={styles.kindTag}>
                          <Text style={styles.kindTagText}>{item.kind.toUpperCase()}</Text>
                        </View>
                        {item.bitrateKbps ? (
                          <Text style={styles.mediaExtraText}>{item.bitrateKbps} kbps</Text>
                        ) : null}
                        {item.sizeBytes ? (
                          <Text style={styles.mediaExtraText}>{formatBytes(item.sizeBytes)}</Text>
                        ) : null}
                      </View>
                    </View>

                    <Text style={styles.mediaTitle} numberOfLines={1}>
                      {item.title || getHostLabel(item.url)}
                    </Text>
                    <Text style={styles.mediaUrlText} numberOfLines={1}>
                      {item.url}
                    </Text>

                    <View style={styles.mediaActionRow}>
                      {(() => {
                        const isManifest = item.kind === 'hls' || item.kind === 'dash';
                        return (
                          <TouchableOpacity
                            style={styles.mediaDlBtn}
                            disabled={isManifest && (isSaving || isSaved)}
                            onPress={async () => {
                              const cleanTitle = (item.title || 'Web Video').trim();
                              if (isManifest) {
                                setIngestingUrl(item.url);
                                try {
                                  await api.ingestUrl(item.url, cleanTitle, item.headers);
                                  setIngestedUrls((p) => ({ ...p, [item.url]: true }));
                                  setMediaSheetOpen(false);
                                  onNotify('HLS queued in Cloud Queue (Downloads → Cloud Queue)');
                                } catch (err: unknown) {
                                  onNotify(err instanceof Error ? err.message : 'Cloud save failed');
                                } finally {
                                  setIngestingUrl(null);
                                }
                                return;
                              }
                              setMediaSheetOpen(false);
                              onStartDownload(item.url, cleanTitle, item.headers);
                              onNotify('Starting download...');
                            }}
                          >
                            <Download size={14} color="#09090b" />
                            <Text style={styles.mediaDlBtnText}>
                              {isManifest ? (isSaved ? 'Saved HLS' : 'Save HLS') : 'Download'}
                            </Text>
                          </TouchableOpacity>
                        );
                      })()}

                      <TouchableOpacity
                        style={styles.mediaSecondaryBtn}
                        onPress={() => {
                          setMediaSheetOpen(false);
                          onLaunchPlayer({
                            uri: item.url,
                            title: item.title || 'Web Stream',
                            subtitle: item.qualityLabel || item.kind.toUpperCase(),
                            downloadUrl: item.url,
                            headers: item.headers,
                          });
                        }}
                      >
                        <Play size={14} color="#f4f4f5" />
                        <Text style={styles.mediaSecondaryBtnText}>Play</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.mediaSecondaryBtn}
                        disabled={isSaving || isSaved}
                        onPress={async () => {
                          setIngestingUrl(item.url);
                          try {
                            const cleanTitle = (item.title || 'Web Video').trim();
                            await api.ingestUrl(item.url, cleanTitle, item.headers);
                            setIngestedUrls((p) => ({ ...p, [item.url]: true }));
                            onNotify('Saved to Cloud Library');
                          } catch (err: unknown) {
                            onNotify(err instanceof Error ? err.message : 'Save failed');
                          } finally {
                            setIngestingUrl(null);
                          }
                        }}
                      >
                        {isSaving ? (
                          <ActivityIndicator size="small" color="#34d399" />
                        ) : isSaved ? (
                          <CircleCheck size={14} color="#34d399" />
                        ) : (
                          <Cloud size={14} color="#a78bfa" />
                        )}
                        <Text style={styles.mediaSecondaryBtnText}>
                          {isSaved ? 'Saved' : 'Cloud'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>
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
    backgroundColor: 'rgba(251,84,43,0.14)',
    borderColor: 'rgba(251,84,43,0.3)',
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
    backgroundColor: '#FB542B',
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
    backgroundColor: '#FB542B',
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
  braveStatsCard: {
    borderRadius: 20,
    backgroundColor: '#13131d',
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(251,84,43,0.22)',
    gap: 14,
  },
  braveStatsCardPrivate: {
    borderColor: 'rgba(192,132,252,0.28)',
    backgroundColor: '#191029',
  },
  braveBrandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  braveLionDot: {
    width: 28,
    height: 28,
    borderRadius: 10,
    backgroundColor: 'rgba(251,84,43,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  braveLionDotPrivate: {
    backgroundColor: 'rgba(192,132,252,0.16)',
  },
  braveWordmark: {
    flex: 1,
    color: '#f4f4f5',
    fontSize: 14,
    fontWeight: '700',
  },
  braveFilterPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(52,211,153,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.3)',
  },
  braveFilterPillText: {
    color: '#6ee7b7',
    fontSize: 10,
    fontWeight: '800',
  },
  braveStatGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  braveStatCell: {
    flex: 1,
  },
  braveStatDivider: {
    width: 1,
    height: 32,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  braveStatValue: {
    fontSize: 22,
    fontWeight: '800',
  },
  braveStatLabel: {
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
    backgroundColor: '#FB542B',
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
  braveTabSquare: {
    width: 21,
    height: 21,
    borderRadius: 5,
    borderWidth: 1.8,
    borderColor: '#e4e4e7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  braveTabSquareText: {
    color: '#f4f4f5',
    fontSize: 11,
    fontWeight: '800',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: '#191924',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    gap: 14,
  },
  mediaSheetCard: {
    backgroundColor: '#14141d',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 16,
    gap: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shieldsTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitle: {
    color: '#fafafa',
    fontSize: 16,
    fontWeight: '800',
  },
  shieldsMetricBox: {
    backgroundColor: '#232332',
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  shieldsMetricNum: {
    color: '#FB542B',
    fontSize: 28,
    fontWeight: '900',
  },
  shieldsMetricSub: {
    flex: 1,
    color: '#d4d4d8',
    fontSize: 12.5,
  },
  shieldToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#232332',
    borderRadius: 12,
  },
  shieldToggleText: {
    flex: 1,
    color: '#fafafa',
    fontSize: 13.5,
    fontWeight: '600',
  },
  shieldToggleState: {
    color: '#a1a1aa',
    fontSize: 12,
    fontWeight: '800',
  },
  fullscreenModal: {
    flex: 1,
    backgroundColor: '#0e0e14',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
    backgroundColor: '#17171f',
  },
  modalTitle: {
    color: '#fafafa',
    fontSize: 17,
    fontWeight: '800',
  },
  closeIconBtn: {
    padding: 6,
  },
  tabCreatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  tabCard: {
    flex: 1,
    backgroundColor: '#1c1c28',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.08)',
    minHeight: 110,
    justifyContent: 'space-between',
  },
  tabCardActive: {
    borderColor: '#FB542B',
  },
  tabCardPrivate: {
    backgroundColor: '#221833',
  },
  tabCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tabCardTitle: {
    flex: 1,
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '700',
  },
  tabCardUrl: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 6,
  },
  tabMediaTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
  },
  tabMediaTagText: {
    color: '#34d399',
    fontSize: 11,
    fontWeight: '700',
  },
  menuCard: {
    backgroundColor: '#1b1b26',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 10,
  },
  menuRowText: {
    color: '#f4f4f5',
    fontSize: 14.5,
    fontWeight: '600',
  },
  emptyListText: {
    color: '#71717a',
    textAlign: 'center',
    marginTop: 40,
    fontSize: 14,
  },
  listRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#1a1a25',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  listRowTitle: {
    color: '#fafafa',
    fontSize: 13.5,
    fontWeight: '700',
  },
  listRowUrl: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 2,
  },
  mediaRow: {
    backgroundColor: '#1c1c28',
    borderRadius: 14,
    padding: 12,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  mediaRowRecommended: {
    borderColor: 'rgba(16,185,129,0.55)',
    backgroundColor: '#162421',
  },
  mediaMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  mediaTagsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  bestTag: {
    backgroundColor: '#10b981',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  bestTagText: {
    color: '#052e16',
    fontSize: 10,
    fontWeight: '900',
  },
  qualityTag: {
    backgroundColor: 'rgba(251,84,43,0.2)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  qualityTagText: {
    color: '#fb923c',
    fontSize: 10,
    fontWeight: '800',
  },
  kindTag: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  kindTagText: {
    color: '#e4e4e7',
    fontSize: 10,
    fontWeight: '700',
  },
  mediaExtraText: {
    color: '#a1a1aa',
    fontSize: 11,
  },
  mediaTitle: {
    color: '#fafafa',
    fontSize: 13.5,
    fontWeight: '700',
  },
  mediaUrlText: {
    color: '#71717a',
    fontSize: 11,
  },
  mediaActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  mediaDlBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#10b981',
    paddingVertical: 8,
    borderRadius: 10,
  },
  mediaDlBtnText: {
    color: '#052e16',
    fontSize: 12.5,
    fontWeight: '800',
  },
  mediaSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  mediaSecondaryBtnText: {
    color: '#f4f4f5',
    fontSize: 12,
    fontWeight: '700',
  },
});
