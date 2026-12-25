import React, { useCallback, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Compass, Film, RefreshCw } from 'lucide-react-native';
import { PlayerLaunchRequest, VideoItem } from '../types';
import { useCompletedDownloadVideoIds } from '../services/downloadManager';
import { useServerTransfers } from '../services/transferStream';
import { SeriesGroup } from '../utils/libraryGrouping';
import { ServerStatusModal } from '../components/ServerStatusModal';
import { PosterSkeletonGrid } from '../components/ui/PosterSkeletonGrid';
import { cinemaStyles as styles } from '../components/cinema/cinemaStyles';
import { VideoCardItem } from '../components/cinema/CinemaCards';
import { CinemaHeader } from '../components/cinema/CinemaHeader';
import { CinemaShelvesView } from '../components/cinema/CinemaShelvesView';
import { CinemaQuickPreviewModal } from '../components/cinema/CinemaQuickPreviewModal';
import { CinemaDetailModal } from '../components/cinema/CinemaDetailModal';
import { CinemaSeriesModal } from '../components/cinema/CinemaSeriesModal';
import { useCinemaLibrary } from '../components/cinema/useCinemaLibrary';

interface CinemaScreenProps {
  isActive?: boolean;
  hasAppUpdate?: boolean;
  canVault?: boolean;
  onOpenAccount: () => void;
  onOpenVault?: () => void;
  onOpenDiscover?: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

const CinemaScreenInner: React.FC<CinemaScreenProps> = ({
  isActive = true,
  hasAppUpdate = false,
  canVault = false,
  onOpenAccount,
  onOpenVault,
  onOpenDiscover,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const [selectedVideo, setSelectedVideo] = useState<VideoItem | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<SeriesGroup | null>(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [quickPreviewVideo, setQuickPreviewVideo] = useState<VideoItem | null>(null);
  const searchInputRef = useRef<TextInput | null>(null);

  const { transfers: modalTransfers, connectionState: modalSseState } = useServerTransfers(statusModalOpen);
  const activeModalTransferCount = useMemo(
    () =>
      modalTransfers.filter((t) => {
        const st = String(t.status || '').toUpperCase();
        return st !== 'LOCAL_READY' && st !== 'READY' && st !== 'FAILED' && st !== 'CANCELLED';
      }).length,
    [modalTransfers]
  );
  const offlineVideoIds = useCompletedDownloadVideoIds();

  const lib = useCinemaLibrary({ isActive, onLaunchPlayer, onNotify });
  const showShelvesMode = lib.filter === 'all' && lib.sortBy === 'newest' && !lib.search.trim() && lib.videos.length > 0;

  const openQuickPreview = useCallback((video: VideoItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setQuickPreviewVideo(video);
  }, []);

  const openDetail = useCallback((v: VideoItem) => setSelectedVideo(v), []);
  const openSeriesModal = useCallback((sg: SeriesGroup) => {
    setSelectedSeries(sg);
    setSelectedSeason(sg.seasons[0] || 1);
  }, []);

  return (
    <View style={styles.root}>
      <CinemaHeader
        hasAppUpdate={hasAppUpdate}
        canVault={canVault}
        vpnStatus={lib.vpnStatus}
        serverHealth={lib.serverHealth}
        storageBreakdown={lib.storageBreakdown}
        search={lib.search}
        setSearch={lib.setSearch}
        filter={lib.filter}
        setFilter={lib.setFilter}
        sortBy={lib.sortBy}
        setSortBy={lib.setSortBy}
        searchInputRef={searchInputRef}
        onOpenStatus={() => {
          setStatusModalOpen(true);
          lib.refreshServerTelemetry(false);
        }}
        onOpenVault={onOpenVault}
        onOpenAccount={onOpenAccount}
      />

      {lib.loadError && lib.videos.length === 0 ? (
        <View style={styles.offlineCard}>
          <Text style={styles.offlineTitle}>Couldn&apos;t load library</Text>
          <Text style={styles.offlineText}>
            Check your internet connection and tap Retry, or use Browser &amp; Downloads tabs.
          </Text>
          {lib.loadErrorMsg ? <Text style={styles.offlineDetail}>{lib.loadErrorMsg}</Text> : null}
          <View style={styles.offlineBtns}>
            <TouchableOpacity
              onPress={() => {
                lib.setRefreshing(true);
                lib.loadVideos();
              }}
              style={styles.primaryBtn}
            >
              <RefreshCw size={14} color="#09090b" />
              <Text style={styles.primaryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : lib.loading ? (
        <PosterSkeletonGrid columns={2} count={4} showHero />
      ) : showShelvesMode ? (
        <CinemaShelvesView
          featuredSpotlight={lib.featuredSpotlight}
          smartShelves={lib.smartShelves}
          serverBase={lib.serverBase}
          offlineVideoIds={offlineVideoIds}
          refreshing={lib.refreshing}
          onRefresh={() => {
            lib.setRefreshing(true);
            lib.loadVideos();
          }}
          onPlayVideo={(v) => lib.openVideoInPlayer(v)}
          onOpenDetail={openDetail}
          onQuickPreview={openQuickPreview}
          onOpenSeries={openSeriesModal}
        />
      ) : (
        <FlatList
          data={lib.videos}
          keyExtractor={(item) => item.video_id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews
          refreshControl={
            <RefreshControl
              refreshing={lib.refreshing}
              onRefresh={() => {
                lib.setRefreshing(true);
                lib.loadVideos();
              }}
              tintColor="#86efac"
              colors={['#86efac']}
              progressBackgroundColor="#121416"
            />
          }
          ListEmptyComponent={
            <View style={styles.offlineCard}>
              <Text style={styles.offlineTitle}>
                {lib.search.trim() || lib.filter !== 'all' ? 'No matching videos' : 'Your library is empty'}
              </Text>
              <Text style={styles.offlineText}>
                {lib.search.trim() || lib.filter !== 'all'
                  ? 'Try clearing your search or switching back to All.'
                  : 'Queue movies & series from Explore or upload files to build your library.'}
              </Text>
              {!lib.search.trim() && lib.filter === 'all' && onOpenDiscover ? (
                <View style={styles.offlineBtns}>
                  <TouchableOpacity onPress={onOpenDiscover} style={styles.primaryBtn}>
                    <Compass size={14} color="#09090b" />
                    <Text style={styles.primaryBtnText}>Explore Titles</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          }
          ListHeaderComponent={lib.search.trim().length >= 2 ? <Text style={styles.shelfTitle}>In Your Library</Text> : null}
          ListFooterComponent={
            lib.search.trim().length >= 2 && lib.discoverHits.length > 0 ? (
              <View style={{ marginTop: 12, gap: 8 }}>
                <Text style={styles.shelfTitle}>Available to Add</Text>
                {lib.discoverHits.map((c) => (
                  <View key={c.id} style={styles.discoverHitRow}>
                    {c.poster ? (
                      <Image source={{ uri: c.poster }} style={styles.candThumb} contentFit="cover" cachePolicy="memory-disk" />
                    ) : (
                      <View style={[styles.candThumb, styles.posterFallback]}>
                        <Film size={14} color="#52525b" />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={styles.cardTitle}>{c.name}</Text>
                      <Text numberOfLines={1} style={styles.cardMeta}>
                        {[c.type.toUpperCase(), c.release_info, c.imdb_rating ? `★ ${c.imdb_rating}` : ''].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <TouchableOpacity disabled={lib.queuingId === c.id} onPress={() => lib.handleQuickGetBest(c)} style={styles.getBestBtn}>
                      <Text style={styles.primaryBtnText}>{lib.queuingId === c.id ? '...' : 'Get Best'}</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            ) : null
          }
          renderItem={({ item }) => (
            <VideoCardItem
              item={item}
              serverBase={lib.serverBase}
              isGrid
              isOffline={offlineVideoIds.has(item.video_id)}
              onPress={openDetail}
              onLongPress={openQuickPreview}
            />
          )}
        />
      )}

      <CinemaQuickPreviewModal
        video={quickPreviewVideo}
        serverBase={lib.serverBase}
        isOffline={Boolean(quickPreviewVideo && offlineVideoIds.has(quickPreviewVideo.video_id))}
        onClose={() => setQuickPreviewVideo(null)}
        onPlay={(v) => lib.openVideoInPlayer(v)}
        onDetail={openDetail}
      />
      <CinemaDetailModal
        video={selectedVideo}
        allVideos={lib.videos}
        serverBase={lib.serverBase}
        offlineVideoIds={offlineVideoIds}
        onClose={() => setSelectedVideo(null)}
        onSelectVideo={setSelectedVideo}
        onPlay={(v) => lib.openVideoInPlayer(v)}
        onStartDownload={onStartDownload}
        onRefreshLibrary={lib.loadVideos}
        onNotify={onNotify}
      />
      <CinemaSeriesModal
        series={selectedSeries}
        selectedSeason={selectedSeason}
        serverBase={lib.serverBase}
        offlineVideoIds={offlineVideoIds}
        onSelectSeason={setSelectedSeason}
        onClose={() => setSelectedSeries(null)}
        onPlayEpisode={(ep, sec) => lib.openVideoInPlayer(ep, sec)}
      />
      <ServerStatusModal
        visible={statusModalOpen}
        onClose={() => setStatusModalOpen(false)}
        vpn={lib.vpnStatus}
        health={lib.serverHealth}
        breakdown={lib.storageBreakdown}
        activeTransferCount={activeModalTransferCount}
        sseState={modalSseState}
        refreshing={lib.statusRefreshing}
        onRefresh={() => lib.refreshServerTelemetry(true)}
      />
    </View>
  );
};

export const CinemaScreen = React.memo(CinemaScreenInner);
