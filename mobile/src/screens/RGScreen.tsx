import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { RefreshCw } from 'lucide-react-native';
import { PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import { formatDuration } from '../utils/format';
import { getRgMediaHeaders, RgGifItem } from '../utils/redgifsParser';
import { RgFeedModal } from '../components/RgFeedModal';
import { PosterSkeletonGrid } from '../components/ui/PosterSkeletonGrid';
import { rgPreloadCache } from '../services/rgPreloadCache';
import { computePreloadTargets } from '../utils/rgPreloadQueue';
import { RgGridCard } from '../components/rg/RgGridCard';
import { RgHeaderAndFilters } from '../components/rg/RgHeaderAndFilters';
import { useRgFeedState } from '../components/rg/useRgFeedState';
import { rgScreenStyles as styles } from '../components/rg/rgScreenStyles';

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
  const cardWidth = Math.max(120, Math.floor((winWidth - 28 - 12) / 2));
  const posterHeight = Math.round(cardWidth * (4 / 3));
  const gridRowStep = posterHeight + 41 + 12;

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
    if (panicNonce > 0 || !isActive) setFeedOpen(false);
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

  return (
    <View style={styles.root}>
      <RgHeaderAndFilters
        mode={st.mode}
        transFocus={st.transFocus}
        activePresetId={st.activePresetId}
        searchInput={st.searchInput}
        activeCreator={st.activeCreator}
        activeNiche={st.activeNiche}
        activeTags={st.activeTags}
        trendingTags={st.trendingTags}
        suggestions={st.suggestions}
        showSuggestions={st.showSuggestions}
        favoritesCount={st.favorites.length}
        followedHandles={st.followedHandles}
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
        onSelectPreset={st.handleSelectPreset}
        onSelectTagFilter={st.handleSelectTagFilter}
        onSelectNicheFilter={st.handleSelectNicheFilter}
        onSelectFollowedCreator={handleCardCreator}
        onUnfollowCreator={(handle) => {
          st.toggleFollowCreator(handle);
          onNotify(`Unfollowed @${handle}`);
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
      />

      {st.loading && st.displayedItems.length === 0 ? (
        <PosterSkeletonGrid columns={2} count={6} aspectRatio={9 / 14} />
      ) : st.errorMsg && st.displayedItems.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Couldn&apos;t load feed</Text>
          <Text style={styles.emptySub}>{st.errorMsg}</Text>
          <TouchableOpacity onPress={() => st.loadFeed(1)} style={styles.retryBtn}>
            <RefreshCw size={14} color="#09090b" />
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          ref={gridListRef}
          data={st.displayedItems}
          keyExtractor={(item) => item.id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          initialNumToRender={10}
          maxToRenderPerBatch={8}
          updateCellsBatchingPeriod={30}
          windowSize={7}
          removeClippedSubviews
          getItemLayout={(_data, rowIndex) => ({
            length: gridRowStep,
            offset: gridRowStep * rowIndex,
            index: rowIndex,
          })}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.45}
          refreshControl={
            <RefreshControl
              refreshing={st.refreshing}
              onRefresh={() => st.loadFeed(1, { refresh: true })}
              tintColor="#fb7185"
              colors={['#fb7185']}
              progressBackgroundColor="#0b1124"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>
                {st.mode === 'saved'
                  ? 'No saved GIFs yet'
                  : st.mode === 'following'
                  ? 'No followed creators yet'
                  : 'No matching GIFs found'}
              </Text>
              <Text style={styles.emptySub}>
                {st.mode === 'saved'
                  ? 'Tap the heart on any clip to save it here for quick replay.'
                  : st.mode === 'following'
                  ? 'Open any clip and tap Follow beside @creator to build your feed.'
                  : 'Try another tag or clear your current search filter.'}
              </Text>
            </View>
          }
          ListFooterComponent={
            st.loadingMore ? (
              <View style={{ paddingVertical: 16 }}>
                <ActivityIndicator size="small" color="#fb7185" />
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
              onOpen={handleOpenFeedIndex}
              onToggleFavorite={st.toggleFavorite}
              onSelectCreator={handleCardCreator}
            />
          )}
        />
      )}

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
