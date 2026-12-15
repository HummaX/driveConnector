import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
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
import {
  Bookmark,
  CircleCheck,
  Cloud,
  Download,
  EyeOff,
  Globe,
  History,
  Lock,
  Monitor,
  Play,
  Plus,
  Search,
  Share2,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import { rankAndDedupeSniffedMedia } from '../services/adblock';
import { api } from '../services/api';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { BrowserPrefs, normalizeSpeedDialUrl, SpeedDialItem } from '../utils/browserConfig';
import { formatBytes } from '../utils/format';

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

const DIAL_COLORS = ['#f97316', '#ec4899', '#a855f7', '#fb7185', '#3b82f6', '#10b981', '#ef4444'];

interface BrowserModalsProps {
  tabs: BrowserTab[];
  activeTab: BrowserTab | undefined;
  lifetimeBlocked: number;
  sniffedByTab: Record<string, SniffedMediaItem[]>;
  rankedSniffed: SniffedMediaItem[];
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  isBookmarked: boolean;
  browserPrefs: BrowserPrefs;

  shieldsOpen: boolean;
  onCloseShields: () => void;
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

  onToggleAdblock: (val: boolean) => void;
  onUpdatePrefs: (patch: Partial<BrowserPrefs>) => void;
  onAddSpeedDial: (dial: Omit<SpeedDialItem, 'id' | 'short'>) => void;
  onToggleDesktopMode: () => void;
  onSelectTab: (id: string) => void;
  onOpenNewTab: (url?: string, isPrivate?: boolean) => void;
  onCloseTab: (id: string) => void;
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

export const BrowserModals: React.FC<BrowserModalsProps> = ({
  tabs,
  activeTab,
  lifetimeBlocked,
  sniffedByTab,
  rankedSniffed,
  bookmarks,
  history,
  isBookmarked,
  browserPrefs,
  shieldsOpen,
  onCloseShields,
  tabsModalOpen,
  onCloseTabsModal,
  menuOpen,
  onCloseMenu,
  bookmarksOpen,
  onCloseBookmarks,
  historyOpen,
  onCloseHistory,
  mediaSheetOpen,
  onCloseMediaSheet,
  addDialOpen,
  onCloseAddDial,
  onToggleAdblock,
  onUpdatePrefs,
  onAddSpeedDial,
  onToggleDesktopMode,
  onSelectTab,
  onOpenNewTab,
  onCloseTab,
  onToggleBookmark,
  onOpenBookmarks,
  onOpenHistory,
  onOpenFind,
  onNavigateTab,
  onRemoveBookmark,
  onClearHistory,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const [ingestingUrl, setIngestingUrl] = useState<string | null>(null);
  const [ingestedUrls, setIngestedUrls] = useState<Record<string, boolean>>({});
  const [dialLabel, setDialLabel] = useState('');
  const [dialUrl, setDialUrl] = useState('');
  const [dialFolder, setDialFolder] = useState('Videos');
  const [dialColor, setDialColor] = useState('#a855f7');

  const saveVideoToCloud = async (item: SniffedMediaItem, isManifest: boolean) => {
    setIngestingUrl(item.url);
    try {
      const cleanTitle = (item.title || 'Web Video').trim();
      const cookieStr = await nativeBrowserBridge.getCookiesForUrl(item.pageUrl || item.url);
      const mergedHeaders: Record<string, string> = { ...(item.headers || {}) };
      if (cookieStr) mergedHeaders.Cookie = cookieStr;
      await api.ingestUrl(item.url, cleanTitle, mergedHeaders, { isHidden: true });
      setIngestedUrls((p) => ({ ...p, [item.url]: true }));
      if (isManifest) onCloseMediaSheet();
      onNotify(
        isManifest
          ? 'HLS queued on server behind VPN (Private Vault)'
          : 'Saved to Server Cloud behind VPN (Private Vault)'
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Cloud save failed');
    } finally {
      setIngestingUrl(null);
    }
  };

  return (
    <>
      {/* Ad Shield Panel Modal */}
      <Modal
        visible={shieldsOpen}
        transparent
        animationType="fade"
        onRequestClose={onCloseShields}
      >
        <Pressable style={styles.modalBackdrop} onPress={onCloseShields}>
          <Pressable style={styles.sheetCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <View style={styles.shieldsTitleRow}>
                {activeTab?.adblockEnabled ? (
                  <ShieldCheck size={20} color="#34d399" />
                ) : (
                  <ShieldOff size={20} color="#71717a" />
                )}
                <Text style={styles.sheetTitle}>
                  Ad Shield {activeTab?.adblockEnabled ? 'UP' : 'DOWN'}
                </Text>
              </View>
              <Switch
                value={Boolean(activeTab?.adblockEnabled)}
                onValueChange={onToggleAdblock}
                trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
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
                onToggleDesktopMode();
                onCloseShields();
              }}
            >
              <Monitor size={17} color="#e4e4e7" />
              <Text style={[styles.shieldToggleText, { flex: 1 }]}>Desktop site mode</Text>
              <Text style={styles.shieldToggleState}>
                {activeTab?.desktopMode ? 'ON' : 'OFF'}
              </Text>
            </TouchableOpacity>

            <View style={styles.shieldToggleRow}>
              <Lock size={17} color="#a78bfa" />
              <View style={{ flex: 1 }}>
                <Text style={styles.shieldToggleText}>Strict popup lock</Text>
                <Text style={styles.shieldToggleSub}>Block cross-domain hijack &amp; popunders</Text>
              </View>
              <Switch
                value={browserPrefs.strictPopupLock}
                onValueChange={(v) => onUpdatePrefs({ strictPopupLock: v })}
                trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                thumbColor="#ffffff"
              />
            </View>

            <View style={styles.shieldToggleRow}>
              <VolumeX size={17} color="#7dd3fc" />
              <View style={{ flex: 1 }}>
                <Text style={styles.shieldToggleText}>Auto-mute on load</Text>
                <Text style={styles.shieldToggleSub}>Start videos muted when opening pages</Text>
              </View>
              <Switch
                value={browserPrefs.autoMute}
                onValueChange={(v) => onUpdatePrefs({ autoMute: v })}
                trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                thumbColor="#ffffff"
              />
            </View>

            <View style={styles.shieldToggleRow}>
              <Sparkles size={17} color="#34d399" />
              <View style={{ flex: 1 }}>
                <Text style={styles.shieldToggleText}>Auto-skip 18+ &amp; cookies</Text>
                <Text style={styles.shieldToggleSub}>Dismiss age gates and consent walls</Text>
              </View>
              <Switch
                value={browserPrefs.autoSkipGates}
                onValueChange={(v) => onUpdatePrefs({ autoSkipGates: v })}
                trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                thumbColor="#ffffff"
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Tab Switcher Modal */}
      <Modal
        visible={tabsModalOpen}
        transparent
        animationType="slide"
        onRequestClose={onCloseTabsModal}
      >
        <View style={styles.fullscreenModal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Tabs ({tabs.length})</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity
                onPress={() => onOpenNewTab(NEWTAB_URL, true)}
                style={[styles.tabCreatePill, { borderColor: 'rgba(192,132,252,0.4)' }]}
              >
                <EyeOff size={14} color="#c084fc" />
                <Text style={{ color: '#e9d5ff', fontSize: 12, fontWeight: '700' }}>Private</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => onOpenNewTab(NEWTAB_URL, false)}
                style={[styles.tabCreatePill, { backgroundColor: '#7c3aed', borderColor: '#8b5cf6' }]}
              >
                <Plus size={14} color="#ffffff" />
                <Text style={{ color: '#ffffff', fontSize: 12, fontWeight: '700' }}>New Tab</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onCloseTabsModal} style={styles.closeIconBtn}>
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
                    onSelectTab(item.id);
                    onCloseTabsModal();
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
                      <Globe size={14} color="#a78bfa" />
                    )}
                    <Text style={styles.tabCardTitle} numberOfLines={1}>
                      {item.title || 'New Tab'}
                    </Text>
                    <TouchableOpacity onPress={() => onCloseTab(item.id)} hitSlop={8}>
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

      {/* Browser Overflow Menu Modal */}
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={onCloseMenu}
      >
        <Pressable style={styles.modalBackdrop} onPress={onCloseMenu}>
          <Pressable style={styles.menuCard} onPress={(e) => e.stopPropagation()}>
            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => onOpenNewTab(NEWTAB_URL, false)}
            >
              <Plus size={18} color="#e4e4e7" />
              <Text style={styles.menuRowText}>New tab</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => onOpenNewTab(NEWTAB_URL, true)}
            >
              <EyeOff size={18} color="#c084fc" />
              <Text style={styles.menuRowText}>New private tab</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                onCloseMenu();
                onToggleBookmark();
              }}
            >
              <Bookmark size={18} color={isBookmarked ? '#a78bfa' : '#e4e4e7'} />
              <Text style={styles.menuRowText}>
                {isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                onCloseMenu();
                onOpenBookmarks();
              }}
            >
              <Bookmark size={18} color="#fb923c" />
              <Text style={styles.menuRowText}>Bookmarks ({bookmarks.length})</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                onCloseMenu();
                onOpenHistory();
              }}
            >
              <History size={18} color="#38bdf8" />
              <Text style={styles.menuRowText}>History ({history.length})</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                onCloseMenu();
                onOpenFind();
              }}
            >
              <Search size={18} color="#e4e4e7" />
              <Text style={styles.menuRowText}>Find in page</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                onToggleDesktopMode();
                onCloseMenu();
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
                onCloseMenu();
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
        onRequestClose={onCloseBookmarks}
      >
        <View style={styles.fullscreenModal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Bookmarks</Text>
            <TouchableOpacity onPress={onCloseBookmarks} style={styles.closeIconBtn}>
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
                  onCloseBookmarks();
                  if (activeTab) onNavigateTab(activeTab.id, item.url);
                }}
              >
                <Bookmark size={16} color="#a78bfa" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.listRowTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.listRowUrl} numberOfLines={1}>
                    {item.url}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => onRemoveBookmark(item.id)} hitSlop={8}>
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
        onRequestClose={onCloseHistory}
      >
        <View style={styles.fullscreenModal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>History</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {history.length > 0 && (
                <TouchableOpacity onPress={onClearHistory}>
                  <Text style={{ color: '#f87171', fontSize: 13, fontWeight: '700' }}>Clear</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={onCloseHistory} style={styles.closeIconBtn}>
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
                  onCloseHistory();
                  if (activeTab) onNavigateTab(activeTab.id, item.url);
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
        onRequestClose={onCloseMediaSheet}
      >
        <Pressable style={styles.modalBackdrop} onPress={onCloseMediaSheet}>
          <Pressable style={styles.mediaSheetCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                Detected Files ({rankedSniffed.length})
              </Text>
              <TouchableOpacity onPress={onCloseMediaSheet} style={styles.closeIconBtn}>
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
                const isManifest = item.kind === 'hls' || item.kind === 'dash';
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
                      <TouchableOpacity
                        style={styles.mediaDlBtn}
                        disabled={isManifest && (isSaving || isSaved)}
                        onPress={async () => {
                          const cleanTitle = (item.title || 'Web Video').trim();
                          if (isManifest) {
                            await saveVideoToCloud(item, true);
                            return;
                          }
                          onCloseMediaSheet();
                          onStartDownload(item.url, cleanTitle, item.headers);
                          onNotify('Starting download...');
                        }}
                      >
                        <Download size={14} color="#09090b" />
                        <Text style={styles.mediaDlBtnText}>
                          {isManifest ? (isSaved ? 'Saved HLS' : 'Save HLS') : 'Download'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.mediaSecondaryBtn}
                        onPress={async () => {
                          const cookieStr = await nativeBrowserBridge
                            .getCookiesForUrl(item.pageUrl || item.url)
                            .catch(() => '');
                          const headers: Record<string, string> = { ...(item.headers || {}) };
                          if (cookieStr) headers.Cookie = cookieStr;
                          onCloseMediaSheet();
                          onLaunchPlayer({
                            uri: item.url,
                            title: item.title || 'Web Stream',
                            subtitle: item.qualityLabel || item.kind.toUpperCase(),
                            downloadUrl: item.url,
                            headers,
                          });
                        }}
                      >
                        <Play size={14} color="#f4f4f5" />
                        <Text style={styles.mediaSecondaryBtnText}>Play</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.mediaSecondaryBtn}
                        disabled={isSaving || isSaved}
                        onPress={() => saveVideoToCloud(item, false)}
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

            {activeTab?.url && /^https?:\/\//i.test(activeTab.url) ? (
              <TouchableOpacity
                style={styles.extractPageBtn}
                disabled={ingestingUrl === activeTab.url || Boolean(ingestedUrls[activeTab.url])}
                onPress={async () => {
                  const pageUrl = activeTab.url;
                  setIngestingUrl(pageUrl);
                  try {
                    const cookieStr = await nativeBrowserBridge.getCookiesForUrl(pageUrl);
                    const hdrs: Record<string, string> = { Referer: pageUrl };
                    if (cookieStr) hdrs.Cookie = cookieStr;
                    await api.ingestUrl(pageUrl, activeTab.title || 'Web Video', hdrs, {
                      isHidden: true,
                    });
                    setIngestedUrls((p) => ({ ...p, [pageUrl]: true }));
                    onCloseMediaSheet();
                    onNotify('Extracting video on server behind VPN (yt-dlp)');
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Server extraction failed');
                  } finally {
                    setIngestingUrl(null);
                  }
                }}
              >
                {ingestingUrl === activeTab.url ? (
                  <ActivityIndicator size="small" color="#c4b5fd" />
                ) : (
                  <Cloud size={15} color="#c4b5fd" />
                )}
                <Text style={styles.extractPageBtnText}>
                  {ingestedUrls[activeTab.url]
                    ? 'Queued Current Page on Server'
                    : 'Extract Current Page on Server (yt-dlp)'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Add Custom Speed Dial Modal */}
      <Modal
        visible={addDialOpen}
        transparent
        animationType="fade"
        onRequestClose={onCloseAddDial}
      >
        <Pressable style={styles.modalBackdrop} onPress={onCloseAddDial}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ width: '100%' }}
          >
            <Pressable style={styles.sheetCard} onPress={(e) => e.stopPropagation()}>
              <ScrollView bounces={false} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                <View style={styles.sheetHeader}>
                  <Text style={styles.sheetTitle}>Add Speed Dial Site</Text>
                  <TouchableOpacity onPress={onCloseAddDial} hitSlop={10} style={styles.closeIconBtn}>
                    <X size={18} color="#a1a1aa" />
                  </TouchableOpacity>
                </View>

                <View style={styles.dialFormField}>
                  <Text style={styles.dialFormLabel}>Site Name</Text>
                  <TextInput
                    value={dialLabel}
                    onChangeText={setDialLabel}
                    placeholder="e.g. XHamster"
                    placeholderTextColor="#71717a"
                    style={styles.dialInput}
                  />
                </View>

                <View style={styles.dialFormField}>
                  <Text style={styles.dialFormLabel}>Website URL</Text>
                  <TextInput
                    value={dialUrl}
                    onChangeText={setDialUrl}
                    placeholder="https://example.com"
                    placeholderTextColor="#71717a"
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    style={styles.dialInput}
                  />
                </View>

                <View style={styles.dialFormField}>
                  <Text style={styles.dialFormLabel}>Folder</Text>
                  <TextInput
                    value={dialFolder}
                    onChangeText={setDialFolder}
                    placeholder="Videos or General"
                    placeholderTextColor="#71717a"
                    style={styles.dialInput}
                  />
                </View>

                <View style={styles.colorRow}>
                  {DIAL_COLORS.map((c) => (
                    <TouchableOpacity
                      key={c}
                      onPress={() => setDialColor(c)}
                      style={[
                        styles.colorSwatch,
                        { backgroundColor: c },
                        dialColor === c && styles.colorSwatchActive,
                      ]}
                    />
                  ))}
                </View>

                <TouchableOpacity
                  onPress={() => {
                    const normUrl = normalizeSpeedDialUrl(dialUrl);
                    if (!normUrl || !dialUrl.trim().includes('.')) {
                      onNotify('Enter a valid website URL');
                      return;
                    }
                    const label = dialLabel.trim() || getHostLabel(normUrl);
                    onAddSpeedDial({
                      label,
                      url: normUrl,
                      color: dialColor,
                      folder: dialFolder.trim() || 'Videos',
                    });
                    setDialLabel('');
                    setDialUrl('');
                    onCloseAddDial();
                  }}
                  style={[styles.dialSaveBtn, { marginTop: 10 }]}
                >
                  <Text style={styles.dialSaveBtnText}>Save Speed Dial</Text>
                </TouchableOpacity>
              </ScrollView>
            </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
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
    color: '#a78bfa',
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
    color: '#fafafa',
    fontSize: 13.5,
    fontWeight: '600',
  },
  shieldToggleSub: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 1,
  },
  dialFormField: {
    gap: 5,
  },
  dialFormLabel: {
    color: '#a1a1aa',
    fontSize: 11.5,
    fontWeight: '700',
  },
  dialInput: {
    backgroundColor: '#232332',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    color: '#fafafa',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  colorSwatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  colorSwatchActive: {
    borderColor: '#ffffff',
    transform: [{ scale: 1.12 }],
  },
  dialSaveBtn: {
    height: 42,
    borderRadius: 12,
    backgroundColor: '#7c3aed',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  dialSaveBtnText: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '800',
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
    borderColor: '#a78bfa',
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
    backgroundColor: 'rgba(167,139,250,0.18)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  qualityTagText: {
    color: '#c4b5fd',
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
  extractPageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(139,92,246,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.4)',
  },
  extractPageBtnText: {
    color: '#e9d5ff',
    fontSize: 12.5,
    fontWeight: '700',
  },
});
