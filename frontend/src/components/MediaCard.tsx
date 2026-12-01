import React from 'react';
import {
  Cloud,
  CloudUpload,
  Download,
  Film,
  HardDriveDownload,
  Heart,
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

interface MediaCardProps {
  video: VideoItem;
  isAdmin?: boolean;
  viewMode: 'grid' | 'list';
  bulkMode: boolean;
  selected: boolean;
  index: number;
  onToggleSelect: (videoId: string) => void;
  onPlay: (video: VideoItem) => void;
  onToggleFlag: (videoId: string, field: 'is_favorite' | 'watch_later', val: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDelete: (videoId: string, title: string) => void;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  video,
  isAdmin = false,
  viewMode,
  bulkMode,
  selected,
  index,
  onToggleSelect,
  onPlay,
  onToggleFlag,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDelete,
}) => {
  const fromCloud = isCloudVideo(video);
  const isRemoteOnly = video.status === 'REMOTE_ONLY';
  const isLocalReady = video.status === 'LOCAL_READY' || video.status === 'READY';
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
        className={`dc-card-enter flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border ${
          selected ? 'border-white' : 'border-white/10'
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
            onClick={() => (bulkMode ? onToggleSelect(video.video_id) : onPlay(video))}
            className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
          >
            <div className="relative w-24 aspect-video rounded-lg bg-neutral-900 overflow-hidden shrink-0 flex items-center justify-center border border-white/10">
              {video.poster_url ? (
                <img src={video.poster_url} alt={displayTitle} loading="lazy" decoding="async" className="w-full h-full object-cover" />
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
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] bg-black/80 text-white border-white/25">
                  {isRemoteOnly && <Cloud className="w-3 h-3 shrink-0" />}
                  <span>{badgeLabel}</span>
                </span>
                {fromCloud && !isRemoteOnly && (
                  <span
                    title="Synced with Google Drive"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] bg-white/10 text-neutral-100 border-white/20"
                  >
                    <Cloud className="w-3 h-3" />
                    <span>Cloud</span>
                  </span>
                )}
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

  return (
    <article
      style={{ animationDelay: `${delayMs}ms` }}
      className={`cinema-card dc-card-enter group rounded-2xl bg-white/[0.03] border ${
        selected ? 'border-white' : 'border-white/10 hover:border-white/30'
      } overflow-hidden flex flex-col shadow-lg`}
    >
      <div
        onClick={() => (bulkMode ? onToggleSelect(video.video_id) : onPlay(video))}
        className="relative aspect-video bg-neutral-900 overflow-hidden cursor-pointer flex items-center justify-center"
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
          <Film className="w-9 h-9 text-neutral-700" />
        )}

        <div className="card-overlay opacity-0 absolute inset-0 bg-black/40 flex items-center justify-center">
          <div className="card-play-btn btn-accent w-12 h-12 rounded-full flex items-center justify-center shadow-xl">
            <Play className="w-5 h-5 ml-0.5 fill-current" />
          </div>
        </div>

        {bulkMode && (
          <input
            type="checkbox"
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggleSelect(video.video_id)}
            className="absolute top-2.5 right-2.5 z-10 w-4 h-4 accent-white"
          />
        )}

        <div className="absolute top-2.5 left-2.5 flex items-center gap-1">
          <span className="dc-poster-overlay-pill inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide backdrop-blur-md bg-black/80 text-white border-white/25">
            {isRemoteOnly && <Cloud className="w-3 h-3 shrink-0" />}
            <span>{badgeLabel}</span>
          </span>
          {fromCloud && !isRemoteOnly && (
            <span
              title="Synced with Google Drive"
              className="dc-poster-overlay-pill inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border text-[10px] backdrop-blur-md bg-black/80 text-white border-white/25"
            >
              <Cloud className="w-3 h-3" />
            </span>
          )}
        </div>

        {resTag && (
          <span
            className={`dc-poster-overlay-pill absolute top-2.5 ${
              bulkMode ? 'right-9' : 'right-2.5'
            } px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold tracking-wide backdrop-blur-md bg-black/80 text-white border-white/25`}
          >
            {epTag ? `${epTag} · ${resTag}` : resTag}
          </span>
        )}
        {!resTag && epTag && (
          <span
            className={`dc-poster-overlay-pill absolute top-2.5 ${
              bulkMode ? 'right-9' : 'right-2.5'
            } px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold tracking-wide backdrop-blur-md bg-black/80 text-white border-white/25`}
          >
            {epTag}
          </span>
        )}

        {dur && (
          <span className="dc-poster-overlay-pill absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-neutral-100">
            {dur}
          </span>
        )}

        {pct > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
            <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>

      <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
        <div className="min-w-0">
          <h3
            title={video.title}
            onClick={() => onPlay(video)}
            className="text-sm font-semibold text-white truncate cursor-pointer hover:text-accent transition"
          >
            {displayTitle}
          </h3>
          <p className="text-xs sm:text-[11px] text-neutral-400 font-mono mt-1 truncate flex items-center gap-1.5">
            <span className="truncate">
              {[
                video.release_year ? String(video.release_year) : '',
                video.imdb_rating ? `★ ${video.imdb_rating}` : '',
                formatBytes(video.file_size_bytes),
                video.folder_path || '',
              ]
                .filter(Boolean)
                .join(' • ')}
            </span>
            {isAdmin && video.owner_username && video.owner_username !== 'admin' && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/5 border border-white/15 text-[10px] text-neutral-200 shrink-0">
                <User className="w-2.5 h-2.5" />
                <span>@{video.owner_username}</span>
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-white/5">
          <button
            type="button"
            onClick={() => onPlay(video)}
            className="flex-1 min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold bg-white/5 hover:bg-white/15 text-neutral-200 transition"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Stream</span>
          </button>

          <button
            type="button"
            title="Download to this device"
            aria-label="Download to device"
            onClick={() => onDownloadDevice(video)}
            className="min-h-[38px] min-w-[38px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center p-2 sm:p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 hover:text-white border border-white/10 transition"
          >
            <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>

          <button
            type="button"
            title="Favorite"
            aria-label="Toggle favorite"
            onClick={() => onToggleFlag(video.video_id, 'is_favorite', !video.is_favorite)}
            className={`min-h-[38px] min-w-[38px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center p-2 sm:p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border transition ${
              video.is_favorite ? 'text-white border-white/40' : 'text-neutral-400 border-white/10'
            }`}
          >
            <Heart className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${video.is_favorite ? 'fill-current' : ''}`} />
          </button>

          {isRemoteOnly && (
            <button
              type="button"
              onClick={() => onDownloadLocal(video.video_id)}
              title="Save copy to server"
              aria-label="Save copy to server"
              className="min-h-[38px] min-w-[38px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center p-2 sm:p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"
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
              className="min-h-[38px] min-w-[38px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center p-2 sm:p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"
            >
              <CloudUpload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onDelete(video.video_id, displayTitle)}
            title="Delete"
            aria-label="Delete video"
            className="min-h-[38px] min-w-[38px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center p-2 sm:p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-400 hover:text-white border border-white/10 transition"
          >
            <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
};
