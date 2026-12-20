import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import WebView from 'react-native-webview';
import { Download } from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import { buildAdblockAndSnifferScript, buildLiveHideRuleJs } from '../services/adblock';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { BrowserModals, isNewTabUrl, NEWTAB_URL } from '../components/BrowserModals';
import { computeLiveTabIds, LongPressTarget } from '../components/browser/browserTypes';
import { browserStyles as styles } from '../components/browser/browserScreenStyles';
import { browserBottomStyles as bStyles } from '../components/browser/browserBottomStyles';
import { BlockedRedirectToast } from '../components/browser/BlockedRedirectToast';
import { makeBrowserTab, useBrowserStorage } from '../components/browser/useBrowserStorage';
import { useBrowserNavigation } from '../components/browser/useBrowserNavigation';
import { useBrowserMediaActions } from '../components/browser/useBrowserMediaActions';
import { BrowserBottomBar, BrowserTopBar } from '../components/browser/BrowserChromeBars';
import { BrowserNewTabPage } from '../components/browser/BrowserNewTabPage';
import { BrowserWebTabView } from '../components/browser/BrowserWebTabView';

interface BrowserScreenProps {
  isActive?: boolean;
  externalNavRequest?: { url: string; nonce: number } | null;
  panicNonce?: number;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

export const BrowserScreen = React.memo(function BrowserScreen({
  isActive = true,
  externalNavRequest = null,
  panicNonce = 0,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}: BrowserScreenProps) {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [makeBrowserTab(NEWTAB_URL, false)]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const resolvedActiveId = useMemo(() => (tabs.some((t) => t.id === activeTabId) ? activeTabId : tabs[0]?.id || ''), [tabs, activeTabId]);
  const activeTab = useMemo(() => tabs.find((t) => t.id === resolvedActiveId) || tabs[0], [tabs, resolvedActiveId]);

  const [omniboxText, setOmniboxText] = useState('');
  const [omniboxFocused, setOmniboxFocused] = useState(false);
  const [bottomBarHidden, setBottomBarHidden] = useState(false);
  const [sniffedByTab, setSniffedByTab] = useState<Record<string, SniffedMediaItem[]>>({});
  const [mediaSheetOpen, setMediaSheetOpen] = useState(false); const [shieldsOpen, setShieldsOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false); const [menuOpen, setMenuOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false); const [historyOpen, setHistoryOpen] = useState(false);
  const [addDialOpen, setAddDialOpen] = useState(false); const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState(''); const [selectedFolder, setSelectedFolder] = useState<string>('All');
  const [editingDials, setEditingDials] = useState(false); const [quickSearchSiteHost, setQuickSearchSiteHost] = useState<string | null>(null);
  const [blockedRedirect, setBlockedRedirect] = useState<{ url: string; host: string } | null>(null);
  const [recentTabOrder, setRecentTabOrder] = useState<string[]>([]);
  const [siteInfoOpen, setSiteInfoOpen] = useState(false); const [customRulesOpen, setCustomRulesOpen] = useState(false);
  const [longPressLink, setLongPressLink] = useState<LongPressTarget | null>(null);

  const omniboxBlurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tabsRef = useRef(tabs); tabsRef.current = tabs;
  const activeTabRef = useRef(activeTab); activeTabRef.current = activeTab;
  const webViewRefs = useRef<Record<string, WebView | null>>({});
  const omniboxInputRef = useRef<TextInput | null>(null);
  const pageBaseByTabRef = useRef<Record<string, string>>({});
  const playingByTabRef = useRef<Record<string, boolean>>({});
  const lastIntentionalNavRef = useRef<number>(0);
  const allowOnceUrlRef = useRef<string | null>(null);
  const navigateTabRef = useRef<(tabId: string, rawTarget: string, siteHost?: string) => void>(null as never);
  const lastExtNavNonceRef = useRef(0);
  const onStartDownloadRef = useRef(onStartDownload); onStartDownloadRef.current = onStartDownload;
  const onNotifyRef = useRef(onNotify); onNotifyRef.current = onNotify;

  const updateTab = useCallback((id: string, patch: Partial<BrowserTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const storage = useBrowserStorage(setTabs, activeTab, onNotify);

  const browserKeepAwakeRef = useRef(false);
  const syncScreenAwake = useCallback(() => {
    const cur = activeTabRef.current;
    const next = Boolean(isActive && cur && !isNewTabUrl(cur.url) && playingByTabRef.current[cur.id]);
    if (next !== browserKeepAwakeRef.current) {
      browserKeepAwakeRef.current = next;
      nativeBrowserBridge.setKeepScreenOn(next);
    }
  }, [isActive]);

  const nav = useBrowserNavigation({
    isActive, externalNavRequest, tabs, activeTab, resolvedActiveId, findQuery,
    modalFlags: { mediaSheetOpen, shieldsOpen, menuOpen, tabsModalOpen, bookmarksOpen, historyOpen, findOpen },
    tabsRef, activeTabRef, browserPrefsRef: storage.browserPrefsRef, webViewRefs, pageBaseByTabRef,
    playingByTabRef, lastIntentionalNavRef, redirectBannerTimerRef, navigateTabRef, lastExtNavNonceRef,
    updateTab, setTabs, setActiveTabId, setBottomBarHidden, setTabsModalOpen, setMenuOpen, setMediaSheetOpen,
    setShieldsOpen, setBookmarksOpen, setHistoryOpen, setFindOpen, setSniffedByTab,
    setBrowserPrefs: storage.setBrowserPrefs, setSpeedDials: storage.setSpeedDials,
    setBlockedRedirect, syncScreenAwake, onNotify,
  });

  const media = useBrowserMediaActions({
    isActive, activeTab, tabs, sniffedByTab, activeTabRef, browserPrefsRef: storage.browserPrefsRef, webViewRefs,
    playingByTabRef, onStartDownloadRef, onNotifyRef, onLaunchPlayer,
    setSniffedByTab, setBottomBarHidden, incrementBlocked: storage.incrementBlocked,
    showBlockedRedirectBanner: nav.showBlockedRedirectBanner, syncScreenAwake, openNewTab: nav.openNewTab,
    onLinkLongPress: setLongPressLink,
  });

  useEffect(() => {
    if (!omniboxFocused && activeTab) setOmniboxText(isNewTabUrl(activeTab.url) ? '' : activeTab.url);
  }, [activeTab?.id, activeTab?.url, omniboxFocused]);

  useEffect(() => {
    Object.entries(webViewRefs.current).forEach(([tabId, wv]) => {
      if (!wv || (isActive && tabId === activeTab?.id)) return;
      try {
        wv.injectJavaScript('try{document.querySelectorAll("video,audio").forEach(function(e){e.pause();});}catch(e){};true;');
        playingByTabRef.current[tabId] = false;
      } catch {}
    });
    syncScreenAwake();
    return () => {
      if (browserKeepAwakeRef.current) {
        browserKeepAwakeRef.current = false;
        nativeBrowserBridge.setKeepScreenOn(false);
      }
    };
  }, [syncScreenAwake, isActive, activeTab?.id, activeTab?.url]);

  useEffect(() => () => {
    if (redirectBannerTimerRef.current) clearTimeout(redirectBannerTimerRef.current);
    if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
  }, []);

  useEffect(() => {
    if (panicNonce <= 0) return;
    Object.values(webViewRefs.current).forEach((wv) => {
      try { wv?.injectJavaScript('try{document.querySelectorAll("video,audio").forEach(function(e){e.muted=true;e.pause();});}catch(e){};true;'); } catch {}
    });
    playingByTabRef.current = {}; pageBaseByTabRef.current = {};
    nativeBrowserBridge.setKeepScreenOn(false);
    setMediaSheetOpen(false); setShieldsOpen(false); setTabsModalOpen(false); setMenuOpen(false);
    setBookmarksOpen(false); setHistoryOpen(false); setAddDialOpen(false); setFindOpen(false);
    setSiteInfoOpen(false); setCustomRulesOpen(false); setLongPressLink(null);
    setSniffedByTab({});
    setTabs((prev) => prev.map((t) => ({ ...t, url: NEWTAB_URL, initialUrl: NEWTAB_URL, title: t.isPrivate ? 'Private Tab' : 'New Tab', loading: false, error: null, canGoBack: false, canGoForward: false })));
  }, [panicNonce]);

  useEffect(() => {
    if (!isActive || !activeTab || isNewTabUrl(activeTab.url)) return;
    storage.syncNativeBlockedDelta(activeTab.id);
    const iv = setInterval(() => storage.syncNativeBlockedDelta(activeTab.id), 2000);
    return () => clearInterval(iv);
  }, [isActive, activeTab?.id, activeTab?.url, storage.syncNativeBlockedDelta]);

  const folderTabs = useMemo(() => {
    const names = new Set<string>(['All']);
    for (const d of storage.speedDials) if (d.folder?.trim()) names.add(d.folder.trim());
    return Array.from(names);
  }, [storage.speedDials]);
  const hasCustomFolders = useMemo(() => folderTabs.some((f) => f !== 'All' && f !== 'Videos' && f !== 'General'), [folderTabs]);
  const visibleSpeedDials = useMemo(() => (!hasCustomFolders || selectedFolder === 'All' ? storage.speedDials : storage.speedDials.filter((d) => (d.folder || 'General') === selectedFolder)), [hasCustomFolders, selectedFolder, storage.speedDials]);

  const injectedScriptOn = useMemo(() => buildAdblockAndSnifferScript({ adblockEnabled: true, autoMute: storage.browserPrefs.autoMute, autoSkipGates: storage.browserPrefs.autoSkipGates, strictPopupLock: storage.browserPrefs.strictPopupLock, useAppPlayer: storage.browserPrefs.useAppPlayer !== false, appPlayerExcludedHosts: storage.browserPrefs.appPlayerExcludedHosts, customBlockedDomains: storage.customAdRules.domains, customCosmeticRules: storage.customAdRules.cosmetic }), [storage.browserPrefs.autoMute, storage.browserPrefs.autoSkipGates, storage.browserPrefs.strictPopupLock, storage.browserPrefs.useAppPlayer, storage.browserPrefs.appPlayerExcludedHosts, storage.customAdRules]);
  const injectedScriptOff = useMemo(() => buildAdblockAndSnifferScript({ adblockEnabled: false, autoMute: storage.browserPrefs.autoMute, autoSkipGates: storage.browserPrefs.autoSkipGates, strictPopupLock: storage.browserPrefs.strictPopupLock, useAppPlayer: storage.browserPrefs.useAppPlayer !== false, appPlayerExcludedHosts: storage.browserPrefs.appPlayerExcludedHosts }), [storage.browserPrefs.autoMute, storage.browserPrefs.autoSkipGates, storage.browserPrefs.strictPopupLock, storage.browserPrefs.useAppPlayer, storage.browserPrefs.appPlayerExcludedHosts]);

  const isHttps = Boolean(activeTab && /^https:\/\//i.test(activeTab.url));
  const isNtp = !activeTab || isNewTabUrl(activeTab.url);
  useEffect(() => {
    setBottomBarHidden(false);
    if (resolvedActiveId) {
      setRecentTabOrder((prev) => [resolvedActiveId, ...prev.filter((id) => id !== resolvedActiveId)].slice(0, 6));
    }
  }, [resolvedActiveId, isNtp]);
  const liveTabIds = useMemo(() => computeLiveTabIds(tabs, resolvedActiveId, recentTabOrder, 3), [tabs, resolvedActiveId, recentTabOrder]);

  return (
    <View style={styles.root}>
      <BrowserTopBar
        activeTab={activeTab} isNtp={isNtp} isHttps={isHttps} omniboxInputRef={omniboxInputRef}
        omniboxBlurTimerRef={omniboxBlurTimerRef} omniboxFocused={omniboxFocused} setOmniboxFocused={setOmniboxFocused}
        omniboxText={omniboxText} setOmniboxText={setOmniboxText} quickSearchSiteHost={quickSearchSiteHost}
        setQuickSearchSiteHost={setQuickSearchSiteHost} browserPrefs={storage.browserPrefs} speedDials={storage.speedDials}
        bookmarks={storage.bookmarks} history={storage.history}
        findOpen={findOpen} findQuery={findQuery} setFindQuery={setFindQuery} onCloseFind={() => setFindOpen(false)}
        onRunFind={nav.runFind} onNavigateTab={nav.navigateTab}
        onStopOrReload={() => {
          if (!activeTab) return;
          if (activeTab.loading) { webViewRefs.current[activeTab.id]?.stopLoading(); updateTab(activeTab.id, { loading: false }); }
          else webViewRefs.current[activeTab.id]?.reload();
        }}
        onOpenShields={() => setShieldsOpen(true)} onOpenSiteInfo={() => setSiteInfoOpen(true)} onUpdatePrefs={nav.updatePrefs}
      />

      <View style={styles.webStage}>
        {tabs.map((tab) => {
          const isCurrent = tab.id === activeTab?.id;
          if (isNewTabUrl(tab.url)) {
            if (!isCurrent) return null;
            return (
              <BrowserNewTabPage
                key={tab.id} tab={tab} lifetimeBlocked={storage.lifetimeBlocked}
                estimatedDataSavedBytes={(storage.lifetimeBlocked || 0) * 180 * 1024}
                editingDials={editingDials} setEditingDials={setEditingDials}
                hasCustomFolders={hasCustomFolders} folderTabs={folderTabs}
                selectedFolder={selectedFolder} setSelectedFolder={setSelectedFolder}
                visibleSpeedDials={visibleSpeedDials} bookmarks={storage.bookmarks}
                onOpenShields={() => setShieldsOpen(true)} onNavigateTab={nav.navigateTab}
                onRemoveSpeedDial={nav.removeSpeedDial} onMoveSpeedDial={nav.moveSpeedDial}
                onOpenAddDial={() => setAddDialOpen(true)}
              />
            );
          }
          if (!liveTabIds.has(tab.id)) return null;
          return (
            <BrowserWebTabView
              key={`${tab.id}-${tab.reloadNonce || 0}`} tab={tab} isCurrent={isCurrent}
              injectedScriptOn={injectedScriptOn} injectedScriptOff={injectedScriptOff}
              webViewRefs={webViewRefs} pageBaseByTabRef={pageBaseByTabRef} allowOnceUrlRef={allowOnceUrlRef}
              lastIntentionalNavRef={lastIntentionalNavRef} browserPrefsRef={storage.browserPrefsRef}
              updateTab={updateTab} setSniffedByTab={setSniffedByTab} syncNativeBlockedDelta={storage.syncNativeBlockedDelta}
              pushHistory={storage.pushHistory} incrementBlocked={storage.incrementBlocked}
              showBlockedRedirectBanner={nav.showBlockedRedirectBanner} onStartDownload={onStartDownload}
              onNotify={onNotify} onWebViewMessage={media.handleWebViewMessage}
            />
          );
        })}

        {blockedRedirect && (
          <BlockedRedirectToast
            host={blockedRedirect.host}
            hasMediaFab={media.rankedSniffed.length > 0}
            onBlock={() => {
              const host = blockedRedirect.host;
              setBlockedRedirect(null);
              if (host) {
                storage.addDomainBlock(host);
                if (activeTab) {
                  webViewRefs.current[activeTab.id]?.injectJavaScript(buildLiveHideRuleJs(undefined, host));
                  storage.incrementBlocked(activeTab.id);
                }
                onNotify(`Blocked ${host}`);
              }
            }}
            onAllow={() => {
              const t = blockedRedirect.url;
              setBlockedRedirect(null);
              allowOnceUrlRef.current = t;
              if (activeTab) nav.navigateTab(activeTab.id, t);
            }}
            onDismiss={() => setBlockedRedirect(null)}
          />
        )}

        {media.rankedSniffed.length > 0 && (
          <TouchableOpacity
            testID="browser-download-fab"
            style={bStyles.compactDlFab}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setMediaSheetOpen(true);
            }}
            activeOpacity={0.85}
            accessibilityLabel={`${media.rankedSniffed.length} detected videos`}
          >
            <Download size={17} color="#e4e4e7" />
            <View style={bStyles.compactDlBadge}>
              <Text style={bStyles.compactDlBadgeText}>{media.rankedSniffed.length}</Text>
            </View>
          </TouchableOpacity>
        )}
      </View>

      {(!bottomBarHidden || isNtp) && (
        <BrowserBottomBar
          activeTab={activeTab} tabCount={tabs.length}
          onGoBack={() => { if (activeTab?.canGoBack) webViewRefs.current[activeTab.id]?.goBack(); }}
          onGoForward={() => webViewRefs.current[activeTab?.id || '']?.goForward()}
          onGoHome={() => activeTab && nav.navigateTab(activeTab.id, NEWTAB_URL)}
          onOpenTabs={() => setTabsModalOpen(true)} onOpenMenu={() => setMenuOpen(true)}
        />
      )}

      <BrowserModals
        tabs={tabs} activeTab={activeTab} lifetimeBlocked={storage.lifetimeBlocked}
        sniffedByTab={sniffedByTab} rankedSniffed={media.rankedSniffed} bookmarks={storage.bookmarks}
        history={storage.history} isBookmarked={storage.isBookmarked} browserPrefs={storage.browserPrefs}
        customAdRules={storage.customAdRules}
        shieldsOpen={shieldsOpen} onCloseShields={() => setShieldsOpen(false)}
        customRulesOpen={customRulesOpen} onOpenCustomRules={() => setCustomRulesOpen(true)} onCloseCustomRules={() => setCustomRulesOpen(false)}
        tabsModalOpen={tabsModalOpen} onCloseTabsModal={() => setTabsModalOpen(false)}
        menuOpen={menuOpen} onCloseMenu={() => setMenuOpen(false)}
        bookmarksOpen={bookmarksOpen} onCloseBookmarks={() => setBookmarksOpen(false)}
        historyOpen={historyOpen} onCloseHistory={() => setHistoryOpen(false)}
        mediaSheetOpen={mediaSheetOpen} onCloseMediaSheet={() => setMediaSheetOpen(false)}
        addDialOpen={addDialOpen} onCloseAddDial={() => setAddDialOpen(false)}
        siteInfoOpen={siteInfoOpen} onCloseSiteInfo={() => setSiteInfoOpen(false)}
        longPressLink={longPressLink} onCloseLongPressLink={() => setLongPressLink(null)}
        onToggleAdblock={nav.toggleAdblock} onUpdatePrefs={nav.updatePrefs} onAddSpeedDial={nav.addSpeedDial}
        onBlockAdElement={(host, sel, dom) => {
          storage.addCosmeticBlock(host, sel, dom);
          if (activeTab) { webViewRefs.current[activeTab.id]?.injectJavaScript(buildLiveHideRuleJs(sel, dom)); storage.incrementBlocked(activeTab.id); }
          onNotify(dom ? `Blocked ad & ${dom}` : `Blocked ad on ${host}`);
        }}
        onBlockAdDomain={(dom) => {
          storage.addDomainBlock(dom);
          if (activeTab) { webViewRefs.current[activeTab.id]?.injectJavaScript(buildLiveHideRuleJs(undefined, dom)); storage.incrementBlocked(activeTab.id); }
          onNotify(`Blocked ${dom}`);
        }}
        onRemoveCosmeticRule={(h, s) => { storage.removeCosmeticBlock(h, s); activeTab && webViewRefs.current[activeTab.id]?.reload(); onNotify('Removed hidden ad rule'); }}
        onRemoveBlockedDomain={(d) => { storage.removeDomainBlock(d); onNotify(`Unblocked ${d}`); }}
        onImportCustomAdRules={storage.importAdRules}
        onToggleDesktopMode={nav.toggleDesktopMode}
        onSelectTab={(id) => {
          lastIntentionalNavRef.current = Date.now();
          setActiveTabId(id);
        }}
        onOpenNewTab={nav.openNewTab}
        onCloseTab={nav.closeTab} onCloseAllTabs={nav.closeAllTabs}
        onReloadTab={() => activeTab && webViewRefs.current[activeTab.id]?.reload()}
        onClearSiteData={() => {
          if (!activeTab) return;
          webViewRefs.current[activeTab.id]?.injectJavaScript(
            'try{localStorage.clear();sessionStorage.clear();document.cookie.split(";").forEach(function(c){document.cookie=c.replace(/^ +/,"").replace(/=.*/,"=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/");});}catch(e){};true;'
          );
          webViewRefs.current[activeTab.id]?.reload();
          onNotify('Cleared site storage & reloaded');
        }}
        onToggleBookmark={() => { Haptics.selectionAsync().catch(() => {}); storage.toggleBookmark(); }}
        onOpenBookmarks={() => setBookmarksOpen(true)} onOpenHistory={() => setHistoryOpen(true)}
        onOpenFind={() => setFindOpen(true)} onNavigateTab={nav.navigateTab}
        onRemoveBookmark={storage.removeBookmark} onClearHistory={storage.clearHistory}
        onLaunchPlayer={onLaunchPlayer} onStartDownload={onStartDownload} onNotify={onNotify}
      />
    </View>
  );
});
