import React from 'react';
import { Cloud, Info, Play, Sparkles } from 'lucide-react';
import { CatalogItem, VideoItem } from '../types';
import { formatBytes, formatDisplayTitle, formatDuration, inferResolutionTag, isCloudVideo } from '../utils/format';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';

interface HomeSpotlightHeroProps {
  featuredVideo: VideoItem | null;
  fallbackCatalog: CatalogItem | null;
  onPlayVideo: (video: VideoItem, resumeSec?: number) => void;
  onInspectVideo: (video: VideoItem) => void;
  onSelectCatalog?: (item: CatalogItem) => void;
}

export const HomeSpotlightHero: React.FC<HomeSpotlightHeroProps> = React.memo(({
  featuredVideo,
  fallbackCatalog,
  onPlayVideo,
  onInspectVideo,
  onSelectCatalog,
}) => {
  if (!featuredVideo && !fallbackCatalog) return null;

  if (featuredVideo) {
    const title = formatDisplayTitle(featuredVideo.title);
    const poster = featuredVideo.poster_url || null;
    const resTag = inferResolutionTag(featuredVideo);
    const dur = formatDuration(featuredVideo.duration_seconds);
    const pos = Number(featuredVideo.last_position_seconds || 0);
    const canResume = pos > 10;
    const fromCloud = isCloudVideo(featuredVideo);
    const isSeries = Boolean(featuredVideo.media_type === 'series' || featuredVideo.series_name);
    const network = featuredVideo.network || inferNetworkFromTitle(featuredVideo.title);
    const meta = [
      featuredVideo.release_year ? String(featuredVideo.release_year) : '',
      featuredVideo.imdb_rating ? `★ ${featuredVideo.imdb_rating}` : '',
      resTag,
      dur,
      formatBytes(featuredVideo.file_size_bytes),
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <section className="dc-spotlight-hero dc-on-dark relative overflow-hidden rounded-3xl min-h-[270px] sm:min-h-[340px] flex items-end">
        {poster && (
          <img
            src={poster}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover object-center scale-110 blur-2xl opacity-35 pointer-events-none select-none"
          />
        )}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'linear-gradient(105deg, rgba(5,8,20,0.96) 0%, rgba(8,14,34,0.82) 52%, rgba(14,22,48,0.45) 100%)',
          }}
        />
        <div
          className="absolute -top-24 -right-20 w-80 h-80 rounded-full pointer-events-none blur-3xl opacity-45"
          style={{
            background: 'radial-gradient(circle, rgba(34,211,238,0.34) 0%, rgba(99,102,241,0.22) 55%, transparent 75%)',
          }}
        />

        <div className="relative z-10 w-full p-5 sm:p-8 lg:p-10 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <div className="max-w-xl space-y-3.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-400/15 border border-cyan-300/35 text-[10px] font-bold uppercase tracking-widest text-cyan-200 backdrop-blur-md">
                <Sparkles className="w-3 h-3 text-cyan-300" />
                <span>Featured Pick</span>
              </span>
              <span className="px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/35 text-[10px] font-bold uppercase tracking-wider text-indigo-200 backdrop-blur-md">
                {isSeries ? 'Series' : 'Movie'}
              </span>
              {fromCloud && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-400/30 text-[10px] font-semibold text-sky-200 backdrop-blur-md">
                  <Cloud className="w-3 h-3" />
                  <span>Cloud</span>
                </span>
              )}
              {network && <PlatformBadge network={network} size="sm" />}
            </div>

            <div className="space-y-1.5">
              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white leading-[1.08] line-clamp-2">
                {title}
              </h1>
              {meta && <p className="text-xs sm:text-sm font-medium text-slate-300 font-mono">{meta}</p>}
            </div>

            <p className="text-xs sm:text-sm text-slate-300/90 leading-relaxed line-clamp-2 max-w-lg">
              {featuredVideo.overview || 'Stream instantly in full quality or save offline to any device.'}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onPlayVideo(featuredVideo, canResume ? pos : 0)}
                className="btn-cinema inline-flex items-center gap-2 h-11 px-6 rounded-2xl text-xs sm:text-sm font-bold transition"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>{canResume ? `Resume ${formatDuration(pos)}` : 'Play Now'}</span>
              </button>
              <button
                type="button"
                onClick={() => onInspectVideo(featuredVideo)}
                className="inline-flex items-center gap-2 h-11 px-5 rounded-2xl bg-slate-900/70 hover:bg-slate-800/80 border border-cyan-300/25 text-xs sm:text-sm font-semibold text-slate-100 backdrop-blur-xl transition"
              >
                <Info className="w-4 h-4 text-cyan-300" />
                <span>Details</span>
              </button>
            </div>
          </div>

          {poster && (
            <button
              type="button"
              onClick={() => onInspectVideo(featuredVideo)}
              aria-label={`Inspect ${title}`}
              className="hidden sm:block shrink-0 w-36 lg:w-44 aspect-[2/3] rounded-2xl overflow-hidden border border-cyan-300/30 shadow-2xl shadow-cyan-950/60 hover:scale-[1.03] transition duration-300"
            >
              <img src={poster} alt={title} className="w-full h-full object-cover" />
            </button>
          )}
        </div>
      </section>
    );
  }

  if (!fallbackCatalog) return null;
  const catMeta = [
    fallbackCatalog.type === 'series' ? 'SERIES' : 'MOVIE',
    fallbackCatalog.release_info,
    fallbackCatalog.imdb_rating ? `★ ${fallbackCatalog.imdb_rating}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="dc-spotlight-hero dc-on-dark relative overflow-hidden rounded-3xl min-h-[250px] sm:min-h-[300px] flex items-end">
      {fallbackCatalog.poster && (
        <img
          src={fallbackCatalog.poster}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-30 pointer-events-none"
        />
      )}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(105deg, rgba(5,8,20,0.96) 0%, rgba(8,14,34,0.82) 55%, rgba(14,22,48,0.48) 100%)',
        }}
      />
      <div className="relative z-10 w-full p-5 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
        <div className="max-w-xl space-y-3">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-400/15 border border-cyan-300/35 text-[10px] font-bold uppercase tracking-widest text-cyan-200">
            <Sparkles className="w-3 h-3 text-cyan-300" />
            <span>Trending Now</span>
          </span>
          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight line-clamp-2">
            {fallbackCatalog.name}
          </h1>
          {catMeta && <p className="text-xs sm:text-sm font-mono text-slate-300">{catMeta}</p>}
          {fallbackCatalog.description && (
            <p className="text-xs sm:text-sm text-slate-300/90 line-clamp-2 max-w-lg">{fallbackCatalog.description}</p>
          )}
          {onSelectCatalog && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => onSelectCatalog(fallbackCatalog)}
                className="btn-cinema inline-flex items-center gap-2 h-11 px-6 rounded-2xl text-xs sm:text-sm font-bold transition"
              >
                <Sparkles className="w-4 h-4" />
                <span>Explore Sources</span>
              </button>
            </div>
          )}
        </div>
        {fallbackCatalog.poster && (
          <div className="hidden sm:block shrink-0 w-36 aspect-[2/3] rounded-2xl overflow-hidden border border-cyan-300/30 shadow-2xl">
            <img src={fallbackCatalog.poster} alt={fallbackCatalog.name} className="w-full h-full object-cover" />
          </div>
        )}
      </div>
    </section>
  );
});
