import React from 'react';
import { Modal, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bookmark,
  EyeOff,
  History,
  Lock,
  Monitor,
  Play,
  Plus,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  VolumeX,
} from 'lucide-react-native';
import { BrowserTab } from '../../types';
import { BrowserPrefs, isAppPlayerEnabledForUrl, toggleAppPlayerHostException } from '../../utils/browserConfig';
import { NEWTAB_URL, getHostLabel, isNewTabUrl } from './browserTypes';
import { modalStyles as styles } from './browserModalStyles';
import { mediaModalStyles as mStyles } from './browserMediaModalStyles';

interface ShieldsAndMenuModalsProps {
  activeTab: BrowserTab | undefined;
  lifetimeBlocked: number;
  isBookmarked: boolean;
  bookmarkCount: number;
  historyCount: number;
  browserPrefs: BrowserPrefs;
  customRuleCount: number;
  shieldsOpen: boolean;
  onCloseShields: () => void;
  onOpenCustomRules: () => void;
  menuOpen: boolean;
  onCloseMenu: () => void;
  onToggleAdblock: (val: boolean) => void;
  onUpdatePrefs: (patch: Partial<BrowserPrefs>) => void;
  onToggleDesktopMode: () => void;
  onOpenNewTab: (url?: string, isPrivate?: boolean) => void;
  onToggleBookmark: () => void;
  onOpenBookmarks: () => void;
  onOpenHistory: () => void;
  onOpenFind: () => void;
}

