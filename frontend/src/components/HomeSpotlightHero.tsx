import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Clock, Cloud, Info, Play, Sparkles, X } from 'lucide-react';
import { CatalogItem, ContinueWatchingItem, VideoItem } from '../types';
import { formatBytes, formatDisplayTitle, formatDuration, inferResolutionTag, isCloudVideo } from '../utils/format';
import { isPlayableVideo } from '../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';

interface HomeSpotlightHeroProps {
  featuredVideo: VideoItem | null;
  fallbackCatalog: CatalogItem | null;
  continueItems?: ContinueWatchingItem[];
  libraryVideos?: VideoItem[];
  onPlayVideo: (video: VideoItem, resumeSec?: number) => void;
  onInspectVideo: (video: VideoItem) => void;
  onResumeItem?: (item: ContinueWatchingItem) => void;
  onRemoveContinue?: (itemId: string) => void;
  onSelectCatalog?: (item: CatalogItem) => void;
  onOpenLibrary?: () => void;
}

export const HomeSpotlightHero: React.FC<HomeSpotlightHeroProps> = React.memo(({
  featuredVideo,
  fallbackCatalog,
  continueItems = [],
  libraryVideos = [],
  onPlayVideo,
  onInspectVideo,
  onResumeItem,
  onRemoveContinue,
  onSelectCatalog,
  onOpenLibrary,
}) => {
  const activePoster = featuredVideo ? featuredVideo.poster_url || null : fallbackCatalog?.poster || null;
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    setPosterFailed(false);
  }, [activePoster]);

  if (!featuredVideo && !fallbackCatalog) return null;

  const quickQueue = continueItems.slice(0, 4);
  const altPicks =
    quickQueue.length === 0
      ? libraryVideos.filter((v) => v.video_id !== featuredVideo?.video_id && isPlayableVideo(v)).slice(0, 4)
      : [];

  const renderHorizontalDock = () => {
    if (quickQueue.length === 0 && altPicks.length === 0) return null;
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(245,180,75,0.8)]" />
            <h2 className="font-display text-sm sm:text-base font-bold text-white tracking-tight">
              {quickQueue.length > 0 ? 'Pick Up Where You Left Off' : 'Queued for Tonight'}
            </h2>
          </div>
          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 transition"
            >
              <span>Browse Catalog ({libraryVideos.length})</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {quickQueue.length > 0
            ? quickQueue.map((item) => {
                const pct =
                  item.duration_seconds > 0
                    ? Math.min(100, Math.round((item.position_seconds / item.duration_seconds) * 100))
                    : 0;
                return (
                  <div
                    key={item.item_id}
                    className="dc-bento-card group relative flex items-center gap-3 p-2.5 rounded-2xl hover:border-amber-400/40 transition"
                  >
                    <button
                      type="button"
                      onClick={() => onResumeItem?.(item)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <div className="relative w-20 aspect-video rounded-xl bg-[#0a0908] overflow-hidden shrink-0 border border-white/10">
                        {item.poster_url ? (
                          <img src={item.poster_url} alt={item.title} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Play className="w-3.5 h-3.5 text-amber-300" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                          <Play className="w-4 h-4 text-amber-300 fill-current" />
                        </div>
                        {pct > 0 && (
                          <div className="absolute bottom-0 inset-x-0 h-[3px] bg-white/20">
                            <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-white truncate">
                          {formatDisplayTitle(item.title)}
                        </p>
                        <p className="text-[10.5px] font-mono text-stone-400 flex items-center gap-1 mt-1">
                          <Clock className="w-2.5 h-2.5 text-amber-400" />
                          <span>{formatDuration(item.position_seconds)}</span>
                          {item.duration_seconds > 0 && <span>/ {formatDuration(item.duration_seconds)}</span>}
                        </p>
                      </div>
                    </button>
                    {onRemoveContinue && (
                      <button
                        type="button"
                        onClick={() => onRemoveContinue(item.item_id)}
                        aria-label={`Remove ${item.title} from resume list`}
                        className="p-1.5 rounded-lg text-stone-500 hover:text-white hover:bg-white/10 transition shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            : altPicks.map((vid) => (
                <button
                  key={vid.video_id}
                  type="button"
                  onClick={() => onPlayVideo(vid, 0)}
                  className="dc-bento-card group flex items-center gap-3 p-2.5 rounded-2xl hover:border-amber-400/40 text-left transition"
                >
                  <div className="relative w-16 aspect-[4/3] rounded-xl bg-[#0a0908] overflow-hidden shrink-0 border border-white/10">
                    {vid.poster_url ? (
                      <img src={vid.poster_url} alt={vid.title} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Play className="w-3.5 h-3.5 text-amber-300" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">{formatDisplayTitle(vid.title)}</p>
                    <p className="text-[10.5px] font-mono text-stone-400 mt-0.5 truncate">
                      {[vid.release_year, inferResolutionTag(vid), formatDuration(vid.duration_seconds)]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <Play className="w-3.5 h-3.5 text-stone-500 group-hover:text-amber-300 shrink-0 transition" />
                </button>
              ))}
        </div>
      </div>
    );
  };

  if (featuredVideo) {
    const title = formatDisplayTitle(featuredVideo.title);
    const poster = !posterFailed ? featuredVideo.poster_url || null : null;
    const resTag = inferResolutionTag(featuredVideo);
    const dur = formatDuration(featuredVideo.duration_seconds);
    const durSec = Number(featuredVideo.duration_seconds || 0);
    const pos = Number(featuredVideo.last_position_seconds || 0);
    const isWatched = Boolean(featuredVideo.watched || (durSec > 0 && pos / durSec >= 0.9));
    const canResume = pos > 10 && !isWatched;
    const playable = isPlayableVideo(featuredVideo);
    const fromCloud = isCloudVideo(featuredVideo);
    const isSeries = Boolean(featuredVideo.media_type === 'series' || featuredVideo.series_name);
    const network = featuredVideo.network || inferNetworkFromTitle(featuredVideo.title);
    const meta = [
      featuredVideo.release_year ? String(featuredVideo.release_year) : '',
      featuredVideo.imdb_rating ? `★ ${featuredVideo.imdb_rating}` : '',
      resTag,
      dur,
      featuredVideo.file_size_bytes ? formatBytes(featuredVideo.file_size_bytes) : '',
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <section className="space-y-5">
        {/* Full-Width Widescreen Editorial Premiere Banner */}
        <div className="dc-spotlight-hero dc-on-dark relative overflow-hidden rounded-[28px] min-h-[340px] sm:min-h-[420px] flex flex-col justify-between p-6 sm:p-10">
          {poster && (
            <img
              src={poster}
              alt=""
              aria-hidden="true"
              onError={() => setPosterFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-center opacity-50 pointer-events-none select-none scale-[1.02]"
            />
          )}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'linear-gradient(12deg, rgba(10,9,8,0.98) 12%, rgba(16,14,12,0.82) 48%, rgba(20,17,14,0.28) 100%)',
            }}
          />

          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-300/40 text-[10px] font-mono font-bold uppercase tracking-[0.2em] text-amber-200 backdrop-blur-md">
                <Sparkles className="w-3 h-3 text-amber-300" />
                <span>Tonight&apos;s Feature</span>
              </span>
              <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono uppercase tracking-wider text-stone-200 backdrop-blur-md">
                {isSeries ? 'Series' : 'Film'}
              </span>
              {fromCloud && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/20 border border-sky-400/35 text-[10px] font-mono text-sky-200 backdrop-blur-md">
                  <Cloud className="w-3 h-3" />
                  <span>Cloud</span>
                </span>
              )}
            </div>
            {network && <PlatformBadge network={network} size="sm" />}
          </div>

          <div className="relative z-10 max-w-2xl space-y-4 pt-14">
            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-5xl lg:text-[3.4rem] font-bold tracking-tight text-white leading-[1.02] line-clamp-2">
                {title}
              </h1>
              {meta && <p className="text-xs sm:text-sm font-mono text-amber-100/85">{meta}</p>}
            </div>

            <p className="text-xs sm:text-sm text-stone-300/90 leading-relaxed line-clamp-2 max-w-xl">
              {featuredVideo.overview || 'Ready for instant direct playback with adaptive quality and resume sync across all your screens.'}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {playable ? (
                <button
                  type="button"
                  onClick={() => onPlayVideo(featuredVideo, canResume ? pos : 0)}
                  className="btn-cinema inline-flex items-center gap-2.5 h-12 px-7 rounded-full text-xs sm:text-sm font-bold transition"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>{canResume ? `Resume · ${formatDuration(pos)}` : 'Watch Now'}</span>
                </button>
              ) : (
                <span className="inline-flex items-center h-12 px-5 rounded-full bg-amber-500/15 border border-amber-400/35 text-xs font-mono font-bold uppercase tracking-wider text-amber-200">
                  {featuredVideo.status === 'FAILED' ? 'Unavailable' : 'Preparing Stream'}
                </span>
              )}
              <button
                type="button"
                onClick={() => onInspectVideo(featuredVideo)}
                className="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-white/10 hover:bg-white/16 border border-white/20 text-xs sm:text-sm font-semibold text-white backdrop-blur-xl transition"
              >
                <Info className="w-4 h-4 text-amber-300" />
                <span>Details</span>
              </button>
            </div>
          </div>
        </div>

        {renderHorizontalDock()}
      </section>
    );
  }

  if (!fallbackCatalog) return null;
  const catPoster = !posterFailed ? fallbackCatalog.poster || null : null;
  const catTitle = fallbackCatalog.name || 'Trending Release';
  const catMeta = [
    fallbackCatalog.type === 'series' ? 'SERIES' : 'FILM',
    fallbackCatalog.release_info,
    fallbackCatalog.imdb_rating ? `★ ${fallbackCatalog.imdb_rating}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="space-y-5">
      <div className="dc-spotlight-hero dc-on-dark relative overflow-hidden rounded-[28px] min-h-[300px] sm:min-h-[360px] flex flex-col justify-between p-6 sm:p-10">
        {catPoster && (
          <img
            src={catPoster}
            alt=""
            aria-hidden="true"
            onError={() => setPosterFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-45 pointer-events-none"
          />
        )}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'linear-gradient(12deg, rgba(10,9,8,0.98) 12%, rgba(16,14,12,0.82) 52%, rgba(20,17,14,0.34) 100%)',
          }}
        />
        <div className="relative z-10">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-300/40 text-[10px] font-mono font-bold uppercase tracking-[0.2em] text-amber-200">
            <Sparkles className="w-3 h-3 text-amber-300" />
            <span>Curated Discovery</span>
          </span>
        </div>
        <div className="relative z-10 max-w-2xl space-y-3.5 pt-10 min-w-0">
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-tight line-clamp-2">
            {catTitle}
          </h1>
          {catMeta && <p className="text-xs sm:text-sm font-mono text-amber-100/85">{catMeta}</p>}
          {fallbackCatalog.description && (
            <p className="text-xs sm:text-sm text-stone-300/90 line-clamp-2">{fallbackCatalog.description}</p>
          )}
          {onSelectCatalog && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => onSelectCatalog(fallbackCatalog)}
                className="btn-cinema inline-flex items-center gap-2 h-11 px-6 rounded-full text-xs sm:text-sm font-bold transition"
              >
                <Sparkles className="w-4 h-4" />
                <span>Find Streams</span>
              </button>
            </div>
          )}
        </div>
      </div>
      {renderHorizontalDock()}
    </section>
  );
});
