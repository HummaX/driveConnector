import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Cloud,
  Download,
  Film,
  Heart,
  KeyRound,
  Play,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react-native';
import { MetadataCandidate, PlayerLaunchRequest, VideoItem } from '../types';
import { api } from '../services/api';
import { getServerUrl } from '../services/serverConfig';
import { formatBytes, formatDisplayTitle, formatDuration, resolveAbsoluteUrl } from '../utils/format';
import { BrandLogo } from '../components/BrandLogo';

interface CinemaScreenProps {
  serverOnline: boolean | null;
  onOpenServerSetup: () => void;
  onOpenWebCode: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

type FilterType = 'all' | 'REMOTE_ONLY' | 'LOCAL_READY' | 'favorites';

export const CinemaScreen: React.FC<CinemaScreenProps> = ({
  serverOnline,
  onOpenServerSetup,
  onOpenWebCode,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterType>('all');
  const [search, setSearch] = useState('');
  const [selectedVideo, setSelectedVideo] = useState<VideoItem | null>(null);

  // Fix Match state
  const [fixOpen, setFixOpen] = useState(false);
  const [matchQuery, setMatchQuery] = useState('');
  const [searchingMatch, setSearchingMatch] = useState(false);
  const [candidates, setCandidates] = useState<MetadataCandidate[]>([]);

  const loadVideos = useCallback(async () => {
    try {
      const res = await api.listMedia({
        page: 1,
        limit: 50,
        status: filter === 'REMOTE_ONLY' || filter === 'LOCAL_READY' ? filter : undefined,
        search: search.trim() || undefined,
      });
      let items = res.items || [];
      if (filter === 'favorites') items = items.filter((v) => v.is_favorite);
      setVideos(items);
    } catch {
      // handled silently via serverOnline banner
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter, search]);

  useEffect(() => {
    loadVideos();
  }, [loadVideos]);

  const serverBase = getServerUrl();
  const hero = videos.find((v) => v.poster_url) || videos[0] || null;

  const openVideoInPlayer = (v: VideoItem, resumeSec?: number) => {
    const uri = api.getStreamUrl(v.video_id);
    const dlUrl = api.getDeviceDownloadUrl(v.video_id);
    onLaunchPlayer({
      uri,
      title: formatDisplayTitle(v.title),
      subtitle: `${v.resolution_tag || 'HD'} · ${formatBytes(v.file_size_bytes)}`,
      videoId: v.video_id,
      resumeSeconds: resumeSec ?? Number(v.last_position_seconds || 0),
      posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
      downloadUrl: dlUrl,
    });
  };

  const openDetail = (v: VideoItem) => {
    setSelectedVideo(v);
    setFixOpen(false);
    setCandidates([]);
    setMatchQuery(formatDisplayTitle(v.series_name || v.title));
  };

  const runSearchMatch = async () => {
    if (!selectedVideo || !matchQuery.trim()) return;
    setSearchingMatch(true);
    try {
      const res = await api.searchMetadataCandidates(selectedVideo.video_id, {
        q: matchQuery.trim(),
        mediaType: selectedVideo.media_type === 'series' ? 'series' : 'movie',
      });
      setCandidates(res.slice(0, 6));
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Match search failed');
    } finally {
      setSearchingMatch(false);
    }
  };

  const applyMatch = async (cand: MetadataCandidate) => {
    if (!selectedVideo) return;
    try {
      const updated = await api.enrichVideo(selectedVideo.video_id, {
        force: true,
        clean_title: cand.clean_title,
        poster_url: cand.poster_url || null,
        imdb_id: cand.imdb_id || null,
        imdb_rating: cand.imdb_rating || null,
        release_year: cand.release_year || null,
        overview: cand.overview || null,
        genres: cand.genres || [],
        media_type: cand.media_type || 'movie',
      });
      setSelectedVideo(updated);
      setFixOpen(false);
      onNotify(`Matched "${cand.clean_title}"`);
      loadVideos();
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to apply match');
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      {/* Clean Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBox}>
            <BrandLogo size={20} />
          </View>
          <Text style={styles.brandTitle}>Cloud Cinema</Text>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity onPress={onOpenWebCode} style={styles.serverPill}>
            <KeyRound size={13} color="#22c55e" />
            <Text style={styles.serverPillText}>Web Code</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onOpenServerSetup} style={styles.serverPill}>
            <View
              style={[
                styles.statusDot,
                serverOnline === true ? styles.dotOk : serverOnline === false ? styles.dotErr : styles.dotIdle,
              ]}
            />
            <Server size={13} color="#e4e4e7" />
            <Text style={styles.serverPillText}>
              {serverOnline === true ? 'Server' : serverOnline === false ? 'Offline' : 'Check'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={async () => {
              try {
                const res = await api.enrichLibrary();
                onNotify(`Matched ${res.enriched} titles`);
                loadVideos();
              } catch {
                onNotify('Server unreachable');
              }
            }}
            style={styles.iconBtn}
            accessibilityLabel="Auto-match posters"
          >
            <Sparkles size={16} color="#fafafa" />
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
              { id: 'all', label: 'All' },
              { id: 'REMOTE_ONLY', label: 'Cloud' },
              { id: 'LOCAL_READY', label: 'Local' },
              { id: 'favorites', label: 'Favorites' },
            ] as const
          ).map((c) => (
            <TouchableOpacity
              key={c.id}
              onPress={() => setFilter(c.id)}
              style={[styles.chip, filter === c.id && styles.chipActive]}
            >
              <Text style={[styles.chipText, filter === c.id && styles.chipTextActive]}>{c.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Main Content */}
      {serverOnline === false && videos.length === 0 ? (
        <View style={styles.offlineCard}>
          <Text style={styles.offlineTitle}>Server Unreachable</Text>
          <Text style={styles.offlineText}>
            Your VM may be migrating or offline. Update your domain/IP or use the Brave Browser &amp; Offline Downloads tabs.
          </Text>
          <View style={styles.offlineBtns}>
            <TouchableOpacity onPress={onOpenServerSetup} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Change Server URL</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setRefreshing(true);
                loadVideos();
              }}
              style={styles.secondaryBtn}
            >
              <RefreshCw size={14} color="#fafafa" />
              <Text style={styles.secondaryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#fafafa" />
        </View>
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
          ListHeaderComponent={
            hero ? (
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
                          : 'Play in UC Player'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => openDetail(hero)} style={styles.secondaryBtn}>
                      <Text style={styles.secondaryBtnText}>Details</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            ) : null
          }
          renderItem={({ item }) => {
            const posterUri = resolveAbsoluteUrl(serverBase, item.poster_url);
            const title = formatDisplayTitle(item.title);
            const pos = Number(item.last_position_seconds || 0);
            const dur = Number(item.duration_seconds || 0);
            const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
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
                  {(item.status === 'REMOTE_ONLY' || item.drive_file_id) && (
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

      {/* Detail + Fix Match Modal */}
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
                  <Text numberOfLines={2} style={styles.sheetTitle}>
                    {formatDisplayTitle(selectedVideo.title)}
                  </Text>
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
                    {selectedVideo.overview || 'Stream in UC Gesture Player or save offline to your phone.'}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setSelectedVideo(null)} style={{ padding: 4 }}>
                  <X size={20} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={styles.detailActions}>
                <TouchableOpacity
                  onPress={() => {
                    const target = selectedVideo;
                    setSelectedVideo(null);
                    openVideoInPlayer(target);
                  }}
                  style={[styles.primaryBtn, { flex: 1 }]}
                >
                  <Play size={14} color="#09090b" />
                  <Text style={styles.primaryBtnText}>Play in UC Player</Text>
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
                  onPress={() => {
                    const next = !fixOpen;
                    setFixOpen(next);
                    if (next && candidates.length === 0) runSearchMatch();
                  }}
                  style={styles.smallBtn}
                >
                  <Wand2 size={13} color="#fafafa" />
                  <Text style={styles.smallBtnText}>Fix Match</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    Alert.alert('Delete Video', `Remove "${formatDisplayTitle(selectedVideo.title)}" from server?`, [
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

              {fixOpen && (
                <View style={styles.fixBox}>
                  <View style={styles.fixSearchRow}>
                    <TextInput
                      value={matchQuery}
                      onChangeText={setMatchQuery}
                      placeholder="Movie or TV title..."
                      placeholderTextColor="#71717a"
                      style={styles.fixInput}
                    />
                    <TouchableOpacity onPress={runSearchMatch} disabled={searchingMatch} style={styles.smallPrimary}>
                      <Text style={styles.primaryBtnText}>{searchingMatch ? '...' : 'Search'}</Text>
                    </TouchableOpacity>
                  </View>
                  <ScrollView style={{ maxHeight: 160 }}>
                    {candidates.map((c, idx) => (
                      <View key={`${c.clean_title}-${idx}`} style={styles.candRow}>
                        {c.poster_url ? (
                          <Image source={{ uri: c.poster_url }} style={styles.candThumb} />
                        ) : null}
                        <View style={{ flex: 1 }}>
                          <Text numberOfLines={1} style={styles.cardTitle}>
                            {c.clean_title}
                          </Text>
                          <Text style={styles.cardMeta}>
                            {[c.release_year || '', c.imdb_rating ? `★ ${c.imdb_rating}` : ''].filter(Boolean).join(' · ')}
                          </Text>
                        </View>
                        <TouchableOpacity onPress={() => applyMatch(c)} style={styles.smallPrimary}>
                          <Text style={styles.primaryBtnText}>Apply</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </ScrollView>
                </View>
              )}
            </View>
          </View>
        )}
      </Modal>
    </SafeAreaView>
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
    paddingHorizontal: 14,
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
    height: 210,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#111114',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'flex-end',
    marginBottom: 6,
  },
  heroBg: { ...StyleSheet.absoluteFillObject, opacity: 0.55 },
  heroScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(9,9,11,0.58)' },
  heroBody: { padding: 16, gap: 6 },
  heroEyebrow: { color: '#a1a1aa', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  heroTitle: { color: '#fafafa', fontSize: 20, fontWeight: '800' },
  heroMeta: { color: '#d4d4d8', fontSize: 12 },
  heroActions: { flexDirection: 'row', gap: 10, marginTop: 6 },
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
    top: 8,
    left: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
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
});
