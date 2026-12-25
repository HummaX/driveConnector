import React from 'react';
import {
  Cloud,
  CloudUpload,
  Download,
  Film,
  HardDriveDownload,
  Heart,
  Info,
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
      ? 'SERVER'
      : video.status === 'REMOTE_ONLY'
      ? 'CLOUD'
      : video.status || 'MEDIA';

  const delayMs = Math.min(index, 10) * 20;

  if (viewMode === 'list') {
    return (
      <div
        style={{ animationDelay: `${delayMs}ms` }}
        className={`dc-card-enter flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-2xl bg-[#141210]/90 hover:bg-[#1c1916] border ${
          selected ? 'border-amber-400' : 'border-white/[0.08] hover:border-amber-400/35'
        } transition`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {bulkMode && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(video.video_id)}
              className="w-4 h-4 accent-amber-400 shrink-0"
            />
          )}

          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (bulkMode) onToggleSelect(video.video_id);
              else if (!isPlayable && onInspect) onInspect(video);
              else if (isPlayable) onPlay(video);
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (bulkMode) onToggleSelect(video.video_id);
                else if (!isPlayable && onInspect) onInspect(video);
                else if (isPlayable) onPlay(video);
              }
            }}
            className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
          >
            <div className="relative w-24 aspect-video rounded-xl bg-[#0a0908] overflow-hidden shrink-0 flex items-center justify-center border border-white/10">
              {video.poster_url ? (
                <img
                  src={video.poster_url}
                  alt={displayTitle}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Film className="w-5 h-5 text-stone-600" />
              )}
              {pct > 0 && (
                <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
                  <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <h3 title={video.title} className="font-display text-sm font-bold text-white truncate">
                {displayTitle}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-[11px] text-stone-400 font-mono mt-1">
                <span
                  className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold uppercase ${
                    isSeriesItem
                      ? 'bg-amber-400/15 text-amber-200 border-amber-400/35'
                      : 'bg-white/[0.06] text-stone-200 border-white/15'
                  }`}
                >
                  {isSeriesItem ? 'Series' : 'Film'}
                </span>
                {platformName && <PlatformBadge network={platformName} size="sm" />}
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] ${
                    isFailed
                      ? 'bg-rose-500/20 text-rose-300 border-rose-400/35 font-bold'
                      : 'bg-white/[0.05] text-stone-300 border-white/15'
                  }`}
                >
                  {fromCloud && <Cloud className="w-3 h-3 shrink-0" />}
                  <span>{badgeLabel}</span>
                </span>
                {resTag && (
                  <span className="px-1.5 py-0.5 rounded-md border text-[10px] font-bold bg-amber-400/10 text-amber-200 border-amber-400/25">
                    {resTag}
                  </span>
                )}
                {epTag && (
                  <span className="px-1.5 py-0.5 rounded-md border text-[10px] font-bold bg-white/10 text-white border-white/20">
                    {epTag}
                  </span>
                )}
                {video.release_year && <span>{video.release_year}</span>}
                {video.imdb_rating && <span className="text-amber-300">★ {video.imdb_rating}</span>}
                <span>{formatBytes(video.file_size_bytes)}</span>
                {dur && <span className="whitespace-nowrap">{dur}</span>}
                {isAdmin && video.owner_username && video.owner_username !== 'admin' && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] bg-white/5 text-stone-200 border-white/15">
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
              aria-label="Inspect details"
              onClick={() => onInspect(video)}
              className="min-h-[38px] sm:min-h-0 p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300"
            >
              <Info className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Save to favorites"
            aria-label="Toggle favorite"
            onClick={() => onToggleFlag(video.video_id, 'is_favorite', !video.is_favorite)}
            className={`min-h-[38px] sm:min-h-0 p-2 rounded-xl bg-white/5 hover:bg-white/10 border ${
              video.is_favorite ? 'text-rose-300 border-rose-400/40' : 'text-stone-400 border-white/10'
            }`}
          >
            <Heart className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${video.is_favorite ? 'fill-current' : ''}`} />
          </button>

          {isPlayable && (
            <>
              <button
                type="button"
                onClick={() => onPlay(video)}
                className="btn-cinema flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 px-4 py-1.5 rounded-xl text-xs font-bold transition"
              >
                Watch
              </button>

              <button
                type="button"
                onClick={() => onDownloadDevice(video)}
                title="Save to this device"
                aria-label="Download to device"
                className="min-h-[38px] sm:min-h-0 p-2 rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 hover:text-white border border-white/10"
              >
                <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </>
          )}

          {isRemoteOnly && (
            <button
              type="button"
              onClick={() => onDownloadLocal(video.video_id)}
              title="Cache copy on server"
              aria-label="Save copy to server"
              className="min-h-[38px] sm:min-h-0 p-2 rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 border border-white/10"
            >
              <HardDriveDownload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}

          {isLocalReady && !video.drive_file_id && (
            <button
              type="button"
              onClick={() => onUploadToDrive(video.video_id, displayTitle)}
              title="Send to Google Drive"
              aria-label="Upload to Google Drive"
              className="min-h-[38px] sm:min-h-0 p-2 rounded-xl bg-white/5 hover:bg-white/10 text-sky-300 border border-white/10"
            >
              <CloudUpload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onDelete(video.video_id, displayTitle)}
            title="Remove"
            aria-label="Delete video"
            className="min-h-[38px] sm:min-h-0 p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-400/20"
          >
            <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // Editorial Framed Poster Card (in-frame frosted bottom typography + warm gold hover halo)
  const metaLine = [
    video.release_year ? String(video.release_year) : '',
    video.imdb_rating ? `★ ${video.imdb_rating}` : '',
    dur || formatBytes(video.file_size_bytes),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <article
      style={{ animationDelay: `${delayMs}ms` }}
      tabIndex={0}
      onClick={() => {
        if (bulkMode) onToggleSelect(video.video_id);
        else if (onInspect) onInspect(video);
        else onPlay(video);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (bulkMode) onToggleSelect(video.video_id);
          else if (onInspect) onInspect(video);
          else onPlay(video);
        }
      }}
      className="cinema-card dc-card-enter dc-on-dark group relative aspect-[2/3] w-full rounded-[20px] bg-[#141210] overflow-hidden border cursor-pointer select-none shadow-lg"
    >
      <div
        className={`absolute inset-0 rounded-[20px] border pointer-events-none z-30 transition ${
          selected
            ? 'border-amber-400 ring-2 ring-amber-400/40'
            : 'border-white/[0.09] group-hover:border-amber-400/50'
        }`}
      />

      {video.poster_url ? (
        <img
          src={video.poster_url}
          alt={displayTitle}
          loading="lazy"
          decoding="async"
          className="card-poster w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full p-5 text-center flex flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#1a1714] to-[#0e0c0a]">
          <Film className="w-9 h-9 text-stone-600 shrink-0" />
          <span className="px-1 text-xs font-display font-bold text-stone-300 line-clamp-3 break-words leading-snug">
            {displayTitle}
          </span>
        </div>
      )}

      {/* Rich Editorial Bottom Scrim */}
      <div className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-[#0a0908] via-[#0a0908]/72 to-transparent pointer-events-none" />

      {/* Top Left Quality / Episode Chip */}
      {(resTag || epTag || isFailed) && !bulkMode && (
        <span
          className={`dc-poster-overlay-pill absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold tracking-wider backdrop-blur-md ${
            isFailed
              ? 'bg-rose-500/85 text-white border-rose-300/40'
              : 'bg-black/70 text-amber-200 border-amber-300/25'
          }`}
        >
          {isFailed ? 'FAILED' : epTag || resTag}
        </span>
      )}

      {/* Top Right Checkbox or Favorite Heart Indicator */}
      {bulkMode ? (
        <input
          type="checkbox"
          checked={selected}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggleSelect(video.video_id)}
          className="absolute top-3 right-3 z-20 w-4 h-4 accent-amber-400"
        />
      ) : video.is_favorite ? (
        <span className="dc-poster-overlay-pill absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-black/70 border border-rose-400/40 flex items-center justify-center text-rose-300 backdrop-blur-md">
          <Heart className="w-3.5 h-3.5 fill-current" />
        </span>
      ) : null}

      {/* Center Play Disc Revealed on Hover (Desktop) */}
      {!bulkMode && isPlayable && (
        <div className="card-overlay opacity-0 hidden sm:flex absolute inset-0 z-10 items-center justify-center pointer-events-none">
          <button
            type="button"
            aria-label={`Watch ${displayTitle}`}
            onClick={(e) => {
              e.stopPropagation();
              onPlay(video);
            }}
            className="card-play-btn pointer-events-auto w-12 h-12 rounded-full btn-cinema flex items-center justify-center shadow-2xl"
          >
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </button>
        </div>
      )}

      {/* Bottom In-Frame Editorial Caption */}
      <div className="absolute inset-x-0 bottom-0 z-20 p-3 space-y-1">
        {platformName && (
          <div className="mb-1">
            <PlatformBadge network={platformName} size="sm" />
          </div>
        )}
        <h3 title={video.title} className="font-display text-sm font-bold text-white leading-snug line-clamp-2">
          {displayTitle}
        </h3>
        <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-mono text-stone-300/85">
          <span className="truncate">{metaLine || (isSeriesItem ? 'Series' : 'Film')}</span>
          {isAdmin && video.owner_username && video.owner_username !== 'admin' && (
            <span className="text-[10px] text-amber-200/80 shrink-0">@{video.owner_username}</span>
          )}
        </div>
      </div>

      {pct > 0 && (
        <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15 z-30">
          <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
        </div>
      )}
    </article>
  );
});
