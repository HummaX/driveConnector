import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Check, Compass, Download, ExternalLink, Film, Play, ShieldAlert, Sparkles, X } from 'lucide-react';
import { api } from '../api/client';
import { CatalogEpisode, CatalogItem, CatalogStream, UserSession, VideoItem } from '../types';
import { formatDisplayTitle } from '../utils/format';
import { isPlayableVideo } from '../utils/libraryGrouping';
import { PlatformBadge } from './PlatformBadge';

interface DiscoverSectionProps {
  externalSelectedTitle: CatalogItem | null;
  onClearExternalTitle: () => void;
  onCatalogLoaded?: (movies: CatalogItem[]) => void;
  onStreamQueued: (title: string) => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  user: UserSession | null;
  libraryVideos?: VideoItem[];
  onPlayLibraryVideo?: (v: VideoItem) => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
}

type SourceFilter = 'all' | 'healthy' | 'season_pack' | '4k' | '1080p';

function isSeasonPackStream(s: CatalogStream): boolean {
  const hay = `${s.clean_name || ''} ${s.release_title || ''} ${s.title || ''} ${s.behavior_hints?.filename || ''}`;
  return /\b(?:complete|full\s*season|season\s*\d+|s\d{1,2}(?:\s*-\s*s\d{1,2}|\s+pack)?)\b/i.test(hay) &&
    !/\bs\d{1,2}e\d{1,3}\b/i.test(hay);
}

