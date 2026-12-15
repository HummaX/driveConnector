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
  Download,
  Eye,
  EyeOff,
  Flame,
  Heart,
  Lock,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  Volume2,
  X,
} from 'lucide-react-native';
import { PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import {
  fetchRgFeed,
  fetchRgGifById,
  fetchRgSuggestions,
  fetchRgTrendingTags,
  RgSortOrder,
} from '../services/redgifs';
import { travelPackManager, useTravelPack } from '../services/travelPack';
import { formatBytes, formatDuration } from '../utils/format';
import { travelPackEntryToRgItem } from '../utils/travelPackUtils';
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

const RG_FAVORITES_KEY = 'cc_rg_favorites_v1';
const RG_TRANS_FOCUS_KEY = 'cc_rg_trans_focus_v1';
const RG_FOLLOWED_KEY = 'cc_rg_followed_v1';
const REDDIT_SUBS = ['Tgirls', 'TransOnFemale', 'TransOnMale', 'transporn', 'shemales'] as const;

interface RGScreenProps {
  panicNonce?: number;
  panicEnabled?: boolean;
  onPanic?: () => void;
  onOpenBrowserUrl?: (url: string) => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

type RgMode = RgSortOrder | 'following' | 'reddit' | 'eporner' | 'saved';

type RedditFeedItem = {
  id: string;
  title: string;
  author: string;
  subreddit: string;
  score: number;
  url: string;
  media_url: string;
  poster_url: string;
  rg_id: string;
};

type EpornerFeedItem = {
  id: string;
  title: string;
  duration_sec: number;
  views: number;
  rate: string;
  poster: string;
  url: string;
};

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
  panicEnabled = false,
  onPanic,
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
  const [redditSub, setRedditSub] = useState<string>('Tgirls');
  const [redditItems, setRedditItems] = useState<RedditFeedItem[]>([]);
  const [epornerItems, setEpornerItems] = useState<EpornerFeedItem[]>([]);

  const { width: winWidth } = useWindowDimensions();
  const cardWidth = Math.max(120, Math.floor((winWidth - 28 - 12) / 2));
  const posterHeight = Math.round(cardWidth * (4 / 3));
  const gridRowStep = posterHeight + 41 + 12;

  const [feedOpen, setFeedOpen] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [loungeStart, setLoungeStart] = useState(false);
  const [overrideFeedItems, setOverrideFeedItems] = useState<RgGifItem[] | null>(null);
  const [feedStartIndex, setFeedStartIndex] = useState(0);
  const [feedStartItemId, setFeedStartItemId] = useState<string | null>(null);
  const travelPack = useTravelPack();
  const userInteractedRef = useRef(false);
  const feedSeqRef = useRef(0);
  const followedHandlesRef = useRef(followedHandles);
  followedHandlesRef.current = followedHandles;

  useEffect(() => {
    if (panicNonce > 0) {
      setFeedOpen(false);
      setOfflineMode(false);
      setOverrideFeedItems(null);
    }
  }, [panicNonce]);

  useEffect(() => {
    AsyncStorage.getItem(RG_FAVORITES_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as RgGifItem[];
        if (Array.isArray(parsed)) setFavorites(parsed);
      })
      .catch(() => {});
    api.getRgFavorites()
      .then((res) => {
        const serverFavs = Array.isArray(res?.items) ? (res.items as RgGifItem[]) : [];
        if (serverFavs.length > 0) {
          setFavorites(serverFavs);
          AsyncStorage.setItem(RG_FAVORITES_KEY, JSON.stringify(serverFavs)).catch(() => {});
        }
      })
      .catch(() => {});
    AsyncStorage.getItem(RG_FOLLOWED_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as Array<{ handle: string; source: string }>;
        if (Array.isArray(parsed)) setFollowedHandles(parsed);
      })
      .catch(() => {});
    api.getFollowedCreators()
      .then((res) => {
        if (Array.isArray(res?.creators) && res.creators.length > 0) {
          setFollowedHandles(res.creators);
          AsyncStorage.setItem(RG_FOLLOWED_KEY, JSON.stringify(res.creators)).catch(() => {});
        }
      })
      .catch(() => {});
    AsyncStorage.getItem(RG_TRANS_FOCUS_KEY)
      .then((raw) => {
        if (userInteractedRef.current) return;
        if (raw === '0' || raw === 'false') {
          setTransFocus(false);
          setActivePresetId('all-rg');
        }
      })
      .catch(() => {});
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
      AsyncStorage.setItem(RG_FAVORITES_KEY, JSON.stringify(next)).catch(() => {});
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
      AsyncStorage.setItem(RG_FOLLOWED_KEY, JSON.stringify(next)).catch(() => {});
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
      }
      setErrorMsg(null);
      try {
        if (mode === 'reddit') {
          const rRes = await api.fetchRedditTransFeed({ sub: redditSub, sort: 'hot', limit: 36 });
          if (seq !== feedSeqRef.current) return;
          setRedditItems(rRes.items || []);
          setPage(1);
          setTotalPages(1);
          return;
        }
        if (mode === 'eporner') {
          const eRes = await api.fetchEpornerFeed({
            query: activeSearch || 'trans',
            page: targetPage,
            per_page: 24,
            order: 'top-weekly',
          });
          if (seq !== feedSeqRef.current) return;
          setPage(eRes.page || targetPage);
          setTotalPages(eRes.total_pages || 1);
          if (!opts?.append) {
            setEpornerItems(eRes.items || []);
          } else {
            setEpornerItems((prev) => {
              const seen = new Set(prev.map((x) => x.id));
              const merged = [...prev];
              (eRes.items || []).forEach((it) => {
                if (!seen.has(it.id)) {
                  seen.add(it.id);
                  merged.push(it);
                }
              });
              return merged;
            });
          }
          return;
        }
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
    [mode, redditSub, activeSearch, activeCreator, activeNiche, activeTags, selectedPreset, transFocus]
  );

  useEffect(() => {
    if (mode !== 'saved') {
      loadFeed(1);
    } else {
      setLoading(false);
    }
  }, [mode, redditSub, followedHandles, activeSearch, activeCreator, activeNiche, activeTags, activePresetId, transFocus, loadFeed]);

  const handleToggleTransFocus = useCallback(() => {
    userInteractedRef.current = true;
    const next = !transFocus;
    setTransFocus(next);
    AsyncStorage.setItem(RG_TRANS_FOCUS_KEY, next ? '1' : '0').catch(() => {});
    setActivePresetId(next ? 'all-trans' : 'all-rg');
    setSearchInput('');
    setActiveSearch('');
    setActiveCreator(null);
    setActiveNiche(null);
    setActiveTags(null);
    setShowSuggestions(false);
    if (next) setTrendingTags(RG_TRANS_QUICK_TAGS);
  }, [transFocus]);

  const handleSelectPreset = useCallback((preset: RgPresetCategory) => {
    userInteractedRef.current = true;
    setActivePresetId(preset.id);
    setSearchInput('');
    setActiveSearch('');
    setActiveCreator(null);
    setActiveNiche(null);
    setActiveTags(null);
    setShowSuggestions(false);
    if (mode === 'saved' || mode === 'following' || mode === 'reddit' || mode === 'eporner') setMode('trending');
  }, [mode]);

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
    if (mode === 'saved' || mode === 'following' || mode === 'reddit') setMode('trending');
  }, [searchInput, transFocus, mode]);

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
      if (mode === 'saved' || mode === 'following' || mode === 'reddit' || mode === 'eporner') setMode('trending');
    },
    [activeTags, transFocus, mode]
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
      if (mode === 'saved' || mode === 'following' || mode === 'reddit' || mode === 'eporner') setMode('trending');
    },
    [mode]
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

  const offlineItems = useMemo(
    () => travelPack.entries.map(travelPackEntryToRgItem),
    [travelPack.entries]
  );

  const handleOpenFeedIndex = useCallback((idx: number, itemId?: string) => {
    setOfflineMode(false);
    setLoungeStart(false);
    setOverrideFeedItems(null);
    setFeedStartIndex(idx);
    setFeedStartItemId(itemId || null);
    setFeedOpen(true);
  }, []);

  const handleOpenRedditItem = useCallback(
    async (post: RedditFeedItem) => {
      if (post.rg_id) {
        const fetched = await fetchRgGifById(post.rg_id);
        if (fetched) {
          setOfflineMode(false);
          setLoungeStart(false);
          setOverrideFeedItems([fetched]);
          setFeedStartIndex(0);
          setFeedStartItemId(fetched.id);
          setFeedOpen(true);
          return;
        }
      }
      if (post.media_url) {
        const mapped: RgGifItem = {
          id: post.id,
          userName: post.author || 'reddit',
          description: post.title || '',
          duration: 15,
          hasAudio: true,
          width: 720,
          height: 1280,
          views: post.score || 0,
          likes: post.score || 0,
          tags: [post.subreddit],
          hdUrl: post.media_url,
          sdUrl: post.media_url,
          posterUrl: post.poster_url || '',
          thumbnailUrl: post.poster_url || '',
          webUrl: post.url,
          createDate: Date.now(),
        };
        setOfflineMode(false);
        setLoungeStart(false);
        setOverrideFeedItems([mapped]);
        setFeedStartIndex(0);
        setFeedStartItemId(mapped.id);
        setFeedOpen(true);
        return;
      }
      if (onOpenBrowserUrl && post.url) {
        onOpenBrowserUrl(post.url);
      }
    },
    [onOpenBrowserUrl]
  );

  const handleCardCreator = useCallback(
    (creatorName: string) => {
      setActiveCreator(creatorName);
      setActiveNiche(null);
      if (mode === 'saved' || mode === 'following' || mode === 'reddit' || mode === 'eporner') setMode('trending');
    },
    [mode]
  );

  const handleLoadMore = useCallback(() => {
    if (mode === 'saved' || mode === 'reddit' || mode === 'following' || loading || loadingMore || page >= totalPages) return;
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
          {panicEnabled && onPanic ? (
            <TouchableOpacity
              onPress={onPanic}
              style={styles.panicPillBtn}
              accessibilityLabel="Quick Panic"
              hitSlop={6}
            >
              <EyeOff size={14} color="#fda4af" />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={handleToggleTransFocus}
            style={[styles.focusToggleBtn, transFocus && styles.focusToggleBtnActive]}
          >
            <Text style={[styles.focusToggleText, transFocus && styles.focusToggleTextActive]}>
              {transFocus ? 'Trans Focus' : 'All RG'}
            </Text>
          </TouchableOpacity>
          {displayedItems.length > 0 && mode !== 'reddit' && mode !== 'eporner' && (
            <>
              <TouchableOpacity
                onPress={() => {
                  setOfflineMode(false);
                  setOverrideFeedItems(null);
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
                  setOfflineMode(false);
                  setOverrideFeedItems(null);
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
              { id: 'reddit', label: 'Reddit' },
              { id: 'eporner', label: 'Eporner HD' },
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
                onPress={() => setMode(id)}
                style={[styles.modeChip, active && styles.modeChipActive]}
              >
                <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Context-Specific Strip: Subreddits (Reddit) / Creators (Following) / Presets + Tags (RG) */}
        {mode === 'reddit' ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {REDDIT_SUBS.map((sub) => {
              const active = redditSub === sub;
              return (
                <TouchableOpacity
                  key={sub}
                  onPress={() => setRedditSub(sub)}
                  style={[styles.presetPill, active && styles.presetPillActive]}
                >
                  <Text style={[styles.presetPillText, active && styles.presetPillTextActive]}>
                    r/{sub}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : mode === 'following' ? (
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
        ) : mode !== 'eporner' ? (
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
        ) : null}

        {/* Offline Travel Pack Strip (Hidden .nomedia Vault) */}
        <View style={styles.travelStrip}>
          {travelPack.status === 'caching' ? (
            <>
              <View style={styles.travelTopRow}>
                <View style={styles.travelTitleRow}>
                  <Lock size={12} color="#34d399" />
                  <Text style={styles.travelTitle}>
                    Caching {travelPack.completed} / {travelPack.total} clips ({formatBytes(travelPack.totalBytes)})
                  </Text>
                </View>
                <TouchableOpacity onPress={() => travelPackManager.cancelBuild()} hitSlop={6}>
                  <Text style={styles.travelCancelText}>Cancel</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.travelBarTrack}>
                <View
                  style={[
                    styles.travelBarFill,
                    {
                      width: `${Math.min(
                        100,
                        Math.round(((travelPack.completed || 0) / Math.max(1, travelPack.total)) * 100)
                      )}%`,
                    },
                  ]}
                />
              </View>
            </>
          ) : travelPack.entries.length > 0 ? (
            <View style={styles.travelTopRow}>
              <View style={[styles.travelTitleRow, { flex: 1 }]}>
                <Lock size={12} color="#34d399" />
                <Text numberOfLines={1} style={styles.travelTitle}>
                  Offline Vault · {travelPack.entries.length} clips ({formatBytes(travelPack.totalBytes)})
                </Text>
              </View>
              <View style={styles.travelActions}>
                <TouchableOpacity
                  onPress={() => {
                    setOfflineMode(true);
                    setFeedStartIndex(0);
                    setFeedStartItemId(offlineItems[0]?.id || null);
                    setFeedOpen(true);
                  }}
                  style={styles.travelWatchBtn}
                >
                  <Play size={11} color="#052e16" fill="#052e16" />
                  <Text style={styles.travelWatchText}>Watch Offline</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    travelPackManager.buildPack(40, items.length > 0 ? items : favorites).then((res) => {
                      if (res.length > 0) onNotify(`Cached ${res.length} clips in Hidden Vault`);
                    });
                  }}
                  style={styles.travelIconBtn}
                  accessibilityLabel="Refresh Travel Pack"
                >
                  <RefreshCw size={12} color="#e4e4e7" />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    travelPackManager.clearPack().then(() => onNotify('Cleared Offline Travel Pack'));
                  }}
                  style={styles.travelIconBtn}
                  accessibilityLabel="Clear Travel Pack"
                >
                  <Trash2 size={12} color="#fca5a5" />
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              onPress={() => {
                travelPackManager.buildPack(40, items.length > 0 ? items : favorites).then((res) => {
                  if (res.length > 0) {
                    onNotify(`Cached ${res.length} clips into hidden offline vault`);
                  }
                });
              }}
              style={styles.travelEmptyBtn}
            >
              <Download size={13} color="#a7f3d0" />
              <Text style={styles.travelEmptyText}>
                Cache 40 Top/Liked Clips (Hidden Offline Vault)
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Active Creator / Niche Filter */}
        {activeCreator && (
          <View style={styles.creatorFilterBanner}>
            <Text style={styles.creatorFilterText}>Creator: @{activeCreator}</Text>
            <TouchableOpacity onPress={() => setActiveCreator(null)} hitSlop={8}>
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
              }}
              hitSlop={8}
            >
              <Text style={styles.creatorClearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Main Content */}
      {loading &&
      ((mode === 'reddit' && redditItems.length === 0) ||
        (mode === 'eporner' && epornerItems.length === 0) ||
        (mode !== 'reddit' && mode !== 'eporner' && displayedItems.length === 0)) ? (
        <SkeletonLoader variant="grid" />
      ) : errorMsg &&
        ((mode === 'reddit' && redditItems.length === 0) ||
          (mode === 'eporner' && epornerItems.length === 0) ||
          (mode !== 'reddit' && mode !== 'eporner' && displayedItems.length === 0)) ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Couldn&apos;t load feed</Text>
          <Text style={styles.emptySub}>{errorMsg}</Text>
          <TouchableOpacity onPress={() => loadFeed(1)} style={styles.retryBtn}>
            <RefreshCw size={14} color="#09090b" />
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : mode === 'reddit' ? (
        <FlatList
          data={redditItems}
          keyExtractor={(item) => item.id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadFeed(1, { refresh: true })}
              tintColor="#fb7185"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No Reddit clips found</Text>
              <Text style={styles.emptySub}>Pull down to refresh or pick another subreddit above.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              activeOpacity={0.86}
              onPress={() => handleOpenRedditItem(item)}
              style={[styles.card, { width: cardWidth }]}
            >
              <View style={[styles.posterBox, { height: posterHeight }]}>
                {item.poster_url ? (
                  <Image
                    source={{ uri: item.poster_url }}
                    style={styles.posterImg}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.posterFallback}>
                    <Flame size={24} color="#52525b" />
                  </View>
                )}
                <View style={styles.bottomBadges}>
                  <View style={styles.viewsBadge}>
                    <Text style={styles.bottomBadgeText}>↑ {formatCompactCount(item.score)}</Text>
                  </View>
                  <View style={styles.durBadge}>
                    <Text style={styles.bottomBadgeText}>{item.rg_id ? 'RG' : 'MP4'}</Text>
                  </View>
                </View>
              </View>
              <View style={styles.cardFooter}>
                <Text numberOfLines={1} style={styles.cardCreator}>
                  {item.title}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        />
      ) : mode === 'eporner' ? (
        <FlatList
          data={epornerItems}
          keyExtractor={(item) => item.id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.45}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No Eporner HD videos found</Text>
              <Text style={styles.emptySub}>Try another search term or pull down to refresh.</Text>
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 16 }}>
                <ActivityIndicator size="small" color="#fb7185" />
              </View>
            ) : null
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadFeed(1, { refresh: true })}
              tintColor="#fb7185"
            />
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              activeOpacity={0.86}
              onPress={() => onOpenBrowserUrl?.(item.url)}
              style={[styles.card, { width: cardWidth }]}
            >
              <View style={[styles.posterBox, { height: posterHeight }]}>
                {item.poster ? (
                  <Image
                    source={{ uri: item.poster }}
                    style={styles.posterImg}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.posterFallback}>
                    <Play size={24} color="#52525b" />
                  </View>
                )}
                <View style={styles.bottomBadges}>
                  <View style={styles.viewsBadge}>
                    <Eye size={10} color="#e4e4e7" />
                    <Text style={styles.bottomBadgeText}>{formatCompactCount(item.views)}</Text>
                  </View>
                  <View style={styles.durBadge}>
                    <Text style={styles.bottomBadgeText}>
                      {formatDuration(item.duration_sec) || 'HD'}
                    </Text>
                  </View>
                </View>
              </View>
              <View style={styles.cardFooter}>
                <Text numberOfLines={1} style={styles.cardCreator}>
                  {item.title}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        />
      ) : (
        <FlatList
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
        items={overrideFeedItems || (offlineMode ? offlineItems : displayedItems)}
        initialIndex={feedStartIndex}
        initialItemId={feedStartItemId}
        favoriteIds={favoriteIds}
        followedCreators={followedMap}
        initialLoungeMode={loungeStart}
        onClose={() => {
          setFeedOpen(false);
          setOfflineMode(false);
          setLoungeStart(false);
          setOverrideFeedItems(null);
          setFeedStartItemId(null);
        }}
        onToggleFavorite={toggleFavorite}
        onToggleFollowCreator={toggleFollowCreator}
        onFindFullScene={(url, label) => {
          onNotify(`Searching ${label}`);
          onOpenBrowserUrl?.(url);
        }}
        onSelectCreator={(creatorName) => {
          setOfflineMode(false);
          setOverrideFeedItems(null);
          setActiveCreator(creatorName);
          setActiveNiche(null);
          if (mode === 'saved' || mode === 'reddit' || mode === 'eporner') setMode('trending');
        }}
        onSelectTag={(tag) => {
          setOfflineMode(false);
          setOverrideFeedItems(null);
          handleSelectTagFilter(tag);
        }}
        onStartDownload={onStartDownload}
        onSaveToCloud={async (item) => {
          await handleSaveToCloud(item);
          onNotify('Saved to Private Vault behind VPN');
        }}
        onOpenFullPlayer={handleOpenFullPlayer}
        onEndReached={offlineMode || overrideFeedItems ? undefined : handleLoadMore}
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
  panicPillBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(244,63,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  travelStrip: {
    marginHorizontal: 14,
    marginTop: 2,
    backgroundColor: '#12141f',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.22)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  travelTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  travelTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  travelTitle: { color: '#d4d4d8', fontSize: 11.5, fontWeight: '700' },
  travelCancelText: { color: '#fca5a5', fontSize: 11.5, fontWeight: '800' },
  travelBarTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  travelBarFill: {
    height: '100%',
    backgroundColor: '#34d399',
  },
  travelActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  travelWatchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#34d399',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  travelWatchText: { color: '#052e16', fontSize: 11, fontWeight: '800' },
  travelIconBtn: {
    padding: 5,
    borderRadius: 7,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  travelEmptyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 2,
  },
  travelEmptyText: { color: '#a7f3d0', fontSize: 12, fontWeight: '700' },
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