export const ShieldsAndMenuModals: React.FC<ShieldsAndMenuModalsProps> = ({
  activeTab,
  lifetimeBlocked,
  isBookmarked,
  bookmarkCount,
  historyCount,
  browserPrefs,
  customRuleCount,
  shieldsOpen,
  onCloseShields,
  onOpenCustomRules,
  menuOpen,
  onCloseMenu,
  onToggleAdblock,
  onUpdatePrefs,
  onToggleDesktopMode,
  onOpenNewTab,
  onToggleBookmark,
  onOpenBookmarks,
  onOpenHistory,
  onOpenFind,
}) => {
  const insets = useSafeAreaInsets();
  const safeBottom = Math.max(insets.bottom + 12, 18);
  return (
  <>
    <Modal visible={shieldsOpen} transparent animationType="fade" onRequestClose={onCloseShields}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCloseShields} />
        <View style={[styles.sheetCard, { maxHeight: '85%', paddingBottom: safeBottom }]}>
          <View style={styles.sheetHeader}>
            <View style={styles.shieldsTitleRow}>
              {activeTab?.adblockEnabled ? <ShieldCheck size={20} color="#34d399" /> : <ShieldOff size={20} color="#71717a" />}
              <Text style={styles.sheetTitle}>Ad Shield {activeTab?.adblockEnabled ? 'UP' : 'DOWN'}</Text>
            </View>
            <Switch
              value={Boolean(activeTab?.adblockEnabled)}
              onValueChange={onToggleAdblock}
              trackColor={{ false: '#1e293b', true: '#0284c7' }}
              thumbColor="#ffffff"
            />
          </View>
          <ScrollView
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ gap: 10 }}
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
            overScrollMode="always"
          >

          <View style={styles.shieldsMetricBox}>
            <Text style={styles.shieldsMetricNum}>{activeTab?.blockedCount || 0}</Text>
            <Text style={styles.shieldsMetricSub}>
              Trackers, ads &amp; popups blocked on this tab ({lifetimeBlocked} total)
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
            <Text style={styles.shieldToggleState}>{activeTab?.desktopMode ? 'ON' : 'OFF'}</Text>
          </TouchableOpacity>

          <View style={styles.shieldToggleRow}>
            <Play size={17} color="#c4b5fd" />
            <View style={{ flex: 1 }}>
              <Text style={styles.shieldToggleText}>Use App Player</Text>
              <Text style={styles.shieldToggleSub}>Play web videos in native player (auto-fallback if unsupported)</Text>
            </View>
            <Switch
              value={browserPrefs.useAppPlayer !== false}
              onValueChange={(v) => onUpdatePrefs({ useAppPlayer: v })}
              trackColor={{ false: '#1e293b', true: '#0284c7' }}
              thumbColor="#ffffff"
            />
          </View>

          {activeTab && !isNewTabUrl(activeTab.url) && browserPrefs.useAppPlayer !== false && (
            <View style={styles.shieldToggleRow}>
              <Play size={15} color="#fcd34d" />
              <View style={{ flex: 1 }}>
                <Text style={styles.shieldToggleText} numberOfLines={1}>
                  App Player on {getHostLabel(activeTab.url)}
                </Text>
                <Text style={styles.shieldToggleSub}>Remember player choice for this website</Text>
              </View>
              <Switch
                value={isAppPlayerEnabledForUrl(browserPrefs, activeTab.url)}
                onValueChange={(v) =>
                  onUpdatePrefs({
                    appPlayerExcludedHosts: toggleAppPlayerHostException(browserPrefs, activeTab.url, v),
                  })
                }
                trackColor={{ false: '#1e293b', true: '#0284c7' }}
                thumbColor="#ffffff"
              />
            </View>
          )}

          <View style={styles.shieldToggleRow}>
            <Lock size={17} color="#a78bfa" />
            <View style={{ flex: 1 }}>
              <Text style={styles.shieldToggleText}>Strict popup lock</Text>
              <Text style={styles.shieldToggleSub}>Block cross-domain hijack &amp; popunders</Text>
            </View>
            <Switch
              value={browserPrefs.strictPopupLock}
              onValueChange={(v) => onUpdatePrefs({ strictPopupLock: v })}
              trackColor={{ false: '#1e293b', true: '#0284c7' }}
              thumbColor="#ffffff"
            />
          </View>

          <View style={styles.shieldToggleRow}>
            <VolumeX size={17} color="#fcd34d" />
            <View style={{ flex: 1 }}>
              <Text style={styles.shieldToggleText}>Auto-mute on load</Text>
              <Text style={styles.shieldToggleSub}>Start videos muted when opening pages</Text>
            </View>
            <Switch
              value={browserPrefs.autoMute}
              onValueChange={(v) => onUpdatePrefs({ autoMute: v })}
              trackColor={{ false: '#1e293b', true: '#0284c7' }}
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
              trackColor={{ false: '#1e293b', true: '#0284c7' }}
              thumbColor="#ffffff"
            />
          </View>

          <TouchableOpacity
            style={styles.shieldToggleRow}
            onPress={() => {
              onCloseShields();
              onOpenCustomRules();
            }}
          >
            <ShieldAlert size={17} color="#f87171" />
            <View style={{ flex: 1 }}>
              <Text style={styles.shieldToggleText}>Custom Blocked Ads ({customRuleCount})</Text>
              <Text style={styles.shieldToggleSub}>Blocked popup sites · stored in MongoDB</Text>
            </View>
            <Text style={styles.shieldToggleState}>Manage</Text>
          </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>

    <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={onCloseMenu}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCloseMenu} />
        <View style={[mStyles.menuCard, { maxHeight: '82%', paddingBottom: safeBottom }]}>
          <ScrollView
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ gap: 10 }}
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
            overScrollMode="always"
          >
          <TouchableOpacity style={mStyles.menuRow} onPress={() => onOpenNewTab(NEWTAB_URL, false)}>
            <Plus size={18} color="#e4e4e7" />
            <Text style={mStyles.menuRowText}>New tab</Text>
          </TouchableOpacity>
          <TouchableOpacity style={mStyles.menuRow} onPress={() => onOpenNewTab(NEWTAB_URL, true)}>
            <EyeOff size={18} color="#c084fc" />
            <Text style={mStyles.menuRowText}>New private tab</Text>
          </TouchableOpacity>
          <TouchableOpacity style={mStyles.menuRow} onPress={() => { onCloseMenu(); onToggleBookmark(); }}>
            <Bookmark size={18} color={isBookmarked ? '#a78bfa' : '#e4e4e7'} />
            <Text style={mStyles.menuRowText}>{isBookmarked ? 'Remove bookmark' : 'Add bookmark'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={mStyles.menuRow} onPress={() => { onCloseMenu(); onOpenBookmarks(); }}>
            <Bookmark size={18} color="#fb923c" />
            <Text style={mStyles.menuRowText}>Bookmarks ({bookmarkCount})</Text>
          </TouchableOpacity>
          <TouchableOpacity style={mStyles.menuRow} onPress={() => { onCloseMenu(); onOpenHistory(); }}>
            <History size={18} color="#f5b44b" />
            <Text style={mStyles.menuRowText}>History ({historyCount})</Text>
          </TouchableOpacity>
          <TouchableOpacity style={mStyles.menuRow} onPress={() => { onCloseMenu(); onOpenFind(); }}>
            <Search size={18} color="#e4e4e7" />
            <Text style={mStyles.menuRowText}>Find in page</Text>
          </TouchableOpacity>
          <TouchableOpacity style={mStyles.menuRow} onPress={() => { onToggleDesktopMode(); onCloseMenu(); }}>
            <Monitor size={18} color={activeTab?.desktopMode ? '#34d399' : '#e4e4e7'} />
            <Text style={mStyles.menuRowText}>Desktop site {activeTab?.desktopMode ? '(On)' : ''}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={mStyles.menuRow}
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
            <Text style={mStyles.menuRowText}>Share link</Text>
          </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  </>
  );
};
