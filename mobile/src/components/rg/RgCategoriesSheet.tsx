import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Flame, RotateCcw, X } from 'lucide-react-native';
import {
  RG_TRANS_PRESETS,
  RgPresetCategory,
  RgTagItem,
} from '../../utils/redgifsParser';
import { RG_ACCENT, rgScreenStyles as styles } from './rgScreenStyles';

interface RgCategoriesSheetProps {
  visible: boolean;
  transFocus: boolean;
  activePresetId: string | null;
  activeTags: string[] | null;
  trendingTags: RgTagItem[];
  followedHandles: Array<{ handle: string; source: string }>;
  onClose: () => void;
  onToggleTransFocus: () => void;
  onSelectPreset: (preset: RgPresetCategory) => void;
  onSelectTagFilter: (tag: string, toggleOffIfActive?: boolean) => void;
  onSelectCreator: (handle: string) => void;
  onResetFilters: () => void;
}

export const RgCategoriesSheet: React.FC<RgCategoriesSheetProps> = ({
  visible,
  transFocus,
  activePresetId,
  activeTags,
  trendingTags,
  followedHandles,
  onClose,
  onToggleTransFocus,
  onSelectPreset,
  onSelectTagFilter,
  onSelectCreator,
  onResetFilters,
}) => {
  const insets = useSafeAreaInsets();
  const activeTag = activeTags && activeTags.length > 0 ? activeTags[activeTags.length - 1] : null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent={false}
      onRequestClose={onClose}
    >
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheetCard, { paddingBottom: Math.max(insets.bottom + 14, 24) }]}>
          <View style={styles.sheetHandle} />

          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.sheetEyebrow}>DISCOVERY DRAWER</Text>
              <Text style={styles.sheetTitle}>Categories &amp; Tags</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onResetFilters();
                  onClose();
                }}
                style={styles.sheetCloseBtn}
                accessibilityLabel="Reset filters"
              >
                <RotateCcw size={15} color="#cbd5e1" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={onClose}
                style={styles.sheetCloseBtn}
                accessibilityLabel="Close categories"
              >
                <X size={17} color="#cbd5e1" />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: 18, paddingBottom: 12 }}
          >
            {/* Trans Focus Mode Card */}
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                onToggleTransFocus();
              }}
              activeOpacity={0.85}
              style={styles.sheetFocusCard}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetFocusTitle}>
                  {transFocus ? 'Trans Focus Active' : 'All RG Catalog Active'}
                </Text>
                <Text style={styles.sheetFocusSub}>
                  {transFocus
                    ? 'Searches and tags automatically prioritize Trans feeds.'
                    : 'Browsing global RedGIFs catalog without scope bias.'}
                </Text>
              </View>
              <View style={[styles.focusToggleBtn, transFocus && styles.focusToggleBtnActive]}>
                <Flame size={12} color={transFocus ? RG_ACCENT.primary : '#94a3b8'} />
                <Text style={[styles.focusToggleText, transFocus && styles.focusToggleTextActive]}>
                  {transFocus ? 'Trans' : 'All RG'}
                </Text>
              </View>
            </TouchableOpacity>

            {/* Curated Category Presets */}
            <View>
              <Text style={styles.sheetSectionTitle}>
                Curated Categories ({RG_TRANS_PRESETS.length})
              </Text>
              <View style={styles.sheetWrapGrid}>
                {RG_TRANS_PRESETS.map((preset) => {
                  const active = activePresetId === preset.id && !activeTag;
                  return (
                    <TouchableOpacity
                      key={preset.id}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        onSelectPreset(preset);
                        onClose();
                      }}
                      style={[styles.sheetChip, active && styles.sheetChipActive]}
                      activeOpacity={0.82}
                    >
                      <Text style={[styles.sheetChipText, active && styles.sheetChipTextActive]}>
                        {preset.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Trending Tags */}
            {trendingTags.length > 0 && (
              <View>
                <Text style={styles.sheetSectionTitle}>Trending Tags</Text>
                <View style={styles.sheetWrapGrid}>
                  {trendingTags.slice(0, 28).map((t) => {
                    const isSelected = activeTag?.toLowerCase() === t.name.toLowerCase();
                    return (
                      <TouchableOpacity
                        key={t.name}
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          onSelectTagFilter(t.name, true);
                          onClose();
                        }}
                        style={[styles.sheetChip, isSelected && styles.sheetChipActive]}
                        activeOpacity={0.82}
                      >
                        <Text
                          style={[styles.sheetChipText, isSelected && styles.sheetChipTextActive]}
                        >
                          #{t.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Followed Creators Quick Jump */}
            {followedHandles.length > 0 && (
              <View>
                <Text style={styles.sheetSectionTitle}>
                  Followed Creators ({followedHandles.length})
                </Text>
                <View style={styles.sheetWrapGrid}>
                  {followedHandles.map((c) => (
                    <TouchableOpacity
                      key={c.handle}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        onSelectCreator(c.handle);
                        onClose();
                      }}
                      style={styles.sheetChip}
                      activeOpacity={0.82}
                    >
                      <Text style={styles.sheetChipText}>@{c.handle}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};
