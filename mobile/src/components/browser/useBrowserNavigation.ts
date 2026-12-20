import { useCallback, useEffect } from 'react';
import { BackHandler } from 'react-native';
import * as Haptics from 'expo-haptics';
import WebView from 'react-native-webview';
import { BrowserTab, SniffedMediaItem } from '../../types';
import { api } from '../../services/api';
import { nativeBrowserBridge } from '../../services/nativeBrowserBridge';
import { BrowserPrefs, buildSearchUrl, makeShortBadge, SpeedDialItem } from '../../utils/browserConfig';
import { NEWTAB_URL, getHostLabel, isNewTabUrl } from './browserTypes';
import { makeBrowserTab } from './useBrowserStorage';

interface UseBrowserNavigationParams {
  isActive: boolean;
  externalNavRequest: { url: string; nonce: number } | null;
  tabs: BrowserTab[];
  activeTab: BrowserTab | undefined;
  resolvedActiveId: string;
  findQuery: string;
  modalFlags: {
    mediaSheetOpen: boolean;
    shieldsOpen: boolean;
    menuOpen: boolean;
    tabsModalOpen: boolean;
    bookmarksOpen: boolean;
    historyOpen: boolean;
    findOpen: boolean;
  };
  tabsRef: React.MutableRefObject<BrowserTab[]>;
  activeTabRef: React.MutableRefObject<BrowserTab | undefined>;
  browserPrefsRef: React.MutableRefObject<BrowserPrefs>;
  webViewRefs: React.MutableRefObject<Record<string, WebView | null>>;
  pageBaseByTabRef: React.MutableRefObject<Record<string, string>>;
  playingByTabRef: React.MutableRefObject<Record<string, boolean>>;
  lastIntentionalNavRef: React.MutableRefObject<number>;
  redirectBannerTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  navigateTabRef: React.MutableRefObject<(tabId: string, rawTarget: string, siteHost?: string) => void>;
  lastExtNavNonceRef: React.MutableRefObject<number>;
  updateTab: (id: string, patch: Partial<BrowserTab>) => void;
  setTabs: React.Dispatch<React.SetStateAction<BrowserTab[]>>;
  setActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  setBottomBarHidden: (v: boolean) => void;
  setTabsModalOpen: (v: boolean) => void;
  setMenuOpen: (v: boolean) => void;
  setMediaSheetOpen: (v: boolean) => void;
  setShieldsOpen: (v: boolean) => void;
  setBookmarksOpen: (v: boolean) => void;
  setHistoryOpen: (v: boolean) => void;
  setFindOpen: (v: boolean) => void;
  setSniffedByTab: React.Dispatch<React.SetStateAction<Record<string, SniffedMediaItem[]>>>;
  setBrowserPrefs: React.Dispatch<React.SetStateAction<BrowserPrefs>>;
  setSpeedDials: React.Dispatch<React.SetStateAction<SpeedDialItem[]>>;
  setBlockedRedirect: (v: { url: string; host: string } | null) => void;
  syncScreenAwake: () => void;
  onNotify: (msg: string) => void;
}

