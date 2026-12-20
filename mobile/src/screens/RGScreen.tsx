import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Eye,
  Flame,
  Heart,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Volume2,
  X,
} from 'lucide-react-native';
import { PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import {
  fetchRgFeed,
  fetchRgSuggestions,
  fetchRgTrendingTags,
  RgSortOrder,
} from '../services/redgifs';
import { formatDuration } from '../utils/format';
import {
  formatCompactCount,
  getRgMediaHeaders,
  isTransScopedTag,
  RG_TRANS_PRESETS,
  RG_TRANS_QUICK_TAGS,
  RgGifItem,
  RgNicheItem,
  RgPresetCategory,
  RgTagItem,
} from '../utils/redgifsParser';
import { RgFeedModal } from '../components/RgFeedModal';
import { SkeletonLoader } from '../components/SkeletonLoader';
import { rgPreloadCache } from '../services/rgPreloadCache';
import { computePreloadTargets } from '../utils/rgPreloadQueue';

const RG_FAVORITES_KEY = 'cc_rg_favorites_v1';
const RG_TRANS_FOCUS_KEY = 'cc_rg_trans_focus_v1';
const RG_FOLLOWED_KEY = 'cc_rg_followed_v1';

interface RGScreenProps {
  panicNonce?: number;
  onOpenBrowserUrl?: (url: string) => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

type RgMode = RgSortOrder | 'following' | 'saved';

const RgGridCard = React.memo(
  ({
    item,
    index,
    isFavorited,
    cardWidth,
    posterHeight,
    onOpen,
    onToggleFavorite,
    onSelectCreator,
  }: {
    item: RgGifItem;
    index: number;
    isFavorited: boolean;
    cardWidth: number;
    posterHeight: number;
    onOpen: (index: number, itemId: string) => void;
    onToggleFavorite: (item: RgGifItem) => void;
    onSelectCreator: (userName: string) => void;
  }) => {
    const poster = item.posterUrl || item.thumbnailUrl;
    return (
      <TouchableOpacity
        activeOpacity={0.86}
        onPress={() => onOpen(index, item.id)}
        style={[styles.card, { width: cardWidth }]}
      >
        <View style={[styles.posterBox, { height: posterHeight }]}>
          {poster ? (
            <Image
              source={{ uri: poster, headers: getRgMediaHeaders() }}
              style={styles.posterImg}
              resizeMode="cover"
            />
          ) : (
            <View style={styles.posterFallback}>
              <Flame size={24} color="#52525b" />
            </View>
          )}

          <View style={styles.topLeftBadges}>
            {item.hdUrl ? (
              <View style={styles.hdBadge}>
                <Text style={styles.hdBadgeText}>HD</Text>
              </View>
            ) : null}
            {item.hasAudio ? (
              <View style={styles.audioBadge}>
                <Volume2 size={10} color="#fafafa" />
              </View>
            ) : null}
          </View>

          <TouchableOpacity
            onPress={() => onToggleFavorite(item)}
            hitSlop={8}
            style={[styles.favCornerBtn, isFavorited && styles.favCornerBtnActive]}
          >
            <Heart
              size={13}
              color={isFavorited ? '#fb7185' : '#ffffff'}
              fill={isFavorited ? '#fb7185' : 'none'}
            />
          </TouchableOpacity>

          <View style={styles.bottomBadges}>
            <View style={styles.viewsBadge}>
              <Eye size={10} color="#e4e4e7" />
              <Text style={styles.bottomBadgeText}>{formatCompactCount(item.views)}</Text>
            </View>
            <View style={styles.durBadge}>
              <Text style={styles.bottomBadgeText}>
                {formatDuration(item.duration) || '0:05'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.cardFooter}>
          <TouchableOpacity onPress={() => onSelectCreator(item.userName)}>
            <Text numberOfLines={1} style={styles.cardCreator}>
              @{item.userName}
            </Text>
          </TouchableOpacity>
          {item.tags[0] ? (
            <Text numberOfLines={1} style={styles.cardTag}>
              #{item.tags[0]}
            </Text>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  }
);

export const RGScreen: React.FC<RGScreenProps> = ({
  panicNonce = 0,
  onOpenBrowserUrl,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const [mode, setMode] = useState<RgMode>('trending');
  const [transFocus, setTransFocus] = useState(true);
  const [activePresetId, setActivePresetId] = useState<string | null>('all-trans');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [activeCreator, setActiveCreator] = useState<string | null>(null);
  const [activeNiche, setActiveNiche] = useState<{ id: string; name: string } | null>(null);
  const [activeTags, setActiveTags] = useState<string[] | null>(null);

  const [items, setItems] = useState<RgGifItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [trendingTags, setTrendingTags] = useState<RgTagItem[]>(RG_TRANS_QUICK_TAGS);
  const [suggestions, setSuggestions] = useState<{ tags: string[]; niches: RgNicheItem[] }>({
    tags: [],
    niches: [],
  });
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [favorites, setFavorites] = useState<RgGifItem[]>([]);
  const [followedHandles, setFollowedHandles] = useState<Array<{ handle: string; source: string }>>([]);

  const { width: winWidth } = useWindowDimensions();
  const cardWidth = Math.max(120, Math.floor((winWidth - 28 - 12) / 2));
  const posterHeight = Math.round(cardWidth * (4 / 3));
  const gridRowStep = posterHeight + 41 + 12;

  const [feedOpen, setFeedOpen] = useState(false);
  const [loungeStart, setLoungeStart] = useState(false);
  const [feedStartIndex, setFeedStartIndex] = useState(0);
  const [feedStartItemId, setFeedStartItemId] = useState<string | null>(null);
  const gridListRef = useRef<FlatList<RgGifItem>>(null);
  const userInteractedRef = useRef(false);
  const feedSeqRef = useRef(0);
  const followedHandlesRef = useRef(followedHandles);
  followedHandlesRef.current = followedHandles;

  const scrollGridToTop = useCallback(() => {
    gridListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  useEffect(() => {
    if (panicNonce > 0) {
      setFeedOpen(false);
    }
  }, [panicNonce]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [favRes, followRes, appPrefsRes, rawFav, rawFollow, rawFocus] = await Promise.all([
        api.getRgFavorites().catch(() => null),
        api.getFollowedCreators().catch(() => null),
        api.getAppPrefs().catch(() => null),
        AsyncStorage.getItem(RG_FAVORITES_KEY).catch(() => null),
        AsyncStorage.getItem(RG_FOLLOWED_KEY).catch(() => null),
        AsyncStorage.getItem(RG_TRANS_FOCUS_KEY).catch(() => null),
      ]);
      if (!mounted) return;

      let migratedFavs = false;
      if (favRes) {
        const serverFavs = Array.isArray(favRes.items) ? (favRes.items as RgGifItem[]) : [];
        if (serverFavs.length > 0) {
          setFavorites(serverFavs);
          migratedFavs = true;
        } else if (rawFav) {
          try {
            const parsed = JSON.parse(rawFav) as RgGifItem[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              setFavorites(parsed);
              await api.saveRgFavorites(parsed).catch(() => {});
            }
            migratedFavs = true;
          } catch {
            migratedFavs = true;
          }
        } else {
          migratedFavs = true;
        }
      } else if (rawFav) {
        try {
          const parsed = JSON.parse(rawFav) as RgGifItem[];
          if (Array.isArray(parsed)) setFavorites(parsed);
        } catch {
          // ignore
        }
      }

      let migratedFollows = false;
      if (followRes) {
        const serverCreators = Array.isArray(followRes.creators) ? followRes.creators : [];
        if (serverCreators.length > 0) {
          setFollowedHandles(serverCreators);
          migratedFollows = true;
        } else if (rawFollow) {
          try {
            const parsed = JSON.parse(rawFollow) as Array<{ handle: string; source: string }>;
            if (Array.isArray(parsed) && parsed.length > 0) {
              setFollowedHandles(parsed);
              await api.saveFollowedCreators(parsed).catch(() => {});
            }
            migratedFollows = true;
          } catch {
            migratedFollows = true;
          }
        } else {
          migratedFollows = true;
        }
      } else if (rawFollow) {
        try {
          const parsed = JSON.parse(rawFollow) as Array<{ handle: string; source: string }>;
          if (Array.isArray(parsed)) setFollowedHandles(parsed);
        } catch {
          // ignore
        }
      }

      let migratedFocus = false;
      if (appPrefsRes) {
        if (!userInteractedRef.current) {
          if (!appPrefsRes.has_saved && (rawFocus === '0' || rawFocus === 'false')) {
            setTransFocus(false);
            setActivePresetId('all-rg');
            await api.saveAppPrefs({ rg_trans_focus: false }).catch(() => {});
          } else if (appPrefsRes.has_saved && appPrefsRes.rg_trans_focus === false) {
            setTransFocus(false);
            setActivePresetId('all-rg');
          }
        }
        migratedFocus = true;
      } else if (!userInteractedRef.current && (rawFocus === '0' || rawFocus === 'false')) {
        setTransFocus(false);
        setActivePresetId('all-rg');
      }

      const toPurge: string[] = [];
      if (migratedFavs && rawFav !== null) toPurge.push(RG_FAVORITES_KEY);
      if (migratedFollows && rawFollow !== null) toPurge.push(RG_FOLLOWED_KEY);
      if (migratedFocus && rawFocus !== null) toPurge.push(RG_TRANS_FOCUS_KEY);
      if (toPurge.length > 0) {
        AsyncStorage.multiRemove(toPurge).catch(() => {});
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    fetchRgTrendingTags(transFocus)
      .then((tags) => {
        if (tags.length > 0) setTrendingTags(tags);
      })
      .catch(() => {});
  }, [transFocus]);

  useEffect(() => {
    const clean = searchInput.trim();
    if (!showSuggestions || clean.length < 2 || clean.startsWith('@')) {
      setSuggestions({ tags: [], niches: [] });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchRgSuggestions(clean)
        .then((res) => {
          if (!cancelled) setSuggestions(res);
        })
        .catch(() => {
          if (!cancelled) setSuggestions({ tags: [], niches: [] });
        });
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchInput, showSuggestions]);

  const favoriteIds = useMemo(() => {
    const map: Record<string, boolean> = {};
    favorites.forEach((f) => {
      map[f.id] = true;
    });
    return map;
  }, [favorites]);

  const toggleFavorite = useCallback((item: RgGifItem) => {
    setFavorites((prev) => {
      const exists = prev.some((x) => x.id === item.id);
      const next = exists ? prev.filter((x) => x.id !== item.id) : [item, ...prev];
      api.saveRgFavorites(next).catch(() => {});
      return next;
    });
  }, []);

  const followedMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    followedHandles.forEach((c) => {
      if (c.handle) map[c.handle.toLowerCase()] = true;
    });
    return map;
  }, [followedHandles]);

  const toggleFollowCreator = useCallback((rawHandle: string) => {
    const clean = String(rawHandle || '').trim().replace(/^@/, '');
    if (!clean) return;
    setFollowedHandles((prev) => {
      const exists = prev.some((c) => c.handle.toLowerCase() === clean.toLowerCase());
      const next = exists
        ? prev.filter((c) => c.handle.toLowerCase() !== clean.toLowerCase())
        : [{ handle: clean, source: 'rg' }, ...prev].slice(0, 100);
      api.saveFollowedCreators(next).catch(() => {});
      return next;
    });
  }, []);

  const selectedPreset = useMemo(
    () => RG_TRANS_PRESETS.find((p) => p.id === activePresetId) || null,
    [activePresetId]
  );

  const loadFeed = useCallback(
    async (targetPage: number, opts?: { refresh?: boolean; append?: boolean }) => {
      if (mode === 'saved') {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      const seq = ++feedSeqRef.current;
      if (opts?.refresh) {
        setRefreshing(true);
      } else if (opts?.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setItems([]);
      }
      setErrorMsg(null);
      try {
        if (mode === 'following') {
          const targets = followedHandlesRef.current.slice(0, 5);
          if (targets.length === 0) {
            if (seq === feedSeqRef.current) {
              setItems([]);
              setPage(1);
              setTotalPages(1);
            }
            return;
          }
          const settled = await Promise.allSettled(
            targets.map((c) => fetchRgFeed({ creator: c.handle, page: 1, count: 10, transFocus: false }))
          );
          if (seq !== feedSeqRef.current) return;
          const seen = new Set<string>();
          const merged: RgGifItem[] = [];
          for (const s of settled) {
            if (s.status !== 'fulfilled') continue;
            for (const it of s.value.items || []) {
              if (!seen.has(it.id)) {
                seen.add(it.id);
                merged.push(it);
              }
            }
          }
          merged.sort((a, b) => (b.createDate || 0) - (a.createDate || 0));
          setItems(merged);
          setPage(1);
          setTotalPages(1);
          requestAnimationFrame(() => gridListRef.current?.scrollToOffset({ offset: 0, animated: false }));
          return;
        }

        const hasCustomFilter = Boolean(activeCreator || activeNiche || activeTags?.length);
        const res = await fetchRgFeed({
          order: mode,
          searchText: !hasCustomFilter && activeSearch ? activeSearch : undefined,
          creator: activeCreator || undefined,
          nicheId: activeNiche?.id || (!hasCustomFilter ? selectedPreset?.nicheId : undefined),
          tags: activeTags || (!hasCustomFilter ? selectedPreset?.tags : undefined),
          transFocus,
          isGlobal: Boolean(selectedPreset?.isGlobal && !hasCustomFilter && !activeSearch),
          page: targetPage,
          count: 30,
        });
        if (seq !== feedSeqRef.current) return;
        setPage(res.page);
        setTotalPages(res.pages);
        if (!opts?.append && res.relatedTags.length > 0) {
          setTrendingTags((prev) => {
            const base = transFocus ? RG_TRANS_QUICK_TAGS : prev;
            const seen = new Set(base.map((t) => t.name.toLowerCase()));
            const extra = res.relatedTags
              .filter((name) => !seen.has(name.toLowerCase()))
              .map((name) => ({ name, count: 0 }));
            return [...base, ...extra].slice(0, 32);
          });
        }
        if (opts?.append) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const merged = [...prev];
            res.items.forEach((it) => {
              if (!seen.has(it.id)) {
                seen.add(it.id);
                merged.push(it);
              }
            });
            return merged;
          });
        } else {
          setItems(res.items);
          if (!opts?.refresh) {
            requestAnimationFrame(() => gridListRef.current?.scrollToOffset({ offset: 0, animated: false }));
          }
          res.items.slice(0, 12).forEach((it) => {
            const p = it.posterUrl || it.thumbnailUrl;
            if (p) Image.prefetch(p).catch(() => {});
          });
        }
      } catch (err: unknown) {
        if (seq !== feedSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach feed');
      } finally {
        if (seq === feedSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [mode, activeSearch, activeCreator, activeNiche, activeTags, selectedPreset, transFocus]
  );

  useEffect(() => {
    if (mode !== 'saved') {
      loadFeed(1);
    } else {
      setLoading(false);
    }
  }, [mode, followedHandles, activeSearch, activeCreator, activeNiche, activeTags, activePresetId, transFocus, loadFeed]);

  useEffect(() => {
    scrollGridToTop();
  }, [mode, activeSearch, activeCreator, activeNiche, activeTags, activePresetId, transFocus, scrollGridToTop]);

  const handleToggleTransFocus = useCallback(() => {
    userInteractedRef.current = true;
    const next = !transFocus;
    setTransFocus(next);
    api.saveAppPrefs({ rg_trans_focus: next }).catch(() => {});
    setActivePresetId(next ? 'all-trans' : 'all-rg');
    setSearchInput('');
    setActiveSearch('');
    setActiveCreator(null);
    setActiveNiche(null);
    setActiveTags(null);
    setShowSuggestions(false);
    if (next) setTrendingTags(RG_TRANS_QUICK_TAGS);
    scrollGridToTop();
  }, [transFocus, scrollGridToTop]);

  const handleSelectPreset = useCallback(
    (preset: RgPresetCategory) => {
      userInteractedRef.current = true;
      setActivePresetId(preset.id);
      setSearchInput('');
      setActiveSearch('');
      setActiveCreator(null);
      setActiveNiche(null);
      setActiveTags(null);
      setShowSuggestions(false);
      if (mode === 'saved' || mode === 'following') setMode('trending');
      scrollGridToTop();
    },
    [mode, scrollGridToTop]
  );

  const handleSubmitSearch = useCallback(() => {
    userInteractedRef.current = true;
    const trimmed = searchInput.trim();
    setShowSuggestions(false);
    setActiveCreator(null);
    setActiveNiche(null);
    setActiveTags(null);
    if (!trimmed) {
      setActiveSearch('');
      setActivePresetId(transFocus ? 'all-trans' : 'all-rg');
    } else {
      setActivePresetId(null);
      setActiveSearch(trimmed);
    }
    if (mode === 'saved' || mode === 'following') setMode('trending');
    scrollGridToTop();
  }, [searchInput, transFocus, mode, scrollGridToTop]);

  const handleSelectTagFilter = useCallback(
    (rawTag: string, toggleOffIfActive = false) => {
      userInteractedRef.current = true;
      const tag = rawTag.trim();
      if (!tag) return;
      const currentLast = activeTags?.[activeTags.length - 1]?.toLowerCase();
      if (toggleOffIfActive && currentLast === tag.toLowerCase()) {
        setSearchInput('');
        setActiveSearch('');
        setActiveTags(null);
        setActiveNiche(null);
        setActiveCreator(null);
        setActivePresetId(transFocus ? 'all-trans' : 'all-rg');
        setShowSuggestions(false);
        scrollGridToTop();
        return;
      }
      const nextTags = transFocus && !isTransScopedTag(tag) ? ['Trans', tag] : [tag];
      setActivePresetId(null);
      setActiveCreator(null);
      setActiveNiche(null);
      setActiveSearch('');
      setSearchInput(tag);
      setActiveTags(nextTags);
      setShowSuggestions(false);
      if (mode === 'saved' || mode === 'following') setMode('trending');
      scrollGridToTop();
    },
    [activeTags, transFocus, mode, scrollGridToTop]
  );

  const handleSelectNicheFilter = useCallback(
    (niche: RgNicheItem) => {
      userInteractedRef.current = true;
      setActivePresetId(null);
      setActiveCreator(null);
      setActiveTags(null);
      setActiveSearch('');
      setSearchInput(niche.name);
      setActiveNiche({ id: niche.id, name: niche.name });
      setShowSuggestions(false);
      if (mode === 'saved' || mode === 'following') setMode('trending');
      scrollGridToTop();
    },
    [mode, scrollGridToTop]
  );

  const displayedItems = useMemo(() => {
    if (mode !== 'saved') return items;
    const q = activeSearch.trim().toLowerCase();
    const requiredTags = activeTags?.map((t) => t.toLowerCase()) || [];
    return favorites.filter((f) => {
      if (activeCreator && f.userName.toLowerCase() !== activeCreator.toLowerCase()) return false;
      if (
        requiredTags.length > 0 &&
        !requiredTags.every((rt) => f.tags.some((ft) => ft.toLowerCase() === rt))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        f.userName.toLowerCase().includes(q) ||
        f.tags.some((t) => t.toLowerCase().includes(q)) ||
        f.description.toLowerCase().includes(q)
      );
    });
  }, [mode, items, favorites, activeSearch, activeCreator, activeTags]);

  const handleOpenFeedIndex = useCallback(
    (idx: number, itemId?: string) => {
      const targets = computePreloadTargets(displayedItems, idx, 'sd', 2);
      if (targets.length > 0) {
        rgPreloadCache.preloadWindow(targets, getRgMediaHeaders());
      }
      setLoungeStart(false);
      setFeedStartIndex(idx);
      setFeedStartItemId(itemId || null);
      setFeedOpen(true);
    },
    [displayedItems]
  );

  const handleCardCreator = useCallback(
    (creatorName: string) => {
      setActiveCreator(creatorName);
      setActiveNiche(null);
      if (mode === 'saved' || mode === 'following') setMode('trending');
      scrollGridToTop();
    },
    [mode, scrollGridToTop]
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
      });
    },
    [onLaunchPlayer]
  );

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoPill}>
            <Flame size={17} color="#fb7185" />
          </View>
          <Text style={styles.title}>RG</Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={handleToggleTransFocus}
            style={[styles.focusToggleBtn, transFocus && styles.focusToggleBtnActive]}
          >
            <Text style={[styles.focusToggleText, transFocus && styles.focusToggleTextActive]}>
              {transFocus ? 'Trans Focus' : 'All RG'}
            </Text>
          </TouchableOpacity>
          {displayedItems.length > 0 && (
            <>
              <TouchableOpacity
                onPress={() => {
                  setLoungeStart(true);
                  setFeedStartIndex(0);
                  setFeedStartItemId(displayedItems[0]?.id || null);
                  setFeedOpen(true);
                }}
                style={styles.focusToggleBtn}
                accessibilityLabel="Auto-Shuffle Lounge"
              >
                <Shuffle size={12} color="#c4b5fd" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setLoungeStart(false);
                  setFeedStartIndex(0);
                  setFeedStartItemId(displayedItems[0]?.id || null);
                  setFeedOpen(true);
                }}
                style={styles.swipeFeedBtn}
              >
                <Play size={12} color="#09090b" fill="#09090b" />
                <Text style={styles.swipeFeedText}>Swipe Feed</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {/* Search Bar */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color="#71717a" />
          <TextInput
            value={searchInput}
            onChangeText={(txt) => {
              setSearchInput(txt);
              setShowSuggestions(txt.trim().length >= 2);
            }}
            onFocus={() => {
              if (searchInput.trim().length >= 2) setShowSuggestions(true);
            }}
            onSubmitEditing={handleSubmitSearch}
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
            <TouchableOpacity
              onPress={() => {
                userInteractedRef.current = true;
                setSearchInput('');
                setActiveSearch('');
                setActiveTags(null);
                setActiveNiche(null);
                setActiveCreator(null);
                setActivePresetId(transFocus ? 'all-trans' : 'all-rg');
                setShowSuggestions(false);
                scrollGridToTop();
              }}
              hitSlop={6}
            >
              <X size={15} color="#a1a1aa" />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity onPress={handleSubmitSearch} style={styles.goBtn}>
          <Text style={styles.goBtnText}>Go</Text>
        </TouchableOpacity>
      </View>

      {/* Live Autocomplete Suggestions */}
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
                    onPress={() => handleSelectTagFilter(tag)}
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
                  onPress={() => handleSelectNicheFilter(niche)}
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

      {/* Sort / Mode + Trans Presets + Quick Tags */}
      <View style={styles.chipSection}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {(
            [
              { id: 'trending', label: 'Trending' },
              { id: 'top28', label: 'Top' },
              { id: 'latest', label: 'Latest' },
              {
                id: 'following',
                label: followedHandles.length > 0 ? `Following (${followedHandles.length})` : 'Following',
              },
              {
                id: 'saved',
                label: favorites.length > 0 ? `Saved (${favorites.length})` : 'Saved',
              },
            ] as const
          ).map(({ id, label }) => {
            const active = mode === id;
            return (
              <TouchableOpacity
                key={id}
                onPress={() => {
                  setMode(id);
                  scrollGridToTop();
                }}
                style={[styles.modeChip, active && styles.modeChipActive]}
              >
                <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Context-Specific Strip: Creators (Following) / Presets + Tags (RG) */}
        {mode === 'following' ? (
          followedHandles.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {followedHandles.map((c) => (
                <TouchableOpacity
                  key={c.handle}
                  onPress={() => handleCardCreator(c.handle)}
                  onLongPress={() => {
                    toggleFollowCreator(c.handle);
                    onNotify(`Unfollowed @${c.handle}`);
                  }}
                  style={styles.presetPill}
                >
                  <Text style={styles.presetPillText}>@{c.handle}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null
        ) : (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {RG_TRANS_PRESETS.map((preset) => {
                const active = activePresetId === preset.id && !activeCreator && !activeNiche;
                return (
                  <TouchableOpacity
                    key={preset.id}
                    onPress={() => handleSelectPreset(preset)}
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
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {trendingTags.slice(0, 24).map((t) => {
                  const isSelected =
                    activeTags?.[activeTags.length - 1]?.toLowerCase() === t.name.toLowerCase();
                  return (
                    <TouchableOpacity
                      key={t.name}
                      onPress={() => handleSelectTagFilter(t.name, true)}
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

        {/* Active Creator / Niche Filter */}
        {activeCreator && (
          <View style={styles.creatorFilterBanner}>
            <Text style={styles.creatorFilterText}>Creator: @{activeCreator}</Text>
            <TouchableOpacity
              onPress={() => {
                setActiveCreator(null);
                scrollGridToTop();
              }}
              hitSlop={8}
            >
              <Text style={styles.creatorClearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        )}
        {!activeCreator && activeNiche && (
          <View style={styles.creatorFilterBanner}>
            <Text style={styles.creatorFilterText}>Niche: {activeNiche.name}</Text>
            <TouchableOpacity
              onPress={() => {
                setActiveNiche(null);
                setSearchInput('');
                setActivePresetId(transFocus ? 'all-trans' : 'all-rg');
                scrollGridToTop();
              }}
              hitSlop={8}
            >
              <Text style={styles.creatorClearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Main Content */}
      {loading && displayedItems.length === 0 ? (
        <SkeletonLoader variant="grid" />
      ) : errorMsg && displayedItems.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Couldn&apos;t load feed</Text>
          <Text style={styles.emptySub}>{errorMsg}</Text>
          <TouchableOpacity onPress={() => loadFeed(1)} style={styles.retryBtn}>
            <RefreshCw size={14} color="#09090b" />
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          ref={gridListRef}
          data={displayedItems}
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
              refreshing={refreshing}
              onRefresh={() => loadFeed(1, { refresh: true })}
              tintColor="#fb7185"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>
                {mode === 'saved'
                  ? 'No saved GIFs yet'
                  : mode === 'following'
                  ? 'No followed creators yet'
                  : 'No matching GIFs found'}
              </Text>
              <Text style={styles.emptySub}>
                {mode === 'saved'
                  ? 'Tap the heart on any clip to save it here for quick replay.'
                  : mode === 'following'
                  ? 'Open any clip and tap Follow beside @creator to build your feed.'
                  : 'Try another tag or clear your current search filter.'}
              </Text>
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 16 }}>
                <ActivityIndicator size="small" color="#fb7185" />
              </View>
            ) : null
          }
          renderItem={({ item, index }) => (
            <RgGridCard
              item={item}
              index={index}
              isFavorited={Boolean(favoriteIds[item.id])}
              cardWidth={cardWidth}
              posterHeight={posterHeight}
              onOpen={handleOpenFeedIndex}
              onToggleFavorite={toggleFavorite}
              onSelectCreator={handleCardCreator}
            />
          )}
        />
      )}

      <RgFeedModal
        visible={feedOpen}
        items={displayedItems}
        initialIndex={feedStartIndex}
        initialItemId={feedStartItemId}
        favoriteIds={favoriteIds}
        followedCreators={followedMap}
        initialLoungeMode={loungeStart}
        onClose={() => {
          setFeedOpen(false);
          setLoungeStart(false);
          setFeedStartItemId(null);
        }}
        onToggleFavorite={toggleFavorite}
        onToggleFollowCreator={toggleFollowCreator}
        onFindFullScene={(url, label) => {
          onNotify(`Searching ${label}`);
          onOpenBrowserUrl?.(url);
        }}
        onSelectCreator={(creatorName) => {
          setActiveCreator(creatorName);
          setActiveNiche(null);
          if (mode === 'saved') setMode('trending');
          scrollGridToTop();
        }}
        onSelectTag={(tag) => {
          handleSelectTagFilter(tag);
        }}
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
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090d' },
  header: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoPill: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(244,63,94,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: '#fafafa', fontSize: 19, fontWeight: '800', letterSpacing: -0.3 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  focusToggleBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: '#14141e',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  focusToggleBtnActive: {
    backgroundColor: 'rgba(244,63,94,0.2)',
    borderColor: 'rgba(251,113,133,0.55)',
  },
  focusToggleText: { color: '#a1a1aa', fontSize: 11.5, fontWeight: '700' },
  focusToggleTextActive: { color: '#fecdd3', fontWeight: '800' },
  swipeFeedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#fb7185',
  },
  swipeFeedText: { color: '#09090b', fontSize: 12, fontWeight: '800' },
  searchRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  searchBox: {
    flex: 1,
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
  goBtn: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 14,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
  },
  goBtnText: { color: '#09090b', fontSize: 12, fontWeight: '800' },
  suggestionsCard: {
    marginHorizontal: 14,
    marginBottom: 8,
    padding: 10,
    borderRadius: 14,
    backgroundColor: '#12121d',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.28)',
    gap: 8,
  },
  suggestionsGroup: { gap: 5 },
  suggestionsHeading: {
    color: '#71717a',
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  suggestionTagsRow: { gap: 6 },
  suggestionTagPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(244,63,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.35)',
  },
  suggestionTagText: { color: '#fecdd3', fontSize: 11, fontWeight: '700' },
  suggestionNicheRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  suggestionNicheName: { color: '#f4f4f5', fontSize: 12, fontWeight: '700', flex: 1 },
  suggestionNicheCount: { color: '#a1a1aa', fontSize: 11, fontWeight: '600', marginLeft: 8 },
  chipSection: { gap: 6, paddingBottom: 6 },
  chipRow: { paddingHorizontal: 14, gap: 7 },
  modeChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#14141e',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  modeChipActive: {
    backgroundColor: '#fb7185',
    borderColor: '#fb7185',
  },
  modeChipText: { color: '#a1a1aa', fontSize: 12, fontWeight: '700' },
  modeChipTextActive: { color: '#09090b', fontWeight: '800' },
  presetPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  presetPillActive: {
    backgroundColor: 'rgba(244,63,94,0.22)',
    borderColor: '#fb7185',
  },
  presetPillText: { color: '#d4d4d8', fontSize: 11.5, fontWeight: '700' },
  presetPillTextActive: { color: '#fff1f2', fontWeight: '800' },
  tagPill: {
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  tagPillActive: {
    backgroundColor: 'rgba(244,63,94,0.2)',
    borderColor: 'rgba(251,113,133,0.45)',
  },
  tagPillText: { color: '#a1a1aa', fontSize: 11, fontWeight: '600' },
  tagPillTextActive: { color: '#fecdd3', fontWeight: '700' },
  creatorFilterBanner: {
    marginHorizontal: 14,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: 'rgba(244,63,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.35)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  creatorFilterText: { color: '#fecdd3', fontSize: 12, fontWeight: '700' },
  creatorClearText: { color: '#fb7185', fontSize: 12, fontWeight: '800' },
  gridContent: { padding: 14, gap: 12, paddingBottom: 28 },
  gridRow: { gap: 12 },
  card: { gap: 5 },
  posterBox: {
    borderRadius: 15,
    backgroundColor: '#14141d',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    position: 'relative',
  },
  posterImg: { width: '100%', height: '100%' },
  posterFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  topLeftBadges: {
    position: 'absolute',
    top: 7,
    left: 7,
    flexDirection: 'row',
    gap: 4,
  },
  hdBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(244,63,94,0.88)',
  },
  hdBadgeText: { color: '#ffffff', fontSize: 9, fontWeight: '900' },
  audioBadge: {
    width: 20,
    height: 18,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  favCornerBtn: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  favCornerBtnActive: {
    backgroundColor: 'rgba(244,63,94,0.28)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.6)',
  },
  bottomBadges: {
    position: 'absolute',
    left: 7,
    right: 7,
    bottom: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  viewsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  durBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  bottomBadgeText: { color: '#fafafa', fontSize: 10, fontWeight: '700' },
  cardFooter: { paddingHorizontal: 2, gap: 1, height: 36, justifyContent: 'center' },
  cardCreator: { color: '#e4e4e7', fontSize: 12, fontWeight: '700' },
  cardTag: { color: '#71717a', fontSize: 10.5 },
  emptyCard: {
    margin: 16,
    padding: 24,
    borderRadius: 18,
    backgroundColor: '#12121a',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    gap: 10,
  },
  emptyTitle: { color: '#fafafa', fontSize: 15, fontWeight: '700' },
  emptySub: { color: '#a1a1aa', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#fafafa',
    marginTop: 4,
  },
  retryText: { color: '#09090b', fontSize: 12, fontWeight: '800' },
});
