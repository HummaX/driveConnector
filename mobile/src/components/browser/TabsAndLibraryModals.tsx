import React from 'react';
import { FlatList, Modal, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Download, EyeOff, Plus, Trash2, X } from 'lucide-react-native';
import { BrowserTab, SniffedMediaItem } from '../../types';
import { rankAndDedupeSniffedMedia } from '../../services/adblock';
import { BookmarkItem, HistoryEntry, NEWTAB_URL, isNewTabUrl } from './browserTypes';
import { FaviconBadge } from './FaviconBadge';
import { modalStyles as styles } from './browserModalStyles';
import { mediaModalStyles as mStyles } from './browserMediaModalStyles';

interface TabsAndLibraryModalsProps {
  tabs: BrowserTab[];
  activeTab: BrowserTab | undefined;
  sniffedByTab: Record<string, SniffedMediaItem[]>;
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  tabsModalOpen: boolean;
  onCloseTabsModal: () => void;
  bookmarksOpen: boolean;
  onCloseBookmarks: () => void;
  historyOpen: boolean;
  onCloseHistory: () => void;
  onSelectTab: (id: string) => void;
  onOpenNewTab: (url?: string, isPrivate?: boolean) => void;
  onCloseTab: (id: string) => void;
  onCloseAllTabs: () => void;
  onNavigateTab: (tabId: string, url: string) => void;
  onRemoveBookmark: (id: string) => void;
  onClearHistory: () => void;
}

export const TabsAndLibraryModals: React.FC<TabsAndLibraryModalsProps> = ({
  tabs,
  activeTab,
  sniffedByTab,
  bookmarks,
  history,
  tabsModalOpen,
  onCloseTabsModal,
  bookmarksOpen,
  onCloseBookmarks,
  historyOpen,
  onCloseHistory,
  onSelectTab,
  onOpenNewTab,
  onCloseTab,
  onCloseAllTabs,
  onNavigateTab,
  onRemoveBookmark,
  onClearHistory,
}) => {
  const insets = useSafeAreaInsets();
  const modalInsetStyle = { paddingTop: Math.max(insets.top, 8), paddingBottom: Math.max(insets.bottom, 8) };
  return (
  <>
    <Modal visible={tabsModalOpen} transparent animationType="slide" onRequestClose={onCloseTabsModal}>
      <View style={[styles.fullscreenModal, modalInsetStyle]}>
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>Tabs ({tabs.length})</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {tabs.length > 1 && (
              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onCloseAllTabs();
                }}
                style={[styles.tabCreatePill, { borderColor: 'rgba(248,113,113,0.35)' }]}
              >
                <Trash2 size={12} color="#f87171" />
                <Text style={{ color: '#fca5a5', fontSize: 11.5, fontWeight: '700' }}>Close All</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={() => onOpenNewTab(NEWTAB_URL, true)}
              style={[styles.tabCreatePill, { borderColor: 'rgba(192,132,252,0.4)' }]}
            >
              <EyeOff size={13} color="#c084fc" />
              <Text style={{ color: '#e9d5ff', fontSize: 11.5, fontWeight: '700' }}>Private</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => onOpenNewTab(NEWTAB_URL, false)}
              style={[styles.tabCreatePill, { backgroundColor: '#38bdf8', borderColor: '#7dd3fc' }]}
            >
              <Plus size={13} color="#040b18" />
              <Text style={{ color: '#040b18', fontSize: 11.5, fontWeight: '800' }}>New</Text>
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
                style={[styles.tabCard, selected && styles.tabCardActive, item.isPrivate && styles.tabCardPrivate]}
              >
                <View style={styles.tabCardTop}>
                  {item.isPrivate ? (
                    <EyeOff size={14} color="#c084fc" />
                  ) : isNewTabUrl(item.url) ? (
                    <Plus size={14} color="#38bdf8" />
                  ) : (
                    <FaviconBadge url={item.url} size={20} radius={6} />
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
                {(() => {
                  const mediaCount = rankAndDedupeSniffedMedia(sniffedByTab[item.id] || []).length;
                  if (mediaCount <= 0) return null;
                  return (
                    <View style={styles.tabMediaTag}>
                      <Download size={11} color="#34d399" />
                      <Text style={styles.tabMediaTagText}>
                        {mediaCount} {mediaCount === 1 ? 'file' : 'files'}
                      </Text>
                    </View>
                  );
                })()}
              </TouchableOpacity>
            );
          }}
        />
      </View>
    </Modal>

    <Modal visible={bookmarksOpen} transparent animationType="slide" onRequestClose={onCloseBookmarks}>
      <View style={[styles.fullscreenModal, modalInsetStyle]}>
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
          ListEmptyComponent={<Text style={mStyles.emptyListText}>No bookmarks saved yet</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={mStyles.listRowCard}
              onPress={() => {
                onCloseBookmarks();
                if (activeTab) onNavigateTab(activeTab.id, item.url);
              }}
            >
              <FaviconBadge url={item.url} label={item.title} size={28} radius={8} />
              <View style={{ flex: 1 }}>
                <Text style={mStyles.listRowTitle} numberOfLines={1}>{item.title}</Text>
                <Text style={mStyles.listRowUrl} numberOfLines={1}>{item.url}</Text>
              </View>
              <TouchableOpacity onPress={() => onRemoveBookmark(item.id)} hitSlop={8}>
                <Trash2 size={16} color="#a1a1aa" />
              </TouchableOpacity>
            </TouchableOpacity>
          )}
        />
      </View>
    </Modal>

    <Modal visible={historyOpen} transparent animationType="slide" onRequestClose={onCloseHistory}>
      <View style={[styles.fullscreenModal, modalInsetStyle]}>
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
          ListEmptyComponent={<Text style={mStyles.emptyListText}>No browsing history</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={mStyles.listRowCard}
              onPress={() => {
                onCloseHistory();
                if (activeTab) onNavigateTab(activeTab.id, item.url);
              }}
            >
              <FaviconBadge url={item.url} label={item.title} size={28} radius={8} />
              <View style={{ flex: 1 }}>
                <Text style={mStyles.listRowTitle} numberOfLines={1}>{item.title}</Text>
                <Text style={mStyles.listRowUrl} numberOfLines={1}>{item.url}</Text>
              </View>
            </TouchableOpacity>
          )}
        />
      </View>
    </Modal>
  </>
  );
};