function matchesQualityTag(s: CatalogStream, tag: '4k' | '1080p'): boolean {
  const hay = `${s.quality || ''} ${s.clean_name || ''} ${s.release_title || ''} ${s.title || ''}`;
  return tag === '4k' ? /(?:4k|2160p)/i.test(hay) : /1080p/i.test(hay);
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

export const DiscoverSection: React.FC<DiscoverSectionProps> = ({
  externalSelectedTitle,
  onClearExternalTitle,
  onCatalogLoaded,
  onStreamQueued,
  onNotify,
  user,
  libraryVideos = [],
  onPlayLibraryVideo,
  searchQuery,
  onSearchChange,
}) => {
  const [internalActiveSearch, setInternalActiveSearch] = useState('');
  const activeSearch = (searchQuery !== undefined ? searchQuery : internalActiveSearch).trim();
  const [searchInput, setSearchInput] = useState(activeSearch);

  useEffect(() => {
    setSearchInput(activeSearch);
  }, [activeSearch]);

  const applySearch = useCallback(
    (next: string) => {
      if (onSearchChange) onSearchChange(next);
      else setInternalActiveSearch(next);
    },
    [onSearchChange]
  );

  // Sources modal state
  const [selectedTitle, setSelectedTitle] = useState<CatalogItem | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [seasonPackLoading, setSeasonPackLoading] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [brokenPosters, setBrokenPosters] = useState<Record<string, boolean>>({});
  const [queuingHash, setQueuingHash] = useState<string | null>(null);
  const queuingHashRef = useRef<string | null>(null);

  useEffect(() => {
    if (!selectedTitle) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedTitle(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTitle]);

  const catalogQuery = useQuery({
    queryKey: ['discover-catalog', activeSearch],
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const [movieRes, seriesRes] = await Promise.all([
        api.getCatalog({ type: 'movie', search: activeSearch, limit: 16 }, signal).catch(() => ({
          items: [] as CatalogItem[],
          error: null as string | null,
        })),
        api.getCatalog({ type: 'series', search: activeSearch, limit: 16 }, signal).catch(() => ({
          items: [] as CatalogItem[],
          error: null as string | null,
        })),
      ]);
      const list = interleaveCatalog(movieRes.items || [], seriesRes.items || []);
      const err = movieRes.error || seriesRes.error || null;
      return { items: list, error: err && list.length === 0 ? err : null };
    },
  });

  const items = catalogQuery.data?.items || [];
  const loading = catalogQuery.isPending;
  const statusError =
    catalogQuery.data?.error ||
    (catalogQuery.isError
      ? catalogQuery.error instanceof Error
        ? catalogQuery.error.message
        : 'Catalog unavailable'
      : null);

  useEffect(() => {
    if (!activeSearch && items.length > 0 && onCatalogLoaded) {
      onCatalogLoaded(items);
    }
  }, [activeSearch, items, onCatalogLoaded]);

  const metaQuery = useQuery({
    queryKey: ['discover-meta', selectedTitle?.type || '', selectedTitle?.id || ''],
    enabled: Boolean(selectedTitle),
    staleTime: 10 * 60_000,
    gcTime: 20 * 60_000,
    queryFn: ({ signal }) => api.getCatalogMeta(selectedTitle!.type, selectedTitle!.id, signal),
  });

  useEffect(() => {
    if (metaQuery.data?.network && selectedTitle && !selectedTitle.network) {
      setSelectedTitle((prev) =>
        prev && prev.id === selectedTitle.id ? { ...prev, network: metaQuery.data?.network || prev.network } : prev
      );
    }
  }, [metaQuery.data?.network, selectedTitle]);

  const episodes = useMemo<CatalogEpisode[]>(() => {
    if (!selectedTitle || selectedTitle.type !== 'series') return [];
    const meta = metaQuery.data;
    if (!meta) {
      return metaQuery.isError
        ? [{ id: `${selectedTitle.id}:1:1`, season: 1, episode: 1, title: 'Season 1 Episode 1' }]
        : [];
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
          id: `${selectedTitle.id}:${Number(s)}:1`,
          season: Number(s),
          episode: 1,
          title: `Season ${Number(s)} Episode 1`,
        }));
    }
    if (eps.length === 0) {
      eps = [{ id: `${selectedTitle.id}:1:1`, season: 1, episode: 1, title: 'Season 1 Episode 1' }];
    }
    return eps;
  }, [selectedTitle, metaQuery.data, metaQuery.isError]);

  useEffect(() => {
    if (!selectedTitle || selectedTitle.type !== 'series') return;
    if (episodes.length === 0) return;
    if (!episodes.some((ep) => ep.id === selectedEpisodeId)) {
      setSelectedSeason(episodes[0].season);
      setSelectedEpisodeId(episodes[0].id);
    }
  }, [selectedTitle, episodes, selectedEpisodeId]);

  const activeStreamId = selectedTitle
    ? selectedTitle.type === 'series'
      ? selectedEpisodeId
      : selectedTitle.id
    : '';

  const streamsQuery = useQuery({
    queryKey: ['discover-streams', selectedTitle?.type || '', activeStreamId],
    enabled: Boolean(
      selectedTitle &&
        activeStreamId &&
        (selectedTitle.type === 'movie' || !metaQuery.isLoading)
    ),
    staleTime: 2 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    queryFn: ({ signal }) => api.getCatalogStreams({ type: selectedTitle!.type, id: activeStreamId }, signal),
  });

  useEffect(() => {
    if (streamsQuery.isError && selectedTitle) {
      onNotify(
        streamsQuery.error instanceof Error ? streamsQuery.error.message : 'Could not fetch sources',
        'error'
      );
    }
  }, [streamsQuery.isError, streamsQuery.error, selectedTitle, onNotify]);

  const loadingStreams =
    Boolean(selectedTitle && selectedTitle.type === 'series' && metaQuery.isLoading) ||
    streamsQuery.isFetching;
  const streamsErr = streamsQuery.error as (Error & { status?: number }) | null;
  const serviceOffline = Boolean(
    streamsQuery.data?.vpn_required ||
      (streamsQuery.isError &&
        (streamsErr?.status === 403 ||
          /vpn/i.test(streamsErr?.message || '')))
  );
  const streams = useMemo(
    () => (streamsQuery.data?.streams || []).slice(0, 30),
    [streamsQuery.data]
  );

  const openTitleModal = useCallback((item: CatalogItem) => {
    setSelectedTitle(item);
    setSelectedSeason(1);
    setSelectedEpisodeId('');
    setSourceFilter('all');
  }, []);

  useEffect(() => {
    if (externalSelectedTitle) {
      openTitleModal(externalSelectedTitle);
      onClearExternalTitle();
    }
  }, [externalSelectedTitle, openTitleModal, onClearExternalTitle]);

  const seasons = useMemo(
    () => [...new Set(episodes.map((e) => e.season))].sort((a, b) => a - b),
    [episodes]
  );
  const seasonEpisodes = useMemo(
    () => episodes.filter((e) => e.season === selectedSeason),
    [episodes, selectedSeason]
  );

  const bestStream = useMemo(() => {
    const healthy = streams.filter((s) => Number(s.seeds ?? 0) > 0);
    if (healthy.length === 0) return null;
    const score = (s: CatalogStream) => {
      const seeds = Math.max(0, Number(s.seeds ?? 0));
      const resBonus = matchesQualityTag(s, '1080p') ? 35 : matchesQualityTag(s, '4k') ? 25 : 0;
      return seeds + resBonus;
    };
    return [...healthy].sort((a, b) => score(b) - score(a))[0] || null;
  }, [streams]);

  const filteredStreams = useMemo(() => {
    if (sourceFilter === 'healthy') return streams.filter((s) => Number(s.seeds ?? 0) > 0);
    if (sourceFilter === 'season_pack') return streams.filter((s) => isSeasonPackStream(s));
    if (sourceFilter === '4k') return streams.filter((s) => matchesQualityTag(s, '4k'));
    if (sourceFilter === '1080p') return streams.filter((s) => matchesQualityTag(s, '1080p'));
    return streams;
  }, [streams, sourceFilter]);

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
      if (res.queued_count > 0) {
        onNotify(`Queued ${res.queued_count} episodes of ${selectedTitle.name} Season ${selectedSeason}`, 'success');
        onStreamQueued(`${selectedTitle.name} Season ${selectedSeason}`);
      } else {
        onNotify(`No downloadable sources found for Season ${selectedSeason}`, 'info');
      }
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Season pack download failed', 'error');
    } finally {
      setSeasonPackLoading(false);
    }
  };

  const matchedLibraryVideo = useMemo(() => {
    if (!selectedTitle || libraryVideos.length === 0) return null;
    const tName = selectedTitle.name.trim().toLowerCase();
    return (
      libraryVideos.find(
        (v) =>
          isPlayableVideo(v) &&
          ((v.imdb_id && v.imdb_id === selectedTitle.id) ||
            (v.series_name && v.series_name.trim().toLowerCase() === tName) ||
            formatDisplayTitle(v.title).trim().toLowerCase() === tName)
      ) || null
    );
  }, [selectedTitle, libraryVideos]);

  const similarCatalogItems = useMemo(() => {
    if (!selectedTitle) return [];
    const targetGenres = new Set((selectedTitle.genres || []).map((g) => g.toLowerCase()));
    const candidates = items.filter((it) => it.id !== selectedTitle.id);
    if (targetGenres.size === 0) return candidates.slice(0, 6);
    const scored = candidates.map((it) => {
      const overlap = (it.genres || []).filter((g) => targetGenres.has(g.toLowerCase())).length;
      return { it, overlap };
    });
    scored.sort((a, b) => b.overlap - a.overlap);
    return scored.slice(0, 6).map((x) => x.it);
  }, [selectedTitle, items]);

  const handleQueueStream = async (s: CatalogStream) => {
    if (!s.infohash) return;
    const hashKey = `${s.infohash}:${Number(s.file_idx || 0)}`;
    if (queuingHashRef.current === hashKey) return;
    queuingHashRef.current = hashKey;
    setQueuingHash(hashKey);
    const baseLabel = selectedTitle?.name || s.clean_name || 'Media';
    const selectedEpObj =
      selectedTitle?.type === 'series'
        ? episodes.find((e) => e.id === selectedEpisodeId) || seasonEpisodes[0]
        : undefined;
    const epPrefix = selectedEpObj
      ? ` S${String(selectedEpObj.season).padStart(2, '0')}E${String(selectedEpObj.episode).padStart(2, '0')}`
      : '';
    const metaTag = [s.quality, s.audio].filter(Boolean).join(' · ') || 'HD Stream';
    const fullTitle = `${baseLabel}${epPrefix} (${metaTag})`;
    try {
      const res = await api.downloadCatalogStream({
        infohash: s.infohash,
        file_idx: Number(s.file_idx || 0),
        title: fullTitle,
        filename: s.behavior_hints?.filename || s.release_title || '',
        poster_url: selectedTitle?.poster || undefined,
        imdb_id: selectedTitle?.id,
        media_type: selectedTitle?.type,
        series_name: selectedTitle?.type === 'series' ? selectedTitle.name : undefined,
        season_number: selectedEpObj?.season,
        episode_number: selectedEpObj?.episode,
        network: selectedTitle?.network || undefined,
        sources: Array.isArray(s.sources) ? s.sources : [],
      });
      if (res.already_ready || res.already_queued || res.duplicate) {
        onNotify(res.message || 'Already in your library', 'info');
        return;
      }
      setSelectedTitle(null);
      onStreamQueued(fullTitle);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Download failed', 'error');
    } finally {
      if (queuingHashRef.current === hashKey) queuingHashRef.current = null;
      setQueuingHash((cur) => (cur === hashKey ? null : cur));
    }
  };

  return (
    <section id="explore-section" className="space-y-6">
      {/* Editorial Discovery Search Banner */}
      <div className="dc-bento-card rounded-3xl p-5 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.2em] text-sky-400">
            <Compass className="w-3.5 h-3.5" />
            <span>Global Catalog</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Find your next watch
          </h2>
          <p className="text-xs text-slate-400">
            Search movies and TV shows to pull verified 4K &amp; 1080p sources directly to your studio.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            applySearch(searchInput.trim());
          }}
          className="flex items-center gap-2 w-full lg:w-[440px] shrink-0 p-1.5 rounded-full bg-[#0d0f11] border border-white/12 focus-within:border-white/35 transition"
        >
          <div className="relative flex-1 min-w-0">
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search movies & shows..."
              className="w-full h-10 pl-4 pr-8 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
            />
            {(searchInput || activeSearch) && (
              <button
                type="button"
                aria-label="Clear catalog search"
                onClick={() => {
                  setSearchInput('');
                  applySearch('');
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="h-10 px-5 rounded-full text-xs font-bold btn-cinema transition shrink-0"
          >
            Search
          </button>
        </form>
      </div>

      {(loading || statusError || items.length === 0 || activeSearch) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
          <p>
            {loading
              ? 'Loading catalog...'
              : statusError
              ? `Could not reach catalog (${statusError}). Please try again shortly.`
              : items.length === 0
              ? activeSearch
                ? `No titles matched "${activeSearch}".`
                : 'No catalog items returned.'
              : `Showing ${items.length} results for "${activeSearch}"`}
          </p>
          {!loading && statusError && (
            <button
              type="button"
              onClick={() => catalogQuery.refetch()}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold border border-white/15"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div key={idx} className="space-y-2">
              <div className="aspect-[2/3] w-full rounded-2xl dc-skeleton" />
              <div className="h-3.5 w-4/5 rounded dc-skeleton" />
              <div className="h-2.5 w-1/2 rounded dc-skeleton" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
          {items.map((item, idx) => (
            <button
              key={`${item.type}-${item.id}`}
              type="button"
              onClick={() => openTitleModal(item)}
              style={{ animationDelay: `${Math.min(idx, 10) * 20}ms` }}
              className="explore-card dc-card-enter group text-left flex flex-col select-none"
            >
              <div className="relative aspect-[2/3] w-full rounded-2xl bg-[#121416] overflow-hidden border border-white/10 group-hover:border-zinc-300/55 shadow-lg transition">
                {item.poster && !brokenPosters[`${item.type}-${item.id}`] ? (
                  <img
                    src={item.poster}
                    alt={item.name}
                    loading="lazy"
                    onError={() =>
                      setBrokenPosters((prev) => ({ ...prev, [`${item.type}-${item.id}`]: true }))
                    }
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 text-center text-neutral-600">
                    <Film className="w-8 h-8" />
                    <span className="text-[11px] font-medium text-neutral-400 line-clamp-2">{item.name}</span>
                  </div>
                )}
                <span
                  className={`dc-poster-overlay-pill absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border backdrop-blur-md ${
                    item.type === 'series'
                      ? 'bg-indigo-500/85 text-white border-indigo-300/40'
                      : 'bg-sky-400/85 text-slate-950 border-green-200/50'
                  }`}
                >
                  {item.type === 'series' ? 'Series' : 'Movie'}
                </span>
                {item.network && (
                  <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                    <PlatformBadge network={item.network} size="sm" />
                  </div>
                )}
              </div>
              <div className="pt-2 px-0.5 space-y-0.5 w-full min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-white truncate">{item.name}</p>
                <p className="text-[11px] text-neutral-400 truncate">
                  {[item.release_info, item.imdb_rating ? `★ ${item.imdb_rating}` : ''].filter(Boolean).join(' · ') ||
                    item.id}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Available Sources Modal */}
      {selectedTitle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selectedTitle.name}
          className="!mt-0 fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-end sm:items-stretch sm:justify-end p-0 dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedTitle(null);
            }
          }}
        >
          <div className="dc-modal-panel w-full sm:max-w-2xl rounded-t-3xl sm:rounded-none sm:rounded-l-3xl bg-[#121416]/98 backdrop-blur-2xl border-t sm:border-t-0 sm:border-l border-white/12 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-none sm:h-full flex flex-col">
            <div className="px-5 py-4 border-b border-white/10 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                {selectedTitle.poster && !brokenPosters[`modal-${selectedTitle.id}`] && (
                  <img
                    src={selectedTitle.poster}
                    alt={selectedTitle.name}
                    onError={() =>
                      setBrokenPosters((prev) => ({ ...prev, [`modal-${selectedTitle.id}`]: true }))
                    }
                    className="w-11 aspect-[2/3] rounded-lg object-cover border border-white/15 shrink-0"
                  />
                )}
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm sm:text-base font-bold text-white truncate">{selectedTitle.name}</h2>
                    {selectedTitle.network && <PlatformBadge network={selectedTitle.network} size="sm" />}
                  </div>
                  <p className="text-xs text-neutral-400 truncate">
                    {[
                      selectedTitle.type.toUpperCase(),
                      selectedTitle.release_info,
                      selectedTitle.imdb_rating ? `★ ${selectedTitle.imdb_rating}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTitle(null)}
                aria-label="Close sources modal"
                className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-neutral-400 hover:text-white shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto text-xs">
              {selectedTitle.description && (
                <p className="text-xs text-neutral-300 leading-relaxed line-clamp-3">
                  {selectedTitle.description}
                </p>
              )}

              {(selectedTitle.genres || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {(selectedTitle.genres || []).slice(0, 5).map((g) => (
                    <span
                      key={g}
                      className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-[10px] text-neutral-300"
                    >
                      {g}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {matchedLibraryVideo && (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200">
                    <Check className="w-3.5 h-3.5" />
                    <span className="font-semibold">In Your Library</span>
                    {onPlayLibraryVideo && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTitle(null);
                          onPlayLibraryVideo(matchedLibraryVideo);
                        }}
                        className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white text-black font-bold text-[11px] hover:bg-neutral-200 transition"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Play Now</span>
                      </button>
                    )}
                  </div>
                )}

                <a
                  href={`https://www.youtube.com/results?search_query=${encodeURIComponent(
                    `${selectedTitle.name} ${selectedTitle.release_info || ''} official trailer`.trim()
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 font-medium transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Watch Trailer</span>
                </a>
              </div>

              {serviceOffline ? (
                <div className="rounded-2xl border border-white/20 bg-white/5 p-5 text-center space-y-3">
                  <div className="w-11 h-11 mx-auto rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-white">
                    <ShieldAlert className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-white">Media Service Offline</p>
                    <p className="text-xs text-neutral-300">
                      External sources are temporarily unavailable. Please try again shortly or contact your administrator.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {user?.role === 'admin' && (
                      <a href="/admin#vpn" className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold">
                        Open Admin
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => streamsQuery.refetch()}
                      className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {selectedTitle.type === 'series' && (
                    <div className="space-y-2.5">
                      {seasons.length > 0 && (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {seasons.map((s) => (
                              <button
                                key={s}
                                type="button"
                                onClick={() => {
                                  setSelectedSeason(s);
                                  const firstEp = episodes.find((ep) => ep.season === s);
                                  if (firstEp) setSelectedEpisodeId(firstEp.id);
                                }}
                                className={`px-3 py-1 rounded-full text-[11px] font-semibold border transition ${
                                  selectedSeason === s
                                    ? 'btn-accent border-transparent'
                                    : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'
                                }`}
                              >
                                Season {s}
                              </button>
                            ))}
                          </div>

                          <div>
                            <select
                              aria-label="Episode"
                              value={selectedEpisodeId}
                              onChange={(e) => setSelectedEpisodeId(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-xs"
                            >
                              {seasonEpisodes.map((ep) => (
                                <option key={ep.id} value={ep.id}>
                                  E{String(ep.episode).padStart(2, '0')} · {ep.title || `Episode ${ep.episode}`}
                                </option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}

                      <button
                        type="button"
                        disabled={seasonPackLoading}
                        onClick={handleDownloadSeasonPack}
                        className="w-full py-2.5 px-4 rounded-xl bg-sky-400/15 hover:bg-sky-400/25 border border-white/22 text-zinc-100 font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5 text-sky-400" />
                        <span>
                          {seasonPackLoading
                            ? `Queuing Season ${selectedSeason}...`
                            : `Download Full Season ${selectedSeason}${seasonEpisodes.length > 0 ? ` (${seasonEpisodes.length} eps)` : ''}`}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* 1-Click Smart Download Hero Card */}
                  {!loadingStreams && bestStream && (
                    <div className="p-3.5 rounded-2xl bg-gradient-to-r from-green-400/10 via-sky-500/10 to-indigo-500/10 border border-white/18 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-300">
                          <Sparkles className="w-3 h-3" />
                          <span>Recommended Best Match</span>
                        </span>
                        <p className="text-xs sm:text-sm font-bold text-white truncate">
                          {bestStream.clean_name || bestStream.release_title || selectedTitle.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                          <span className="px-1.5 py-0.5 rounded font-semibold dc-torrent-seed">
                            ▲ {Number(bestStream.seeds ?? 0)} Seeds
                          </span>
                          <span className="px-1.5 py-0.5 rounded font-semibold dc-torrent-leech">
                            ▼ {Number(bestStream.leechers ?? 0)} Leechers
                          </span>
                          {[bestStream.quality, bestStream.video_codec, bestStream.size].filter(Boolean).length > 0 && (
                            <span className="text-neutral-300">
                              {[bestStream.quality, bestStream.video_codec, bestStream.size].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleQueueStream(bestStream)}
                        className="btn-cinema inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold shrink-0 shadow-lg"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Smart Download</span>
                      </button>
                    </div>
                  )}

                  {/* 1-Tap Source Filter Chips */}
                  {!loadingStreams && streams.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: `All (${streams.length})` },
                          { id: 'healthy', label: 'Healthy Only' },
                          ...(selectedTitle.type === 'series'
                            ? [{ id: 'season_pack' as const, label: 'Season Packs' }]
                            : []),
                          { id: '4k', label: '4K' },
                          { id: '1080p', label: '1080p' },
                        ] as const
                      ).map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setSourceFilter(chip.id)}
                          className={`px-3 py-1 rounded-full text-[11px] font-medium transition border ${
                            sourceFilter === chip.id
                              ? 'btn-accent font-semibold border-transparent'
                              : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {loadingStreams ? (
                      <p className="text-neutral-400">Loading available sources...</p>
                    ) : filteredStreams.length === 0 ? (
                      <p className="text-neutral-400">
                        {streams.length === 0
                          ? 'No streams found for this selection.'
                          : 'No streams match this filter chip.'}
                      </p>
                    ) : (
                      filteredStreams.map((s, idx) => {
                        const seeds = Math.max(0, Number(s.seeds ?? 0));
                        const leechers = Math.max(0, Number(s.leechers ?? 0));
                        const isHealthy = seeds > 0;
                        return (
                          <div
                            key={idx}
                            className={`flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/10 transition ${
                              isHealthy ? 'dc-torrent-row-ok' : 'dc-torrent-row-dead'
                            }`}
                          >
                            <div className="min-w-0 space-y-1.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  aria-hidden="true"
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    isHealthy ? 'dc-torrent-dot-ok' : 'dc-torrent-dot-dead'
                                  }`}
                                />
                                <p className="font-semibold text-white truncate">
                                  {s.clean_name || s.release_title || s.title || s.name || 'HD Stream'}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                <span
                                  title="Seeders"
                                  className={`px-1.5 py-0.5 rounded font-semibold ${
                                    isHealthy ? 'dc-torrent-seed' : 'dc-torrent-leech'
                                  }`}
                                >
                                  ▲ {seeds} Seeds
                                </span>
                                <span
                                  title="Leechers"
                                  className="px-1.5 py-0.5 rounded font-semibold dc-torrent-leech"
                                >
                                  ▼ {leechers} Leechers
                                </span>
                                {s.quality && (
                                  <span className="px-1.5 py-0.5 rounded bg-white/15 text-white border border-white/30 font-semibold">
                                    {s.quality}
                                  </span>
                                )}
                                {(s.video_codec || s.hdr) && (
                                  <span className="px-1.5 py-0.5 rounded bg-white/10 text-neutral-200 border border-white/15">
                                    {[s.video_codec, s.hdr].filter(Boolean).join(' · ')}
                                  </span>
                                )}
                                {s.audio && (
                                  <span className="px-1.5 py-0.5 rounded bg-white/10 text-neutral-200 border border-white/15">
                                    {s.audio}
                                  </span>
                                )}
                                {s.size && (
                                  <span className="px-1.5 py-0.5 rounded bg-white/10 text-neutral-200 border border-white/10">
                                    {s.size}
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={queuingHash === `${s.infohash}:${Number(s.file_idx || 0)}`}
                              onClick={() => handleQueueStream(s)}
                              className="btn-accent px-3.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0 disabled:opacity-60"
                            >
                              {queuingHash === `${s.infohash}:${Number(s.file_idx || 0)}` ? 'Queueing...' : 'Download'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}

              {similarCatalogItems.length > 0 && (
                <div className="pt-3 border-t border-white/10 space-y-2.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">Similar Titles</p>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {similarCatalogItems.map((sim) => (
                      <button
                        key={sim.id}
                        type="button"
                        onClick={() => openTitleModal(sim)}
                        className="text-left group space-y-1 focus:outline-none"
                      >
                        <div className="aspect-[2/3] rounded-lg overflow-hidden bg-white/5 border border-white/10 group-hover:border-white/30 transition flex items-center justify-center">
                          {sim.poster ? (
                            <img src={sim.poster} alt={sim.name} className="w-full h-full object-cover" />
                          ) : (
                            <Film className="w-4 h-4 text-neutral-600" />
                          )}
                        </div>
                        <p className="text-[10px] font-medium text-neutral-300 truncate group-hover:text-white">
                          {sim.name}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
