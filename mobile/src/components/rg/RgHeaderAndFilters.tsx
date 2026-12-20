import React from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Flame, Play, Search, Shuffle, X } from 'lucide-react-native';
import { RgSortOrder } from '../../services/redgifs';
import {
  formatCompactCount,
  RG_TRANS_PRESETS,
  RgNicheItem,
  RgPresetCategory,
  RgTagItem,
} from '../../utils/redgifsParser';
import { rgScreenStyles as styles } from './rgScreenStyles';

export type RgMode = RgSortOrder | 'following' | 'saved';

interface RgHeaderAndFiltersProps {
  mode: RgMode;
  transFocus: boolean;
  activePresetId: string | null;
  searchInput: string;
  activeCreator: string | null;
  activeNiche: { id: string; name: string } | null;
  activeTags: string[] | null;
  trendingTags: RgTagItem[];
  suggestions: { tags: string[]; niches: RgNicheItem[] };
  showSuggestions: boolean;
  favoritesCount: number;
  followedHandles: Array<{ handle: string; source: string }>;
  hasItems: boolean;
  onToggleTransFocus: () => void;
  onStartLounge: () => void;
  onStartSwipeFeed: () => void;
  onChangeSearch: (txt: string) => void;
  onFocusSearch: () => void;
  onSubmitSearch: () => void;
  onClearSearch: () => void;
  onSelectMode: (mode: RgMode) => void;
  onSelectPreset: (preset: RgPresetCategory) => void;
  onSelectTagFilter: (tag: string, toggleOffIfActive?: boolean) => void;
  onSelectNicheFilter: (niche: RgNicheItem) => void;
  onSelectFollowedCreator: (handle: string) => void;
  onUnfollowCreator: (handle: string) => void;
  onClearCreator: () => void;
  onClearNiche: () => void;
}

export const RgHeaderAndFilters: React.FC<RgHeaderAndFiltersProps> = ({
  mode,
  transFocus,
  activePresetId,
  searchInput,
  activeCreator,
  activeNiche,
  activeTags,
  trendingTags,
  suggestions,
  showSuggestions,
  favoritesCount,
  followedHandles,
  hasItems,
  onToggleTransFocus,
  onStartLounge,
  onStartSwipeFeed,
  onChangeSearch,
  onFocusSearch,
  onSubmitSearch,
  onClearSearch,
  onSelectMode,
  onSelectPreset,
  onSelectTagFilter,
  onSelectNicheFilter,
  onSelectFollowedCreator,
  onUnfollowCreator,
  onClearCreator,
  onClearNiche,
}) => {
  const modes = [
    { id: 'trending', label: 'Trending' },
    { id: 'top28', label: 'Top' },
    { id: 'latest', label: 'Latest' },
    {
      id: 'following',
      label: followedHandles.length > 0 ? `Following (${followedHandles.length})` : 'Following',
    },
    {
      id: 'saved',
      label: favoritesCount > 0 ? `Saved (${favoritesCount})` : 'Saved',
    },
  ] as const;

  return (
    <>
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoPill}>
            <Flame size={17} color="#fb7185" />
          </View>
          <Text style={styles.title}>RG</Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={onToggleTransFocus}
            style={[styles.focusToggleBtn, transFocus && styles.focusToggleBtnActive]}
          >
            <Text style={[styles.focusToggleText, transFocus && styles.focusToggleTextActive]}>
              {transFocus ? 'Trans Focus' : 'All RG'}
            </Text>
          </TouchableOpacity>
          {hasItems && (
            <>
              <TouchableOpacity
                onPress={onStartLounge}
                style={styles.focusToggleBtn}
                accessibilityLabel="Auto-Shuffle Lounge"
              >
                <Shuffle size={12} color="#c4b5fd" />
              </TouchableOpacity>
              <TouchableOpacity onPress={onStartSwipeFeed} style={styles.swipeFeedBtn}>
                <Play size={12} color="#09090b" fill="#09090b" />
                <Text style={styles.swipeFeedText}>Swipe Feed</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color="#71717a" />
          <TextInput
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
            placeholderTextColor="#71717a"
            style={styles.searchInput}
          />
          {searchInput.length > 0 && (
            <TouchableOpacity onPress={onClearSearch} hitSlop={6}>
              <X size={15} color="#a1a1aa" />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity onPress={onSubmitSearch} style={styles.goBtn}>
          <Text style={styles.goBtnText}>Go</Text>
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

      <View style={styles.chipSection}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {modes.map(({ id, label }) => {
            const active = mode === id;
            return (
              <TouchableOpacity
                key={id}
                onPress={() => onSelectMode(id)}
                style={[styles.modeChip, active && styles.modeChipActive]}
              >
                <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {mode === 'following' ? (
          followedHandles.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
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
          ) : null
        ) : (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {RG_TRANS_PRESETS.map((preset) => {
                const active = activePresetId === preset.id && !activeCreator && !activeNiche;
                return (
                  <TouchableOpacity
                    key={preset.id}
                    onPress={() => onSelectPreset(preset)}
                    style={[styles.presetPill, active && styles.presetPillActive]}
                  >
                    <Text style={[styles.presetPillText, active && styles.presetPillTextActive]}>
                      {preset.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {trendingTags.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {trendingTags.slice(0, 24).map((t) => {
                  const isSelected =
                    activeTags?.[activeTags.length - 1]?.toLowerCase() === t.name.toLowerCase();
                  return (
                    <TouchableOpacity
                      key={t.name}
                      onPress={() => onSelectTagFilter(t.name, true)}
                      style={[styles.tagPill, isSelected && styles.tagPillActive]}
                    >
                      <Text style={[styles.tagPillText, isSelected && styles.tagPillTextActive]}>
                        #{t.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </>
        )}

        {activeCreator && (
          <View style={styles.creatorFilterBanner}>
            <Text style={styles.creatorFilterText}>Creator: @{activeCreator}</Text>
            <TouchableOpacity onPress={onClearCreator} hitSlop={8}>
              <Text style={styles.creatorClearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        )}
        {!activeCreator && activeNiche && (
          <View style={styles.creatorFilterBanner}>
            <Text style={styles.creatorFilterText}>Niche: {activeNiche.name}</Text>
            <TouchableOpacity onPress={onClearNiche} hitSlop={8}>
              <Text style={styles.creatorClearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </>
  );
};
