import type { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../../types';
import type { CustomAdRules } from '../../services/adblock';
import type { BrowserPrefs, SpeedDialItem } from '../../utils/browserConfig';

export interface LongPressTarget {
  url?: string;
  text?: string;
  selector?: string;
  adDomain?: string;
  tag?: string;
  label?: string;
  pageHost?: string;
}

export interface BookmarkItem {
  id: string;
  url: string;
  title: string;
  addedAt: number;
}

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  visitedAt: number;
}

export const NEWTAB_URL = 'about:newtab';

export function isNewTabUrl(u?: string): boolean {
  const s = (u || '').trim().toLowerCase();
  return !s || s === 'about:blank' || s === NEWTAB_URL || s === 'brave://newtab';
}

export function getHostLabel(u: string): string {
  if (isNewTabUrl(u)) return '';
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
}

export const DIAL_COLORS = ['#f97316', '#ec4899', '#a855f7', '#fb7185', '#3b82f6', '#10b981', '#ef4444'];

/** Keep only the active tab + most recently visited tabs mounted in RAM (freezes older WebViews). */
export function computeLiveTabIds(
  tabs: Array<{ id: string; url?: string }>,
  activeTabId: string,
  recentOrder: string[],
  maxLive = 3
): Set<string> {
  const validIds = new Set(tabs.filter((t) => !isNewTabUrl(t.url)).map((t) => t.id));
  const keep = new Set<string>();
  const cap = Math.max(1, Math.floor(maxLive));
  if (activeTabId && validIds.has(activeTabId)) keep.add(activeTabId);
  for (const id of recentOrder) {
    if (keep.size >= cap) break;
    if (validIds.has(id)) keep.add(id);
  }
  for (const t of tabs) {
    if (keep.size >= cap) break;
    if (validIds.has(t.id)) keep.add(t.id);
  }
  return keep;
}

export interface BrowserModalsProps {
  tabs: BrowserTab[];
  activeTab: BrowserTab | undefined;
  lifetimeBlocked: number;
  sniffedByTab: Record<string, SniffedMediaItem[]>;
  rankedSniffed: SniffedMediaItem[];
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  isBookmarked: boolean;
  browserPrefs: BrowserPrefs;
  customAdRules: CustomAdRules;

  shieldsOpen: boolean;
  onCloseShields: () => void;
  customRulesOpen: boolean;
  onOpenCustomRules: () => void;
  onCloseCustomRules: () => void;
  tabsModalOpen: boolean;
  onCloseTabsModal: () => void;
  menuOpen: boolean;
  onCloseMenu: () => void;
  bookmarksOpen: boolean;
  onCloseBookmarks: () => void;
  historyOpen: boolean;
  onCloseHistory: () => void;
  mediaSheetOpen: boolean;
  onCloseMediaSheet: () => void;
  addDialOpen: boolean;
  onCloseAddDial: () => void;
  siteInfoOpen: boolean;
  onCloseSiteInfo: () => void;
  longPressLink: LongPressTarget | null;
  onCloseLongPressLink: () => void;

  onToggleAdblock: (val: boolean) => void;
  onUpdatePrefs: (patch: Partial<BrowserPrefs>) => void;
  onBlockAdElement: (pageHost: string, selector: string, adDomain?: string) => void;
  onBlockAdDomain: (domain: string) => void;
  onRemoveCosmeticRule: (host: string, selector: string) => void;
  onRemoveBlockedDomain: (domain: string) => void;
  onImportCustomAdRules: (incoming: CustomAdRules) => void;
  onAddSpeedDial: (dial: Omit<SpeedDialItem, 'id' | 'short'>) => void;
  onToggleDesktopMode: () => void;
  onSelectTab: (id: string) => void;
  onOpenNewTab: (url?: string, isPrivate?: boolean) => void;
  onCloseTab: (id: string) => void;
  onCloseAllTabs: () => void;
  onReloadTab: () => void;
  onClearSiteData: () => void;
  onToggleBookmark: () => void;
  onOpenBookmarks: () => void;
  onOpenHistory: () => void;
  onOpenFind: () => void;
  onNavigateTab: (tabId: string, url: string) => void;
  onRemoveBookmark: (id: string) => void;
  onClearHistory: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}
