import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Bookmark, Check, ChevronLeft, ChevronRight, EyeOff, Pencil, Plus, ShieldCheck, X } from 'lucide-react-native';
import { BrowserTab } from '../../types';
import { SpeedDialItem } from '../../utils/browserConfig';
import { formatBytes } from '../../utils/format';
import { BookmarkItem } from './browserTypes';
import { FaviconBadge } from './FaviconBadge';
import { ntpStyles as styles } from './browserNewTabStyles';

interface BrowserNewTabPageProps {
  tab: BrowserTab;
  lifetimeBlocked: number;
  estimatedDataSavedBytes: number;
  editingDials: boolean;
  setEditingDials: React.Dispatch<React.SetStateAction<boolean>>;
  hasCustomFolders: boolean;
  folderTabs: string[];
  selectedFolder: string;
  setSelectedFolder: (folder: string) => void;
  visibleSpeedDials: SpeedDialItem[];
  bookmarks: BookmarkItem[];
  onOpenShields: () => void;
  onNavigateTab: (tabId: string, url: string) => void;
  onRemoveSpeedDial: (id: string) => void;
  onMoveSpeedDial: (id: string, delta: -1 | 1) => void;
  onOpenAddDial: () => void;
}

export const BrowserNewTabPage: React.FC<BrowserNewTabPageProps> = ({
  tab,
  lifetimeBlocked,
  estimatedDataSavedBytes,
  editingDials,
  setEditingDials,
  hasCustomFolders,
  folderTabs,
  selectedFolder,
  setSelectedFolder,
  visibleSpeedDials,
  bookmarks,
  onOpenShields,
  onNavigateTab,
  onRemoveSpeedDial,
  onMoveSpeedDial,
  onOpenAddDial,
}) => (
  <ScrollView
    style={[styles.ntpCanvas, tab.isPrivate && styles.ntpCanvasPrivate]}
    contentContainerStyle={styles.ntpContent}
    showsVerticalScrollIndicator={false}
  >
    {/* Editorial Telemetry Bento Row */}
    <View style={styles.ntpBentoRow}>
      <TouchableOpacity
        onPress={onOpenShields}
        activeOpacity={0.82}
        style={[styles.ntpBentoCard, tab.isPrivate && styles.shieldSlimPillPrivate]}
      >
        <View style={styles.ntpBentoTop}>
          {tab.isPrivate ? <EyeOff size={15} color="#c084fc" /> : <ShieldCheck size={15} color="#38bdf8" />}
          <Text style={styles.ntpBentoEyebrow}>{tab.isPrivate ? 'PRIVATE' : 'AD SHIELD'}</Text>
        </View>
        <Text style={styles.ntpBentoValue}>{lifetimeBlocked.toLocaleString()}</Text>
        <Text style={styles.ntpBentoSub}>Ads &amp; trackers blocked</Text>
      </TouchableOpacity>

      <TouchableOpacity
        onPress={onOpenShields}
        activeOpacity={0.82}
        style={[styles.ntpBentoCard, tab.isPrivate && styles.shieldSlimPillPrivate]}
      >
        <View style={styles.ntpBentoTop}>
          <ChevronRight size={14} color="#34d399" />
          <Text style={styles.ntpBentoEyebrow}>SAVED</Text>
        </View>
        <Text style={[styles.ntpBentoValue, { color: '#6ee7b7' }]}>{formatBytes(estimatedDataSavedBytes)}</Text>
        <Text style={styles.ntpBentoSub}>Bandwidth saved</Text>
      </TouchableOpacity>
    </View>

    <View style={styles.ntpHeaderRow}>
      <Text style={styles.ntpSectionTitle}>Top Sites</Text>
      <TouchableOpacity
        onPress={() => setEditingDials((v) => !v)}
        style={[styles.ntpActionBtn, editingDials && styles.ntpActionBtnActive]}
      >
        {editingDials ? <Check size={12} color="#ffffff" /> : <Pencil size={12} color="#a1a1aa" />}
        <Text style={[styles.ntpActionText, editingDials && { color: '#ffffff' }]}>
          {editingDials ? 'Done' : 'Edit'}
        </Text>
      </TouchableOpacity>
    </View>

    {hasCustomFolders && (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.folderPillRow}>
        {folderTabs.map((fname) => {
          const active = selectedFolder === fname;
          return (
            <TouchableOpacity
              key={fname}
              onPress={() => setSelectedFolder(fname)}
              style={[styles.folderPill, active && styles.folderPillActive]}
            >
              <Text style={[styles.folderPillText, active && styles.folderPillTextActive]}>{fname}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    )}

    <View style={styles.dialGrid}>
      {visibleSpeedDials.map((dial) => (
        <View key={dial.id} style={styles.dialTileWrap}>
          <TouchableOpacity
            style={styles.dialTile}
            onPress={() => {
              if (!editingDials) onNavigateTab(tab.id, dial.url);
            }}
            onLongPress={() => setEditingDials(true)}
            activeOpacity={0.8}
          >
            <FaviconBadge url={dial.url} label={dial.short} color={dial.color} size={44} radius={15} />
            <Text style={styles.dialLabel} numberOfLines={1}>{dial.label}</Text>
          </TouchableOpacity>

          {editingDials && (
            <>
              <TouchableOpacity onPress={() => onRemoveSpeedDial(dial.id)} style={styles.dialRemoveBtn} hitSlop={6}>
                <X size={11} color="#ffffff" />
              </TouchableOpacity>
              <View style={styles.dialOrderBar}>
                <TouchableOpacity onPress={() => onMoveSpeedDial(dial.id, -1)} style={styles.dialOrderBtn} hitSlop={6}>
                  <ChevronLeft size={12} color="#e4e4e7" />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => onMoveSpeedDial(dial.id, 1)} style={styles.dialOrderBtn} hitSlop={6}>
                  <ChevronRight size={12} color="#e4e4e7" />
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      ))}

      <View style={styles.dialTileWrap}>
        <TouchableOpacity style={[styles.dialTile, styles.dialAddTile]} onPress={onOpenAddDial} activeOpacity={0.8}>
          <View style={[styles.dialAvatar, styles.dialAddAvatar]}>
            <Plus size={20} color="#38bdf8" />
          </View>
          <Text style={[styles.dialLabel, { color: '#bae6fd' }]} numberOfLines={1}>Add Site</Text>
        </TouchableOpacity>
      </View>
    </View>

    {bookmarks.length > 0 && (
      <>
        <Text style={styles.ntpSectionTitle}>Bookmarks</Text>
        <View style={styles.dialGrid}>
          {bookmarks.slice(0, 8).map((bm) => (
            <View key={bm.id} style={styles.dialTileWrap}>
              <TouchableOpacity style={styles.dialTile} onPress={() => onNavigateTab(tab.id, bm.url)} activeOpacity={0.8}>
                <FaviconBadge url={bm.url} label={bm.title} color="#27273a" size={44} radius={15} />
                <Text style={styles.dialLabel} numberOfLines={1}>{bm.title}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      </>
    )}
  </ScrollView>
);
