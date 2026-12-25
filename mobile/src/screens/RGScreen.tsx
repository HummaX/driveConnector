import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Flame, Heart, RefreshCw, Users, WifiOff } from 'lucide-react-native';
import { PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import { formatDuration } from '../utils/format';
import { getRgMediaHeaders, RgGifItem } from '../utils/redgifsParser';
import { RgFeedModal } from '../components/RgFeedModal';
import { PosterSkeletonGrid } from '../components/ui/PosterSkeletonGrid';
import { rgPreloadCache } from '../services/rgPreloadCache';
import { computePreloadTargets } from '../utils/rgPreloadQueue';
import { RgBrowseStrip } from '../components/rg/RgBrowseStrip';
import { RgCategoriesSheet } from '../components/rg/RgCategoriesSheet';
import { RgGridCard } from '../components/rg/RgGridCard';
import { RgHeaderAndFilters } from '../components/rg/RgHeaderAndFilters';
import { useRgFeedState } from '../components/rg/useRgFeedState';
import { RG_ACCENT, rgScreenStyles as styles } from '../components/rg/rgScreenStyles';

interface RGScreenProps {
  isActive?: boolean;
  panicNonce?: number;
  onOpenBrowserUrl?: (url: string) => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

export const RGScreen: React.FC<RGScreenProps> = React.memo(({
  isActive = true,
  panicNonce = 0,
  onOpenBrowserUrl,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const { width: winWidth } = useWindowDimensions();
  const [columns, setColumns] = useState<2 | 3>(2);
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const horizontalPad = columns === 3 ? 24 : 28;
  const colGap = columns === 3 ? 8 : 12;
  const cardWidth = Math.max(96, Math.floor((winWidth - horizontalPad - colGap * (columns - 1)) / columns));
  const posterHeight = Math.round(cardWidth * (columns === 3 ? 1.45 : 1.42));

  const [feedOpen, setFeedOpen] = useState(false);
  const [loungeStart, setLoungeStart] = useState(false);
  const [feedStartIndex, setFeedStartIndex] = useState(0);
  const [feedStartItemId, setFeedStartItemId] = useState<string | null>(null);
  const gridListRef = useRef<FlatList<RgGifItem>>(null);

  const scrollGridToTop = useCallback(() => {
    gridListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  const st = useRgFeedState(scrollGridToTop);

  useEffect(() => {
    if (panicNonce > 0 || !isActive) {
      setFeedOpen(false);
      setCategoriesOpen(false);
    }
  }, [panicNonce, isActive]);

  const handleOpenFeedIndex = useCallback(
    (idx: number, itemId?: string) => {
      const targets = computePreloadTargets(st.displayedItems, idx, 'sd', 2);
      if (targets.length > 0) {
        rgPreloadCache.preloadWindow(targets, getRgMediaHeaders());
      }
      setLoungeStart(false);
      setFeedStartIndex(idx);
      setFeedStartItemId(itemId || null);
      setFeedOpen(true);
    },
    [st.displayedItems]
  );

  const { setActiveCreator, setActiveNiche, setMode, mode, loading, loadingMore, page, totalPages, loadFeed } = st;
  const handleCardCreator = useCallback(
    (creatorName: string) => {
      setActiveCreator(creatorName);
      setActiveNiche(null);
      if (mode === 'saved' || mode === 'following') setMode('trending');
      scrollGridToTop();
    },
    [setActiveCreator, setActiveNiche, setMode, mode, scrollGridToTop]
  );

  const handleLoadMore = useCallback(() => {
    if (mode === 'saved' || mode === 'following' || loading || loadingMore || page >= totalPages) return;
    loadFeed(page + 1, { append: true });
  }, [mode, loading, loadingMore, page, totalPages, loadFeed]);

  const handleSaveToCloud = useCallback(async (item: RgGifItem) => {
    const mediaUrl = item.hdUrl || item.sdUrl;
    const tagPart = item.tags.slice(0, 3).join(' ');
    const title = `RG @${item.userName}${tagPart ? ` · ${tagPart}` : ''} (${item.id}).mp4`;
    await api.ingestUrl(mediaUrl, title, getRgMediaHeaders(), { isHidden: true });
  }, []);

  const handleOpenFullPlayer = useCallback(
    (item: RgGifItem, quality: 'hd' | 'sd') => {
      setFeedOpen(false);
      const url = quality === 'hd' ? item.hdUrl || item.sdUrl : item.sdUrl || item.hdUrl;
      onLaunchPlayer({
        uri: url,
        title: `@${item.userName} · ${item.tags.slice(0, 2).join(', ') || item.id}`,
        subtitle: `${quality.toUpperCase()} · ${formatDuration(item.duration) || 'GIF'}`,
        posterUrl: item.posterUrl || item.thumbnailUrl || null,
        downloadUrl: url,
        headers: getRgMediaHeaders(),
        width: item.width || undefined,
        height: item.height || undefined,
        isPortrait: item.height > item.width,
      });
    },
    [onLaunchPlayer]
  );

  const isCreatorFollowed = useMemo(
    () => Boolean(st.activeCreator && st.followedMap[st.activeCreator.toLowerCase()]),
    [st.activeCreator, st.followedMap]
  );

  const listHeader = useMemo(
    () => (
      <RgBrowseStrip
        mode={st.mode}
        activePresetId={st.activePresetId}
        activeCreator={st.activeCreator}
        activeNiche={st.activeNiche}
        activeTags={st.activeTags}
        activeSearch={st.activeSearch}
        isCreatorFollowed={isCreatorFollowed}
        trendingTags={st.trendingTags}
        followedHandles={st.followedHandles}
        columns={columns}
        onToggleColumns={() => setColumns((c) => (c === 2 ? 3 : 2))}
        onOpenCategories={() => setCategoriesOpen(true)}
        onSelectPreset={st.handleSelectPreset}
        onSelectTagFilter={st.handleSelectTagFilter}
        onSelectFollowedCreator={handleCardCreator}
        onUnfollowCreator={(handle) => {
          st.toggleFollowCreator(handle);
          onNotify(`Unfollowed @${handle}`);
        }}
        onToggleFollowCreator={(handle) => {
          const already = Boolean(st.followedMap[handle.toLowerCase()]);
          st.toggleFollowCreator(handle);
          onNotify(already ? `Unfollowed @${handle}` : `Following @${handle}`);
        }}
        onClearCreator={() => {
          st.setActiveCreator(null);
          scrollGridToTop();
        }}
        onClearNiche={() => {
          st.setActiveNiche(null);
          st.setSearchInput('');
          st.setActivePresetId(st.transFocus ? 'all-trans' : 'all-rg');
          scrollGridToTop();
        }}
        onClearSearch={st.clearSearch}
      />
    ),
    [
      st.mode,
      st.activePresetId,
      st.activeCreator,
      st.activeNiche,
      st.activeTags,
      st.activeSearch,
      isCreatorFollowed,
      st.trendingTags,
      st.followedHandles,
      columns,
      st.handleSelectPreset,
      st.handleSelectTagFilter,
      handleCardCreator,
      st.toggleFollowCreator,
      st.followedMap,
      st.setActiveCreator,
      st.setActiveNiche,
      st.setSearchInput,
      st.setActivePresetId,
      st.transFocus,
      st.clearSearch,
      onNotify,
      scrollGridToTop,
    ]
  );

  return (
    <View style={styles.root}>
      <RgHeaderAndFilters
        mode={st.mode}
        transFocus={st.transFocus}
        searchInput={st.searchInput}
        suggestions={st.suggestions}
        showSuggestions={st.showSuggestions}
        favoritesCount={st.favorites.length}
        followedCount={st.followedHandles.length}
        hasItems={st.displayedItems.length > 0}
        onToggleTransFocus={st.handleToggleTransFocus}
        onStartLounge={() => {
          setLoungeStart(true);
          setFeedStartIndex(0);
          setFeedStartItemId(st.displayedItems[0]?.id || null);
          setFeedOpen(true);
        }}
        onStartSwipeFeed={() => {
          setLoungeStart(false);
          setFeedStartIndex(0);
          setFeedStartItemId(st.displayedItems[0]?.id || null);
          setFeedOpen(true);
        }}
        onChangeSearch={(txt) => {
          st.setSearchInput(txt);
          st.setShowSuggestions(txt.trim().length >= 2);
        }}
        onFocusSearch={() => {
          if (st.searchInput.trim().length >= 2) st.setShowSuggestions(true);
        }}
        onSubmitSearch={st.handleSubmitSearch}
        onClearSearch={st.clearSearch}
        onSelectMode={(m) => {
          st.setMode(m);
          scrollGridToTop();
        }}
        onSelectTagFilter={st.handleSelectTagFilter}
        onSelectNicheFilter={st.handleSelectNicheFilter}
      />

      {st.loading && st.displayedItems.length === 0 ? (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 14 }}>{listHeader}</View>
          <PosterSkeletonGrid columns={columns} count={columns === 3 ? 9 : 6} aspectRatio={9 / 13} />
        </View>
      ) : st.errorMsg && st.displayedItems.length === 0 ? (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 14 }}>{listHeader}</View>
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWrap}>
              <WifiOff size={22} color={RG_ACCENT.primary} />
            </View>
            <Text style={styles.emptyTitle}>Couldn&apos;t load feed</Text>
            <Text style={styles.emptySub}>{st.errorMsg}</Text>
            <TouchableOpacity onPress={() => st.loadFeed(1)} style={styles.retryBtn} activeOpacity={0.85}>
              <RefreshCw size={14} color={RG_ACCENT.ctaText} />
              <Text style={styles.retryText}>Retry Feed</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <FlatList
          ref={gridListRef}
          key={`rg-grid-${columns}`}
          data={st.displayedItems}
          keyExtractor={(item) => item.id}
          numColumns={columns}
          ListHeaderComponent={listHeader}
          columnWrapperStyle={columns === 3 ? styles.gridRowCompact : styles.gridRow}
          contentContainerStyle={columns === 3 ? styles.gridContentCompact : styles.gridContent}
          initialNumToRender={columns === 3 ? 15 : 10}
          maxToRenderPerBatch={columns === 3 ? 12 : 8}
          updateCellsBatchingPeriod={30}
          windowSize={7}
          removeClippedSubviews
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.45}
          refreshControl={
            <RefreshControl
              refreshing={st.refreshing}
              onRefresh={() => st.loadFeed(1, { refresh: true })}
              tintColor={RG_ACCENT.primary}
              colors={[RG_ACCENT.primary]}
              progressBackgroundColor="#141210"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconWrap}>
                {st.mode === 'saved' ? (
                  <Heart size={22} color={RG_ACCENT.primary} />
                ) : st.mode === 'following' ? (
                  <Users size={22} color={RG_ACCENT.primary} />
                ) : (
                  <Flame size={22} color={RG_ACCENT.primary} />
                )}
              </View>
              <Text style={styles.emptyTitle}>
                {st.mode === 'saved'
                  ? 'No saved clips yet'
                  : st.mode === 'following'
                  ? 'No followed creators yet'
                  : 'No matching clips found'}
              </Text>
              <Text style={styles.emptySub}>
                {st.mode === 'saved'
                  ? 'Tap the heart on any clip or double-tap in the swipe feed to keep it here.'
                  : st.mode === 'following'
                  ? 'Follow any @creator from the grid banner or swipe feed to curate your personal stream.'
                  : 'Try another category, switch focus mode, or clear your current search filter.'}
              </Text>
              {(st.mode === 'saved' || st.mode === 'following') ? (
                <TouchableOpacity
                  onPress={() => {
                    st.setMode('trending');
                    scrollGridToTop();
                  }}
                  style={styles.retryBtn}
                  activeOpacity={0.85}
                >
                  <Flame size={14} color={RG_ACCENT.ctaText} />
                  <Text style={styles.retryText}>Explore Trending</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity onPress={st.clearSearch} style={styles.retryBtn} activeOpacity={0.85}>
                  <RefreshCw size={14} color={RG_ACCENT.ctaText} />
                  <Text style={styles.retryText}>Reset Filters</Text>
                </TouchableOpacity>
              )}
            </View>
          }
          ListFooterComponent={
            st.loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={RG_ACCENT.primary} />
              </View>
            ) : null
          }
          renderItem={({ item, index }) => (
            <RgGridCard
              item={item}
              index={index}
              isFavorited={Boolean(st.favoriteIds[item.id])}
              cardWidth={cardWidth}
              posterHeight={posterHeight}
              compact={columns === 3}
              onOpen={handleOpenFeedIndex}
              onToggleFavorite={st.toggleFavorite}
              onSelectCreator={handleCardCreator}
            />
          )}
        />
      )}

      <RgCategoriesSheet
        visible={categoriesOpen}
        transFocus={st.transFocus}
        activePresetId={st.activePresetId}
        activeTags={st.activeTags}
        trendingTags={st.trendingTags}
        followedHandles={st.followedHandles}
        onClose={() => setCategoriesOpen(false)}
        onToggleTransFocus={st.handleToggleTransFocus}
        onSelectPreset={st.handleSelectPreset}
        onSelectTagFilter={st.handleSelectTagFilter}
        onSelectCreator={handleCardCreator}
        onResetFilters={st.clearSearch}
      />

      <RgFeedModal
        visible={feedOpen}
        items={st.displayedItems}
        initialIndex={feedStartIndex}
        initialItemId={feedStartItemId}
        favoriteIds={st.favoriteIds}
        followedCreators={st.followedMap}
        initialLoungeMode={loungeStart}
        onClose={() => {
          setFeedOpen(false);
          setLoungeStart(false);
          setFeedStartItemId(null);
        }}
        onToggleFavorite={st.toggleFavorite}
        onSaveLinkToDb={st.saveRgLinkToDb}
        onToggleFollowCreator={st.toggleFollowCreator}
        onFindFullScene={(url, label) => {
          onNotify(`Searching ${label}`);
          onOpenBrowserUrl?.(url);
        }}
        onSelectCreator={(creatorName) => {
          st.setActiveCreator(creatorName);
          st.setActiveNiche(null);
          if (st.mode === 'saved' || st.mode === 'following') st.setMode('trending');
          scrollGridToTop();
        }}
        onSelectTag={(tag) => st.handleSelectTagFilter(tag)}
        onStartDownload={onStartDownload}
        onSaveToCloud={async (item) => {
          await handleSaveToCloud(item);
          onNotify('Saved to Private Vault behind VPN');
        }}
        onOpenFullPlayer={handleOpenFullPlayer}
        onEndReached={handleLoadMore}
      />
    </View>
  );
});
