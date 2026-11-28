import React from 'react';
import { Play, Star, Cloud, HardDrive, Clock } from 'lucide-react';
import { VideoItem } from '../types';

interface HeroSpotlightProps {
  video: VideoItem | null;
  onPlay: (v: VideoItem) => void;
  onToggleFavorite: (id: string, fav: boolean) => void;
  onConnectDrive: () => void;
}

function formatDuration(seconds?: number): string {
  if (!seconds || seconds <= 0) return '--:--';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}h ${m}m`;
  }
  return `${m}m ${s}s`;
}

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({
  video,
  onPlay,
  onToggleFavorite,
  onConnectDrive,
}) => {
  if (!video) {
    return (
      <div className="relative rounded-3xl p-8 sm:p-12 overflow-hidden bg-neutral-900/60 border border-neutral-800/80 mb-8 flex flex-col items-center justify-center text-center shadow-xl">
        <div className="w-14 h-14 rounded-2xl bg-neutral-800/80 border border-neutral-700/50 flex items-center justify-center mb-4 text-neutral-300">
          <Cloud className="w-7 h-7" />
        </div>
        <h2 className="text-xl sm:text-2xl font-bold text-neutral-100 mb-2">
          Your Personal Cloud Streaming Hub
        </h2>
        <p className="text-xs sm:text-sm text-neutral-400 max-w-lg mb-6 leading-relaxed">
          Connect your Google Drive or add direct streaming links to instantly organize and stream movies, shows, and videos in high-definition without storage limits.
        </p>
        <button
          onClick={onConnectDrive}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-white text-neutral-950 hover:bg-neutral-200 transition shadow-lg"
        >
          <Cloud className="w-4 h-4" />
          Connect Cloud Drive
        </button>
      </div>
    );
  }

  const posterUrl = video.has_poster ? `/metadata/${video.id}/poster.webp` : null;

  return (
    <div className="relative rounded-3xl overflow-hidden border border-neutral-800/80 bg-neutral-900/80 mb-8 shadow-2xl">
      {/* Background Poster / Vignette */}
      {posterUrl && (
        <div
          className="absolute inset-0 bg-cover bg-center opacity-25 scale-105 blur-sm transition-all duration-700"
          style={{ backgroundImage: `url(${posterUrl})` }}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-950/70 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-r from-neutral-950/90 via-neutral-950/50 to-transparent" />

      {/* Content */}
      <div className="relative p-6 sm:p-10 lg:p-12 flex flex-col justify-end min-h-[300px] sm:min-h-[360px] z-10">
        {/* Badges */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {video.drive_source ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-white/10 text-neutral-200 border border-white/15 backdrop-blur-md">
              <Cloud className="w-3 h-3 text-neutral-300" />
              Cloud Storage
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-neutral-800/80 text-neutral-300 border border-neutral-700/60">
              <HardDrive className="w-3 h-3 text-neutral-400" />
              Local Storage
            </span>
          )}

          {video.resolution_label && (
            <span className="px-2 py-1 rounded-lg text-[10px] font-mono font-bold bg-neutral-800/80 text-neutral-300 border border-neutral-700/60">
              {video.resolution_label}
            </span>
          )}

          {video.duration ? (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] text-neutral-400 bg-black/40 border border-neutral-800">
              <Clock className="w-3 h-3" />
              {formatDuration(video.duration)}
            </span>
          ) : null}
        </div>

        {/* Title */}
        <h1 className="text-xl sm:text-3xl lg:text-4xl font-extrabold text-white tracking-tight max-w-2xl mb-3 line-clamp-2">
          {video.title || video.filename}
        </h1>

        <p className="text-xs sm:text-sm text-neutral-400 max-w-xl line-clamp-2 mb-6 font-normal">
          {video.filename}
        </p>

        {/* Actions */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => onPlay(video)}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl text-xs sm:text-sm font-bold bg-white text-neutral-950 hover:bg-neutral-200 transition shadow-xl hover:scale-[1.02] active:scale-[0.98]"
          >
            <Play className="w-4 h-4 fill-neutral-950" />
            Play Video
          </button>

          <button
            onClick={() => onToggleFavorite(video.id, !video.favorite)}
            className={`p-3 rounded-2xl border transition ${
              video.favorite
                ? 'bg-white/10 text-white border-white/30'
                : 'bg-neutral-900/80 text-neutral-400 hover:text-white border-neutral-800 hover:bg-neutral-800'
            }`}
            title={video.favorite ? 'Remove Favorite' : 'Mark as Favorite'}
            aria-label="Toggle Favorite"
          >
            <Star className={`w-4 h-4 ${video.favorite ? 'fill-white text-white' : ''}`} />
          </button>
        </div>
      </div>
    </div>
  );
};