/** Handles tab navigation, tab creation/closing, speed dial CRUD, prefs updates, find-in-page, and Android back press. */
export function useBrowserNavigation(p: UseBrowserNavigationParams) {
  const showBlockedRedirectBanner = useCallback((url: string) => {
    if (p.redirectBannerTimerRef.current) clearTimeout(p.redirectBannerTimerRef.current);
    p.setBlockedRedirect({ url, host: getHostLabel(url) || url });
    p.redirectBannerTimerRef.current = setTimeout(() => p.setBlockedRedirect(null), 6500);
  }, []);

  const navigateTab = useCallback(
    (tabId: string, rawTarget: string, siteHost?: string) => {
      p.lastIntentionalNavRef.current = Date.now();
      p.playingByTabRef.current[tabId] = false;
      p.setBottomBarHidden(false);
      const currentTab = p.tabsRef.current.find((t) => t.id === tabId);
      const isPrivateTab = Boolean(currentTab?.isPrivate);
      const target = buildSearchUrl(rawTarget, p.browserPrefsRef.current.searchEngine, siteHost);
      if (isNewTabUrl(target)) {
        p.updateTab(tabId, {
          url: NEWTAB_URL, initialUrl: NEWTAB_URL, title: isPrivateTab ? 'Private Tab' : 'New Tab',
          loading: false, error: null, canGoBack: false, canGoForward: false,
        });
        p.setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
        p.syncScreenAwake();
        return;
      }
      p.setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
      const existingWv =
        currentTab && !isNewTabUrl(currentTab.url) && !currentTab.error
          ? p.webViewRefs.current[tabId]
          : null;
      if (existingWv) {
        p.updateTab(tabId, { url: target, title: getHostLabel(target), error: null, loading: true, progress: 0.15 });
        try {
          existingWv.injectJavaScript(`window.location.assign(${JSON.stringify(target)});true;`);
        } catch {
          p.updateTab(tabId, { initialUrl: target, reloadNonce: (currentTab?.reloadNonce || 0) + 1 });
        }
        return;
      }
      p.updateTab(tabId, {
        initialUrl: target,
        url: target,
        title: getHostLabel(target),
        error: null,
        loading: true,
        progress: 0.15,
        reloadNonce: currentTab?.error ? (currentTab.reloadNonce || 0) + 1 : currentTab?.reloadNonce || 0,
      });
    },
    [p.syncScreenAwake, p.updateTab]
  );

  p.navigateTabRef.current = navigateTab;

  useEffect(() => {
    if (!p.externalNavRequest || !p.externalNavRequest.url || p.externalNavRequest.nonce === p.lastExtNavNonceRef.current) return;
    p.lastExtNavNonceRef.current = p.externalNavRequest.nonce;
    const targetTabId = p.activeTabRef.current?.id || p.tabsRef.current[0]?.id;
    if (targetTabId) p.navigateTabRef.current(targetTabId, p.externalNavRequest.url);
  }, [p.externalNavRequest]);

  const openNewTab = useCallback((url: string = NEWTAB_URL, isPrivate = false) => {
    Haptics.selectionAsync().catch(() => {});
    const nt = makeBrowserTab(url, isPrivate);
    p.setTabs((prev) => [...prev, nt]);
    p.setActiveTabId(nt.id);
    p.setBottomBarHidden(false);
    p.setTabsModalOpen(false);
    p.setMenuOpen(false);
  }, []);

  const closeAllTabs = useCallback(() => {
    p.webViewRefs.current = {};
    p.pageBaseByTabRef.current = {};
    p.playingByTabRef.current = {};
    p.setSniffedByTab({});
    const fresh = makeBrowserTab(NEWTAB_URL, false);
    p.setTabs([fresh]);
    p.setActiveTabId(fresh.id);
    p.setTabsModalOpen(false);
    p.onNotify('Closed all tabs');
  }, [p.onNotify]);

  const closeTab = useCallback((id: string) => {
    delete p.webViewRefs.current[id];
    delete p.pageBaseByTabRef.current[id];
    delete p.playingByTabRef.current[id];
    p.setSniffedByTab((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    const current = p.tabsRef.current;
    if (current.length === 1) {
      const fresh = makeBrowserTab(NEWTAB_URL, current[0].isPrivate);
      p.setTabs([fresh]);
      p.setActiveTabId(fresh.id);
      return;
    }
    const idx = current.findIndex((t) => t.id === id);
    const remaining = current.filter((t) => t.id !== id);
    p.setTabs(remaining);
    if (id === p.resolvedActiveId) {
      const nextTab = remaining[Math.max(0, idx - 1)] || remaining[0];
      if (nextTab) p.setActiveTabId(nextTab.id);
    }
  }, [p.resolvedActiveId]);

  const toggleAdblock = useCallback((val: boolean) => {
    if (!p.activeTab) return;
    const reloadUrl = isNewTabUrl(p.activeTab.url) ? NEWTAB_URL : p.activeTab.url;
    p.lastIntentionalNavRef.current = Date.now();
    p.updateTab(p.activeTab.id, { adblockEnabled: val, initialUrl: reloadUrl, reloadNonce: (p.activeTab.reloadNonce || 0) + 1 });
  }, [p.activeTab, p.updateTab]);

  const updatePrefs = useCallback((patch: Partial<BrowserPrefs>) => {
    const prev = p.browserPrefsRef.current;
    const next: BrowserPrefs = { ...prev, ...patch };
    p.setBrowserPrefs(next);
    api.saveBrowserData({ prefs: next }).catch(() => {});
    const scriptChanged =
      prev.autoMute !== next.autoMute ||
      prev.autoSkipGates !== next.autoSkipGates ||
      prev.strictPopupLock !== next.strictPopupLock ||
      prev.useAppPlayer !== next.useAppPlayer ||
      JSON.stringify(prev.appPlayerExcludedHosts || []) !== JSON.stringify(next.appPlayerExcludedHosts || []);
    if (scriptChanged && p.activeTab && !isNewTabUrl(p.activeTab.url)) {
      p.lastIntentionalNavRef.current = Date.now();
      p.updateTab(p.activeTab.id, { initialUrl: p.activeTab.url, reloadNonce: (p.activeTab.reloadNonce || 0) + 1 });
    }
  }, [p.activeTab, p.updateTab]);

  const addSpeedDial = useCallback((dial: Omit<SpeedDialItem, 'id' | 'short'>) => {
    const entry: SpeedDialItem = { ...dial, id: `dial-${Date.now()}`, short: makeShortBadge(dial.label) };
    p.setSpeedDials((prev) => {
      const next = [...prev, entry];
      api.saveBrowserData({ speed_dials: next }).catch(() => {});
      return next;
    });
    p.onNotify(`Added "${entry.label}"`);
  }, [p.onNotify]);

  const removeSpeedDial = useCallback((id: string) => {
    p.setSpeedDials((prev) => {
      const next = prev.filter((d) => d.id !== id);
      api.saveBrowserData({ speed_dials: next }).catch(() => {});
      return next;
    });
  }, []);

  const moveSpeedDial = useCallback((id: string, delta: -1 | 1) => {
    p.setSpeedDials((prev) => {
      const idx = prev.findIndex((d) => d.id === id);
      const targetIdx = idx + delta;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      api.saveBrowserData({ speed_dials: next }).catch(() => {});
      return next;
    });
  }, []);

  const toggleDesktopMode = useCallback(() => {
    if (!p.activeTab) return;
    const nextDesktop = !p.activeTab.desktopMode;
    const reloadUrl = isNewTabUrl(p.activeTab.url) ? NEWTAB_URL : p.activeTab.url;
    p.updateTab(p.activeTab.id, { desktopMode: nextDesktop, initialUrl: reloadUrl, reloadNonce: (p.activeTab.reloadNonce || 0) + 1 });
    p.onNotify(nextDesktop ? 'Desktop site enabled' : 'Mobile site enabled');
  }, [p.activeTab, p.onNotify, p.updateTab]);

  useEffect(() => {
    if (!p.isActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (p.modalFlags.mediaSheetOpen) { p.setMediaSheetOpen(false); return true; }
      if (p.modalFlags.shieldsOpen) { p.setShieldsOpen(false); return true; }
      if (p.modalFlags.menuOpen) { p.setMenuOpen(false); return true; }
      if (p.modalFlags.tabsModalOpen) { p.setTabsModalOpen(false); return true; }
      if (p.modalFlags.bookmarksOpen) { p.setBookmarksOpen(false); return true; }
      if (p.modalFlags.historyOpen) { p.setHistoryOpen(false); return true; }
      if (p.modalFlags.findOpen) { p.setFindOpen(false); return true; }
      if (p.activeTab && !isNewTabUrl(p.activeTab.url) && p.activeTab.canGoBack) {
        p.webViewRefs.current[p.activeTab.id]?.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [p.isActive, p.activeTab, p.modalFlags]);

  const runFind = useCallback((backward: boolean) => {
    if (!p.activeTab || !p.findQuery.trim()) return;
    const safe = JSON.stringify(p.findQuery);
    p.webViewRefs.current[p.activeTab.id]?.injectJavaScript(
      `try { window.find(${safe}, false, ${backward ? 'true' : 'false'}, true, false, false, false); } catch(e) {}; true;`
    );
  }, [p.activeTab, p.findQuery]);

  useEffect(() => {
    nativeBrowserBridge.setAdblockEnabled(p.activeTab?.adblockEnabled ?? true);
  }, [p.activeTab?.id, p.activeTab?.adblockEnabled]);

  return { showBlockedRedirectBanner, navigateTab, openNewTab, closeTab, closeAllTabs, toggleAdblock, updatePrefs, addSpeedDial, removeSpeedDial, moveSpeedDial, toggleDesktopMode, runFind };
}
