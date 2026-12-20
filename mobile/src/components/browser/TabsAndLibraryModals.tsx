import React from 'react';
import { FlatList, Modal, Text, TouchableOpacity, View } from 'react-native';
import { Bookmark, Download, EyeOff, Globe, History, Plus, Trash2, X } from 'lucide-react-native';
import { BrowserTab, SniffedMediaItem } from '../../types';
import { rankAndDedupeSniffedMedia } from '../../services/adblock';
import { BookmarkItem, HistoryEntry, NEWTAB_URL, isNewTabUrl } from './browserTypes';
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
  onNavigateTab,
  onRemoveBookmark,
  onClearHistory,
}) => (
  <>
    <Modal visible={tabsModalOpen} transparent animationType="slide" onRequestClose={onCloseTabsModal}>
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
                style={[styles.tabCard, selected && styles.tabCardActive, item.isPrivate && styles.tabCardPrivate]}
              >
                <View style={styles.tabCardTop}>
                  {item.isPrivate ? <EyeOff size={14} color="#c084fc" /> : <Globe size={14} color="#a78bfa" />}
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

    <Modal visible={bookmarksOpen} transparent animationType="slide" onRequestClose={onCloseBookmarks}>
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
          ListEmptyComponent={<Text style={mStyles.emptyListText}>No bookmarks saved yet</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={mStyles.listRowCard}
              onPress={() => {
                onCloseBookmarks();
                if (activeTab) onNavigateTab(activeTab.id, item.url);
              }}
            >
              <Bookmark size={16} color="#a78bfa" />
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
          ListEmptyComponent={<Text style={mStyles.emptyListText}>No browsing history</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={mStyles.listRowCard}
              onPress={() => {
                onCloseHistory();
                if (activeTab) onNavigateTab(activeTab.id, item.url);
              }}
            >
              <History size={16} color="#38bdf8" />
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
