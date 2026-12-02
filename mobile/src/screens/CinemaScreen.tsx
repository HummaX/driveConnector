import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Check,
  CircleUserRound,
  Cloud,
  Compass,
  Download,
  ExternalLink,
  Film,
  HardDrive,
  Heart,
  LayoutGrid,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import { CatalogItem, PlayerLaunchRequest, VideoItem } from '../types';
import { api } from '../services/api';
import { getServerUrl } from '../services/serverConfig';
import { formatBytes, formatCleanTitle, formatDisplayTitle, formatDuration, resolveAbsoluteUrl } from '../utils/format';
import {
  SeriesGroup,
  buildSmartShelves,
  findNextEpisode,
  findSimilarVideos,
  isPlayableVideo,
} from '../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from '../components/PlatformBadge';
import { BrandLogo } from '../components/BrandLogo';

const ONBOARDED_KEY = 'cc_onboarded_v1';

interface CinemaScreenProps {
  onOpenAccount: () => void;
  onOpenDiscover?: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

type FilterType = 'all' | 'REMOTE_ONLY' | 'LOCAL_READY' | 'favorites';

export const CinemaScreen: React.FC<CinemaScreenProps> = ({
  onOpenAccount,
  onOpenDiscover,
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
  const [onboarded, setOnboarded] = useState(true);
  const prewarmedRef = useRef<string | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(ONBOARDED_KEY)
      .then((val) => setOnboarded(val === '1'))
      .catch(() => setOnboarded(false));
  }, []);

  const dismissOnboarding = useCallback(() => {
    setOnboarded(true);
    AsyncStorage.setItem(ONBOARDED_KEY, '1').catch(() => {});
  }, []);

  const loadVideos = useCallback(async () => {
    try {
      const res = await api.listMedia({
        page: 1,
        limit: 100,
        status: filter === 'REMOTE_ONLY' || filter === 'LOCAL_READY' ? filter : undefined,
        search: search.trim() || undefined,
      });
      let items = res.items || [];
      if (filter === 'favorites') items = items.filter((v) => v.is_favorite);
      setVideos(items);
      setLoadError(false);
      setLoadErrorMsg(null);
    } catch (err) {
      setLoadError(true);
      setLoadErrorMsg(err instanceof Error && err.message ? err.message : null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter, search]);

  useEffect(() => {
    loadVideos();
  }, [loadVideos]);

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
    if (!topCw || prewarmedRef.current === topCw.video_id) return;
    prewarmedRef.current = topCw.video_id;
    api.prewarmVideo(topCw.video_id).catch(() => {});
  }, [videos]);

  const smartShelves = useMemo(() => buildSmartShelves(videos), [videos]);
  const showShelvesMode = filter === 'all' && !search.trim() && videos.length > 0;
  const serverBase = getServerUrl();
  const hero = videos.find((v) => v.poster_url) || videos[0] || null;

  const openVideoInPlayer = useCallback(
    (v: VideoItem, resumeSec?: number) => {
      const uri = api.getStreamUrl(v.video_id);
      const dlUrl = api.getDeviceDownloadUrl(v.video_id);
      const nextEp = findNextEpisode(v, videos);
      onLaunchPlayer({
        uri,
        title: formatDisplayTitle(v.title),
        subtitle: `${v.resolution_tag || 'HD'} · ${formatBytes(v.file_size_bytes)}`,
        videoId: v.video_id,
        resumeSeconds: resumeSec ?? Number(v.last_position_seconds || 0),
        posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
        downloadUrl: dlUrl,
        audioTracks: v.audio_tracks || [],
        subtitleTracks: v.subtitle_tracks || [],
        nextEpisode: nextEp,
        onPlayNext: (nxt) => openVideoInPlayer(nxt, 0),
      });
    },
    [videos, serverBase, onLaunchPlayer]
  );

  const openDetail = (v: VideoItem) => {
    setSelectedVideo(v);
  };

  const openSeriesModal = (sg: SeriesGroup) => {
    setSelectedSeries(sg);
    setSelectedSeason(sg.seasons[0] || 1);
  };

