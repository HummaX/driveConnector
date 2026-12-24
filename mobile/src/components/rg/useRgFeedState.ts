import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { api } from '../../services/api';
import { fetchRgFeed, fetchRgSuggestions, fetchRgTrendingTags } from '../../services/redgifs';
import {
  buildRgWatchUrl,
  isTransScopedTag,
  RG_TRANS_PRESETS,
  RG_TRANS_QUICK_TAGS,
  RgGifItem,
  RgNicheItem,
  RgPresetCategory,
  RgTagItem,
} from '../../utils/redgifsParser';
import { RgMode } from './RgHeaderAndFilters';
import { hydrateRgStateFromServer } from './rgStorageHydration';
import { fetchFollowingCreatorsFeed, filterFavoriteGifs } from './rgFeedHelpers';

export function useRgFeedState(scrollGridToTop: () => void) {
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

  const userInteractedRef = useRef(false);
  const feedSeqRef = useRef(0);
  const followedHandlesRef = useRef(followedHandles);
  followedHandlesRef.current = followedHandles;

  useEffect(() => {
    let mounted = true;
    hydrateRgStateFromServer({
      isMounted: () => mounted,
      hasUserInteracted: () => userInteractedRef.current,
      onFavorites: setFavorites,
      onFollowed: setFollowedHandles,
      onDisableTransFocus: () => {
        setTransFocus(false);
        setActivePresetId('all-rg');
      },
    });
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
        .then((res) => { if (!cancelled) setSuggestions(res); })
        .catch(() => { if (!cancelled) setSuggestions({ tags: [], niches: [] }); });
    }, 280);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [searchInput, showSuggestions]);

  const favoriteIds = useMemo(() => {
    const map: Record<string, boolean> = {};
    favorites.forEach((f) => { map[f.id] = true; });
    return map;
  }, [favorites]);

  const saveRgLinkToDb = useCallback((item: RgGifItem) => {
    const pageUrl = item.pageUrl || item.webUrl || buildRgWatchUrl(item.id);
    const enriched: RgGifItem = { ...item, pageUrl, webUrl: pageUrl };
    setFavorites((prev) => (prev.some((x) => x.id === item.id) ? prev : [enriched, ...prev]));
    api.addRgFavorite(enriched).catch(() => {});
  }, []);

  const toggleFavorite = useCallback((item: RgGifItem) => {
    setFavorites((prev) => {
      const exists = prev.some((x) => x.id === item.id);
      if (exists) {
        api.removeRgFavorite(item.id).catch(() => {});
        return prev.filter((x) => x.id !== item.id);
      }
      const pageUrl = item.pageUrl || item.webUrl || buildRgWatchUrl(item.id);
      const enriched: RgGifItem = { ...item, pageUrl, webUrl: pageUrl };
      api.addRgFavorite(enriched).catch(() => {});
      return [enriched, ...prev];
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
      if (opts?.refresh) setRefreshing(true);
      else if (opts?.append) setLoadingMore(true);
      else {
        setLoading(true);
        setItems([]);
      }
      setErrorMsg(null);
      try {
        if (mode === 'following') {
          const merged = await fetchFollowingCreatorsFeed(followedHandlesRef.current);
          if (seq !== feedSeqRef.current) return;
          setItems(merged);
          setPage(1);
          setTotalPages(1);
          if (merged.length > 0) requestAnimationFrame(scrollGridToTop);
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
        setPage(res.page); setTotalPages(res.pages);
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
            return [...prev, ...res.items.filter((it) => !seen.has(it.id) && (seen.add(it.id), true))];
          });
        } else {
          setItems(res.items);
          if (!opts?.refresh) requestAnimationFrame(scrollGridToTop);
          res.items.slice(0, 12).forEach((it) => {
            const p = it.posterUrl || it.thumbnailUrl;
            if (p) Image.prefetch(p).catch(() => {});
          });
        }
      } catch (err: unknown) {
        if (seq === feedSeqRef.current) setErrorMsg(err instanceof Error ? err.message : 'Unable to reach feed');
      } finally {
        if (seq === feedSeqRef.current) {
          setLoading(false); setRefreshing(false); setLoadingMore(false);
        }
      }
    },
    [mode, activeSearch, activeCreator, activeNiche, activeTags, selectedPreset, transFocus, scrollGridToTop]
  );

  const prevFollowedRef = useRef(followedHandles);
  useEffect(() => {
    if (mode !== 'saved') loadFeed(1);
    else setLoading(false);
  }, [mode, activeSearch, activeCreator, activeNiche, activeTags, activePresetId, transFocus, loadFeed]);
  useEffect(() => {
    if (prevFollowedRef.current === followedHandles) return;
    prevFollowedRef.current = followedHandles;
    if (mode === 'following') loadFeed(1);
  }, [followedHandles, mode, loadFeed]);

  useEffect(() => {
    scrollGridToTop();
  }, [mode, activeSearch, activeCreator, activeNiche, activeTags, activePresetId, transFocus, scrollGridToTop]);

  const resetFiltersToDefault = useCallback((nextFocus: boolean) => {
    setActivePresetId(nextFocus ? 'all-trans' : 'all-rg');
    setSearchInput(''); setActiveSearch(''); setActiveCreator(null);
    setActiveNiche(null); setActiveTags(null); setShowSuggestions(false);
    scrollGridToTop();
  }, [scrollGridToTop]);

  const handleToggleTransFocus = useCallback(() => {
    userInteractedRef.current = true;
    const next = !transFocus;
    setTransFocus(next);
    api.saveAppPrefs({ rg_trans_focus: next }).catch(() => {});
    resetFiltersToDefault(next);
    if (next) setTrendingTags(RG_TRANS_QUICK_TAGS);
  }, [transFocus, resetFiltersToDefault]);

  const handleSelectPreset = useCallback((preset: RgPresetCategory) => {
    userInteractedRef.current = true;
    setActivePresetId(preset.id); setSearchInput(''); setActiveSearch('');
    setActiveCreator(null); setActiveNiche(null); setActiveTags(null); setShowSuggestions(false);
    if (mode === 'saved' || mode === 'following') setMode('trending');
    scrollGridToTop();
  }, [mode, scrollGridToTop]);

  const handleSubmitSearch = useCallback(() => {
    userInteractedRef.current = true;
    const trimmed = searchInput.trim();
    setShowSuggestions(false); setActiveCreator(null); setActiveNiche(null); setActiveTags(null);
    if (!trimmed) { setActiveSearch(''); setActivePresetId(transFocus ? 'all-trans' : 'all-rg'); }
    else { setActivePresetId(null); setActiveSearch(trimmed); }
    if (mode === 'saved' || mode === 'following') setMode('trending');
    scrollGridToTop();
  }, [searchInput, transFocus, mode, scrollGridToTop]);

  const handleSelectTagFilter = useCallback((rawTag: string, toggleOffIfActive = false) => {
    userInteractedRef.current = true;
    const tag = rawTag.trim();
    if (!tag) return;
    if (toggleOffIfActive && activeTags?.[activeTags.length - 1]?.toLowerCase() === tag.toLowerCase()) {
      resetFiltersToDefault(transFocus);
      return;
    }
    setActivePresetId(null); setActiveCreator(null); setActiveNiche(null); setActiveSearch('');
    setSearchInput(tag); setActiveTags(transFocus && !isTransScopedTag(tag) ? ['Trans', tag] : [tag]);
    setShowSuggestions(false);
    if (mode === 'saved' || mode === 'following') setMode('trending');
    scrollGridToTop();
  }, [activeTags, transFocus, mode, scrollGridToTop, resetFiltersToDefault]);

  const handleSelectNicheFilter = useCallback((niche: RgNicheItem) => {
    userInteractedRef.current = true;
    setActivePresetId(null); setActiveCreator(null); setActiveTags(null); setActiveSearch('');
    setSearchInput(niche.name); setActiveNiche({ id: niche.id, name: niche.name }); setShowSuggestions(false);
    if (mode === 'saved' || mode === 'following') setMode('trending');
    scrollGridToTop();
  }, [mode, scrollGridToTop]);

  const displayedItems = useMemo(
    () => (mode !== 'saved' ? items : filterFavoriteGifs(favorites, activeSearch, activeCreator, activeTags)),
    [mode, items, favorites, activeSearch, activeCreator, activeTags]
  );

  return {
    mode, setMode, transFocus, activePresetId, setActivePresetId, searchInput, setSearchInput, activeSearch,
    activeCreator, setActiveCreator, activeNiche, setActiveNiche, activeTags,
    loading, refreshing, loadingMore, errorMsg, trendingTags, suggestions, showSuggestions, setShowSuggestions,
    favorites, favoriteIds, followedHandles, followedMap, displayedItems, page, totalPages,
    loadFeed, toggleFavorite, saveRgLinkToDb, toggleFollowCreator, handleToggleTransFocus, handleSelectPreset,
    handleSubmitSearch, handleSelectTagFilter, handleSelectNicheFilter,
    clearSearch: () => { userInteractedRef.current = true; resetFiltersToDefault(transFocus); },
  };
}
