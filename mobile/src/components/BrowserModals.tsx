import React, { useState } from 'react';
import { SniffedMediaItem } from '../types';
import { api } from '../services/api';
import { countCustomAdRules } from '../services/adblock';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import {
  BookmarkItem,
  BrowserModalsProps,
  HistoryEntry,
  NEWTAB_URL,
  getHostLabel,
  isNewTabUrl,
} from './browser/browserTypes';
import { ShieldsAndMenuModals } from './browser/ShieldsAndMenuModals';
import { CustomAdRulesModal } from './browser/CustomAdRulesModal';
import { TabsAndLibraryModals } from './browser/TabsAndLibraryModals';
import { DetectedVideosSheet } from './browser/DetectedVideosSheet';
import { DialEditorModal } from './browser/DialEditorModal';
import { BrowserContextModals } from './browser/BrowserContextModals';

export { NEWTAB_URL, isNewTabUrl, getHostLabel };
export type { BookmarkItem, HistoryEntry };

export const BrowserModals: React.FC<BrowserModalsProps> = (props) => {
  const [ingestingUrl, setIngestingUrl] = useState<string | null>(null);
  const [ingestedUrls, setIngestedUrls] = useState<Record<string, boolean>>({});

  const saveVideoToCloud = async (item: SniffedMediaItem, isManifest: boolean) => {
    setIngestingUrl(item.url);
    try {
      const cleanTitle = (item.title || 'Web Video').trim();
      const cookieStr = await nativeBrowserBridge.getCookiesForUrl(item.pageUrl || item.url);
      const mergedHeaders: Record<string, string> = { ...(item.headers || {}) };
      if (cookieStr) mergedHeaders.Cookie = cookieStr;
      await api.ingestUrl(item.url, cleanTitle, mergedHeaders, { isHidden: true });
      setIngestedUrls((p) => ({ ...p, [item.url]: true }));
      if (isManifest) props.onCloseMediaSheet();
      props.onNotify(
        isManifest
          ? 'HLS queued on server behind VPN (Private Vault)'
          : 'Saved to Server Cloud behind VPN (Private Vault)'
      );
    } catch (err: unknown) {
      props.onNotify(err instanceof Error ? err.message : 'Cloud save failed');
    } finally {
      setIngestingUrl(null);
    }
  };

  return (
    <>
      <ShieldsAndMenuModals
        activeTab={props.activeTab}
        lifetimeBlocked={props.lifetimeBlocked}
        isBookmarked={props.isBookmarked}
        bookmarkCount={props.bookmarks.length}
        historyCount={props.history.length}
        browserPrefs={props.browserPrefs}
        customRuleCount={countCustomAdRules(props.customAdRules)}
        shieldsOpen={props.shieldsOpen}
        onCloseShields={props.onCloseShields}
        onOpenCustomRules={props.onOpenCustomRules}
        menuOpen={props.menuOpen}
        onCloseMenu={props.onCloseMenu}
        onToggleAdblock={props.onToggleAdblock}
        onUpdatePrefs={props.onUpdatePrefs}
        onToggleDesktopMode={props.onToggleDesktopMode}
        onOpenNewTab={props.onOpenNewTab}
        onToggleBookmark={props.onToggleBookmark}
        onOpenBookmarks={props.onOpenBookmarks}
        onOpenHistory={props.onOpenHistory}
        onOpenFind={props.onOpenFind}
      />

      <TabsAndLibraryModals
        tabs={props.tabs}
        activeTab={props.activeTab}
        sniffedByTab={props.sniffedByTab}
        bookmarks={props.bookmarks}
        history={props.history}
        tabsModalOpen={props.tabsModalOpen}
        onCloseTabsModal={props.onCloseTabsModal}
        bookmarksOpen={props.bookmarksOpen}
        onCloseBookmarks={props.onCloseBookmarks}
        historyOpen={props.historyOpen}
        onCloseHistory={props.onCloseHistory}
        onSelectTab={props.onSelectTab}
        onOpenNewTab={props.onOpenNewTab}
        onCloseTab={props.onCloseTab}
        onCloseAllTabs={props.onCloseAllTabs}
        onNavigateTab={props.onNavigateTab}
        onRemoveBookmark={props.onRemoveBookmark}
        onClearHistory={props.onClearHistory}
      />

      <DetectedVideosSheet
        visible={props.mediaSheetOpen}
        activeTab={props.activeTab}
        rankedSniffed={props.rankedSniffed}
        ingestingUrl={ingestingUrl}
        ingestedUrls={ingestedUrls}
        setIngestingUrl={setIngestingUrl}
        setIngestedUrls={setIngestedUrls}
        onSaveVideoToCloud={saveVideoToCloud}
        onClose={props.onCloseMediaSheet}
        onLaunchPlayer={props.onLaunchPlayer}
        onStartDownload={props.onStartDownload}
        onNotify={props.onNotify}
      />

      <DialEditorModal
        visible={props.addDialOpen}
        onClose={props.onCloseAddDial}
        onAddSpeedDial={props.onAddSpeedDial}
        onNotify={props.onNotify}
      />

      <BrowserContextModals
        activeTab={props.activeTab}
        browserPrefs={props.browserPrefs}
        siteInfoOpen={props.siteInfoOpen}
        onCloseSiteInfo={props.onCloseSiteInfo}
        longPressLink={props.longPressLink}
        onCloseLongPressLink={props.onCloseLongPressLink}
        onUpdatePrefs={props.onUpdatePrefs}
        onBlockAdElement={props.onBlockAdElement}
        onBlockAdDomain={props.onBlockAdDomain}
        onOpenNewTab={props.onOpenNewTab}
        onReloadTab={props.onReloadTab}
        onClearSiteData={props.onClearSiteData}
        onNotify={props.onNotify}
      />

      <CustomAdRulesModal
        visible={props.customRulesOpen}
        onClose={props.onCloseCustomRules}
        rules={props.customAdRules}
        onRemoveDomain={props.onRemoveBlockedDomain}
        onRemoveCosmetic={props.onRemoveCosmeticRule}
        onImportRules={props.onImportCustomAdRules}
        onNotify={props.onNotify}
      />
    </>
  );
};