  const handleQuickGetBest = async (c: CatalogItem) => {
    setQueuingId(c.id);
    try {
      let streamTargetId = c.id;
      if (c.type === 'series') {
        const meta = await api.getCatalogMeta('series', c.id).catch(() => ({ videos: [] }));
        const firstEp = (meta.videos || []).find((ep) => Number(ep.season || 0) > 0);
        streamTargetId = firstEp?.id || `${c.id}:1:1`;
      }
      const res = await api.getCatalogStreams({ type: c.type, id: streamTargetId });
      const healthy = (res.streams || [])
        .filter((s) => Number(s.seeds ?? 0) > 0 && s.infohash)
        .sort((a, b) => Number(b.seeds ?? 0) - Number(a.seeds ?? 0));
      const best = healthy[0];
      if (!best || !best.infohash) {
        onOpenDiscover?.();
        return;
      }
      const title = `${c.name} (${best.quality || 'HD'})`;
      await api.downloadCatalogStream({
        infohash: best.infohash,
        file_idx: Number(best.file_idx || 0),
        title,
        filename: best.behavior_hints?.filename || best.release_title || '',
        poster_url: c.poster || undefined,
        sources: Array.isArray(best.sources) ? best.sources : [],
      });
      onNotify(`Queued "${title}"`);
    } catch {
      onNotify('Could not queue title — opening Discover');
      onOpenDiscover?.();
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
            onPress={onOpenAccount}
            style={styles.userBtn}
            accessibilityLabel="Account and settings"
          >
            <CircleUserRound size={20} color="#fafafa" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Search + Filter Chips */}
      <View style={styles.controls}>
        <View style={styles.searchBox}>
          <Search size={15} color="#71717a" />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search your movies & shows..."
            placeholderTextColor="#71717a"
            style={styles.searchInput}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')}>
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
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#fafafa" />
        </View>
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
          {(!onboarded || videos.length === 0) && (
            <View style={styles.onboardCard}>
              <View style={styles.onboardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={14} color="#fafafa" />
                  <Text style={styles.onboardTitle}>Welcome to Cloud Cinema</Text>
                </View>
                <TouchableOpacity onPress={dismissOnboarding}>
                  <X size={16} color="#a1a1aa" />
                </TouchableOpacity>
              </View>
              <View style={styles.onboardSteps}>
                <View style={styles.onboardStepCard}>
                  <Text style={styles.onboardStepTitle}>1. Pick a movie in Discover</Text>
                  <Text style={styles.onboardStepSub}>Search or browse trending movies &amp; shows and tap Get Best.</Text>
                </View>
                <View style={styles.onboardStepCard}>
                  <Text style={styles.onboardStepTitle}>2. Watch anywhere on Phone or Web</Text>
                  <Text style={styles.onboardStepSub}>Resume seamlessly across Android &amp; Chrome in one click.</Text>
                </View>
              </View>
              <View style={styles.offlineBtns}>
                {onOpenDiscover ? (
                  <TouchableOpacity
                    onPress={() => {
                      dismissOnboarding();
                      onOpenDiscover();
                    }}
                    style={styles.primaryBtn}
                  >
                    <Compass size={14} color="#09090b" />
                    <Text style={styles.primaryBtnText}>Open Discover</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity onPress={dismissOnboarding} style={styles.secondaryBtn}>
                  <Text style={styles.secondaryBtnText}>Got it</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {hero ? (
            <View style={styles.heroCard}>
              {hero.poster_url ? (
                <Image
                  source={{ uri: resolveAbsoluteUrl(serverBase, hero.poster_url) || undefined }}
                  style={styles.heroBg}
                  blurRadius={12}
                />
              ) : null}
              <View style={styles.heroScrim} />
              <View style={styles.heroBodyRow}>
                <View style={styles.heroBody}>
                  <View style={styles.heroEyebrowPill}>
                    <Sparkles size={10} color="#c4b5fd" />
                    <Text style={styles.heroEyebrow}>FEATURED</Text>
                  </View>
                  <Text numberOfLines={2} style={styles.heroTitle}>
                    {formatCleanTitle(hero.title)}
                  </Text>
                  <Text numberOfLines={1} style={styles.heroMeta}>
                    {[
                      hero.release_year ? String(hero.release_year) : '',
                      hero.imdb_rating ? `★ ${hero.imdb_rating}` : '',
                      hero.resolution_tag || '',
                      formatDuration(hero.duration_seconds),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <View style={styles.heroActions}>
                    <TouchableOpacity onPress={() => openVideoInPlayer(hero)} style={styles.primaryBtn}>
                      <Play size={14} color="#09090b" />
                      <Text style={styles.primaryBtnText}>
                        {Number(hero.last_position_seconds || 0) > 5
                          ? `Resume ${formatDuration(hero.last_position_seconds)}`
                          : 'Play Now'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => openDetail(hero)} style={styles.secondaryBtn}>
                      <Text style={styles.secondaryBtnText}>Details</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                {hero.poster_url ? (
                  <Image
                    source={{ uri: resolveAbsoluteUrl(serverBase, hero.poster_url) || undefined }}
                    style={styles.heroPosterThumb}
                    resizeMode="cover"
                  />
                ) : null}
              </View>
            </View>
          ) : null}

          {smartShelves.map((shelf) => (
            <View key={shelf.id} style={styles.shelfBlock}>
              <View style={styles.shelfTitleRow}>
                <View style={styles.shelfAccentBar} />
                <Text style={styles.shelfTitle}>{shelf.title}</Text>
              </View>
              {shelf.kind === 'mixed' && shelf.entries ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelfRow}>
                  {shelf.entries.map((entry) => {
                    if (entry.kind === 'series') {
                      const sg = entry.series;
                      const posterUri = resolveAbsoluteUrl(serverBase, sg.posterUrl);
                      return (
                        <TouchableOpacity
                          key={`${shelf.id}-s-${sg.key}`}
                          onPress={() => openSeriesModal(sg)}
                          style={styles.shelfCard}
                        >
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
                            {(sg.network || inferNetworkFromTitle(sg.episodes[0]?.title || sg.name)) ? (
                              <View style={{ position: 'absolute', bottom: 7, left: 7 }}>
                                <PlatformBadge
                                  network={sg.network || inferNetworkFromTitle(sg.episodes[0]?.title || sg.name)}
                                  compact
                                />
                              </View>
                            ) : null}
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
                    const item = entry.video;
                    const posterUri = resolveAbsoluteUrl(serverBase, item.poster_url);
                    const pos = Number(item.last_position_seconds || 0);
                    const dur = Number(item.duration_seconds || 0);
                    const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
                    const isSeries = Boolean(item.media_type === 'series' || item.series_name);
                    return (
                      <TouchableOpacity
                        key={`${shelf.id}-v-${item.video_id}`}
                        onPress={() => openDetail(item)}
                        style={styles.shelfCard}
                      >
                        <View style={styles.posterBox}>
                          {posterUri ? (
                            <Image source={{ uri: posterUri }} style={styles.posterImg} resizeMode="cover" />
                          ) : (
                            <View style={styles.posterFallback}>
                              <Film size={24} color="#52525b" />
                            </View>
                          )}
                          <View style={[styles.typeBadge, isSeries ? styles.typeBadgeSeries : styles.typeBadgeMovie]}>
                            <Text style={styles.typeBadgeText}>{isSeries ? 'Series' : 'Movie'}</Text>
                          </View>
                          {(item.status === 'REMOTE_ONLY' || item.drive_file_id) && (
                            <View style={styles.cloudBadge}>
                              <Cloud size={11} color="#fafafa" />
                            </View>
                          )}
                          {(item.network || inferNetworkFromTitle(item.title)) ? (
                            <View style={{ position: 'absolute', bottom: pct > 0 ? 10 : 7, left: 7 }}>
                              <PlatformBadge network={item.network || inferNetworkFromTitle(item.title)} compact />
                            </View>
                          ) : null}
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
                  })}
                </ScrollView>
              ) : shelf.kind === 'series' && shelf.series ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelfRow}>
                  {shelf.series.map((sg) => {
                    const posterUri = resolveAbsoluteUrl(serverBase, sg.posterUrl);
                    return (
                      <TouchableOpacity key={sg.key} onPress={() => openSeriesModal(sg)} style={styles.shelfCard}>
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
                          {(sg.network || inferNetworkFromTitle(sg.episodes[0]?.title || sg.name)) ? (
                            <View style={{ position: 'absolute', bottom: 7, left: 7 }}>
                              <PlatformBadge
                                network={sg.network || inferNetworkFromTitle(sg.episodes[0]?.title || sg.name)}
                                compact
                              />
                            </View>
                          ) : null}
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
                  })}
                </ScrollView>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelfRow}>
                  {(shelf.videos || []).map((item) => {
                    const posterUri = resolveAbsoluteUrl(serverBase, item.poster_url);
                    const pos = Number(item.last_position_seconds || 0);
                    const dur = Number(item.duration_seconds || 0);
                    const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
                    const isSeries = Boolean(item.media_type === 'series' || item.series_name);
                    return (
                      <TouchableOpacity
                        key={`${shelf.id}-${item.video_id}`}
                        onPress={() => openDetail(item)}
                        style={styles.shelfCard}
                      >
                        <View style={styles.posterBox}>
                          {posterUri ? (
                            <Image source={{ uri: posterUri }} style={styles.posterImg} resizeMode="cover" />
                          ) : (
                            <View style={styles.posterFallback}>
                              <Film size={24} color="#52525b" />
                            </View>
                          )}
                          <View style={[styles.typeBadge, isSeries ? styles.typeBadgeSeries : styles.typeBadgeMovie]}>
                            <Text style={styles.typeBadgeText}>{isSeries ? 'Series' : 'Movie'}</Text>
                          </View>
                          {(item.status === 'REMOTE_ONLY' || item.drive_file_id) && (
                            <View style={styles.cloudBadge}>
                              <Cloud size={11} color="#fafafa" />
                            </View>
                          )}
                          {(item.network || inferNetworkFromTitle(item.title)) ? (
                            <View style={{ position: 'absolute', bottom: pct > 0 ? 10 : 7, left: 7 }}>
                              <PlatformBadge network={item.network || inferNetworkFromTitle(item.title)} compact />
                            </View>
                          ) : null}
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
                  })}
                </ScrollView>
              )}
            </View>
          ))}
        </ScrollView>
      ) : (
        <FlatList
          data={videos}
          keyExtractor={(item) => item.video_id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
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
          ListEmptyComponent={
            <View style={styles.offlineCard}>
              <Text style={styles.offlineTitle}>
                {search.trim() || filter !== 'all' ? 'No matching videos' : 'Your library is empty'}
              </Text>
              <Text style={styles.offlineText}>
                {search.trim() || filter !== 'all'
                  ? 'Try clearing your search or switching back to All.'
                  : 'Tap Browse Discover to find movies and shows and add them with one tap.'}
              </Text>
              {!search.trim() && filter === 'all' && onOpenDiscover ? (
                <View style={styles.offlineBtns}>
                  <TouchableOpacity onPress={onOpenDiscover} style={styles.primaryBtn}>
                    <Compass size={15} color="#09090b" />
                    <Text style={styles.primaryBtnText}>Browse Discover</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          }
          ListHeaderComponent={
            <>
              {(!onboarded || videos.length === 0) && !search.trim() && (
                <View style={styles.onboardCard}>
                  <View style={styles.onboardHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Sparkles size={14} color="#fafafa" />
                      <Text style={styles.onboardTitle}>Welcome to Cloud Cinema</Text>
                    </View>
                    <TouchableOpacity onPress={dismissOnboarding}>
                      <X size={16} color="#a1a1aa" />
                    </TouchableOpacity>
                  </View>
                  <View style={styles.onboardSteps}>
                    <View style={styles.onboardStepCard}>
                      <Text style={styles.onboardStepTitle}>1. Pick a movie in Discover</Text>
                      <Text style={styles.onboardStepSub}>Search trending titles and tap Get Best.</Text>
                    </View>
                    <View style={styles.onboardStepCard}>
                      <Text style={styles.onboardStepTitle}>2. Watch anywhere on Phone or Web</Text>
                      <Text style={styles.onboardStepSub}>Progress syncs automatically across devices.</Text>
                    </View>
                  </View>
                </View>
              )}
              {search.trim().length >= 2 && (
                <Text style={styles.shelfTitle}>In Your Library</Text>
              )}
              {hero && !search.trim() ? (
              <View style={styles.heroCard}>
                {hero.poster_url ? (
                  <Image
                    source={{ uri: resolveAbsoluteUrl(serverBase, hero.poster_url) || undefined }}
                    style={styles.heroBg}
                    blurRadius={8}
                  />
                ) : null}
                <View style={styles.heroScrim} />
                <View style={styles.heroBody}>
                  <Text style={styles.heroEyebrow}>FEATURED</Text>
                  <Text numberOfLines={2} style={styles.heroTitle}>
                    {formatDisplayTitle(hero.title)}
                  </Text>
                  <Text numberOfLines={1} style={styles.heroMeta}>
                    {[
                      hero.release_year ? String(hero.release_year) : '',
                      hero.imdb_rating ? `★ ${hero.imdb_rating}` : '',
                      hero.resolution_tag || '',
                      formatDuration(hero.duration_seconds),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <View style={styles.heroActions}>
                    <TouchableOpacity onPress={() => openVideoInPlayer(hero)} style={styles.primaryBtn}>
                      <Play size={14} color="#09090b" />
                      <Text style={styles.primaryBtnText}>
                        {Number(hero.last_position_seconds || 0) > 5
                          ? `Resume ${formatDuration(hero.last_position_seconds)}`
                          : 'Play Now'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => openDetail(hero)} style={styles.secondaryBtn}>
                      <Text style={styles.secondaryBtnText}>Details</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
              ) : null}
            </>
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
          renderItem={({ item }) => {
            const posterUri = resolveAbsoluteUrl(serverBase, item.poster_url);
            const title = formatDisplayTitle(item.title);
            const pos = Number(item.last_position_seconds || 0);
            const dur = Number(item.duration_seconds || 0);
            const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
            const isSeries = Boolean(item.media_type === 'series' || item.series_name);
            return (
              <TouchableOpacity onPress={() => openDetail(item)} style={styles.card}>
                <View style={styles.posterBox}>
                  {posterUri ? (
                    <Image source={{ uri: posterUri }} style={styles.posterImg} resizeMode="cover" />
                  ) : (
                    <View style={styles.posterFallback}>
                      <Film size={28} color="#52525b" />
                    </View>
                  )}
                  <View style={[styles.typeBadge, isSeries ? styles.typeBadgeSeries : styles.typeBadgeMovie]}>
                    <Text style={styles.typeBadgeText}>{isSeries ? 'Series' : 'Movie'}</Text>
                  </View>
                  {(item.status === 'REMOTE_ONLY' || item.drive_file_id) && (
                    <View style={styles.cloudBadge}>
                      <Cloud size={11} color="#fafafa" />
                    </View>
                  )}
                  {(item.network || inferNetworkFromTitle(item.title)) ? (
                    <View style={{ position: 'absolute', bottom: pct > 0 ? 10 : 7, left: 7 }}>
                      <PlatformBadge network={item.network || inferNetworkFromTitle(item.title)} compact />
                    </View>
                  ) : null}
                  {pct > 0 && (
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${pct}%` }]} />
                    </View>
                  )}
                </View>
                <Text numberOfLines={1} style={styles.cardTitle}>
                  {title}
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
          }}
        />
      )}

      {/* Video Detail Modal */}
      <Modal
        visible={Boolean(selectedVideo)}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedVideo(null)}
      >
        {selectedVideo && (
          <View style={styles.sheetBackdrop}>
            <View style={styles.sheet}>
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
                <TouchableOpacity onPress={() => setSelectedVideo(null)} style={{ padding: 4 }}>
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
            </View>
          </View>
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
          <View style={styles.sheetBackdrop}>
            <View style={styles.sheet}>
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
                <TouchableOpacity onPress={() => setSelectedSeries(null)} style={{ padding: 4 }}>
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
            </View>
          </View>
        )}
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090b' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  logoBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: { color: '#fafafa', fontSize: 16, fontWeight: '800' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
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
  serverPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  serverPillText: { color: '#e4e4e7', fontSize: 11, fontWeight: '600' },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  dotOk: { backgroundColor: '#22c55e' },
  dotErr: { backgroundColor: '#ef4444' },
  dotIdle: { backgroundColor: '#a1a1aa' },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  controls: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6, gap: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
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
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  chipActive: { backgroundColor: '#fafafa', borderColor: '#fafafa' },
  chipText: { color: '#a1a1aa', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#09090b', fontWeight: '700' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  gridContent: { padding: 14, paddingBottom: 28, gap: 14 },
  gridRow: { gap: 12 },
  heroCard: {
    minHeight: 204,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#111118',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.22)',
    justifyContent: 'flex-end',
    marginBottom: 6,
  },
  heroBg: { ...StyleSheet.absoluteFillObject, opacity: 0.45 },
  heroScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(9,9,14,0.68)' },
  heroBodyRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: 16,
    gap: 12,
  },
  heroBody: { flex: 1, gap: 6 },
  heroEyebrowPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(167,139,250,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.35)',
  },
  heroEyebrow: { color: '#ddd6fe', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  heroTitle: { color: '#fafafa', fontSize: 21, fontWeight: '800' },
  heroMeta: { color: '#d4d4d8', fontSize: 12 },
  heroActions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  heroPosterThumb: {
    width: 92,
    aspectRatio: 2 / 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  card: { flex: 1, gap: 5 },
  posterBox: {
    aspectRatio: 2 / 3,
    borderRadius: 14,
    backgroundColor: '#18181b',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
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
  typeBadgeMovie: { backgroundColor: 'rgba(124,58,237,0.88)', borderColor: 'rgba(196,181,253,0.45)' },
  typeBadgeSeries: { backgroundColor: 'rgba(2,132,199,0.88)', borderColor: 'rgba(125,211,252,0.45)' },
  typeBadgeText: { color: '#ffffff', fontSize: 9, fontWeight: '800', textTransform: 'uppercase' },
  progressTrack: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.2)' },
  progressFill: { height: '100%', backgroundColor: '#fafafa' },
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
    backgroundColor: '#111114',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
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
  fixBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    gap: 10,
  },
  fixSearchRow: { flexDirection: 'row', gap: 8 },
  fixInput: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 10,
    color: '#fafafa',
    fontSize: 12,
  },
  smallPrimary: {
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
  },
  candRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  candThumb: { width: 34, aspectRatio: 2 / 3, borderRadius: 6 },
  shelfBlock: { gap: 10 },
  shelfTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shelfAccentBar: { width: 3, height: 15, borderRadius: 2, backgroundColor: '#a78bfa' },
  shelfTitle: { color: '#fafafa', fontSize: 16, fontWeight: '800' },
  shelfRow: { gap: 12 },
  shelfCard: { width: 122, gap: 5 },
  epBadge: {
    position: 'absolute',
    top: 7,
    left: 7,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.8)',
  },
  epBadgeText: { color: '#fafafa', fontSize: 10, fontWeight: '700' },
  onboardCard: {
    padding: 16,
    borderRadius: 20,
    backgroundColor: '#111114',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    gap: 12,
  },
  onboardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  onboardTitle: { color: '#fafafa', fontSize: 15, fontWeight: '800' },
  onboardSteps: { gap: 8 },
  onboardStepCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 3,
  },
  onboardStepTitle: { color: '#fafafa', fontSize: 13, fontWeight: '700' },
  onboardStepSub: { color: '#a1a1aa', fontSize: 11, lineHeight: 16 },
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
