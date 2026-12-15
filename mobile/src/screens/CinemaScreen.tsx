import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Check,
  CircleUserRound,
  Cloud,
  Download,
  ExternalLink,
  Film,
  HardDrive,
  Heart,
  Info,
  LayoutGrid,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react-native';
import { CatalogItem, PlayerLaunchRequest, VideoItem, HealthInfo, StorageBreakdownInfo, VpnStatusInfo } from '../types';
import { api } from '../services/api';
import { useServerTransfers } from '../services/transferStream';
import { getServerUrl } from '../services/serverConfig';
import {
  formatBytes,
  formatDisplayTitle,
  hasCatalogTrailer,
  resolveAbsoluteUrl,
} from '../utils/format';
import {
  SeriesGroup,
  buildSmartShelves,
  findNextEpisode,
  findSimilarVideos,
  isPlayableVideo,
} from '../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from '../components/PlatformBadge';
import { BrandLogo } from '../components/BrandLogo';
import { ServerStatusModal } from '../components/ServerStatusModal';
import { SkeletonLoader } from '../components/SkeletonLoader';

interface CinemaScreenProps {
  isActive?: boolean;
  hasAppUpdate?: boolean;
  onOpenAccount: () => void;
  onOpenDiscover?: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

type FilterType = 'all' | 'REMOTE_ONLY' | 'LOCAL_READY' | 'favorites';

const ShelfSpacer = React.memo(() => <View style={{ width: 12 }} />);

const SeriesCardItem = React.memo(
  ({
    sg,
    serverBase,
    onPress,
  }: {
    sg: SeriesGroup;
    serverBase: string;
    onPress: (sg: SeriesGroup) => void;
  }) => {
    const posterUri = resolveAbsoluteUrl(serverBase, sg.posterUrl);
    return (
      <TouchableOpacity onPress={() => onPress(sg)} style={styles.shelfCard}>
        <View style={styles.posterBox}>
          {posterUri ? (
            <Image source={{ uri: posterUri }} style={styles.posterImg} resizeMode="cover" />
          ) : (
            <View style={styles.posterFallback}>
              <Film size={24} color="#52525b" />
            </View>
          )}
          <View style={[styles.typeBadge, styles.typeBadgeSeries]}>
            <Text style={styles.typeBadgeText}>Series · {sg.totalCount}</Text>
          </View>
        </View>
        <Text numberOfLines={1} style={styles.cardTitle}>
          {sg.name}
        </Text>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {sg.seasons.length} {sg.seasons.length === 1 ? 'Season' : 'Seasons'}
          {sg.watchedCount > 0 ? ` · ${sg.watchedCount}/${sg.totalCount}` : ''}
        </Text>
      </TouchableOpacity>
    );
  }
);

const VideoCardItem = React.memo(
  ({
    item,
    serverBase,
    isGrid,
    onPress,
    onLongPress,
  }: {
    item: VideoItem;
    serverBase: string;
    isGrid: boolean;
    onPress: (item: VideoItem) => void;
    onLongPress?: (item: VideoItem) => void;
  }) => {
    const posterUri = resolveAbsoluteUrl(serverBase, item.poster_url);
    const pos = Number(item.last_position_seconds || 0);
    const dur = Number(item.duration_seconds || 0);
    const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
    const isSeries = Boolean(item.media_type === 'series' || item.series_name);
    return (
      <TouchableOpacity
        onPress={() => onPress(item)}
        onLongPress={() => onLongPress?.(item)}
        delayLongPress={320}
        style={isGrid ? styles.card : styles.shelfCard}
      >
        <View style={styles.posterBox}>
          {posterUri ? (
            <Image source={{ uri: posterUri }} style={styles.posterImg} resizeMode="cover" />
          ) : (
            <View style={styles.posterFallback}>
              <Film size={isGrid ? 28 : 24} color="#52525b" />
            </View>
          )}
          {isSeries && (
            <View style={[styles.typeBadge, styles.typeBadgeSeries]}>
              <Text style={styles.typeBadgeText}>Series</Text>
            </View>
          )}
          {item.status === 'REMOTE_ONLY' && (
            <View style={styles.cloudBadge}>
              <Cloud size={11} color="#fafafa" />
            </View>
          )}
          {pct > 0 && (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
          )}
        </View>
        <Text numberOfLines={1} style={styles.cardTitle}>
          {formatDisplayTitle(item.title)}
        </Text>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {[
            item.release_year ? String(item.release_year) : '',
            item.imdb_rating ? `★ ${item.imdb_rating}` : '',
            item.resolution_tag || formatBytes(item.file_size_bytes),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </TouchableOpacity>
    );
  }
);

const CinemaScreenInner: React.FC<CinemaScreenProps> = ({
  isActive = true,
  hasAppUpdate = false,
  onOpenAccount,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadErrorMsg, setLoadErrorMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterType>('all');
  const [search, setSearch] = useState('');
  const [discoverHits, setDiscoverHits] = useState<CatalogItem[]>([]);
  const [queuingId, setQueuingId] = useState<string | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<VideoItem | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<SeriesGroup | null>(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [vpnStatus, setVpnStatus] = useState<VpnStatusInfo | null>(null);
  const [serverHealth, setServerHealth] = useState<HealthInfo | null>(null);
  const [storageBreakdown, setStorageBreakdown] = useState<StorageBreakdownInfo | null>(null);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusRefreshing, setStatusRefreshing] = useState(false);
  const [quickPreviewVideo, setQuickPreviewVideo] = useState<VideoItem | null>(null);
  const searchInputRef = useRef<TextInput | null>(null);
  const prewarmedRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const prevSearchRef = useRef(search);

  const { transfers: modalTransfers, connectionState: modalSseState } =
    useServerTransfers(statusModalOpen);

  const refreshServerTelemetry = useCallback(async (forceVpn = false) => {
    setStatusRefreshing(true);
    try {
      const [vpnRes, healthRes, breakdownRes] = await Promise.allSettled([
        api.getVpnStatus(forceVpn),
        api.getServerHealth(),
        api.getStorageBreakdown(),
      ]);
      if (vpnRes.status === 'fulfilled') setVpnStatus(vpnRes.value);
      if (healthRes.status === 'fulfilled') setServerHealth(healthRes.value);
      if (breakdownRes.status === 'fulfilled' && breakdownRes.value) {
        setStorageBreakdown(breakdownRes.value);
      }
    } finally {
      setStatusRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isActive) return;
    refreshServerTelemetry(false);
    const iv = setInterval(() => {
      refreshServerTelemetry(false);
    }, 45000);
    return () => clearInterval(iv);
  }, [refreshServerTelemetry, isActive]);

  const loadVideos = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const res = await api.listMedia({
        page: 1,
        limit: 100,
        status: filter === 'REMOTE_ONLY' || filter === 'LOCAL_READY' ? filter : undefined,
        search: search.trim() || undefined,
      });
      if (seq !== loadSeqRef.current) return;
      let items = res.items || [];
      if (filter === 'favorites') items = items.filter((v) => v.is_favorite);
      setVideos(items);
      setLoadError(false);
      setLoadErrorMsg(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(true);
      setLoadErrorMsg(err instanceof Error && err.message ? err.message : null);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [filter, search]);

  useEffect(() => {
    const searchChanged = prevSearchRef.current !== search;
    prevSearchRef.current = search;
    if (searchChanged && search.trim().length > 0) {
      const timer = setTimeout(() => {
        loadVideos();
      }, 260);
      return () => clearTimeout(timer);
    }
    loadVideos();
  }, [loadVideos, search]);

  // Unified Search: query Discover catalog alongside library search
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setDiscoverHits([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      Promise.all([
        api.getCatalog({ type: 'movie', search: q, limit: 6 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.getCatalog({ type: 'series', search: q, limit: 4 }).catch(() => ({ items: [] as CatalogItem[] })),
      ]).then(([mRes, sRes]) => {
        if (active) setDiscoverHits([...(mRes.items || []), ...(sRes.items || [])]);
      });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search]);

  // Sub-second startup pre-warming on top Continue Watching video
  useEffect(() => {
    const topCw = videos.find((v) => {
      const pos = Number(v.last_position_seconds || 0);
      const dur = Number(v.duration_seconds || 0);
      return pos > 10 && !v.watched && (dur === 0 || pos / dur < 0.9);
    });
    if (!topCw || topCw.status !== 'LOCAL_READY' || prewarmedRef.current === topCw.video_id) return;
    prewarmedRef.current = topCw.video_id;
    api.prewarmVideo(topCw.video_id).catch(() => {});
  }, [videos]);

  const smartShelves = useMemo(() => buildSmartShelves(videos), [videos]);
  const showShelvesMode = filter === 'all' && !search.trim() && videos.length > 0;
  const serverBase = getServerUrl();

  const featuredSpotlight = useMemo(() => {
    if (videos.length === 0) return null;
    return (
      videos.find((v) => Boolean(v.poster_url) && isPlayableVideo(v)) ||
      videos.find((v) => Boolean(v.poster_url)) ||
      videos.find((v) => isPlayableVideo(v)) ||
      videos[0]
    );
  }, [videos]);

  const openQuickPreview = useCallback((video: VideoItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setQuickPreviewVideo(video);
  }, []);

  const openVideoInPlayer = useCallback(
    (v: VideoItem, resumeSec?: number) => {
      const uri = api.getStreamUrl(v.video_id);
      const dlUrl = api.getDeviceDownloadUrl(v.video_id);
      const nextEp = findNextEpisode(v, videos);
      const isCloudStream =
        v.status === 'REMOTE_ONLY' || (v.source === 'GDRIVE' && v.status !== 'LOCAL_READY');
      onLaunchPlayer({
        uri,
        title: formatDisplayTitle(v.title),
        subtitle: `${v.resolution_tag || 'HD'} · ${formatBytes(v.file_size_bytes)}`,
        videoId: v.video_id,
        resumeSeconds: resumeSec ?? Number(v.last_position_seconds || 0),
        posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
        isCloudStream,
        fileSizeBytes: Number(v.file_size_bytes || 0),
        downloadUrl: dlUrl,
        audioTracks: v.audio_tracks || [],
        subtitleTracks: v.subtitle_tracks || [],
        nextEpisode: nextEp,
        onPlayNext: (nxt) => openVideoInPlayer(nxt, 0),
      });
    },
    [videos, serverBase, onLaunchPlayer]
  );

  const openDetail = useCallback((v: VideoItem) => {
    setSelectedVideo(v);
  }, []);

  const openSeriesModal = useCallback((sg: SeriesGroup) => {
    setSelectedSeries(sg);
    setSelectedSeason(sg.seasons[0] || 1);
  }, []);

  const handleQuickGetBest = async (c: CatalogItem) => {
    setQueuingId(c.id);
    try {
      let streamTargetId = c.id;
      let seasonNum: number | undefined;
      let episodeNum: number | undefined;
      if (c.type === 'series') {
        const meta = await api.getCatalogMeta('series', c.id).catch(() => ({ videos: [] }));
        const firstEp = (meta.videos || []).find((ep) => Number(ep.season || 0) > 0);
        if (firstEp) {
          streamTargetId = firstEp.id;
          seasonNum = Number(firstEp.season) || 1;
          episodeNum = Number(firstEp.episode) || 1;
        } else {
          streamTargetId = `${c.id}:1:1`;
          seasonNum = 1;
          episodeNum = 1;
        }
      }
      const res = await api.getCatalogStreams({ type: c.type, id: streamTargetId });
      const healthy = (res.streams || [])
        .filter((s) => Number(s.seeds ?? 0) > 0 && s.infohash)
        .sort((a, b) => Number(b.seeds ?? 0) - Number(a.seeds ?? 0));
      const best = healthy[0];
      if (!best || !best.infohash) {
        onNotify('No healthy stream found for this title');
        return;
      }
      const epTag =
        c.type === 'series' && seasonNum && episodeNum
          ? ` S${String(seasonNum).padStart(2, '0')}E${String(episodeNum).padStart(2, '0')}`
          : '';
      const title = `${c.name}${epTag} (${best.quality || 'HD'})`;
      await api.downloadCatalogStream({
        infohash: best.infohash,
        file_idx: Number(best.file_idx || 0),
        title,
        filename: best.behavior_hints?.filename || best.release_title || '',
        poster_url: c.poster || undefined,
        imdb_id: c.id,
        media_type: c.type,
        series_name: c.type === 'series' ? c.name : undefined,
        season_number: seasonNum,
        episode_number: episodeNum,
        network: c.network || undefined,
        sources: Array.isArray(best.sources) ? best.sources : [],
      });
      onNotify(`Queued "${title}"`);
    } catch {
      onNotify('Could not queue title');
    } finally {
      setQueuingId(null);
    }
  };

  return (
    <View style={styles.root}>
      {/* Clean Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBox}>
            <BrandLogo size={20} />
          </View>
          <Text style={styles.brandTitle}>Cloud Cinema</Text>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity
            onPress={() => {
              setStatusModalOpen(true);
              refreshServerTelemetry(false);
            }}
            style={[
              styles.vpnQuickPill,
              vpnStatus?.connected ? styles.vpnQuickPillOk : styles.vpnQuickPillOff,
            ]}
            accessibilityLabel="Server VPN and disk status"
          >
            <View
              style={[
                styles.vpnQuickDot,
                { backgroundColor: vpnStatus?.connected ? '#34d399' : '#f87171' },
              ]}
            />
            <Text numberOfLines={1} style={styles.vpnQuickText}>
              {vpnStatus?.connected
                ? `VPN${vpnStatus.country_code ? ` · ${vpnStatus.country_code}` : ''}`
                : 'VPN Off'}
              {(storageBreakdown?.free_bytes ?? serverHealth?.storage?.free_bytes ?? 0) > 0
                ? ` · ${formatBytes(storageBreakdown?.free_bytes ?? serverHealth?.storage?.free_bytes)}`
                : ''}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onOpenAccount}
            style={styles.userBtn}
            accessibilityLabel="Account and settings"
          >
            <CircleUserRound size={20} color="#fafafa" />
            {hasAppUpdate && <View style={styles.updateDot} />}
          </TouchableOpacity>
        </View>
      </View>

      {/* Search + Filter Chips */}
      <View style={styles.controls}>
        <View style={styles.searchBox}>
          <Search size={15} color="#71717a" />
          <TextInput
            ref={searchInputRef}
            value={search}
            onChangeText={setSearch}
            placeholder="Search your movies & shows..."
            placeholderTextColor="#71717a"
            style={styles.searchInput}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')} hitSlop={10} accessibilityLabel="Clear search">
              <X size={15} color="#a1a1aa" />
            </TouchableOpacity>
          )}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {(
            [
              { id: 'all', label: 'All', Icon: LayoutGrid },
              { id: 'REMOTE_ONLY', label: 'Online', Icon: Cloud },
              { id: 'LOCAL_READY', label: 'Ready', Icon: HardDrive },
              { id: 'favorites', label: 'Favorites', Icon: Heart },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = filter === id;
            return (
              <TouchableOpacity
                key={id}
                onPress={() => setFilter(id)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Icon size={12} color={active ? '#09090b' : '#a1a1aa'} />
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Main Content */}
      {loadError && videos.length === 0 ? (
        <View style={styles.offlineCard}>
          <Text style={styles.offlineTitle}>Couldn&apos;t load library</Text>
          <Text style={styles.offlineText}>
            Check your internet connection and tap Retry, or use Browser &amp; Downloads tabs.
          </Text>
          {loadErrorMsg ? (
            <Text style={styles.offlineDetail}>{loadErrorMsg}</Text>
          ) : null}
          <View style={styles.offlineBtns}>
            <TouchableOpacity
              onPress={() => {
                setRefreshing(true);
                loadVideos();
              }}
              style={styles.primaryBtn}
            >
              <RefreshCw size={14} color="#09090b" />
              <Text style={styles.primaryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : loading ? (
        <SkeletonLoader variant="shelves" />
      ) : showShelvesMode ? (
        <ScrollView
          contentContainerStyle={styles.gridContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadVideos();
              }}
              tintColor="#fafafa"
            />
          }
        >
          {featuredSpotlight ? (() => {
            const heroPoster = resolveAbsoluteUrl(serverBase, featuredSpotlight.poster_url);
            const heroIsSeries = Boolean(featuredSpotlight.media_type === 'series' || featuredSpotlight.series_name);
            const heroPos = Number(featuredSpotlight.last_position_seconds || 0);
            return (
              <TouchableOpacity
                activeOpacity={0.92}
                onPress={() => openDetail(featuredSpotlight)}
                style={styles.heroCard}
              >
                {heroPoster ? (
                  <Image
                    source={{ uri: heroPoster }}
                    blurRadius={24}
                    style={styles.heroBgImg}
                    resizeMode="cover"
                  />
                ) : null}
                <View style={styles.heroAmbientGlow} />
                <View style={styles.heroScrim} />
                <View style={styles.heroBody}>
                  <View style={styles.heroInfo}>
                    <View style={styles.heroBadgeRow}>
                      <View style={styles.heroPill}>
                        <Text style={styles.heroEyebrow}>FEATURED PICK</Text>
                      </View>
                      <Text style={styles.heroMetaPill}>
                        {heroIsSeries ? 'SERIES' : 'MOVIE'}
                        {featuredSpotlight.resolution_tag ? ` · ${featuredSpotlight.resolution_tag}` : ''}
                      </Text>
                    </View>
                    <Text numberOfLines={2} style={styles.heroTitle}>
                      {formatDisplayTitle(featuredSpotlight.title)}
                    </Text>
                    <Text numberOfLines={2} style={styles.heroSub}>
                      {featuredSpotlight.overview ||
                        `${featuredSpotlight.resolution_tag || 'HD'} · ${formatBytes(featuredSpotlight.file_size_bytes)}`}
                    </Text>
                    <View style={styles.heroBtnRow}>
                      <TouchableOpacity
                        onPress={() => openVideoInPlayer(featuredSpotlight)}
                        style={styles.heroPlayBtn}
                      >
                        <Play size={13} color="#09090b" fill="#09090b" />
                        <Text style={styles.heroPlayText}>{heroPos > 10 ? 'Resume' : 'Play Now'}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => openDetail(featuredSpotlight)}
                        style={styles.heroDetailBtn}
                      >
                        <Info size={13} color="#e4e4e7" />
                        <Text style={styles.heroDetailText}>Details</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                  {heroPoster ? (
                    <Image source={{ uri: heroPoster }} style={styles.heroThumb} resizeMode="cover" />
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })() : null}

          {smartShelves.map((shelf) => {
            const shelfCount =
              shelf.entries?.length ?? shelf.series?.length ?? shelf.videos?.length ?? 0;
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
                    keyExtractor={(entry) =>
                      entry.kind === 'series'
                        ? `${shelf.id}-s-${entry.series.key}`
                        : `${shelf.id}-v-${entry.video.video_id}`
                    }
                    showsHorizontalScrollIndicator={false}
                    ItemSeparatorComponent={ShelfSpacer}
                    initialNumToRender={4}
                    maxToRenderPerBatch={4}
                    windowSize={3}
                    removeClippedSubviews
                    getItemLayout={(_d, i) => ({ length: 134, offset: 134 * i, index: i })}
                    renderItem={({ item: entry }) =>
                      entry.kind === 'series' ? (
                        <SeriesCardItem sg={entry.series} serverBase={serverBase} onPress={openSeriesModal} />
                      ) : (
                        <VideoCardItem
                          item={entry.video}
                          serverBase={serverBase}
                          isGrid={false}
                          onPress={openDetail}
                          onLongPress={openQuickPreview}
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
                    getItemLayout={(_d, i) => ({ length: 134, offset: 134 * i, index: i })}
                    renderItem={({ item: sg }) => (
                      <SeriesCardItem sg={sg} serverBase={serverBase} onPress={openSeriesModal} />
                    )}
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
                    getItemLayout={(_d, i) => ({ length: 134, offset: 134 * i, index: i })}
                    renderItem={({ item }) => (
                      <VideoCardItem
                        item={item}
                        serverBase={serverBase}
                        isGrid={false}
                        onPress={openDetail}
                        onLongPress={openQuickPreview}
                      />
                    )}
                  />
                )}
              </View>
            );
          })}
        </ScrollView>
      ) : (
        <FlatList
          data={videos}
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
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadVideos();
              }}
              tintColor="#fafafa"
            />
          }
          ListEmptyComponent={
            <View style={styles.offlineCard}>
              <Text style={styles.offlineTitle}>
                {search.trim() || filter !== 'all' ? 'No matching videos' : 'Your library is empty'}
              </Text>
              <Text style={styles.offlineText}>
                {search.trim() || filter !== 'all'
                  ? 'Try clearing your search or switching back to All.'
                  : 'Download or upload titles to see them in Your Library.'}
              </Text>
            </View>
          }
          ListHeaderComponent={
            search.trim().length >= 2 ? (
              <Text style={styles.shelfTitle}>In Your Library</Text>
            ) : null
          }
          ListFooterComponent={
            search.trim().length >= 2 && discoverHits.length > 0 ? (
              <View style={{ marginTop: 12, gap: 8 }}>
                <Text style={styles.shelfTitle}>Available to Add</Text>
                {discoverHits.map((c) => (
                  <View key={c.id} style={styles.discoverHitRow}>
                    {c.poster ? (
                      <Image source={{ uri: c.poster }} style={styles.candThumb} />
                    ) : (
                      <View style={[styles.candThumb, styles.posterFallback]}>
                        <Film size={14} color="#52525b" />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={styles.cardTitle}>
                        {c.name}
                      </Text>
                      <Text numberOfLines={1} style={styles.cardMeta}>
                        {[c.type.toUpperCase(), c.release_info, c.imdb_rating ? `★ ${c.imdb_rating}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </View>
                    <TouchableOpacity
                      disabled={queuingId === c.id}
                      onPress={() => handleQuickGetBest(c)}
                      style={styles.getBestBtn}
                    >
                      <Text style={styles.primaryBtnText}>{queuingId === c.id ? '...' : 'Get Best'}</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            ) : null
          }
          renderItem={({ item }) => (
            <VideoCardItem
              item={item}
              serverBase={serverBase}
              isGrid
              onPress={openDetail}
              onLongPress={openQuickPreview}
            />
          )}
        />
      )}

      {/* Thumb-Friendly Bottom Search Trigger */}
      <TouchableOpacity
        onPress={() => searchInputRef.current?.focus()}
        style={styles.thumbSearchBtn}
        activeOpacity={0.85}
        accessibilityLabel="Focus library search"
      >
        <Search size={16} color="#c4b5fd" />
      </TouchableOpacity>

      {/* Long-Press Quick Preview Modal */}
      <Modal
        visible={Boolean(quickPreviewVideo)}
        transparent
        animationType="fade"
        onRequestClose={() => setQuickPreviewVideo(null)}
      >
        {quickPreviewVideo && (
          <Pressable style={styles.quickBackdrop} onPress={() => setQuickPreviewVideo(null)}>
            <Pressable style={styles.quickCard} onPress={(e) => e.stopPropagation()}>
              {quickPreviewVideo.poster_url ? (
                <Image
                  source={{ uri: resolveAbsoluteUrl(serverBase, quickPreviewVideo.poster_url) || undefined }}
                  style={styles.quickPoster}
                  resizeMode="cover"
                />
              ) : (
                <View style={[styles.quickPoster, styles.posterFallback]}>
                  <Film size={28} color="#52525b" />
                </View>
              )}
              <View style={styles.quickBody}>
                <Text numberOfLines={2} style={styles.quickTitle}>
                  {formatDisplayTitle(quickPreviewVideo.title)}
                </Text>
                <Text style={styles.cardMeta}>
                  {[
                    quickPreviewVideo.resolution_tag || 'HD',
                    formatBytes(quickPreviewVideo.file_size_bytes),
                    quickPreviewVideo.release_year ? String(quickPreviewVideo.release_year) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                {quickPreviewVideo.overview ? (
                  <Text numberOfLines={3} style={styles.overview}>
                    {quickPreviewVideo.overview}
                  </Text>
                ) : null}
                <View style={styles.quickActions}>
                  {isPlayableVideo(quickPreviewVideo) && (
                    <TouchableOpacity
                      onPress={() => {
                        const target = quickPreviewVideo;
                        setQuickPreviewVideo(null);
                        openVideoInPlayer(target);
                      }}
                      style={[styles.primaryBtn, { flex: 1 }]}
                    >
                      <Play size={14} color="#09090b" fill="#09090b" />
                      <Text style={styles.primaryBtnText}>Play Now</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={() => {
                      const target = quickPreviewVideo;
                      setQuickPreviewVideo(null);
                      openDetail(target);
                    }}
                    style={styles.secondaryBtn}
                  >
                    <Info size={14} color="#fafafa" />
                    <Text style={styles.secondaryBtnText}>Details</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Pressable>
          </Pressable>
        )}
      </Modal>

      {/* Video Detail Modal */}
      <Modal
        visible={Boolean(selectedVideo)}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedVideo(null)}
      >
        {selectedVideo && (
          <Pressable style={styles.sheetBackdrop} onPress={() => setSelectedVideo(null)}>
            <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14 }}>
              <View style={styles.detailHeader}>
                {selectedVideo.poster_url ? (
                  <Image
                    source={{ uri: resolveAbsoluteUrl(serverBase, selectedVideo.poster_url) || undefined }}
                    style={styles.detailPoster}
                  />
                ) : (
                  <View style={[styles.detailPoster, styles.posterFallback]}>
                    <Film size={24} color="#52525b" />
                  </View>
                )}
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Text numberOfLines={2} style={[styles.sheetTitle, { flexShrink: 1 }]}>
                      {formatDisplayTitle(selectedVideo.title)}
                    </Text>
                    {(selectedVideo.network || inferNetworkFromTitle(selectedVideo.title)) ? (
                      <PlatformBadge
                        network={selectedVideo.network || inferNetworkFromTitle(selectedVideo.title)}
                        compact={false}
                      />
                    ) : null}
                  </View>
                  <Text style={styles.cardMeta}>
                    {[
                      selectedVideo.release_year ? String(selectedVideo.release_year) : '',
                      selectedVideo.imdb_rating ? `★ ${selectedVideo.imdb_rating}` : '',
                      selectedVideo.resolution_tag || '',
                      formatBytes(selectedVideo.file_size_bytes),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <Text numberOfLines={3} style={styles.overview}>
                    {selectedVideo.overview || 'Stream now or save offline to your phone.'}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setSelectedVideo(null)} hitSlop={10} style={{ padding: 4 }}>
                  <X size={20} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={styles.detailActions}>
                {isPlayableVideo(selectedVideo) ? (
                  <>
                    <TouchableOpacity
                      onPress={() => {
                        const target = selectedVideo;
                        setSelectedVideo(null);
                        openVideoInPlayer(target);
                      }}
                      style={[styles.primaryBtn, { flex: 1 }]}
                    >
                      <Play size={14} color="#09090b" />
                      <Text style={styles.primaryBtnText}>Play Now</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        const dl = api.getDeviceDownloadUrl(selectedVideo.video_id);
                        const name = formatDisplayTitle(selectedVideo.title);
                        setSelectedVideo(null);
                        onStartDownload(dl, name);
                      }}
                      style={styles.secondaryBtn}
                    >
                      <Download size={14} color="#fafafa" />
                      <Text style={styles.secondaryBtnText}>Save Offline</Text>
                    </TouchableOpacity>
                  </>
                ) : selectedVideo.status === 'DOWNLOADING' &&
                  (selectedVideo.source === 'GDRIVE' || Boolean(selectedVideo.drive_file_id)) ? (
                  <TouchableOpacity
                    onPress={() => {
                      const target = selectedVideo;
                      setSelectedVideo(null);
                      openVideoInPlayer(target);
                    }}
                    style={[styles.primaryBtn, { flex: 1 }]}
                  >
                    <Play size={14} color="#09090b" />
                    <Text style={styles.primaryBtnText}>Fetching to Server — Watch</Text>
                  </TouchableOpacity>
                ) : (
                  <View
                    style={[
                      styles.secondaryBtn,
                      {
                        flex: 1,
                        borderColor:
                          selectedVideo.status === 'FAILED' ? 'rgba(244,63,94,0.45)' : 'rgba(245,158,11,0.45)',
                        backgroundColor:
                          selectedVideo.status === 'FAILED' ? 'rgba(244,63,94,0.12)' : 'rgba(245,158,11,0.12)',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.secondaryBtnText,
                        { color: selectedVideo.status === 'FAILED' ? '#fda4af' : '#fcd34d' },
                      ]}
                    >
                      {selectedVideo.status === 'FAILED'
                        ? 'Download Failed — Unavailable'
                        : selectedVideo.status === 'PROCESSING'
                        ? 'Processing Video...'
                        : 'Downloading...'}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.detailSubActions}>
                <TouchableOpacity
                  onPress={async () => {
                    const nextVal = !selectedVideo.is_favorite;
                    try {
                      const up = await api.setMediaFlags(selectedVideo.video_id, { is_favorite: nextVal });
                      setSelectedVideo(up);
                      loadVideos();
                    } catch {}
                  }}
                  style={styles.smallBtn}
                >
                  <Heart size={13} color="#fafafa" fill={selectedVideo.is_favorite ? '#fafafa' : 'none'} />
                  <Text style={styles.smallBtnText}>{selectedVideo.is_favorite ? 'Favorited' : 'Favorite'}</Text>
                </TouchableOpacity>

                {hasCatalogTrailer(selectedVideo) && (
                  <TouchableOpacity
                    onPress={() =>
                      Linking.openURL(
                        `https://www.youtube.com/results?search_query=${encodeURIComponent(
                          `${formatDisplayTitle(selectedVideo.title)} ${selectedVideo.release_year || ''} official trailer`.trim()
                        )}`
                      )
                    }
                    style={styles.smallBtn}
                  >
                    <ExternalLink size={13} color="#fafafa" />
                    <Text style={styles.smallBtnText}>Watch Trailer</Text>
                  </TouchableOpacity>
                )}

                  <TouchableOpacity
                    onPress={() => {
                      Alert.alert('Delete Video', `Remove "${formatDisplayTitle(selectedVideo.title)}" from your library?`, [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: async () => {
                            await api.deleteMedia(selectedVideo.video_id).catch(() => {});
                            setSelectedVideo(null);
                            loadVideos();
                          },
                        },
                      ]);
                    }}
                    style={styles.smallBtn}
                  >
                    <Trash2 size={13} color="#ef4444" />
                    <Text style={[styles.smallBtnText, { color: '#f87171' }]}>Delete</Text>
                  </TouchableOpacity>
                </View>

                {(() => {
                  const similar = findSimilarVideos(selectedVideo, videos, 6);
                  if (similar.length === 0) return null;
                  return (
                    <View style={{ gap: 8, paddingTop: 4 }}>
                      <Text style={styles.heroEyebrow}>SIMILAR TITLES</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                        {similar.map((sim) => {
                          const simPoster = resolveAbsoluteUrl(serverBase, sim.poster_url);
                          return (
                            <TouchableOpacity
                              key={sim.video_id}
                              onPress={() => setSelectedVideo(sim)}
                              style={{ width: 84, gap: 4 }}
                            >
                              <View style={[styles.posterBox, { borderRadius: 10 }]}>
                                {simPoster ? (
                                  <Image source={{ uri: simPoster }} style={styles.posterImg} resizeMode="cover" />
                                ) : (
                                  <View style={styles.posterFallback}>
                                    <Film size={18} color="#52525b" />
                                  </View>
                                )}
                              </View>
                              <Text numberOfLines={1} style={styles.cardMeta}>
                                {formatDisplayTitle(sim.title)}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    </View>
                  );
                })()}
              </ScrollView>
            </Pressable>
          </Pressable>
        )}
      </Modal>

      {/* Grouped TV Series Detail Modal */}
      <Modal
        visible={Boolean(selectedSeries)}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedSeries(null)}
      >
        {selectedSeries && (
          <Pressable style={styles.sheetBackdrop} onPress={() => setSelectedSeries(null)}>
            <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
              <View style={styles.detailHeader}>
                {selectedSeries.posterUrl ? (
                  <Image
                    source={{ uri: resolveAbsoluteUrl(serverBase, selectedSeries.posterUrl) || undefined }}
                    style={styles.detailPoster}
                  />
                ) : (
                  <View style={[styles.detailPoster, styles.posterFallback]}>
                    <Film size={24} color="#52525b" />
                  </View>
                )}
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Text style={styles.heroEyebrow}>
                      TV SERIES · {selectedSeries.totalCount} EPS ({selectedSeries.watchedCount} WATCHED)
                    </Text>
                    {(selectedSeries.network || inferNetworkFromTitle(selectedSeries.episodes[0]?.title || selectedSeries.name)) ? (
                      <PlatformBadge
                        network={selectedSeries.network || inferNetworkFromTitle(selectedSeries.episodes[0]?.title || selectedSeries.name)}
                        compact={false}
                      />
                    ) : null}
                  </View>
                  <Text numberOfLines={2} style={styles.sheetTitle}>
                    {selectedSeries.name}
                  </Text>
                  {selectedSeries.overview ? (
                    <Text numberOfLines={2} style={styles.overview}>
                      {selectedSeries.overview}
                    </Text>
                  ) : null}
                </View>
                <TouchableOpacity onPress={() => setSelectedSeries(null)} hitSlop={10} style={{ padding: 4 }}>
                  <X size={20} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {selectedSeries.seasons.map((s) => (
                  <TouchableOpacity
                    key={s}
                    onPress={() => setSelectedSeason(s)}
                    style={[styles.chip, selectedSeason === s && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, selectedSeason === s && styles.chipTextActive]}>
                      Season {s}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 8 }}>
                {selectedSeries.episodes
                  .filter((e) => Math.max(1, Number(e.season_number || 1)) === selectedSeason)
                  .map((ep, idx) => {
                    const epNum = ep.episode_number || idx + 1;
                    const pos = Number(ep.last_position_seconds || 0);
                    const dur = Number(ep.duration_seconds || 0);
                    const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
                    const watched = Boolean(ep.watched || pct >= 90);
                    const playable = isPlayableVideo(ep);
                    const isFailed = ep.status === 'FAILED';
                    return (
                      <TouchableOpacity
                        key={ep.video_id}
                        disabled={!playable}
                        onPress={() => {
                          if (!playable) return;
                          setSelectedSeries(null);
                          openVideoInPlayer(ep, pos > 5 && !watched ? pos : 0);
                        }}
                        style={[styles.epRow, !playable && { opacity: 0.72 }]}
                      >
                        <View style={{ flex: 1, gap: 4 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={[styles.cardTitle, { flex: 1 }]} numberOfLines={1}>
                              E{String(epNum).padStart(2, '0')} · {formatDisplayTitle(ep.title)}
                            </Text>
                            {isFailed && (
                              <View
                                style={{
                                  paddingHorizontal: 6,
                                  paddingVertical: 2,
                                  borderRadius: 6,
                                  backgroundColor: 'rgba(244,63,94,0.2)',
                                  borderWidth: 1,
                                  borderColor: 'rgba(244,63,94,0.45)',
                                }}
                              >
                                <Text style={{ color: '#fda4af', fontSize: 9, fontWeight: '700' }}>FAILED</Text>
                              </View>
                            )}
                            {watched && <Check size={14} color="#4ade80" />}
                          </View>
                          {pct > 0 && (
                            <View style={styles.epProgressTrack}>
                              <View style={[styles.progressFill, { width: `${pct}%` }]} />
                            </View>
                          )}
                        </View>
                        {playable ? <Play size={16} color="#fafafa" /> : null}
                      </TouchableOpacity>
                    );
                  })}
              </ScrollView>
            </Pressable>
          </Pressable>
        )}
      </Modal>

      <ServerStatusModal
        visible={statusModalOpen}
        onClose={() => setStatusModalOpen(false)}
        vpn={vpnStatus}
        health={serverHealth}
        breakdown={storageBreakdown}
        activeTransferCount={modalTransfers.length}
        sseState={modalSseState}
        refreshing={statusRefreshing}
        onRefresh={() => refreshServerTelemetry(true)}
      />
    </View>
  );
};

export const CinemaScreen = React.memo(CinemaScreenInner);

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090d' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(167,139,250,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: { color: '#fafafa', fontSize: 17, fontWeight: '800', letterSpacing: -0.3 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  vpnQuickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 165,
  },
  vpnQuickPillOk: {
    backgroundColor: 'rgba(16,185,129,0.12)',
    borderColor: 'rgba(52,211,153,0.35)',
  },
  vpnQuickPillOff: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(248,113,113,0.35)',
  },
  vpnQuickDot: { width: 6, height: 6, borderRadius: 3 },
  vpnQuickText: { color: '#e4e4e7', fontSize: 11, fontWeight: '700' },
  userBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateDot: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#34d399',
    borderWidth: 1.5,
    borderColor: '#09090b',
  },
  controls: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6, gap: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#14141e',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, color: '#fafafa', fontSize: 13 },
  chipRow: { gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#14141e',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  chipActive: { backgroundColor: '#fafafa', borderColor: '#fafafa' },
  chipText: { color: '#a1a1aa', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#09090b', fontWeight: '700' },
  gridContent: { padding: 14, paddingBottom: 76, gap: 14 },
  gridRow: { gap: 12 },
  heroEyebrow: { color: '#ddd6fe', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  card: { flex: 1, maxWidth: '48.5%', gap: 5 },
  posterBox: {
    aspectRatio: 2 / 3,
    borderRadius: 16,
    backgroundColor: '#14141d',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  posterImg: { width: '100%', height: '100%' },
  posterFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#18181b' },
  cloudBadge: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeBadge: {
    position: 'absolute',
    top: 7,
    left: 7,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  typeBadgeSeries: { backgroundColor: 'rgba(2,132,199,0.88)', borderColor: 'rgba(125,211,252,0.45)' },
  typeBadgeText: { color: '#ffffff', fontSize: 9, fontWeight: '800', textTransform: 'uppercase' },
  progressTrack: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.2)' },
  progressFill: { height: '100%', backgroundColor: '#a78bfa' },
  cardTitle: { color: '#fafafa', fontSize: 13, fontWeight: '600' },
  cardMeta: { color: '#a1a1aa', fontSize: 11 },
  offlineCard: {
    margin: 18,
    padding: 20,
    borderRadius: 20,
    backgroundColor: '#111114',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    gap: 10,
  },
  offlineTitle: { color: '#fafafa', fontSize: 16, fontWeight: '700' },
  offlineText: { color: '#a1a1aa', fontSize: 13, lineHeight: 19 },
  offlineDetail: { color: '#71717a', fontSize: 11, lineHeight: 16 },
  offlineBtns: { flexDirection: 'row', gap: 10, marginTop: 6 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#fafafa',
  },
  primaryBtnText: { color: '#09090b', fontSize: 12, fontWeight: '700' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  secondaryBtnText: { color: '#fafafa', fontSize: 12, fontWeight: '600' },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#12121a',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.13)',
    padding: 18,
    maxHeight: '85%',
    gap: 14,
  },
  detailHeader: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  detailPoster: { width: 82, aspectRatio: 2 / 3, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  sheetTitle: { color: '#fafafa', fontSize: 17, fontWeight: '700' },
  overview: { color: '#d4d4d8', fontSize: 12, lineHeight: 17, marginTop: 4 },
  detailActions: { flexDirection: 'row', gap: 10 },
  detailSubActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  smallBtnText: { color: '#e4e4e7', fontSize: 12, fontWeight: '600' },
  candThumb: { width: 34, aspectRatio: 2 / 3, borderRadius: 6 },
  shelfBlock: { gap: 10 },
  shelfTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shelfAccentBar: { width: 3, height: 15, borderRadius: 2, backgroundColor: '#a78bfa' },
  shelfTitle: { color: '#fafafa', fontSize: 16, fontWeight: '800' },
  shelfCountPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(167,139,250,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.28)',
  },
  shelfCountText: { color: '#c4b5fd', fontSize: 10, fontWeight: '800' },
  heroCard: {
    borderRadius: 20,
    backgroundColor: '#12121c',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.28)',
    overflow: 'hidden',
    position: 'relative',
  },
  heroBgImg: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.42,
  },
  heroAmbientGlow: {
    position: 'absolute',
    top: -40,
    left: -30,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(139,92,246,0.22)',
  },
  thumbSearchBtn: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#171726',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  quickBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'center',
    padding: 24,
  },
  quickCard: {
    backgroundColor: '#13131d',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.32)',
    overflow: 'hidden',
  },
  quickPoster: {
    width: '100%',
    height: 220,
    backgroundColor: '#09090d',
  },
  quickBody: {
    padding: 16,
    gap: 8,
  },
  quickTitle: {
    color: '#fafafa',
    fontSize: 16.5,
    fontWeight: '800',
  },
  quickActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  heroScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(9,9,18,0.68)',
  },
  heroBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 15,
  },
  heroInfo: { flex: 1, gap: 7 },
  heroBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' },
  heroPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(139,92,246,0.25)',
    borderWidth: 1,
    borderColor: 'rgba(196,181,253,0.4)',
  },
  heroMetaPill: { color: '#a1a1aa', fontSize: 10, fontWeight: '700' },
  heroTitle: { color: '#fafafa', fontSize: 17, fontWeight: '800', lineHeight: 22 },
  heroSub: { color: '#d4d4d8', fontSize: 11, lineHeight: 16 },
  heroBtnRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  heroPlayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: '#fafafa',
  },
  heroPlayText: { color: '#09090b', fontSize: 12, fontWeight: '800' },
  heroDetailBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  heroDetailText: { color: '#e4e4e7', fontSize: 12, fontWeight: '700' },
  heroThumb: {
    width: 88,
    aspectRatio: 2 / 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  shelfCard: { width: 122, gap: 5 },
  discoverHitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  getBestBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#fafafa',
  },
  epRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  epProgressTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.15)',
    overflow: 'hidden',
  },
});
