import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Compass, Download, Film, Search, Sparkles, X } from 'lucide-react-native';
import { CatalogItem, CatalogStream } from '../types';
import { api } from '../services/api';

interface DiscoverScreenProps {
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

export const DiscoverScreen: React.FC<DiscoverScreenProps> = ({ onQueued, onNotify }) => {
  const [mediaType, setMediaType] = useState<'movie' | 'series'>('movie');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedTitle, setSelectedTitle] = useState<CatalogItem | null>(null);
  const [streams, setStreams] = useState<CatalogStream[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getCatalog({ type: mediaType, search: activeSearch, limit: 24 });
      setItems(res.items || []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [mediaType, activeSearch]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const openTitle = async (item: CatalogItem) => {
    setSelectedTitle(item);
    setStreams([]);
    setLoadingStreams(true);
    setSourceFilter('all');
    try {
      let targetId = item.id;
      if (item.type === 'series') {
        const meta = await api.getCatalogMeta('series', item.id).catch(() => ({ videos: [] }));
        const firstEp = (meta.videos || []).find((v) => Number(v.season || 0) > 0);
        targetId = firstEp?.id || `${item.id}:1:1`;
      }
      const res = await api.getCatalogStreams({ type: item.type, id: targetId });
      setStreams((res.streams || []).slice(0, 30));
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Could not load sources');
    } finally {
      setLoadingStreams(false);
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
    if (!s.infohash) return;
    const title = `${selectedTitle?.name || s.clean_name || 'Media'} (${s.quality || 'HD'})`;
    try {
      await api.downloadCatalogStream({
        infohash: s.infohash,
        file_idx: Number(s.file_idx || 0),
        title,
        filename: s.behavior_hints?.filename || s.release_title || '',
        poster_url: selectedTitle?.poster || undefined,
        sources: Array.isArray(s.sources) ? s.sources : [],
      });
      setSelectedTitle(null);
      onQueued(title);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Download failed');
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Compass size={20} color="#fafafa" />
            <Text style={styles.title}>Discover</Text>
          </View>
          <Text style={{ color: '#a1a1aa', fontSize: 11, marginTop: 2 }}>
            Tap any movie or show to add it to your library
          </Text>
        </View>
        <View style={styles.toggleRow}>
          {(['movie', 'series'] as const).map((t) => (
            <TouchableOpacity
              key={t}
              onPress={() => setMediaType(t)}
              style={[styles.toggleBtn, mediaType === t && styles.toggleActive]}
            >
              <Text style={[styles.toggleText, mediaType === t && styles.toggleTextActive]}>
                {t === 'movie' ? 'Movies' : 'Series'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color="#71717a" />
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            onSubmitEditing={() => setActiveSearch(searchInput.trim())}
            placeholder="Search movies & shows..."
            placeholderTextColor="#71717a"
            style={styles.searchInput}
          />
        </View>
        <TouchableOpacity onPress={() => setActiveSearch(searchInput.trim())} style={styles.searchGoBtn}>
          <Text style={styles.toggleTextActive}>Go</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#fafafa" />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          renderItem={({ item }) => (
            <TouchableOpacity onPress={() => openTitle(item)} style={styles.card}>
              <View style={styles.posterBox}>
                {item.poster ? (
                  <Image source={{ uri: item.poster }} style={styles.posterImg} resizeMode="cover" />
                ) : (
                  <View style={styles.posterFallback}>
                    <Film size={28} color="#52525b" />
                  </View>
                )}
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
        onRequestClose={() => setSelectedTitle(null)}
      >
        {selectedTitle && (
          <View style={styles.sheetBackdrop}>
            <View style={styles.sheet}>
              <View style={styles.sheetHeader}>
                <Text numberOfLines={1} style={styles.sheetTitle}>
                  {selectedTitle.name}
                </Text>
                <TouchableOpacity onPress={() => setSelectedTitle(null)}>
                  <X size={20} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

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
                    <TouchableOpacity onPress={() => queueStream(bestStream)} style={styles.smartBtn}>
                      <Download size={14} color="#09090b" />
                      <Text style={styles.toggleTextActive}>Get Best</Text>
                    </TouchableOpacity>
                  </View>
                );
              })()}

              {!loadingStreams && streams.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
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
                <ActivityIndicator size="large" color="#fafafa" style={{ marginVertical: 24 }} />
              ) : (
                <FlatList
                  data={filteredStreams}
                  keyExtractor={(_, idx) => String(idx)}
                  contentContainerStyle={{ gap: 8 }}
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
                            <Text numberOfLines={1} style={styles.cardTitle}>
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
                        <TouchableOpacity onPress={() => queueStream(item)} style={styles.dlBtn}>
                          <Text style={styles.toggleTextActive}>Download</Text>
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
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  title: { color: '#fafafa', fontSize: 18, fontWeight: '800' },
  toggleRow: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  toggleBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 9 },
  toggleActive: { backgroundColor: '#fafafa' },
  toggleText: { color: '#a1a1aa', fontSize: 12, fontWeight: '600' },
  toggleTextActive: { color: '#09090b', fontSize: 12, fontWeight: '700' },
  searchRow: { flexDirection: 'row', gap: 8, padding: 14, paddingBottom: 8 },
  searchBox: {
    flex: 1,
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
  searchGoBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  gridContent: { padding: 14, gap: 14 },
  gridRow: { gap: 12 },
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
  posterFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { color: '#fafafa', fontSize: 13, fontWeight: '600', flexShrink: 1 },
  cardMeta: { color: '#a1a1aa', fontSize: 11 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#111114',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    padding: 18,
    maxHeight: '85%',
    gap: 12,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  sheetTitle: { color: '#fafafa', fontSize: 16, fontWeight: '700', flex: 1 },
  smartBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  smartEyebrow: { color: '#d4d4d8', fontSize: 10, fontWeight: '700' },
  smartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#fafafa',
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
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
    backgroundColor: '#fafafa',
  },
});
