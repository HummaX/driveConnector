import React, { useEffect, useState } from 'react';
import { Cloud, Info, Play, Sparkles, Clock, X, ArrowUpRight } from 'lucide-react';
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

  // Right-rail candidates: Continue Watching first, otherwise recent playable titles from library
  const quickQueue = continueItems.slice(0, 4);
  const altPicks =
    quickQueue.length === 0
      ? libraryVideos.filter((v) => v.video_id !== featuredVideo?.video_id && isPlayableVideo(v)).slice(0, 4)
      : [];

  const renderRightRail = () => (
    <aside className="dc-bento-card rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-3.5 min-h-[260px]">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)] shrink-0" />
            <h2 className="font-display text-sm font-bold text-white tracking-tight truncate">
              {quickQueue.length > 0 ? 'Jump Back In' : 'Up Next in Studio'}
            </h2>
          </div>
          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 transition shrink-0"
            >
              <span>All</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {quickQueue.length > 0 ? (
          <div className="space-y-2">
            {quickQueue.map((item) => {
              const pct =
                item.duration_seconds > 0
                  ? Math.min(100, Math.round((item.position_seconds / item.duration_seconds) * 100))
                  : 0;
              return (
                <div
                  key={item.item_id}
                  className="group relative flex items-center gap-3 p-2 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] hover:border-cyan-400/35 transition"
                >
                  <button
                    type="button"
                    onClick={() => onResumeItem?.(item)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <div className="relative w-20 aspect-video rounded-xl bg-[#070c1c] overflow-hidden shrink-0 border border-white/10">
                      {item.poster_url ? (
                        <img src={item.poster_url} alt={item.title} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Play className="w-3.5 h-3.5 text-cyan-300" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                        <Play className="w-4 h-4 text-white fill-current" />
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
                      <p className="text-[10.5px] font-mono text-slate-400 flex items-center gap-1 mt-0.5">
                        <Clock className="w-2.5 h-2.5 text-cyan-400" />
                        <span>{formatDuration(item.position_seconds)}</span>
                        {item.duration_seconds > 0 && <span>/ {formatDuration(item.duration_seconds)}</span>}
                      </p>
                    </div>
                  </button>
                  {onRemoveContinue && (
                    <button
                      type="button"
                      onClick={() => onRemoveContinue(item.item_id)}
                      aria-label={`Remove ${item.title}`}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-white hover:bg-white/10 transition shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : altPicks.length > 0 ? (
          <div className="space-y-2">
            {altPicks.map((vid) => (
              <button
                key={vid.video_id}
                type="button"
                onClick={() => onPlayVideo(vid, 0)}
                className="group w-full flex items-center gap-3 p-2 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] hover:border-cyan-400/35 text-left transition"
              >
                <div className="relative w-16 aspect-[4/3] rounded-xl bg-[#070c1c] overflow-hidden shrink-0 border border-white/10">
                  {vid.poster_url ? (
                    <img src={vid.poster_url} alt={vid.title} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Play className="w-3.5 h-3.5 text-cyan-300" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-white truncate">{formatDisplayTitle(vid.title)}</p>
                  <p className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                    {[vid.release_year, inferResolutionTag(vid), formatDuration(vid.duration_seconds)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <Play className="w-3.5 h-3.5 text-slate-400 group-hover:text-cyan-300 shrink-0" />
              </button>
            ))}
          </div>
        ) : (
          <div className="py-6 text-center space-y-1.5">
            <p className="text-xs font-semibold text-white">Ready to Stream</p>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Your recently watched titles and instant resume queue appear right here.
            </p>
          </div>
        )}
      </div>

      <div className="pt-2.5 border-t border-white/[0.07] flex items-center justify-between text-[11px] font-mono text-slate-400">
        <span>{libraryVideos.length} {libraryVideos.length === 1 ? 'title' : 'titles'} in studio</span>
        <span className="text-cyan-300/90">Direct · HLS</span>
      </div>
    </aside>
  );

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
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
        {/* Left 8-Col Full-Bleed Cinema Stage */}
        <div className="lg:col-span-8 dc-spotlight-hero dc-on-dark relative overflow-hidden rounded-3xl min-h-[300px] sm:min-h-[380px] flex flex-col justify-between p-5 sm:p-8">
          {poster && (
            <img
              src={poster}
              alt=""
              aria-hidden="true"
              onError={() => setPosterFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-center opacity-55 pointer-events-none select-none"
            />
          )}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'linear-gradient(15deg, rgba(5,8,20,0.97) 6%, rgba(7,12,28,0.82) 48%, rgba(8,14,34,0.32) 100%)',
            }}
          />

          {/* Top Editorial Bar inside Hero */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-400/15 border border-cyan-300/35 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-cyan-200 backdrop-blur-md">
                <Sparkles className="w-3 h-3 text-cyan-300" />
                <span>Now Featuring</span>
              </span>
              <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono uppercase tracking-wider text-slate-200 backdrop-blur-md">
                {isSeries ? 'Series' : 'Movie'}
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

          {/* Bottom Editorial Title + Split Action Dock */}
          <div className="relative z-10 max-w-2xl space-y-4 pt-12">
            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white leading-[1.04] line-clamp-2">
                {title}
              </h1>
              {meta && <p className="text-xs sm:text-[13px] font-mono text-cyan-100/85">{meta}</p>}
            </div>

            <p className="text-xs sm:text-sm text-slate-300/90 leading-relaxed line-clamp-2 max-w-xl">
              {featuredVideo.overview || 'Stream instantly in original quality or manage across your devices.'}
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
                  {featuredVideo.status === 'FAILED' ? 'Failed' : 'Preparing'}
                </span>
              )}
              <button
                type="button"
                onClick={() => onInspectVideo(featuredVideo)}
                className="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-white/10 hover:bg-white/15 border border-white/20 text-xs sm:text-sm font-semibold text-white backdrop-blur-xl transition"
              >
                <Info className="w-4 h-4 text-cyan-300" />
                <span>Inspect</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right 4-Col Quick Resume / Up Next Bento Panel */}
        <div className="lg:col-span-4 flex flex-col">{renderRightRail()}</div>
      </section>
    );
  }

  if (!fallbackCatalog) return null;
  const catPoster = !posterFailed ? fallbackCatalog.poster || null : null;
  const catTitle = fallbackCatalog.name || 'Featured Title';
  const catMeta = [
    fallbackCatalog.type === 'series' ? 'SERIES' : 'MOVIE',
    fallbackCatalog.release_info,
    fallbackCatalog.imdb_rating ? `★ ${fallbackCatalog.imdb_rating}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
      <div className="lg:col-span-8 dc-spotlight-hero dc-on-dark relative overflow-hidden rounded-3xl min-h-[280px] sm:min-h-[340px] flex flex-col justify-between p-5 sm:p-8">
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
              'linear-gradient(15deg, rgba(5,8,20,0.97) 6%, rgba(7,12,28,0.82) 52%, rgba(8,14,34,0.38) 100%)',
          }}
        />
        <div className="relative z-10">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-400/15 border border-cyan-300/35 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-cyan-200">
            <Sparkles className="w-3 h-3 text-cyan-300" />
            <span>Trending Catalog</span>
          </span>
        </div>
        <div className="relative z-10 max-w-xl space-y-3.5 pt-10 min-w-0">
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight line-clamp-2">
            {catTitle}
          </h1>
          {catMeta && <p className="text-xs sm:text-sm font-mono text-cyan-100/85">{catMeta}</p>}
          {fallbackCatalog.description && (
            <p className="text-xs sm:text-sm text-slate-300/90 line-clamp-2">{fallbackCatalog.description}</p>
          )}
          {onSelectCatalog && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => onSelectCatalog(fallbackCatalog)}
                className="btn-cinema inline-flex items-center gap-2 h-11 px-6 rounded-full text-xs sm:text-sm font-bold transition"
              >
                <Sparkles className="w-4 h-4" />
                <span>Explore Sources</span>
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="lg:col-span-4 flex flex-col">{renderRightRail()}</div>
    </section>
  );
});
