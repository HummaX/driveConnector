import React from 'react';
import { FlatList, RefreshControl, ScrollView, Text, View } from 'react-native';
import { VideoItem } from '../../types';
import { SeriesGroup, SmartShelf } from '../../utils/libraryGrouping';
import { CinemaHeroCard, SeriesCardItem, ShelfSpacer, VideoCardItem } from './CinemaCards';
import { cinemaStyles as styles } from './cinemaStyles';

interface CinemaShelvesViewProps {
  featuredSpotlight: VideoItem | null;
  smartShelves: SmartShelf[];
  serverBase: string;
  offlineVideoIds: Set<string>;
  refreshing: boolean;
  onRefresh: () => void;
  onPlayVideo: (v: VideoItem) => void;
  onOpenDetail: (v: VideoItem) => void;
  onQuickPreview: (v: VideoItem) => void;
  onOpenSeries: (sg: SeriesGroup) => void;
}

export const CinemaShelvesView: React.FC<CinemaShelvesViewProps> = ({
  featuredSpotlight,
  smartShelves,
  serverBase,
  offlineVideoIds,
  refreshing,
  onRefresh,
  onPlayVideo,
  onOpenDetail,
  onQuickPreview,
  onOpenSeries,
}) => (
  <ScrollView
    contentContainerStyle={styles.gridContent}
    refreshControl={
      <RefreshControl
        refreshing={refreshing}
        onRefresh={onRefresh}
        tintColor="#f5b44b"
        colors={['#f5b44b']}
        progressBackgroundColor="#141210"
      />
    }
  >
    {featuredSpotlight ? (
      <CinemaHeroCard
        video={featuredSpotlight}
        serverBase={serverBase}
        isOffline={offlineVideoIds.has(featuredSpotlight.video_id)}
        onPlay={onPlayVideo}
        onDetail={onOpenDetail}
      />
    ) : null}

    {smartShelves.map((shelf) => {
      const shelfCount = shelf.entries?.length ?? shelf.series?.length ?? shelf.videos?.length ?? 0;
      return (
        <View key={shelf.id} style={styles.shelfBlock}>
          <View style={styles.shelfTitleRow}>
            <View style={styles.shelfAccentBar} />
            <Text style={styles.shelfTitle}>{shelf.title}</Text>
            <View style={styles.shelfCountPill}>
              <Text style={styles.shelfCountText}>{shelfCount}</Text>
            </View>
          </View>
          {shelf.kind === 'mixed' && shelf.entries ? (
            <FlatList
              horizontal
              data={shelf.entries}
              keyExtractor={(e) => (e.kind === 'series' ? `${shelf.id}-s-${e.series.key}` : `${shelf.id}-v-${e.video.video_id}`)}
              showsHorizontalScrollIndicator={false}
              ItemSeparatorComponent={ShelfSpacer}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews
              getItemLayout={(_d, i) => ({ length: 136, offset: 136 * i, index: i })}
              renderItem={({ item: entry }) =>
                entry.kind === 'series' ? (
                  <SeriesCardItem sg={entry.series} serverBase={serverBase} onPress={onOpenSeries} />
                ) : (
                  <VideoCardItem
                    item={entry.video}
                    serverBase={serverBase}
                    isGrid={false}
                    isOffline={offlineVideoIds.has(entry.video.video_id)}
                    onPress={onOpenDetail}
                    onLongPress={onQuickPreview}
                  />
                )
              }
            />
          ) : shelf.kind === 'series' && shelf.series ? (
            <FlatList
              horizontal
              data={shelf.series}
              keyExtractor={(sg) => sg.key}
              showsHorizontalScrollIndicator={false}
              ItemSeparatorComponent={ShelfSpacer}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews
              getItemLayout={(_d, i) => ({ length: 136, offset: 136 * i, index: i })}
              renderItem={({ item: sg }) => <SeriesCardItem sg={sg} serverBase={serverBase} onPress={onOpenSeries} />}
            />
          ) : (
            <FlatList
              horizontal
              data={shelf.videos || []}
              keyExtractor={(item) => `${shelf.id}-${item.video_id}`}
              showsHorizontalScrollIndicator={false}
              ItemSeparatorComponent={ShelfSpacer}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews
              getItemLayout={(_d, i) => ({ length: 136, offset: 136 * i, index: i })}
              renderItem={({ item }) => (
                <VideoCardItem
                  item={item}
                  serverBase={serverBase}
                  isGrid={false}
                  isOffline={offlineVideoIds.has(item.video_id)}
                  onPress={onOpenDetail}
                  onLongPress={onQuickPreview}
                />
              )}
            />
          )}
        </View>
      );
    })}
  </ScrollView>
);
