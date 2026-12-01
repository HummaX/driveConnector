import React, { useCallback, useEffect, useState } from 'react';
import { Compass, Film, ShieldAlert, Tv, X } from 'lucide-react';
import { api } from '../api/client';
import { CatalogEpisode, CatalogItem, CatalogStream, UserSession } from '../types';

interface DiscoverSectionProps {
  externalSelectedTitle: CatalogItem | null;
  onClearExternalTitle: () => void;
  onCatalogLoaded?: (movies: CatalogItem[]) => void;
  onStreamQueued: (title: string) => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  user: UserSession | null;
}

export const DiscoverSection: React.FC<DiscoverSectionProps> = ({
  externalSelectedTitle,
  onClearExternalTitle,
  onCatalogLoaded,
  onStreamQueued,
  onNotify,
  user,
}) => {
  const [mediaType, setMediaType] = useState<'movie' | 'series'>('movie');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Sources modal state
  const [selectedTitle, setSelectedTitle] = useState<CatalogItem | null>(null);
  const [episodes, setEpisodes] = useState<CatalogEpisode[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [streams, setStreams] = useState<CatalogStream[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [serviceOffline, setServiceOffline] = useState(false);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setStatusError(null);
    try {
      const res = await api.getCatalog({ type: mediaType, search: activeSearch, limit: 24 });
      const list = res.items || [];
      setItems(list);
      if (res.error && list.length === 0) setStatusError(res.error);
      if (mediaType === 'movie' && !activeSearch && onCatalogLoaded) {
        onCatalogLoaded(list);
      }
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Catalog unavailable');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [mediaType, activeSearch, onCatalogLoaded]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const fetchStreams = useCallback(async (type: 'movie' | 'series', streamId: string) => {
    setLoadingStreams(true);
    setServiceOffline(false);
    setStreams([]);
    try {
      const res = await api.getCatalogStreams({ type, id: streamId });
      if (res.vpn_required) {
        setServiceOffline(true);
      } else {
        setStreams((res.streams || []).slice(0, 30));
      }
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Could not fetch sources', 'error');
    } finally {
      setLoadingStreams(false);
    }
  }, [onNotify]);

  const openTitleModal = useCallback(
    async (item: CatalogItem) => {
      setSelectedTitle(item);
      setEpisodes([]);
      setStreams([]);
      setServiceOffline(false);
      if (item.type === 'series') {
        setLoadingStreams(true);
        try {
          const meta = await api.getCatalogMeta('series', item.id);
          const eps = (meta.videos || [])
            .filter((v) => Number(v.season || 0) > 0)
            .map((v) => ({
              id: v.id,
              season: Number(v.season),
              episode: Number(v.episode),
              title: v.title || v.name,
            }))
            .sort((a, b) => a.season - b.season || a.episode - b.episode);
          setEpisodes(eps);
          if (eps.length > 0) {
            setSelectedSeason(eps[0].season);
            setSelectedEpisodeId(eps[0].id);
            await fetchStreams('series', eps[0].id);
            return;
          }
        } catch {
          // fallback below
        }
        const fallbackId = `${item.id}:1:1`;
        setSelectedSeason(1);
        setSelectedEpisodeId(fallbackId);
        await fetchStreams('series', fallbackId);
      } else {
        await fetchStreams('movie', item.id);
      }
    },
    [fetchStreams]
  );

  useEffect(() => {
    if (externalSelectedTitle) {
      openTitleModal(externalSelectedTitle);
      onClearExternalTitle();
    }
  }, [externalSelectedTitle, openTitleModal, onClearExternalTitle]);

  const seasons = React.useMemo(
    () => [...new Set(episodes.map((e) => e.season))].sort((a, b) => a - b),
    [episodes]
  );
  const seasonEpisodes = React.useMemo(
    () => episodes.filter((e) => e.season === selectedSeason),
    [episodes, selectedSeason]
  );

  const handleQueueStream = async (s: CatalogStream) => {
    if (!s.infohash) return;
    const baseLabel = selectedTitle?.name || s.clean_name || 'Media';
    const metaTag = [s.quality, s.audio].filter(Boolean).join(' · ') || 'HD Stream';
    const fullTitle = `${baseLabel} (${metaTag})`;
    try {
      await api.downloadCatalogStream({
        infohash: s.infohash,
        file_idx: Number(s.file_idx || 0),
        title: fullTitle,
        filename: s.behavior_hints?.filename || s.release_title || '',
        poster_url: selectedTitle?.poster || undefined,
        sources: Array.isArray(s.sources) ? s.sources : [],
      });
      setSelectedTitle(null);
      onStreamQueued(fullTitle);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Download failed', 'error');
    }
  };

  return (
    <section id="explore-section" className="space-y-4 pt-4 border-t border-white/10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Compass className="w-5 h-5 text-accent shrink-0" />
          <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">Discover Movies &amp; Shows</h2>
          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono uppercase bg-white/5 text-accent border border-white/10 shrink-0">
            Catalog
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full md:w-auto">
          <div className="inline-flex items-center p-1 rounded-xl bg-white/5 border border-white/10 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setMediaType('movie')}
              className={`px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-lg text-xs transition ${
                mediaType === 'movie'
                  ? 'font-semibold bg-white/10 text-white'
                  : 'font-medium text-neutral-400 hover:text-white'
              }`}
            >
              Movies
            </button>
            <button
              type="button"
              onClick={() => setMediaType('series')}
              className={`px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-lg text-xs transition ${
                mediaType === 'series'
                  ? 'font-semibold bg-white/10 text-white'
                  : 'font-medium text-neutral-400 hover:text-white'
              }`}
            >
              Series
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setActiveSearch(searchInput.trim());
            }}
            className="flex items-center gap-2 w-full sm:w-auto"
          >
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search movies & shows..."
              className="flex-1 min-w-0 sm:w-56 h-10 sm:h-8 px-3 rounded-xl bg-white/5 border border-white/10 text-sm sm:text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/50"
            />
            <button type="submit" className="h-10 sm:h-8 px-4 sm:px-3 rounded-xl text-xs font-semibold btn-accent transition shrink-0">
              Search
            </button>
          </form>
        </div>
      </div>

      <p className="text-[11px] font-mono text-neutral-400">
        {loading
          ? 'Loading catalog...'
          : statusError
          ? `Could not reach catalog (${statusError}). Please try again shortly.`
          : items.length === 0
          ? activeSearch
            ? `No ${mediaType} titles matched "${activeSearch}".`
            : 'No catalog items returned.'
          : activeSearch
          ? `Showing ${items.length} ${mediaType} results for "${activeSearch}"`
          : `Showing top ${items.length} ${mediaType === 'series' ? 'series' : 'movies'} — select a title to view available sources`}
      </p>

      {loading && items.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="rounded-2xl bg-white/[0.03] border border-white/10 overflow-hidden flex flex-col">
              <div className="aspect-[2/3] w-full dc-skeleton" />
              <div className="p-2.5 space-y-1.5">
                <div className="h-3 w-4/5 rounded dc-skeleton" />
                <div className="h-2.5 w-1/2 rounded dc-skeleton" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-4">
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onClick={() => openTitleModal(item)}
              style={{ animationDelay: `${Math.min(idx, 10) * 20}ms` }}
              className="explore-card dc-card-enter group text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/40 overflow-hidden flex flex-col"
            >
              <div className="relative aspect-[2/3] w-full bg-neutral-900 overflow-hidden">
                {item.poster ? (
                  <img
                    src={item.poster}
                    alt={item.name}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-neutral-600">
                    <Film className="w-8 h-8" />
                  </div>
                )}
                <span className="dc-poster-overlay-pill absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono uppercase text-neutral-200 border border-white/10">
                  {item.type}
                </span>
              </div>
              <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
                <p className="text-xs font-semibold text-white line-clamp-2 leading-snug">{item.name}</p>
                <p className="text-[10px] font-mono text-neutral-400 truncate">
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
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedTitle(null);
          }}
        >
          <div className="dc-modal-panel w-full max-w-xl rounded-2xl bg-[#111114] border border-white/15 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <Tv className="w-4 h-4 text-accent shrink-0" />
                <h2 className="text-sm font-semibold text-white truncate">{selectedTitle.name}</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTitle(null)}
                aria-label="Close sources modal"
                className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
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
                      onClick={() => openTitleModal(selectedTitle)}
                      className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {selectedTitle.type === 'series' && seasons.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        aria-label="Season"
                        value={selectedSeason}
                        onChange={(e) => {
                          const sNum = Number(e.target.value);
                          setSelectedSeason(sNum);
                          const firstEp = episodes.find((ep) => ep.season === sNum);
                          if (firstEp) {
                            setSelectedEpisodeId(firstEp.id);
                            fetchStreams('series', firstEp.id);
                          }
                        }}
                        className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-xs"
                      >
                        {seasons.map((s) => (
                          <option key={s} value={s}>
                            Season {s}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Episode"
                        value={selectedEpisodeId}
                        onChange={(e) => {
                          setSelectedEpisodeId(e.target.value);
                          fetchStreams('series', e.target.value);
                        }}
                        className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-xs"
                      >
                        {seasonEpisodes.map((ep) => (
                          <option key={ep.id} value={ep.id}>
                            E{String(ep.episode).padStart(2, '0')} · {ep.title || `Episode ${ep.episode}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {loadingStreams ? (
                      <p className="text-neutral-400">Loading available sources...</p>
                    ) : streams.length === 0 ? (
                      <p className="text-neutral-400">No streams found for this selection.</p>
                    ) : (
                      streams.map((s, idx) => {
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
                              onClick={() => handleQueueStream(s)}
                              className="btn-accent px-3.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0"
                            >
                              Download
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
