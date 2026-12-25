import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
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
import { Image } from 'expo-image';
import { Check, Compass, Download, ExternalLink, Film, Play, Search, Sparkles, X } from 'lucide-react-native';
import { CatalogItem, CatalogStream, VideoItem } from '../types';
import { api } from '../services/api';
import { formatDisplayTitle } from '../utils/format';
import { PlatformBadge } from '../components/PlatformBadge';
import { LinearFade } from '../components/ui/LinearFade';
import { PosterSkeletonGrid } from '../components/ui/PosterSkeletonGrid';
import { FONTS, TABULAR_NUMS } from '../theme/typography';

const DISCOVER_TOP_FADE_COLORS = ['rgba(0,0,0,0.45)', 'rgba(0,0,0,0)'] as const;
const DISCOVER_TOP_FADE_STYLE = { bottom: '68%' } as const;
const DISCOVER_BOTTOM_FADE_COLORS = ['rgba(0,0,0,0)', 'rgba(0,0,0,0.68)'] as const;
const DISCOVER_BOTTOM_FADE_STYLE = { top: '58%' } as const;

interface DiscoverScreenProps {
  libraryVideos?: VideoItem[];
  onPlayLibraryVideo?: (v: VideoItem) => void;
  onQueued: (title: string) => void;
  onNotify: (msg: string) => void;
}

type SourceFilter = 'all' | 'healthy' | '4k' | '1080p';

function matchesQuality(s: CatalogStream, tag: '4k' | '1080p'): boolean {
  const text = `${s.quality || ''} ${s.clean_name || ''} ${s.title || ''}`;
  return tag === '4k' ? /(?:4k|2160p)/i.test(text) : /1080p/i.test(text);
}

function getSpeedLabel(seeds: number): { text: string; good: boolean } {
  if (seeds >= 30) return { text: 'Fast', good: true };
  if (seeds >= 5) return { text: 'Good', good: true };
  if (seeds > 0) return { text: 'Slow', good: false };
  return { text: 'No sources', good: false };
}

