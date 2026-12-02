import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Cloud, Heart, Info, Play } from 'lucide-react';
import { CatalogItem, VideoItem } from '../types';
import { formatDisplayTitle, formatDuration, inferResolutionTag, isCloudVideo } from '../utils/format';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';

interface HeroSpotlightProps {
  videos: VideoItem[];
  catalogMovies: CatalogItem[];
  onPlayVideo: (video: VideoItem, resumeSeconds?: number) => void;
  onInspectVideo?: (video: VideoItem) => void;
  onSelectCatalog: (item: CatalogItem) => void;
  onToggleFavorite: (videoId: string, nextValue: boolean) => void;
  onConnectDrive: () => void;
}

type Slide =
  | { kind: 'library'; video: VideoItem }
  | { kind: 'catalog'; catalog: CatalogItem };

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({
  videos,
  catalogMovies,
  onPlayVideo,
  onInspectVideo,
  onSelectCatalog,
  onToggleFavorite,
  onConnectDrive,
}) => {
  const [slideIdx, setSlideIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const playableVideos = videos.filter(
    (v) => v.status === 'LOCAL_READY' || v.status === 'READY' || v.status === 'REMOTE_ONLY'
  );
  const libPool = playableVideos.filter((v) => v.poster_url).slice(0, 3);
  const fallbackLib = libPool.length ? libPool : playableVideos.slice(0, 2);

  // Put slides with backdrop/poster art first so Slide 1 never opens on a blank dark gradient
  const rawSlides: Slide[] = [
    ...fallbackLib.map((video): Slide => ({ kind: 'library', video })),
    ...catalogMovies.slice(0, 4).map((catalog): Slide => ({ kind: 'catalog', catalog })),
  ];
  const slides: Slide[] = [
    ...rawSlides.filter((s) => (s.kind === 'library' ? Boolean(s.video.poster_url) : Boolean(s.catalog.poster))),
    ...rawSlides.filter((s) => !(s.kind === 'library' ? Boolean(s.video.poster_url) : Boolean(s.catalog.poster))),
  ];

  useEffect(() => {
    if (slideIdx >= slides.length) setSlideIdx(0);
  }, [slides.length, slideIdx]);

  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    const id = window.setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % slides.length);
    }, 6500);
    return () => window.clearInterval(id);
  }, [slides.length, paused]);

  if (slides.length === 0) {
    return (
      <section className="relative w-full border-b border-white/10 bg-gradient-to-b from-white/[0.04] to-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-3">
          <span className="inline-block px-2.5 py-0.5 rounded-full bg-white/10 text-accent text-[11px] font-semibold uppercase tracking-wider">
            Cloud Cinema
          </span>
          <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight max-w-xl">
            Your Private Cinema Stage
          </h1>
          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed max-w-xl">
            Connect Google Drive, drop video files anywhere, or discover trending movies and shows in one calm workspace.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onConnectDrive}
              className="btn-accent inline-flex items-center gap-2 min-h-[42px] px-5 py-2.5 rounded-xl text-xs font-bold shadow-lg"
            >
              <Cloud className="w-4 h-4" />
              <span>Connect Google Drive</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const active = slides[slideIdx] || slides[0];
  const isLib = active.kind === 'library';
  const title = isLib ? formatDisplayTitle(active.video.title) : active.catalog.name;
  const posterUrl = isLib ? active.video.poster_url : active.catalog.poster;
  const resTag = isLib ? inferResolutionTag(active.video) : '';
  const resumeSec = isLib ? Number(active.video.last_position_seconds || 0) : 0;

  const metaParts = isLib
    ? [
        active.video.release_year ? String(active.video.release_year) : '',
        active.video.imdb_rating ? `★ ${active.video.imdb_rating}` : '',
        resTag,
        formatDuration(active.video.duration_seconds),
        ...(active.video.genres || []).slice(0, 2),
      ].filter(Boolean)
    : [
        active.catalog.release_info || '',
        active.catalog.imdb_rating ? `★ ${active.catalog.imdb_rating}` : '',
        ...(active.catalog.genres || []).slice(0, 3),
      ].filter(Boolean);

  const overview = isLib
    ? active.video.overview ||
      'Stream instantly with adaptive playback across all your devices from your personal Cloud Cinema.'
    : active.catalog.description || 'Browse available high-speed sources and add straight to your personal library.';

  return (
    <section
      id="hero-spotlight"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current == null || slides.length <= 1) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const delta = endX - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(delta) > 45) {
          setSlideIdx((prev) =>
            delta < 0 ? (prev + 1) % slides.length : (prev - 1 + slides.length) % slides.length
          );
        }
      }}
      className="relative w-full overflow-hidden border-b border-white/10 min-h-[290px] sm:min-h-[390px] lg:min-h-[430px] flex items-end"
    >
      {posterUrl && (
        <div
          className="absolute inset-0 bg-cover bg-center opacity-50 dc-hero-kenburns transition-all duration-700"
          style={{ backgroundImage: `url(${posterUrl})` }}
        />
      )}
      <div id="hero-scrim" className="absolute inset-0 dc-hero-gradient" />

      <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="max-w-2xl space-y-2.5 sm:space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-neutral-300">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-white font-semibold uppercase tracking-wider text-[10px]">
              <span className={`w-1.5 h-1.5 rounded-full ${isLib ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              <span>{isLib ? 'In Your Library' : active.catalog.type === 'series' ? 'Featured Series' : 'Featured Movie'}</span>
            </span>
            {isLib && isCloudVideo(active.video) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/25 text-sky-200 text-[10px]">
                <Cloud className="w-3 h-3 text-sky-400" />
                <span>Google Drive</span>
              </span>
            )}
            {(() => {
              const heroNet = isLib
                ? active.video.network || inferNetworkFromTitle(active.video.title)
                : active.catalog.network;
              return heroNet ? <PlatformBadge network={heroNet} size="sm" /> : null;
            })()}
          </div>

          <h1 className="text-2xl sm:text-4xl lg:text-5xl font-extrabold text-white tracking-tight leading-tight line-clamp-2">
            {title}
          </h1>

          {metaParts.length > 0 && (
            <p className="text-xs sm:text-sm text-neutral-300 font-medium">{metaParts.join(' · ')}</p>
          )}

          <p className="text-xs sm:text-sm text-neutral-300 line-clamp-2 max-w-xl leading-relaxed">
            {overview}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isLib ? (
              <>
                <button
                  type="button"
                  onClick={() => onPlayVideo(active.video, resumeSec > 5 ? resumeSec : 0)}
                  className="btn-accent inline-flex items-center gap-2 min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold shadow-lg"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{resumeSec > 5 ? `Resume ${formatDuration(resumeSec)}` : 'Play'}</span>
                </button>
                {onInspectVideo && (
                  <button
                    type="button"
                    onClick={() => onInspectVideo(active.video)}
                    className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 text-xs font-semibold backdrop-blur-md transition"
                  >
                    <Info className="w-3.5 h-3.5" />
                    <span>Details</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Toggle favorite"
                  onClick={() => onToggleFavorite(active.video.video_id, !active.video.is_favorite)}
                  className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white backdrop-blur-md transition"
                >
                  <Heart className={`w-4 h-4 ${active.video.is_favorite ? 'fill-current text-rose-400' : ''}`} />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onSelectCatalog(active.catalog)}
                className="btn-accent inline-flex items-center gap-2 min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold shadow-lg"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>View Sources</span>
              </button>
            )}
          </div>
        </div>

        {slides.length > 1 && (
          <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
            <div className="flex items-center gap-1.5">
              {slides.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-label={`Show slide ${idx + 1}`}
                  onClick={() => setSlideIdx(idx)}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === slideIdx ? 'w-6 bg-accent-fill' : 'w-2 bg-white/30 hover:bg-white/60'
                  }`}
                />
              ))}
            </div>
            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Previous slide"
                onClick={() => setSlideIdx((prev) => (prev - 1 + slides.length) % slides.length)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center transition"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Next slide"
                onClick={() => setSlideIdx((prev) => (prev + 1) % slides.length)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center transition"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
