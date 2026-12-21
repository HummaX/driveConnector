import React from 'react';
import {
  Cloud,
  CloudUpload,
  Download,
  Film,
  HardDriveDownload,
  Heart,
  Info,
  MoreHorizontal,
  Play,
  Trash2,
  User,
} from 'lucide-react';
import { VideoItem } from '../types';
import {
  formatBytes,
  formatDisplayTitle,
  formatDuration,
  inferResolutionTag,
  isCloudVideo,
} from '../utils/format';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';

interface MediaCardProps {
  video: VideoItem;
  isAdmin?: boolean;
  viewMode: 'grid' | 'list';
  bulkMode: boolean;
  selected: boolean;
  index: number;
  onToggleSelect: (videoId: string) => void;
  onPlay: (video: VideoItem) => void;
  onInspect?: (video: VideoItem) => void;
  onToggleFlag: (videoId: string, field: 'is_favorite' | 'watch_later', val: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDelete: (videoId: string, title: string) => void;
}

export const MediaCard: React.FC<MediaCardProps> = React.memo(({
  video,
  isAdmin = false,
  viewMode,
  bulkMode,
  selected,
  index,
  onToggleSelect,
  onPlay,
  onInspect,
  onToggleFlag,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDelete,
}) => {
  const fromCloud = isCloudVideo(video);
  const isRemoteOnly = video.status === 'REMOTE_ONLY';
  const isLocalReady = video.status === 'LOCAL_READY' || video.status === 'READY';
  const isPlayable = isLocalReady || isRemoteOnly;
  const isFailed = video.status === 'FAILED';
  const displayTitle = formatDisplayTitle(video.title);
  const dur = formatDuration(video.duration_seconds);
  const resTag = inferResolutionTag(video);
  const pos = Number(video.last_position_seconds || 0);
  const totalDur = Number(video.duration_seconds || 0);
  const pct = totalDur > 0 ? Math.min(100, Math.round((pos / totalDur) * 100)) : 0;
  const epTag =
    video.media_type === 'series' && video.season_number != null && video.episode_number != null
      ? `S${String(video.season_number).padStart(2, '0')}E${String(video.episode_number).padStart(2, '0')}`
      : null;
  const isSeriesItem = Boolean(video.media_type === 'series' || epTag || (video.series_name && video.series_name.trim()));
  const platformName = video.network || inferNetworkFromTitle(video.title);

  const badgeLabel =
    video.status === 'LOCAL_READY' || video.status === 'READY'
      ? 'LOCAL'
      : video.status === 'REMOTE_ONLY'
      ? 'CLOUD'
      : video.status || 'MEDIA';

  const delayMs = Math.min(index, 10) * 22;

  if (viewMode === 'list') {
    return (
      <div
        style={{ animationDelay: `${delayMs}ms` }}
        className={`dc-card-enter flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-2xl bg-[#0b1124]/80 hover:bg-[#101834] border ${
          selected ? 'border-cyan-400' : 'border-slate-700/45 hover:border-cyan-400/35'
        } transition`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {bulkMode && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(video.video_id)}
              className="w-4 h-4 accent-white shrink-0"
            />
          )}

          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (bulkMode) {
                onToggleSelect(video.video_id);
              } else if (!isPlayable && onInspect) {
                onInspect(video);
              } else if (isPlayable) {
                onPlay(video);
              }
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (bulkMode) {
                  onToggleSelect(video.video_id);
                } else if (!isPlayable && onInspect) {
                  onInspect(video);
                } else if (isPlayable) {
                  onPlay(video);
                }
              }
            }}
            className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
          >
            <div className="relative w-24 aspect-video rounded-lg bg-neutral-900 overflow-hidden shrink-0 flex items-center justify-center border border-white/10">
              {video.poster_url ? (
                <img
                  src={video.poster_url}
                  alt={displayTitle}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Film className="w-5 h-5 text-neutral-600" />
              )}
              {pct > 0 && (
                <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
                  <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <h3 title={video.title} className="text-sm font-semibold text-white truncate">
                {displayTitle}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-[11px] text-neutral-400 font-mono mt-0.5">
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold uppercase ${
                    isSeriesItem
                      ? 'bg-sky-500/20 text-sky-300 border-sky-400/35'
                      : 'bg-violet-500/20 text-violet-300 border-violet-400/35'
                  }`}
                >
                  {isSeriesItem ? 'Series' : 'Movie'}
                </span>
                {platformName && <PlatformBadge network={platformName} size="sm" />}
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] ${
                    isFailed
                      ? 'bg-rose-500/20 text-rose-300 border-rose-400/35 font-bold'
                      : 'bg-black/80 text-white border-white/25'
                  }`}
                >
                  {fromCloud && <Cloud className="w-3 h-3 shrink-0" />}
                  <span>{badgeLabel}</span>
                </span>
                {resTag && (
                  <span className="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-white/10 text-white border-white/25">
                    {resTag}
                  </span>
                )}
                {epTag && (
                  <span className="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-white/10 text-white border-white/25">
                    {epTag}
                  </span>
                )}
                {video.release_year && <span>{video.release_year}</span>}
                {video.imdb_rating && <span>★ {video.imdb_rating}</span>}
                <span>{formatBytes(video.file_size_bytes)}</span>
                {dur && <span className="whitespace-nowrap">{dur}</span>}
                {isAdmin && video.owner_username && video.owner_username !== 'admin' && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] bg-white/5 text-neutral-200 border-white/15">
                    <User className="w-2.5 h-2.5" />
                    <span>@{video.owner_username}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-white/5">
          {onInspect && (
            <button
              type="button"
              title="Details"
              aria-label="View details"
              onClick={() => onInspect(video)}
              className="min-h-[38px] sm:min-h-0 p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-300"
            >
              <Info className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Favorite"
            aria-label="Toggle favorite"
            onClick={() => onToggleFlag(video.video_id, 'is_favorite', !video.is_favorite)}
            className={`min-h-[38px] sm:min-h-0 p-2 rounded-lg bg-white/5 hover:bg-white/10 border ${
              video.is_favorite ? 'text-white border-white/40' : 'text-neutral-400 border-white/10'
            }`}
          >
            <Heart className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${video.is_favorite ? 'fill-current' : ''}`} />
          </button>

          {isPlayable && (
            <>
              <button
                type="button"
                onClick={() => onPlay(video)}
                className="btn-accent flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition"
              >
                Play
              </button>

              <button
                type="button"
                onClick={() => onDownloadDevice(video)}
                title="Download to this device"
                aria-label="Download to device"
                className="min-h-[38px] sm:min-h-0 p-2 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 hover:text-white border border-white/10"
              >
                <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </>
          )}

          {isRemoteOnly && (
            <button
              type="button"
              onClick={() => onDownloadLocal(video.video_id)}
              title="Save copy to server"
              aria-label="Save copy to server"
              className="min-h-[38px] sm:min-h-0 p-2 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10"
            >
              <HardDriveDownload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}

          {isLocalReady && !video.drive_file_id && (
            <button
              type="button"
              onClick={() => onUploadToDrive(video.video_id, displayTitle)}
              title="Upload to Google Drive"
              aria-label="Upload to Google Drive"
              className="min-h-[38px] sm:min-h-0 p-2 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10"
            >
              <CloudUpload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onDelete(video.video_id, displayTitle)}
            title="Delete"
            aria-label="Delete video"
            className="min-h-[38px] sm:min-h-0 p-2 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/10"
          >
            <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // CEO Redesign: Clean 2:3 Cinema Poster Card (Zero cluttered action bar underneath)
  const metaLine = [
    video.release_year ? String(video.release_year) : '',
    video.imdb_rating ? `★ ${video.imdb_rating}` : '',
    resTag || dur || formatBytes(video.file_size_bytes),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <article
      style={{ animationDelay: `${delayMs}ms` }}
      tabIndex={0}
      onClick={() => {
        if (bulkMode) {
          onToggleSelect(video.video_id);
        } else if (onInspect) {
          onInspect(video);
        } else {
          onPlay(video);
        }
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (bulkMode) {
            onToggleSelect(video.video_id);
          } else if (onInspect) {
            onInspect(video);
          } else {
            onPlay(video);
          }
        }
      }}
      className="cinema-card dc-card-enter group flex flex-col cursor-pointer select-none"
    >
      <div
        className={`relative aspect-[2/3] w-full rounded-2xl bg-[#0b1124] overflow-hidden border ${
          selected ? 'border-cyan-400 ring-2 ring-cyan-400/40' : 'border-slate-700/50 group-hover:border-cyan-400/55'
        } shadow-lg flex items-center justify-center transition`}
      >
        {video.poster_url ? (
          <img
            src={video.poster_url}
            alt={displayTitle}
            loading="lazy"
            decoding="async"
            className="card-poster w-full h-full object-cover"
          />
        ) : (
          <div className="w-full p-3 text-center space-y-2 flex flex-col items-center justify-center overflow-hidden">
            <Film className="w-9 h-9 text-neutral-600 shrink-0" />
            <span className="w-full px-1 text-[11px] font-medium text-neutral-300 line-clamp-3 break-words leading-snug">
              {displayTitle}
            </span>
          </div>
        )}

        <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none" />

        {/* Desktop Centered 1-Click Play Overlay */}
        {!bulkMode && isPlayable && (
          <div className="card-overlay opacity-0 hidden sm:flex absolute inset-0 bg-black/35 items-center justify-center">
            <button
              type="button"
              aria-label={`Play ${displayTitle}`}
              onClick={(e) => {
                e.stopPropagation();
                onPlay(video);
              }}
              className="card-play-btn btn-cinema w-12 h-12 rounded-full flex items-center justify-center shadow-2xl"
            >
              <Play className="w-5 h-5 ml-0.5 fill-current" />
            </button>
          </div>
        )}

        {/* Top-Left Movie/Series Tag + Cloud / Episode Pill */}
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1 flex-wrap pr-8">
          <span
            className={`dc-poster-overlay-pill px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wide backdrop-blur-md ${
              isSeriesItem
                ? 'bg-indigo-500/85 text-white border-indigo-300/40'
                : 'bg-cyan-500/85 text-slate-950 border-cyan-200/50'
            }`}
          >
            {isSeriesItem ? 'Series' : 'Movie'}
          </span>
          {fromCloud && (
            <span
              title={isRemoteOnly ? 'Cloud Stream' : 'Synced with Google Drive'}
              className="dc-poster-overlay-pill inline-flex items-center justify-center w-6 h-6 rounded-full border backdrop-blur-md bg-black/75 text-sky-400 border-white/20"
            >
              <Cloud className="w-3 h-3" />
            </span>
          )}
          {epTag && (
            <span className="dc-poster-overlay-pill px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold backdrop-blur-md bg-black/75 text-white border-white/20">
              {epTag}
            </span>
          )}
          {isFailed && (
            <span className="dc-poster-overlay-pill px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold backdrop-blur-md bg-rose-500/85 text-white border-rose-300/40">
              FAILED
            </span>
          )}
        </div>

        {/* Top-Right Checkbox (Bulk) or Subtle Inspect Button */}
        {bulkMode ? (
          <input
            type="checkbox"
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggleSelect(video.video_id)}
            className="absolute top-2.5 right-2.5 z-10 w-4 h-4 accent-white"
          />
        ) : (
          onInspect && (
            <button
              type="button"
              aria-label={`Options for ${displayTitle}`}
              onClick={(e) => {
                e.stopPropagation();
                onInspect(video);
              }}
              className="dc-poster-overlay-pill opacity-100 sm:opacity-0 sm:group-hover:opacity-100 absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full border backdrop-blur-md bg-black/75 text-white border-white/20 flex items-center justify-center transition"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          )
        )}

        {platformName && (
          <div className="absolute bottom-2.5 left-2.5 z-10 pointer-events-none">
            <PlatformBadge network={platformName} size="sm" />
          </div>
        )}

        {pct > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
            <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>

      <div className="pt-2 px-0.5 space-y-0.5 min-w-0">
        <h3 title={video.title} className="text-xs sm:text-sm font-semibold text-white truncate">
          {displayTitle}
        </h3>
        <div className="flex items-center justify-between gap-1.5 text-[11px] text-neutral-400">
          <span className="truncate">
            {metaLine || (isFailed ? 'Failed' : isRemoteOnly ? 'Cloud' : isLocalReady ? 'Local' : video.status || 'Media')}
          </span>
          {isAdmin && video.owner_username && video.owner_username !== 'admin' && (
            <span className="font-mono text-[10px] text-neutral-400 shrink-0">@{video.owner_username}</span>
          )}
        </div>
      </div>
    </article>
  );
});
