import React, { useRef, useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Clock,
  Flame,
  Heart,
  Play,
  Search,
  Shuffle,
  Trophy,
  Users,
  X,
} from 'lucide-react-native';
import { RgSortOrder } from '../../services/redgifs';
import { formatCompactCount, RgNicheItem } from '../../utils/redgifsParser';
import { RG_ACCENT, rgScreenStyles as styles } from './rgScreenStyles';

export type RgMode = RgSortOrder | 'following' | 'saved';

interface RgHeaderAndFiltersProps {
  mode: RgMode;
  transFocus: boolean;
  searchInput: string;
  suggestions: { tags: string[]; niches: RgNicheItem[] };
  showSuggestions: boolean;
  favoritesCount: number;
  followedCount: number;
  hasItems: boolean;
  onToggleTransFocus: () => void;
  onStartLounge: () => void;
  onStartSwipeFeed: () => void;
  onChangeSearch: (txt: string) => void;
  onFocusSearch: () => void;
  onSubmitSearch: () => void;
  onClearSearch: () => void;
  onSelectMode: (mode: RgMode) => void;
  onSelectTagFilter: (tag: string, toggleOffIfActive?: boolean) => void;
  onSelectNicheFilter: (niche: RgNicheItem) => void;
}

export const RgHeaderAndFilters: React.FC<RgHeaderAndFiltersProps> = ({
  mode,
  transFocus,
  searchInput,
  suggestions,
  showSuggestions,
  favoritesCount,
  followedCount,
  hasItems,
  onToggleTransFocus,
  onStartLounge,
  onStartSwipeFeed,
  onChangeSearch,
  onFocusSearch,
  onSubmitSearch,
  onClearSearch,
  onSelectMode,
  onSelectTagFilter,
  onSelectNicheFilter,
}) => {
  const [searchExpanded, setSearchExpanded] = useState(false);
  const searchInputRef = useRef<TextInput | null>(null);
  const showSearchBar = searchExpanded || searchInput.length > 0;

  const modes = [
    { id: 'trending' as const, label: 'Trending', Icon: Flame, count: 0 },
    { id: 'top28' as const, label: 'Top', Icon: Trophy, count: 0 },
    { id: 'latest' as const, label: 'Latest', Icon: Clock, count: 0 },
    { id: 'following' as const, label: 'Following', Icon: Users, count: followedCount },
    { id: 'saved' as const, label: 'Saved', Icon: Heart, count: favoritesCount },
  ];

  const handleToggleSearch = () => {
    Haptics.selectionAsync().catch(() => {});
    if (showSearchBar && !searchInput) {
      setSearchExpanded(false);
    } else if (showSearchBar && searchInput) {
      onClearSearch();
      setSearchExpanded(false);
    } else {
      setSearchExpanded(true);
      setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  };

  return (
    <View style={styles.topChrome}>
      {/* Row 1: Editorial Brand Header + Compact Action Cluster */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoPill}>
            <Flame size={18} color={RG_ACCENT.primary} />
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text numberOfLines={1} style={styles.brandEyebrow}>
              {transFocus ? 'REELS · TRANS' : 'REELS · ALL'}
            </Text>
            <Text numberOfLines={1} style={styles.title}>
              RG
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onToggleTransFocus();
            }}
            style={[styles.focusToggleBtn, transFocus && styles.focusToggleBtnActive]}
            activeOpacity={0.82}
            accessibilityLabel={transFocus ? 'Trans Focus enabled' : 'All RG mode'}
          >
            <View style={[styles.focusDot, transFocus && styles.focusDotActive]} />
            <Text style={[styles.focusToggleText, transFocus && styles.focusToggleTextActive]}>
              {transFocus ? 'Trans' : 'All'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleToggleSearch}
            style={[styles.iconCircleBtn, showSearchBar && styles.iconCircleBtnActive]}
            activeOpacity={0.82}
            accessibilityLabel="Toggle search"
          >
            {showSearchBar ? (
              <X size={16} color={RG_ACCENT.soft} />
            ) : (
              <Search size={16} color="#cbd5e1" />
            )}
          </TouchableOpacity>

          {hasItems && (
            <>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onStartLounge();
                }}
                style={styles.loungeCircleBtn}
                activeOpacity={0.82}
                accessibilityLabel="Auto-Shuffle Lounge"
              >
                <Shuffle size={15} color="#38bdf8" />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onStartSwipeFeed();
                }}
                style={styles.swipeFeedBtn}
                activeOpacity={0.85}
                accessibilityLabel="Open full-screen swipe feed"
              >
                <Play size={12} color={RG_ACCENT.ctaText} fill={RG_ACCENT.ctaText} />
                <Text style={styles.swipeFeedText}>Swipe</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {/* Collapsible Pill Search Bar + Live Suggestions */}
      {showSearchBar && (
        <>
          <View style={styles.searchBox}>
            <Search size={15} color={RG_ACCENT.primary} />
            <TextInput
              ref={searchInputRef}
              value={searchInput}
              onChangeText={onChangeSearch}
              onFocus={onFocusSearch}
              onSubmitEditing={onSubmitSearch}
              returnKeyType="search"
              placeholder={
                transFocus
                  ? 'Search trans, trans on female, @creator...'
                  : 'Search tags, niches, @creator...'
              }
              placeholderTextColor="#64748b"
              style={styles.searchInput}
            />
            {searchInput.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  onClearSearch();
                  setSearchExpanded(false);
                }}
                hitSlop={8}
                accessibilityLabel="Clear search"
              >
                <X size={15} color="#94a3b8" />
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={onSubmitSearch} style={styles.searchGoBtn} activeOpacity={0.85}>
              <Text style={styles.searchGoText}>Go</Text>
            </TouchableOpacity>
          </View>

          {showSuggestions && (suggestions.tags.length > 0 || suggestions.niches.length > 0) && (
            <View style={styles.suggestionsCard}>
              {suggestions.tags.length > 0 && (
                <View style={styles.suggestionsGroup}>
                  <Text style={styles.suggestionsHeading}>Tags</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.suggestionTagsRow}
                  >
                    {suggestions.tags.map((tag) => (
                      <TouchableOpacity
                        key={tag}
                        onPress={() => onSelectTagFilter(tag)}
                        style={styles.suggestionTagPill}
                      >
                        <Text style={styles.suggestionTagText}>#{tag}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              )}
              {suggestions.niches.length > 0 && (
                <View style={styles.suggestionsGroup}>
                  <Text style={styles.suggestionsHeading}>Niches</Text>
                  {suggestions.niches.slice(0, 4).map((niche) => (
                    <TouchableOpacity
                      key={niche.id}
                      onPress={() => onSelectNicheFilter(niche)}
                      style={styles.suggestionNicheRow}
                    >
                      <Text numberOfLines={1} style={styles.suggestionNicheName}>
                        {niche.name}
                      </Text>
                      <Text style={styles.suggestionNicheCount}>
                        {formatCompactCount(niche.gifs)} clips
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>
          )}
        </>
      )}

      {/* Row 2: Sleek Recessed Mode Strip */}
      <View style={styles.modeTrackWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.modeScrollRow}
        >
          {modes.map(({ id, label, Icon, count }) => {
            const active = mode === id;
            return (
              <TouchableOpacity
                key={id}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onSelectMode(id);
                }}
                style={[styles.modeChip, active && styles.modeChipActive]}
                activeOpacity={0.82}
              >
                <Icon
                  size={12.5}
                  color={active ? RG_ACCENT.ctaText : '#94a3b8'}
                  fill={id === 'saved' && active ? RG_ACCENT.ctaText : 'none'}
                />
                <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                  {label}
                </Text>
                {count > 0 && (
                  <View style={[styles.modeCountBadge, active && styles.modeCountBadgeActive]}>
                    <Text style={[styles.modeCountText, active && styles.modeCountTextActive]}>
                      {count}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
};
