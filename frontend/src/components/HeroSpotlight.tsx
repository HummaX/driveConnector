import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Cloud, Heart, Play } from 'lucide-react';
import { CatalogItem, VideoItem } from '../types';
import { formatBytes, formatDisplayTitle, inferResolutionTag, isCloudVideo } from '../utils/format';

interface HeroSpotlightProps {
  videos: VideoItem[];
  catalogMovies: CatalogItem[];
  onPlayVideo: (video: VideoItem) => void;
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
  onSelectCatalog,
  onToggleFavorite,
  onConnectDrive,
}) => {
  const [slideIdx, setSlideIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  const libPool = videos.filter((v) => v.poster_url).slice(0, 3);
  const fallbackLib = libPool.length ? libPool : videos.slice(0, 2);

  const slides: Slide[] = [
    ...fallbackLib.map((video): Slide => ({ kind: 'library', video })),
    ...catalogMovies.slice(0, 4).map((catalog): Slide => ({ kind: 'catalog', catalog })),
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
      <section className="relative rounded-2xl sm:rounded-3xl overflow-hidden border border-white/15 bg-neutral-900/75 shadow-2xl p-4 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6">
        <div className="space-y-2 sm:space-y-2.5 max-w-xl">
          <span className="inline-block px-2 py-0.5 rounded-md bg-white/10 text-accent text-[11px] font-mono font-semibold uppercase">
            Cloud Cinema
          </span>
          <h2 className="text-xl sm:text-3xl font-extrabold text-white tracking-tight">
            Your Private Cinema Library
          </h2>
          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
            Connect Google Drive, drag and drop videos anywhere, or add a video link to stream seamlessly on any screen.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={onConnectDrive}
              className="btn-accent inline-flex items-center gap-2 min-h-[40px] px-4 py-2 sm:px-5 sm:py-2.5 rounded-xl text-xs font-bold shadow-lg"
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
  const badgeType = isLib ? 'LIBRARY' : active.catalog.type.toUpperCase();
  const resTag = isLib ? inferResolutionTag(active.video) : '';
  const overview = isLib
    ? active.video.folder_path
      ? `Folder: ${active.video.folder_path}`
      : 'Instant progressive streaming from your personal media library.'
    : active.catalog.description || 'Browse available sources and add straight to your personal library.';
  const metaText = isLib
    ? `${active.video.status === 'REMOTE_ONLY' ? 'CLOUD' : 'LOCAL'} • ${formatBytes(active.video.file_size_bytes)}${
        resTag ? ` • ${resTag}` : ''
      }`
    : [active.catalog.release_info, active.catalog.imdb_rating ? `★ ${active.catalog.imdb_rating}` : '']
        .filter(Boolean)
        .join(' • ') || 'Featured Title';

  return (
    <section
      id="hero-spotlight"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative rounded-2xl sm:rounded-3xl overflow-hidden border border-white/15 bg-neutral-900/75 shadow-2xl"
    >
      {posterUrl && (
        <div
          className="absolute inset-0 bg-cover bg-center opacity-35 blur-[2px] dc-hero-kenburns transition-all duration-700"
          style={{ backgroundImage: `url(${posterUrl})` }}
        />
      )}
      <div
        id="hero-scrim"
        className="absolute inset-0 bg-gradient-to-r from-[#09090b] via-[#09090b]/85 to-transparent"
      />

      <div className="relative z-10 p-4 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6 min-h-[175px] sm:min-h-[235px]">
        <div className="max-w-2xl space-y-2 sm:space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] font-mono">
            <span className="px-2 py-0.5 rounded-md bg-white/10 text-accent font-semibold uppercase">Spotlight</span>
            <span className="px-2 py-0.5 rounded-md bg-white/10 text-white font-semibold uppercase">{badgeType}</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 text-neutral-200 max-w-full truncate">
              {isLib && isCloudVideo(active.video) && <Cloud className="w-3 h-3 shrink-0" />}
              <span className="truncate">{metaText}</span>
            </span>
          </div>

          <h2 className="text-xl sm:text-3xl font-extrabold text-white tracking-tight line-clamp-2">{title}</h2>
          <p className="text-xs sm:text-sm text-neutral-300 line-clamp-2 sm:line-clamp-3 leading-relaxed">{overview}</p>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => (isLib ? onPlayVideo(active.video) : onSelectCatalog(active.catalog))}
              className="btn-accent inline-flex items-center gap-2 min-h-[40px] px-4 py-2 sm:px-5 sm:py-2.5 rounded-xl text-xs font-bold shadow-lg"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{isLib ? 'Play Now' : 'View Sources'}</span>
            </button>

            {isLib && (
              <button
                type="button"
                onClick={() => onToggleFavorite(active.video.video_id, !active.video.is_favorite)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 sm:py-2.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-white border border-white/15 transition"
              >
                <Heart className={`w-3.5 h-3.5 ${active.video.is_favorite ? 'fill-current' : ''}`} />
                <span>{active.video.is_favorite ? 'Favorited' : 'Favorite'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex md:flex-col items-end justify-between gap-4 shrink-0">
          {posterUrl && (
            <div className="hidden md:block w-28 aspect-[2/3] rounded-xl overflow-hidden border border-white/20 shadow-2xl bg-neutral-900">
              <img src={posterUrl} alt={title} className="w-full h-full object-cover" />
            </div>
          )}

          {slides.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-neutral-300 mr-1">
                {slideIdx + 1} / {slides.length}
              </span>
              <button
                type="button"
                aria-label="Previous spotlight slide"
                onClick={() => setSlideIdx((prev) => (prev - 1 + slides.length) % slides.length)}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Next spotlight slide"
                onClick={() => setSlideIdx((prev) => (prev + 1) % slides.length)}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {slides.length > 1 && (
        <div className="relative z-10 px-4 sm:px-7 pb-3.5 sm:pb-4 flex items-center gap-1.5">
          {slides.map((_, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`Slide ${idx + 1}`}
              onClick={() => setSlideIdx(idx)}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                idx === slideIdx ? 'w-6 bg-accent-fill' : 'w-2 bg-neutral-500/45 hover:bg-neutral-500/75'
              }`}
            />
          ))}
        </div>
      )}
    </section>
  );
};
