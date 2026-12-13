import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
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
  Monitor,
  Play,
  Plus,
  Search,
  Share2,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X,
} from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import { rankAndDedupeSniffedMedia } from '../services/adblock';
import { api } from '../services/api';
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

interface BrowserModalsProps {
  tabs: BrowserTab[];
  activeTab: BrowserTab | undefined;
  lifetimeBlocked: number;
  sniffedByTab: Record<string, SniffedMediaItem[]>;
  rankedSniffed: SniffedMediaItem[];
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  isBookmarked: boolean;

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

  onToggleAdblock: (val: boolean) => void;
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
  onToggleAdblock,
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
              <Text style={styles.shieldToggleText}>Desktop site mode</Text>
              <Text style={styles.shieldToggleState}>
                {activeTab?.desktopMode ? 'ON' : 'OFF'}
              </Text>
            </TouchableOpacity>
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
                            setIngestingUrl(item.url);
                            try {
                              await api.ingestUrl(item.url, cleanTitle, item.headers);
                              setIngestedUrls((p) => ({ ...p, [item.url]: true }));
                              onCloseMediaSheet();
                              onNotify('HLS queued in Cloud Queue (Downloads → Cloud Queue)');
                            } catch (err: unknown) {
                              onNotify(err instanceof Error ? err.message : 'Cloud save failed');
                            } finally {
                              setIngestingUrl(null);
                            }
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
                        onPress={() => {
                          onCloseMediaSheet();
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
});