function interleaveCatalog(movies: CatalogItem[], shows: CatalogItem[]): CatalogItem[] {
  const out: CatalogItem[] = [];
  const seen = new Set<string>();
  const maxLen = Math.max(movies.length, shows.length);
  for (let i = 0; i < maxLen; i++) {
    for (const item of [movies[i], shows[i]]) {
      if (!item) continue;
      const k = `${item.type}:${item.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(item);
    }
  }
  return out;
}

export const DiscoverScreen: React.FC<DiscoverScreenProps> = React.memo(({
  libraryVideos = [],
  onPlayLibraryVideo,
  onQueued,
  onNotify,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fallbackLib, setFallbackLib] = useState<VideoItem[]>([]);

  const [selectedTitle, setSelectedTitle] = useState<CatalogItem | null>(null);
  const [seriesEpisodes, setSeriesEpisodes] = useState<Array<{ id: string; season: number; episode: number; title?: string }>>([]);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [selectedEpId, setSelectedEpId] = useState('');
  const [seasonPackLoading, setSeasonPackLoading] = useState(false);
  const [streams, setStreams] = useState<CatalogStream[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [queuingHash, setQueuingHash] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'movie' | 'series'>('all');

  const catalogReqIdRef = useRef(0);
  const streamsReqIdRef = useRef(0);
  const openTitleReqIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const filteredItems = useMemo(() => {
    if (typeFilter === 'all') return items;
    return items.filter((item) => item.type === typeFilter);
  }, [items, typeFilter]);

  useEffect(() => {
    if (libraryVideos.length === 0) {
      api.listMedia({ page: 1, limit: 100 }).then((r) => setFallbackLib(r.items || [])).catch(() => {});
    }
  }, [libraryVideos.length]);

  const effectiveLibrary = libraryVideos.length > 0 ? libraryVideos : fallbackLib;

  const loadCatalog = useCallback(async (isRefresh = false) => {
    const reqId = ++catalogReqIdRef.current;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [movieRes, seriesRes] = await Promise.all([
        api.getCatalog({ type: 'movie', search: activeSearch, limit: 16 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.getCatalog({ type: 'series', search: activeSearch, limit: 16 }).catch(() => ({ items: [] as CatalogItem[] })),
      ]);
      if (reqId !== catalogReqIdRef.current) return;
      setItems(interleaveCatalog(movieRes.items || [], seriesRes.items || []));
    } catch {
      if (reqId === catalogReqIdRef.current) setItems([]);
    } finally {
      if (reqId === catalogReqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [activeSearch]);

  useEffect(() => {
    loadCatalog(false);
  }, [loadCatalog]);

  const fetchStreamsFor = useCallback(
    async (type: 'movie' | 'series', targetId: string) => {
      const reqId = ++streamsReqIdRef.current;
      setLoadingStreams(true);
      setStreams([]);
      try {
        const res = await api.getCatalogStreams({ type, id: targetId });
        if (reqId !== streamsReqIdRef.current) return;
        setStreams((res.streams || []).slice(0, 30));
      } catch (err: unknown) {
        if (reqId === streamsReqIdRef.current) {
          onNotify(err instanceof Error ? err.message : 'Could not load sources');
        }
      } finally {
        if (reqId === streamsReqIdRef.current) {
          setLoadingStreams(false);
        }
      }
    },
    [onNotify]
  );

  const openTitle = async (item: CatalogItem) => {
    const reqId = ++openTitleReqIdRef.current;
    streamsReqIdRef.current += 1;
    setSelectedTitle(item);
    setStreams([]);
    setSeriesEpisodes([]);
    setSelectedSeason(1);
    setSelectedEpId('');
    setLoadingStreams(true);
    setSourceFilter('all');
    try {
      let targetId = item.id;
      if (item.type === 'series') {
        const meta = await api
          .getCatalogMeta('series', item.id)
          .catch(() => ({ seasons: [], episodes: [], videos: [], network: null }));
        if (reqId !== openTitleReqIdRef.current) return;
        if (meta.network && !item.network) {
          setSelectedTitle((prev) => (prev && prev.id === item.id ? { ...prev, network: meta.network } : prev));
        }
        const rawEps = meta.episodes || meta.videos || [];
        let eps = rawEps
          .filter((v) => Number(v.season || 0) > 0)
          .map((v) => ({
            id: v.id,
            season: Number(v.season),
            episode: Number(v.episode),
            title: v.title || v.name,
          }))
          .sort((a, b) => a.season - b.season || a.episode - b.episode);
        if (eps.length === 0 && Array.isArray(meta.seasons) && meta.seasons.length > 0) {
          eps = meta.seasons
            .filter((s) => Number(s) > 0)
            .map((s) => ({
              id: `${item.id}:${Number(s)}:1`,
              season: Number(s),
              episode: 1,
              title: `Episode 1`,
            }));
        }
        setSeriesEpisodes(eps);
        if (eps.length > 0) {
          setSelectedSeason(eps[0].season);
          setSelectedEpId(eps[0].id);
          targetId = eps[0].id;
        } else {
          targetId = `${item.id}:1:1`;
          setSelectedEpId(targetId);
        }
      }
      if (reqId === openTitleReqIdRef.current) {
        await fetchStreamsFor(item.type, targetId);
      }
    } catch (err: unknown) {
      if (reqId === openTitleReqIdRef.current) {
        onNotify(err instanceof Error ? err.message : 'Could not load sources');
        setLoadingStreams(false);
      }
    }
  };

  const seriesSeasons = useMemo(
    () => [...new Set(seriesEpisodes.map((e) => e.season))].sort((a, b) => a - b),
    [seriesEpisodes]
  );

  const seasonEpCount = useMemo(
    () => seriesEpisodes.filter((e) => e.season === selectedSeason).length,
    [seriesEpisodes, selectedSeason]
  );

  const selectedSeasonEpisodes = useMemo(
    () => seriesEpisodes.filter((e) => e.season === selectedSeason),
    [seriesEpisodes, selectedSeason]
  );

  const matchedLibraryItem = useMemo(() => {
    if (!selectedTitle) return null;
    const tName = selectedTitle.name.trim().toLowerCase();
    return (
      effectiveLibrary.find(
        (v) =>
          (v.imdb_id && v.imdb_id === selectedTitle.id) ||
          (v.series_name && v.series_name.trim().toLowerCase() === tName) ||
          formatDisplayTitle(v.title).trim().toLowerCase() === tName
      ) || null
    );
  }, [selectedTitle, effectiveLibrary]);

  const similarItems = useMemo(() => {
    if (!selectedTitle) return [];
    const targetGenres = new Set((selectedTitle.genres || []).map((g) => g.toLowerCase()));
    const others = items.filter((i) => i.id !== selectedTitle.id);
    if (targetGenres.size === 0) return others.slice(0, 6);
    return others
      .map((it) => ({
        it,
        score: (it.genres || []).filter((g) => targetGenres.has(g.toLowerCase())).length,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((x) => x.it);
  }, [selectedTitle, items]);

  const dismissTitleSheet = useCallback(() => {
    openTitleReqIdRef.current += 1;
    streamsReqIdRef.current += 1;
    setSelectedTitle(null);
    setLoadingStreams(false);
  }, []);

  const handleDownloadSeasonPack = async () => {
    if (!selectedTitle) return;
    setSeasonPackLoading(true);
    try {
      const res = await api.downloadSeasonPack({
        imdb_id: selectedTitle.id,
        series_name: selectedTitle.name,
        season: selectedSeason,
        poster_url: selectedTitle.poster || undefined,
      });
      setSelectedTitle(null);
      onQueued(`${selectedTitle.name} Season ${selectedSeason} (${res.queued_count} eps)`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Season pack failed');
    } finally {
      setSeasonPackLoading(false);
    }
  };

  const bestStream = useMemo(() => {
    const healthy = streams.filter((s) => Number(s.seeds ?? 0) > 0);
    if (healthy.length === 0) return null;
    return [...healthy].sort((a, b) => Number(b.seeds ?? 0) - Number(a.seeds ?? 0))[0];
  }, [streams]);

  const filteredStreams = useMemo(() => {
    if (sourceFilter === 'healthy') return streams.filter((s) => Number(s.seeds ?? 0) > 0);
    if (sourceFilter === '4k') return streams.filter((s) => matchesQuality(s, '4k'));
    if (sourceFilter === '1080p') return streams.filter((s) => matchesQuality(s, '1080p'));
    return streams;
  }, [streams, sourceFilter]);

  const queueStream = async (s: CatalogStream) => {
    if (!s.infohash || queuingHash) return;
    setQueuingHash(s.infohash);
    const epObj =
      selectedTitle?.type === 'series'
        ? seriesEpisodes.find((e) => e.id === selectedEpId) || selectedSeasonEpisodes[0]
        : undefined;
    const epTag = epObj
      ? ` S${String(epObj.season).padStart(2, '0')}E${String(epObj.episode).padStart(2, '0')}`
      : '';
    const title = `${selectedTitle?.name || s.clean_name || 'Media'}${epTag} (${s.quality || 'HD'})`;
    try {
      const res = await api.downloadCatalogStream({
        infohash: s.infohash,
        file_idx: Number(s.file_idx || 0),
        title,
        filename: s.behavior_hints?.filename || s.release_title || '',
        poster_url: selectedTitle?.poster || undefined,
        imdb_id: selectedTitle?.id,
        media_type: selectedTitle?.type,
        series_name: selectedTitle?.type === 'series' ? selectedTitle.name : undefined,
        season_number: epObj?.season,
        episode_number: epObj?.episode,
        network: selectedTitle?.network || undefined,
        sources: Array.isArray(s.sources) ? s.sources : [],
      });
      if (!mountedRef.current) return;
      if (res.already_ready || res.already_queued || res.duplicate) {
        onNotify(res.message || 'Already in your library');
        return;
      }
      setSelectedTitle(null);
      onQueued(title);
    } catch (err: unknown) {
      if (mountedRef.current) {
        onNotify(err instanceof Error ? err.message : 'Download failed');
      }
    } finally {
      if (mountedRef.current) setQueuingHash(null);
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Compass size={13} color="#86efac" />
            <Text style={styles.eyebrow}>GLOBAL CATALOG</Text>
          </View>
          <Text style={styles.title}>Explore Cinema</Text>
        </View>
      </View>

      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color="#86efac" />
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            onSubmitEditing={() => setActiveSearch(searchInput.trim())}
            returnKeyType="search"
            placeholder="Search movies, shows, actors..."
            placeholderTextColor="#64748b"
            style={styles.searchInput}
          />
          {searchInput.length > 0 && (
            <TouchableOpacity
              onPress={() => {
                setSearchInput('');
                setActiveSearch('');
              }}
              hitSlop={6}
            >
              <X size={15} color="#94a3b8" />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={() => setActiveSearch(searchInput.trim())} style={styles.searchGoBtn}>
            <Text style={styles.toggleTextActive}>Go</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.typeFilterTrack}>
        {(
          [
            { id: 'all', label: 'All Titles' },
            { id: 'movie', label: 'Movies' },
            { id: 'series', label: 'Series' },
          ] as const
        ).map(({ id, label }) => {
          const active = typeFilter === id;
          return (
            <TouchableOpacity
              key={id}
              onPress={() => setTypeFilter(id)}
              style={[styles.typeChip, active && styles.typeChipActive]}
            >
              <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <PosterSkeletonGrid columns={2} count={6} />
      ) : (
        <FlatList
          data={filteredItems}
          keyExtractor={(item) => `${item.type}-${item.id}`}
          numColumns={2}
          removeClippedSubviews
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={5}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadCatalog(true)}
              tintColor="#86efac"
              colors={['#86efac']}
              progressBackgroundColor="#121416"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No movies or shows found</Text>
              <Text style={styles.cardMeta}>
                {activeSearch ? 'Try another search or clear your filter.' : 'Pull down to refresh the catalog.'}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  if (activeSearch) {
                    setSearchInput('');
                    setActiveSearch('');
                  } else {
                    loadCatalog(true);
                  }
                }}
                style={styles.searchGoBtn}
              >
                <Text style={styles.toggleTextActive}>{activeSearch ? 'Clear Search' : 'Retry'}</Text>
              </TouchableOpacity>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity onPress={() => openTitle(item)} style={styles.card}>
              <View style={styles.posterBox}>
                {item.poster ? (
                  <Image source={{ uri: item.poster }} style={styles.posterImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                ) : (
                  <View style={styles.posterFallback}>
                    <Film size={28} color="#52525b" />
                  </View>
                )}
                <LinearFade colors={DISCOVER_TOP_FADE_COLORS} style={DISCOVER_TOP_FADE_STYLE} />
                <LinearFade colors={DISCOVER_BOTTOM_FADE_COLORS} style={DISCOVER_BOTTOM_FADE_STYLE} />
                <View style={[styles.typeBadge, item.type === 'series' ? styles.typeBadgeSeries : styles.typeBadgeMovie]}>
                  <Text style={styles.typeBadgeText}>{item.type === 'series' ? 'Series' : 'Movie'}</Text>
                </View>
                {item.network ? (
                  <View style={{ position: 'absolute', bottom: 7, left: 7 }}>
                    <PlatformBadge network={item.network} compact />
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={1} style={styles.cardTitle}>
                {item.name}
              </Text>
              <Text numberOfLines={1} style={styles.cardMeta}>
                {[item.release_info, item.imdb_rating ? `★ ${item.imdb_rating}` : ''].filter(Boolean).join(' · ')}
              </Text>
            </TouchableOpacity>
          )}
        />
      )}

      {/* Smart Download + Torrent Sources Bottom Sheet */}
      <Modal
        visible={Boolean(selectedTitle)}
        animationType="slide"
        transparent
        onRequestClose={dismissTitleSheet}
      >
        {selectedTitle && (
          <View style={styles.sheetBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={dismissTitleSheet} />
            <View style={styles.sheet}>
              <View style={styles.sheetHeader}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Text numberOfLines={1} style={[styles.sheetTitle, { flexShrink: 1 }]}>
                      {selectedTitle.name}
                    </Text>
                    {selectedTitle.network ? <PlatformBadge network={selectedTitle.network} compact={false} /> : null}
                  </View>
                  <Text style={styles.cardMeta}>
                    {[
                      selectedTitle.type.toUpperCase(),
                      selectedTitle.release_info,
                      selectedTitle.imdb_rating ? `★ ${selectedTitle.imdb_rating}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <TouchableOpacity onPress={dismissTitleSheet}>
                  <X size={20} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={styles.metaActionsRow}>
                {matchedLibraryItem && (
                  <TouchableOpacity
                    onPress={() => {
                      dismissTitleSheet();
                      onPlayLibraryVideo?.(matchedLibraryItem);
                    }}
                    style={styles.inLibPill}
                  >
                    <Check size={12} color="#4ade80" />
                    <Text style={styles.inLibText}>In Library</Text>
                    {onPlayLibraryVideo && (
                      <View style={styles.inLibPlayChip}>
                        <Play size={10} color="#09090b" fill="#09090b" />
                        <Text style={styles.inLibPlayText}>Play Now</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={() =>
                    Linking.openURL(
                      `https://www.youtube.com/results?search_query=${encodeURIComponent(
                        `${selectedTitle.name} ${selectedTitle.release_info || ''} official trailer`.trim()
                      )}`
                    ).catch(() => onNotify('Could not open trailer link'))
                  }
                  style={styles.trailerBtn}
                >
                  <ExternalLink size={12} color="#fafafa" />
                  <Text style={styles.trailerBtnText}>Watch Trailer</Text>
                </TouchableOpacity>
              </View>

              {selectedTitle.type === 'series' && (
                <View style={{ gap: 8 }}>
                  {seriesSeasons.length > 0 && (
                    <>
                      <ScrollView horizontal style={{ flexGrow: 0, flexShrink: 0 }} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                        {seriesSeasons.map((s) => (
                          <TouchableOpacity
                            key={s}
                            onPress={() => {
                              setSelectedSeason(s);
                              const firstEp = seriesEpisodes.find((e) => e.season === s);
                              if (firstEp) {
                                setSelectedEpId(firstEp.id);
                                fetchStreamsFor('series', firstEp.id);
                              }
                            }}
                            style={[styles.filterChip, selectedSeason === s && styles.toggleActive]}
                          >
                            <Text style={[styles.toggleText, selectedSeason === s && styles.toggleTextActive]}>
                              Season {s}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>

                      {selectedSeasonEpisodes.length > 0 && (
                        <ScrollView horizontal style={{ flexGrow: 0, flexShrink: 0 }} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                          {selectedSeasonEpisodes.map((ep) => (
                            <TouchableOpacity
                              key={ep.id}
                              onPress={() => {
                                setSelectedEpId(ep.id);
                                fetchStreamsFor('series', ep.id);
                              }}
                              style={[styles.filterChip, selectedEpId === ep.id && styles.toggleActive]}
                            >
                              <Text style={[styles.toggleText, selectedEpId === ep.id && styles.toggleTextActive]}>
                                E{String(ep.episode).padStart(2, '0')}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </ScrollView>
                      )}
                    </>
                  )}

                  <TouchableOpacity
                    disabled={seasonPackLoading}
                    onPress={handleDownloadSeasonPack}
                    style={styles.seasonPackBtn}
                  >
                    <Download size={14} color="#fafafa" />
                    <Text style={styles.seasonPackText}>
                      {seasonPackLoading
                        ? `Queuing Season ${selectedSeason}...`
                        : `Download Full Season ${selectedSeason}${seasonEpCount > 0 ? ` (${seasonEpCount} eps)` : ''}`}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {!loadingStreams && bestStream && (() => {
                const bestSeeds = Number(bestStream.seeds ?? 0);
                const bestSpeed = getSpeedLabel(bestSeeds);
                return (
                  <View style={styles.smartBox}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Sparkles size={12} color="#e4e4e7" />
                        <Text style={styles.smartEyebrow}>BEST QUALITY (RECOMMENDED)</Text>
                      </View>
                      <Text numberOfLines={1} style={styles.cardTitle}>
                        {bestStream.clean_name || selectedTitle.name}
                      </Text>
                      <View style={styles.badgeRow}>
                        <View style={bestSpeed.good ? styles.seedBadge : styles.leechBadge}>
                          <Text style={bestSpeed.good ? styles.seedText : styles.leechText}>
                            {bestSpeed.text} · ▲ {bestSeeds}
                          </Text>
                        </View>
                        {bestStream.size ? (
                          <View style={styles.neutralBadge}>
                            <Text style={styles.neutralText}>{bestStream.size}</Text>
                          </View>
                        ) : null}
                      </View>
                    </View>
                    <TouchableOpacity
                      disabled={Boolean(queuingHash)}
                      onPress={() => queueStream(bestStream)}
                      style={[styles.smartBtn, queuingHash ? { opacity: 0.6 } : null]}
                    >
                      <Download size={14} color="#09090b" />
                      <Text style={styles.toggleTextActive}>
                        {queuingHash && queuingHash === bestStream.infohash ? 'Queuing...' : 'Get Best'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })()}

              {!loadingStreams && streams.length > 0 && (
                <ScrollView horizontal style={{ flexGrow: 0, flexShrink: 0 }} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {(
                    [
                      { id: 'all', label: `All (${streams.length})` },
                      { id: 'healthy', label: 'Fast & Healthy' },
                      { id: '4k', label: '4K' },
                      { id: '1080p', label: '1080p' },
                    ] as const
                  ).map((c) => (
                    <TouchableOpacity
                      key={c.id}
                      onPress={() => setSourceFilter(c.id)}
                      style={[styles.filterChip, sourceFilter === c.id && styles.toggleActive]}
                    >
                      <Text style={[styles.toggleText, sourceFilter === c.id && styles.toggleTextActive]}>
                        {c.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}

              {loadingStreams ? (
                <ActivityIndicator size="large" color="#86efac" style={{ marginVertical: 24 }} />
              ) : (
                <FlatList
                  data={filteredStreams}
                  keyExtractor={(s, idx) => `${s.infohash || 's'}-${s.file_idx ?? 0}-${idx}`}
                  nestedScrollEnabled
                  overScrollMode="always"
                  contentContainerStyle={{ gap: 8, paddingBottom: 8 }}
                  ListEmptyComponent={
                    <View style={{ paddingVertical: 20, alignItems: 'center', gap: 4 }}>
                      <Text style={styles.cardTitle}>No matching sources</Text>
                      <Text style={styles.cardMeta}>
                        {streams.length > 0
                          ? 'Try switching the filter back to All Sources.'
                          : 'No playable torrent streams returned for this title.'}
                      </Text>
                    </View>
                  }
                  ListFooterComponent={
                    similarItems.length > 0 ? (
                      <View style={{ marginTop: 10, gap: 8 }}>
                        <Text style={styles.smartEyebrow}>SIMILAR TITLES</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                          {similarItems.map((sim) => (
                            <TouchableOpacity
                              key={sim.id}
                              onPress={() => openTitle(sim)}
                              style={{ width: 84, gap: 4 }}
                            >
                              <View style={[styles.posterBox, { borderRadius: 10 }]}>
                                {sim.poster ? (
                                  <Image source={{ uri: sim.poster }} style={styles.posterImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                                ) : (
                                  <View style={styles.posterFallback}>
                                    <Film size={18} color="#52525b" />
                                  </View>
                                )}
                              </View>
                              <Text numberOfLines={1} style={styles.cardMeta}>
                                {sim.name}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </ScrollView>
                      </View>
                    ) : null
                  }
                  renderItem={({ item }) => {
                    const seeds = Math.max(0, Number(item.seeds ?? 0));
                    const leechers = Math.max(0, Number(item.leechers ?? 0));
                    const healthy = seeds > 0;
                    const speedTag = getSpeedLabel(seeds);
                    return (
                      <View style={[styles.sourceRow, healthy ? styles.rowOk : styles.rowDead]}>
                        <View style={{ flex: 1, gap: 5 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <View style={[styles.dot, healthy ? styles.dotGreen : styles.dotRed]} />
                            <Text numberOfLines={1} style={[styles.cardTitle, { flex: 1 }]}>
                              {item.clean_name || item.release_title || 'HD Stream'}
                            </Text>
                          </View>
                          <View style={styles.badgeRow}>
                            <View style={speedTag.good ? styles.seedBadge : styles.leechBadge}>
                              <Text style={speedTag.good ? styles.seedText : styles.leechText}>
                                {speedTag.text} · ▲ {seeds}
                              </Text>
                            </View>
                            <View style={styles.leechBadge}>
                              <Text style={styles.leechText}>▼ {leechers}</Text>
                            </View>
                            {item.size ? (
                              <View style={styles.neutralBadge}>
                                <Text style={styles.neutralText}>{item.size}</Text>
                              </View>
                            ) : null}
                          </View>
                        </View>
                        <TouchableOpacity
                          disabled={Boolean(queuingHash)}
                          onPress={() => queueStream(item)}
                          style={[styles.dlBtn, queuingHash ? { opacity: 0.6 } : null]}
                        >
                          <Text style={styles.toggleTextActive}>
                            {queuingHash && queuingHash === item.infohash ? 'Queuing...' : 'Download'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    );
                  }}
                />
              )}
            </View>
          </View>
        )}
      </Modal>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#090a0b' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 6,
  },
  eyebrow: { color: '#86efac', fontSize: 9.5, fontFamily: FONTS.extrabold, letterSpacing: 1.6 },
  title: { color: '#f8fafc', fontSize: 24, fontFamily: FONTS.extrabold, letterSpacing: -0.6, marginTop: 2 },
  toggleActive: { backgroundColor: '#86efac' },
  toggleText: { color: '#94a3b8', fontSize: 12, fontFamily: FONTS.semibold },
  toggleTextActive: { color: '#090a0b', fontSize: 12, fontFamily: FONTS.extrabold },
  searchRow: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 48,
    borderRadius: 999,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.24)',
    paddingLeft: 16,
    paddingRight: 5,
  },
  searchInput: { flex: 1, color: '#f8fafc', fontSize: 13.5 },
  searchGoBtn: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: '#86efac',
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeFilterTrack: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 4,
    borderRadius: 999,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    gap: 4,
  },
  typeFilterRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 6,
  },
  typeChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 999,
  },
  typeChipActive: {
    backgroundColor: '#86efac',
  },
  typeChipText: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  typeChipTextActive: { color: '#090a0b', fontWeight: '800' },
  gridContent: { padding: 14, gap: 14 },
  gridRow: { gap: 12 },
  card: { flex: 1, maxWidth: '48.5%', gap: 5 },
  emptyCard: {
    marginTop: 20,
    padding: 24,
    borderRadius: 20,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.2)',
    alignItems: 'center',
    gap: 10,
  },
  emptyTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '700' },
  posterBox: {
    aspectRatio: 2 / 3,
    borderRadius: 16,
    backgroundColor: '#121416',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  posterImg: { width: '100%', height: '100%' },
  posterFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  typeBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  typeBadgeMovie: { backgroundColor: 'rgba(14,116,144,0.94)', borderColor: 'rgba(165,243,252,0.5)' },
  typeBadgeSeries: { backgroundColor: 'rgba(99,102,241,0.9)', borderColor: 'rgba(165,180,252,0.5)' },
  typeBadgeText: { color: '#ffffff', fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  cardTitle: { color: '#f8fafc', fontSize: 13, fontWeight: '600', flexShrink: 1 },
  cardMeta: { color: '#94a3b8', fontSize: 11 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.82)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#121416',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderColor: 'rgba(134,239,172,0.25)',
    padding: 18,
    maxHeight: '85%',
    gap: 12,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  sheetTitle: { color: '#f8fafc', fontSize: 16, fontWeight: '700', flex: 1 },
  smartBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(134,239,172,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.34)',
  },
  smartEyebrow: { color: '#dcfce7', fontSize: 10, fontWeight: '800' },
  smartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 11,
    backgroundColor: '#86efac',
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#1a1d20',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#1a1d20',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    borderLeftWidth: 3,
  },
  rowOk: { borderLeftColor: '#22c55e' },
  rowDead: { borderLeftColor: '#ef4444' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  dotGreen: { backgroundColor: '#22c55e' },
  dotRed: { backgroundColor: '#ef4444' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  seedBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(34,197,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(34,197,94,0.35)',
  },
  seedText: { color: '#4ade80', fontSize: 10, fontWeight: '700' },
  leechBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
  },
  leechText: { color: '#f87171', fontSize: 10, fontWeight: '700' },
  neutralBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  neutralText: { color: '#d4d4d8', fontSize: 10, fontWeight: '600' },
  dlBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#86efac',
  },
  metaActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  inLibPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(34,197,94,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(34,197,94,0.35)',
  },
  inLibText: { color: '#4ade80', fontSize: 11, fontWeight: '700' },
  inLibPlayChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#fafafa',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
  },
  inLibPlayText: {
    color: '#09090b',
    fontSize: 10,
    fontWeight: '800',
  },
  trailerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  trailerBtnText: { color: '#fafafa', fontSize: 11, fontWeight: '600' },
  seasonPackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  seasonPackText: { color: '#fafafa', fontSize: 12, fontWeight: '700' },
});
