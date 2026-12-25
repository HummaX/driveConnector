import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Grid3x3,
  LayoutGrid,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  UserPlus,
} from 'lucide-react-native';
import {
  RG_TRANS_PRESETS,
  RgPresetCategory,
  RgTagItem,
} from '../../utils/redgifsParser';
import { RgMode } from './RgHeaderAndFilters';
import { RG_ACCENT, rgScreenStyles as styles } from './rgScreenStyles';

interface RgBrowseStripProps {
  mode: RgMode;
  activePresetId: string | null;
  activeCreator: string | null;
  activeNiche: { id: string; name: string } | null;
  activeTags: string[] | null;
  activeSearch: string;
  isCreatorFollowed: boolean;
  trendingTags: RgTagItem[];
  followedHandles: Array<{ handle: string; source: string }>;
  columns: 2 | 3;
  onToggleColumns: () => void;
  onOpenCategories: () => void;
  onSelectPreset: (preset: RgPresetCategory) => void;
  onSelectTagFilter: (tag: string, toggleOffIfActive?: boolean) => void;
  onSelectFollowedCreator: (handle: string) => void;
  onUnfollowCreator: (handle: string) => void;
  onToggleFollowCreator: (handle: string) => void;
  onClearCreator: () => void;
  onClearNiche: () => void;
  onClearSearch: () => void;
}

export const RgBrowseStrip: React.FC<RgBrowseStripProps> = React.memo(({
  mode,
  activePresetId,
  activeCreator,
  activeNiche,
  activeTags,
  activeSearch,
  isCreatorFollowed,
  trendingTags,
  followedHandles,
  columns,
  onToggleColumns,
  onOpenCategories,
  onSelectPreset,
  onSelectTagFilter,
  onSelectFollowedCreator,
  onUnfollowCreator,
  onToggleFollowCreator,
  onClearCreator,
  onClearNiche,
  onClearSearch,
}) => {
  const activeTagLabel = activeTags && activeTags.length > 0 ? activeTags[activeTags.length - 1] : null;
  const activePresetLabel =
    RG_TRANS_PRESETS.find((p) => p.id === activePresetId)?.label || null;
  const hasCustomFilter = Boolean(activeCreator || activeNiche || activeTagLabel || activeSearch);

  return (
    <View style={styles.listHeaderWrap}>
      {/* Active Creator Spotlight Banner */}
      {activeCreator && (
        <View style={styles.filterSpotlightBanner}>
          <View style={styles.filterSpotlightLeft}>
            <View style={styles.creatorAvatarBadge}>
              <Text style={styles.creatorAvatarText}>
                {activeCreator.charAt(0).toUpperCase()}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.filterSpotlightEyebrow}>CREATOR FEED</Text>
              <Text numberOfLines={1} style={styles.filterSpotlightTitle}>
                @{activeCreator}
              </Text>
            </View>
          </View>
          <View style={styles.filterSpotlightActions}>
            {activeCreator !== 'vault' && activeCreator !== 'reddit' && (
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onToggleFollowCreator(activeCreator);
                }}
                style={[styles.bannerFollowBtn, isCreatorFollowed && styles.bannerFollowBtnActive]}
                activeOpacity={0.82}
              >
                {isCreatorFollowed ? (
                  <UserCheck size={12} color="#a7f3d0" />
                ) : (
                  <UserPlus size={12} color="#f8fafc" />
                )}
                <Text
                  style={[
                    styles.bannerFollowText,
                    isCreatorFollowed && styles.bannerFollowTextActive,
                  ]}
                >
                  {isCreatorFollowed ? 'Following' : 'Follow'}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={onClearCreator} style={styles.bannerClearBtn} hitSlop={6}>
              <Text style={styles.bannerClearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Active Niche / Tag / Search Filter Banner */}
      {!activeCreator && (activeNiche || activeTagLabel || activeSearch) && (
        <View style={styles.filterSpotlightBanner}>
          <View style={styles.filterSpotlightLeft}>
            <View style={styles.creatorAvatarBadge}>
              <Sparkles size={14} color={RG_ACCENT.soft} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.filterSpotlightEyebrow}>
                {activeNiche ? 'NICHE FILTER' : activeTagLabel ? 'TAG FILTER' : 'SEARCH RESULTS'}
              </Text>
              <Text numberOfLines={1} style={styles.filterSpotlightTitle}>
                {activeNiche
                  ? activeNiche.name
                  : activeTagLabel
                  ? `#${activeTagLabel}`
                  : activeSearch}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={activeNiche ? onClearNiche : onClearSearch}
            style={styles.bannerClearBtn}
            hitSlop={6}
          >
            <Text style={styles.bannerClearText}>Clear</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Utility + Presets / Followed Creators Row */}
      <View style={styles.utilityRow}>
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            onToggleColumns();
          }}
          style={[styles.densityToggleBtn, columns === 3 && styles.densityToggleBtnActive]}
          activeOpacity={0.82}
          accessibilityLabel={columns === 2 ? 'Switch to 3-column compact grid' : 'Switch to 2-column grid'}
        >
          {columns === 3 ? (
            <Grid3x3 size={15} color="#f5b44b" />
          ) : (
            <LayoutGrid size={15} color="#cbd5e1" />
          )}
        </TouchableOpacity>

        {mode === 'following' ? (
          followedHandles.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRowInline}
              style={{ flex: 1 }}
            >
              {followedHandles.map((c) => (
                <TouchableOpacity
                  key={c.handle}
                  onPress={() => onSelectFollowedCreator(c.handle)}
                  onLongPress={() => onUnfollowCreator(c.handle)}
                  style={styles.presetPill}
                >
                  <Text style={styles.presetPillText}>@{c.handle}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : (
            <View style={{ flex: 1 }} />
          )
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRowInline}
            style={{ flex: 1 }}
          >
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                onOpenCategories();
              }}
              style={styles.categoriesTrigger}
              activeOpacity={0.82}
            >
              <SlidersHorizontal size={13} color={RG_ACCENT.primary} />
              <Text style={styles.categoriesTriggerText}>
                {hasCustomFilter
                  ? 'Categories'
                  : activePresetLabel && activePresetId !== 'all-trans' && activePresetId !== 'all-rg'
                  ? activePresetLabel
                  : 'Categories'}
              </Text>
            </TouchableOpacity>

            {RG_TRANS_PRESETS.map((preset) => {
              const active = activePresetId === preset.id && !activeCreator && !activeNiche && !activeTagLabel;
              return (
                <TouchableOpacity
                  key={preset.id}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    onSelectPreset(preset);
                  }}
                  style={[styles.presetPill, active && styles.presetPillActive]}
                  activeOpacity={0.82}
                >
                  <Text style={[styles.presetPillText, active && styles.presetPillTextActive]}>
                    {preset.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      </View>

      {/* Lightweight Trending Tags Row */}
      {mode !== 'following' && trendingTags.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tagRow}
        >
          {trendingTags.slice(0, 20).map((t) => {
            const isSelected = activeTagLabel?.toLowerCase() === t.name.toLowerCase();
            return (
              <TouchableOpacity
                key={t.name}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onSelectTagFilter(t.name, true);
                }}
                style={[styles.tagPill, isSelected && styles.tagPillActive]}
                activeOpacity={0.82}
              >
                <Text style={[styles.tagPillText, isSelected && styles.tagPillTextActive]}>
                  #{t.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
});
