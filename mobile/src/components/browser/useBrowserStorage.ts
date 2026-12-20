import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import { BrowserTab } from '../../types';
import { api } from '../../services/api';
import {
  CustomAdRules,
  EMPTY_CUSTOM_AD_RULES,
  addCustomBlockedDomain,
  addCustomCosmeticRule,
  mergeCustomAdRules,
  removeCustomBlockedDomain,
  removeCustomCosmeticRule,
  sanitizeCustomAdRules,
  setCustomBlockedDomains,
  setRemoteBlockedDomains,
} from '../../services/adblock';

const ADBLOCK_FEED_CACHE_FILE = FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}adblock_feed.json` : '';
import { nativeBrowserBridge } from '../../services/nativeBrowserBridge';
import { BrowserPrefs, DEFAULT_BROWSER_PREFS, DEFAULT_SPEED_DIALS, SpeedDialItem } from '../../utils/browserConfig';
import { BookmarkItem, HistoryEntry, NEWTAB_URL, getHostLabel, isNewTabUrl } from './browserTypes';

const LEGACY_BROWSER_KEYS = [
  'cc_browser_bookmarks_v1',
  'cc_browser_history_v1',
  'cc_browser_blocked_total_v1',
  'cc_browser_prefs_v1',
  'cc_browser_speed_dials_v1',
];

export function makeBrowserTab(url: string = NEWTAB_URL, isPrivate = false): BrowserTab {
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

/** Manages browser bookmarks, history, blocked-ad counter, speed dials, and server-synced preferences. */
export function useBrowserStorage(
  setTabs: React.Dispatch<React.SetStateAction<BrowserTab[]>>,
  activeTab: BrowserTab | undefined,
  onNotify: (msg: string) => void
) {
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [lifetimeBlocked, setLifetimeBlocked] = useState(0);
  const [browserPrefs, setBrowserPrefs] = useState<BrowserPrefs>(DEFAULT_BROWSER_PREFS);
  const [speedDials, setSpeedDials] = useState<SpeedDialItem[]>(DEFAULT_SPEED_DIALS);
  const [customAdRules, setCustomAdRules] = useState<CustomAdRules>(EMPTY_CUSTOM_AD_RULES);

  const storageHydratedRef = useRef(false);
  const blockedSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastNativeBlockedRef = useRef(0);
  const initializedNativeRef = useRef(false);
  const syncingNativeRef = useRef(false);
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const browserPrefsRef = useRef(browserPrefs);
  browserPrefsRef.current = browserPrefs;
  const customAdRulesRef = useRef(customAdRules);
  customAdRulesRef.current = customAdRules;
  const lifetimeBlockedRef = useRef(0);
  lifetimeBlockedRef.current = lifetimeBlocked;

  useEffect(() => {
    setCustomBlockedDomains(customAdRules.domains);
    nativeBrowserBridge.setCustomBlockedDomains(customAdRules.domains);
  }, [customAdRules.domains]);

  useEffect(() => {
    let active = true;
    (async () => {
      let cachedVersion = '';
      if (ADBLOCK_FEED_CACHE_FILE) {
        try {
          const info = await FileSystem.getInfoAsync(ADBLOCK_FEED_CACHE_FILE);
          if (info.exists) {
            const raw = await FileSystem.readAsStringAsync(ADBLOCK_FEED_CACHE_FILE);
            const parsed = JSON.parse(raw) as { version?: string; domains?: string[] };
            if (parsed && Array.isArray(parsed.domains) && parsed.domains.length > 0) {
              cachedVersion = String(parsed.version || '');
              if (active) {
                setRemoteBlockedDomains(parsed.domains);
                nativeBrowserBridge.setRemoteBlockedDomains(parsed.domains);
              }
            }
          }
        } catch {
          // ignore unreadable feed cache
        }
      }
      try {
        const feed = await api.getAdblockFeed(cachedVersion || undefined);
        if (!active || !feed || feed.up_to_date) return;
        if (Array.isArray(feed.domains) && feed.domains.length > 0) {
          setRemoteBlockedDomains(feed.domains);
          nativeBrowserBridge.setRemoteBlockedDomains(feed.domains);
          if (ADBLOCK_FEED_CACHE_FILE) {
            FileSystem.writeAsStringAsync(
              ADBLOCK_FEED_CACHE_FILE,
              JSON.stringify({ version: feed.version || '', domains: feed.domains })
            ).catch(() => {});
          }
        }
      } catch {
        // keep cached or bundled domains when offline
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    // Purge any legacy local browser keys so browser data & custom ad rules live in MongoDB only.
    AsyncStorage.multiRemove(LEGACY_BROWSER_KEYS).catch(() => {});
    (async () => {
      try {
        const remote = await api.getBrowserData().catch(() => null);
        if (!mounted || !remote) return;
        if (!remote.has_saved) {
          await api.saveBrowserData({
            bookmarks: [],
            history: [],
            speed_dials: DEFAULT_SPEED_DIALS,
            prefs: DEFAULT_BROWSER_PREFS,
            lifetime_blocked: 0,
            custom_ad_rules: EMPTY_CUSTOM_AD_RULES,
          }).catch(() => {});
        } else {
          if (Array.isArray(remote.bookmarks)) setBookmarks(remote.bookmarks);
          if (Array.isArray(remote.history)) setHistory(remote.history);
          if (typeof remote.lifetime_blocked === 'number') setLifetimeBlocked(remote.lifetime_blocked);
          if (remote.prefs && typeof remote.prefs === 'object') {
            setBrowserPrefs({
              ...DEFAULT_BROWSER_PREFS,
              ...remote.prefs,
              searchEngine: (remote.prefs.searchEngine || DEFAULT_BROWSER_PREFS.searchEngine) as BrowserPrefs['searchEngine'],
            });
          }
          if (Array.isArray(remote.speed_dials) && remote.speed_dials.length > 0) {
            setSpeedDials(remote.speed_dials);
          } else {
            api.saveBrowserData({ speed_dials: DEFAULT_SPEED_DIALS }).catch(() => {});
          }
          if (remote.custom_ad_rules) {
            setCustomAdRules(sanitizeCustomAdRules(remote.custom_ad_rules));
          }
        }
      } catch {
        // ignore network hydration failures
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
      blockedSaveTimerRef.current = null;
      api.saveBrowserData({ lifetime_blocked: lifetimeBlockedRef.current }).catch(() => {});
    }, 2500);
  }, [lifetimeBlocked]);

  useEffect(() => {
    return () => {
      if (blockedSaveTimerRef.current) {
        clearTimeout(blockedSaveTimerRef.current);
        if (storageHydratedRef.current) {
          api.saveBrowserData({ lifetime_blocked: lifetimeBlockedRef.current }).catch(() => {});
        }
      }
    };
  }, []);

  const incrementBlocked = useCallback((tabId: string, delta = 1) => {
    const amount = Math.max(1, Math.floor(delta));
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, blockedCount: (t.blockedCount || 0) + amount } : t)));
    setLifetimeBlocked((prev) => prev + amount);
  }, [setTabs]);

  const syncNativeBlockedDelta = useCallback(async (tabId: string) => {
    if (!nativeBrowserBridge.isAvailable() || syncingNativeRef.current) return;
    syncingNativeRef.current = true;
    try {
      const total = await nativeBrowserBridge.getNativeBlockedCount();
      if (!initializedNativeRef.current) {
        initializedNativeRef.current = true;
        lastNativeBlockedRef.current = total;
        return;
      }
      const delta = total - lastNativeBlockedRef.current;
      if (delta > 0) {
        lastNativeBlockedRef.current = total;
        incrementBlocked(tabId, delta);
      } else if (delta < 0) {
        lastNativeBlockedRef.current = total;
      }
    } finally {
      syncingNativeRef.current = false;
    }
  }, [incrementBlocked]);

  const pushHistory = useCallback((url: string, title: string, isPrivate?: boolean) => {
    if (isPrivate || isNewTabUrl(url) || !/^https?:/i.test(url)) return;
    setHistory((prev) => {
      const cleanTitle = (title || getHostLabel(url) || url).trim();
      const filtered = prev.filter((h) => h.url !== url);
      const next: HistoryEntry[] = [{ id: `h-${Date.now()}`, url, title: cleanTitle, visitedAt: Date.now() }, ...filtered].slice(0, 100);
      api.saveBrowserData({ history: next }).catch(() => {});
      return next;
    });
  }, []);

  const isBookmarked = useMemo(() => {
    if (!activeTab || isNewTabUrl(activeTab.url)) return false;
    return bookmarks.some((b) => b.url === activeTab.url);
  }, [activeTab, bookmarks]);

  const toggleBookmark = useCallback(() => {
    if (!activeTab || isNewTabUrl(activeTab.url)) return onNotify('Open a webpage first');
    const current = bookmarksRef.current;
    const exists = current.some((b) => b.url === activeTab.url);
    const next = exists
      ? current.filter((b) => b.url !== activeTab.url)
      : [{ id: `bm-${Date.now()}`, url: activeTab.url, title: activeTab.title || getHostLabel(activeTab.url), addedAt: Date.now() }, ...current];
    setBookmarks(next);
    api.saveBrowserData({ bookmarks: next }).catch(() => {});
    onNotify(exists ? 'Bookmark removed' : 'Bookmarked page');
  }, [activeTab, onNotify]);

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

  const saveCustomAdRules = useCallback((next: CustomAdRules) => {
    setCustomAdRules(next);
    api.saveBrowserData({ custom_ad_rules: next }).catch(() => {
      onNotify('Could not sync ad rule');
    });
  }, [onNotify]);

  const addCosmeticBlock = useCallback((host: string, selector: string, adDomain?: string) => {
    let next = addCustomCosmeticRule(customAdRulesRef.current, host, selector);
    if (adDomain) next = addCustomBlockedDomain(next, adDomain);
    saveCustomAdRules(next);
  }, [saveCustomAdRules]);

  const addDomainBlock = useCallback((domain: string) => {
    saveCustomAdRules(addCustomBlockedDomain(customAdRulesRef.current, domain));
  }, [saveCustomAdRules]);

  const removeCosmeticBlock = useCallback((host: string, selector: string) => {
    saveCustomAdRules(removeCustomCosmeticRule(customAdRulesRef.current, host, selector));
  }, [saveCustomAdRules]);

  const removeDomainBlock = useCallback((domain: string) => {
    saveCustomAdRules(removeCustomBlockedDomain(customAdRulesRef.current, domain));
  }, [saveCustomAdRules]);

  const importAdRules = useCallback((incoming: CustomAdRules) => {
    saveCustomAdRules(mergeCustomAdRules(customAdRulesRef.current, incoming));
  }, [saveCustomAdRules]);

  return {
    bookmarks, history, lifetimeBlocked, browserPrefs, setBrowserPrefs, browserPrefsRef,
    speedDials, setSpeedDials, customAdRules, incrementBlocked, syncNativeBlockedDelta,
    pushHistory, isBookmarked, toggleBookmark, removeBookmark, clearHistory,
    addCosmeticBlock, addDomainBlock, removeCosmeticBlock, removeDomainBlock, importAdRules,
  };
}
