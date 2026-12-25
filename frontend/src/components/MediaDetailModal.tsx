import React, { useEffect, useState } from 'react';
import {
  Captions,
  Cloud,
  CloudUpload,
  Download,
  ExternalLink,
  Film,
  Globe,
  HardDriveDownload,
  Heart,
  Lock,
  Play,
  RotateCcw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { VideoItem } from '../types';
import {
  formatBytes,
  formatDisplayTitle,
  formatDuration,
  inferResolutionTag,
  isCloudVideo,
} from '../utils/format';
import { findSimilarVideos, isPlayableVideo } from '../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';
import { GenerateSubtitlesModal } from './GenerateSubtitlesModal';

interface MediaDetailModalProps {
  video: VideoItem | null;
  allVideos?: VideoItem[];
  isAdmin?: boolean;
  canVault?: boolean;
  onClose: () => void;
  onPlay: (video: VideoItem, resumeSeconds?: number) => void;
  onSelectVideo?: (video: VideoItem) => void;
  onVideoUpdated?: (video: VideoItem) => void;
  onNotify?: (message: string, type?: 'info' | 'success' | 'error') => void;
  onToggleFavorite: (videoId: string, nextVal: boolean) => void;
  onToggleVaultVisibility?: (videoId: string, hideInVault: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDelete: (videoId: string, title: string) => void;
}

export const MediaDetailModal: React.FC<MediaDetailModalProps> = ({
  video,
  allVideos = [],
  isAdmin = false,
  canVault = false,
  onClose,
  onPlay,
  onSelectVideo,
  onToggleFavorite,
  onToggleVaultVisibility,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDelete,
  onNotify,
}) => {
  const [subModalOpen, setSubModalOpen] = useState(false);

  useEffect(() => {
    setSubModalOpen(false);
  }, [video?.video_id]);

  useEffect(() => {
    if (!video) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (subModalOpen) setSubModalOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [video, subModalOpen, onClose]);

  if (!video) return null;

  const displayTitle = formatDisplayTitle(video.title);
  const fromCloud = isCloudVideo(video);
  const isRemoteOnly = video.status === 'REMOTE_ONLY';
  const isLocalReady = video.status === 'LOCAL_READY' || video.status === 'READY';
  const playable = isPlayableVideo(video);
  const isFailed = video.status === 'FAILED';
  const statusPillText = isRemoteOnly
    ? 'Cloud Stream'
    : fromCloud
    ? 'Synced Locally'
    : isLocalReady
    ? 'Local File'
    : isFailed
    ? 'Download Failed'
    : video.status === 'PROCESSING'
    ? 'Processing...'
    : 'Downloading...';
  const resTag = inferResolutionTag(video);
  const dur = formatDuration(video.duration_seconds);
  const pos = Number(video.last_position_seconds || 0);
  const canResume = pos > 5;

  const metaParts = [
    video.release_year ? String(video.release_year) : '',
    video.imdb_rating ? `★ ${video.imdb_rating}` : '',
    resTag,
    dur,
    formatBytes(video.file_size_bytes),
  ].filter(Boolean);
  const showTrailer = Boolean(
    (video.imdb_id || '').trim() || (video.tmdb_id != null && String(video.tmdb_id).trim())
  );
  const trailerUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${displayTitle} ${video.release_year || ''} official trailer`.trim()
  )}`;
  const similarVideos = findSimilarVideos(video, allVideos, 6);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-end sm:items-stretch sm:justify-end p-0 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dc-modal-panel w-full sm:max-w-xl rounded-t-3xl sm:rounded-none sm:rounded-l-3xl bg-[#121416]/98 backdrop-blur-2xl border-t sm:border-t-0 sm:border-l border-white/15 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-none sm:h-full flex flex-col">
        {/* Atmospheric Banner */}
        <div className="dc-on-dark relative p-5 sm:p-6 bg-[#111315] border-b border-zinc-300/15 flex items-end gap-4 sm:gap-5 overflow-hidden">
          {video.poster_url && (
            <img
              src={video.poster_url}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover opacity-25 blur-xl scale-110 pointer-events-none"
            />
          )}
          <div className="relative z-10 w-24 sm:w-32 aspect-[2/3] rounded-2xl bg-black/50 border border-white/15 overflow-hidden shrink-0 shadow-2xl flex items-center justify-center">
            {video.poster_url ? (
              <img src={video.poster_url} alt={displayTitle} className="w-full h-full object-cover" />
            ) : (
              <Film className="w-8 h-8 text-neutral-600" />
            )}
          </div>

          <div className="relative z-10 min-w-0 flex-1 space-y-2 pb-0.5">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                  isFailed
                    ? 'bg-rose-500/20 border-rose-400/35 text-rose-200'
                    : 'bg-white/10 border-white/15 text-neutral-200'
                }`}
              >
                {fromCloud && <Cloud className="w-3 h-3" />}
                <span>{statusPillText}</span>
              </span>
              {isAdmin && video.owner_username && video.owner_username !== 'admin' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-neutral-200 font-mono">
                  <User className="w-2.5 h-2.5" />
                  <span>@{video.owner_username}</span>
                </span>
              )}
              {(video.network || inferNetworkFromTitle(video.title)) && (
                <PlatformBadge network={video.network || inferNetworkFromTitle(video.title)} size="sm" />
              )}
            </div>

            <h2 className="text-lg sm:text-2xl font-extrabold text-white leading-tight line-clamp-2">
              {displayTitle}
            </h2>

            {metaParts.length > 0 && (
              <p className="text-xs text-neutral-300 font-medium">{metaParts.join(' · ')}</p>
            )}

            {(video.genres || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(video.genres || []).slice(0, 4).map((g) => (
                  <span
                    key={g}
                    className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-[10px] text-neutral-300"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-label="Close details"
            onClick={onClose}
            className="absolute top-3.5 right-3.5 z-20 p-2 rounded-full bg-black/50 hover:bg-black/80 text-neutral-200 border border-white/15 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body & Actions */}
        <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
            {video.overview || 'Ready for instant streaming or offline download.'}
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            {playable && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onPlay(video, canResume ? pos : 0);
                  }}
                  className="btn-cinema flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold shadow-lg"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>{canResume ? `Resume ${formatDuration(pos)}` : 'Play Now'}</span>
                </button>

                {canResume && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onPlay(video, 0);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 text-xs font-medium transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restart</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onDownloadDevice(video)}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 text-xs font-medium transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>

                {isLocalReady && (
                  <button
                    type="button"
                    onClick={() => setSubModalOpen(true)}
                    className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white/10 hover:bg-zinc-200/25 text-zinc-100 border border-white/22 text-xs font-semibold transition"
                  >
                    <Captions className="w-3.5 h-3.5" />
                    <span>Subtitles</span>
                  </button>
                )}
              </>
            )}

            {showTrailer && (
              <a
                href={trailerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 text-xs font-medium transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Watch Trailer</span>
              </a>
            )}
          </div>

          <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onToggleFavorite(video.video_id, !video.is_favorite)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border transition ${
                  video.is_favorite
                    ? 'btn-accent font-semibold border-transparent'
                    : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${video.is_favorite ? 'fill-current' : ''}`} />
                <span>{video.is_favorite ? 'Favorited' : 'Favorite'}</span>
              </button>

              {canVault && onToggleVaultVisibility && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleVaultVisibility(video.video_id, !video.is_hidden);
                    onClose();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                    video.is_hidden
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-400/35'
                      : 'bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border-violet-400/35'
                  }`}
                >
                  {video.is_hidden ? <Globe className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  <span>{video.is_hidden ? 'Allow on Web' : 'Move to Vault'}</span>
                </button>
              )}

              {isRemoteOnly && (
                <button
                  type="button"
                  onClick={() => {
                    onDownloadLocal(video.video_id);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  <span>Save to Server</span>
                </button>
              )}

              {isLocalReady && !video.drive_file_id && (
                <button
                  type="button"
                  onClick={() => {
                    onUploadToDrive(video.video_id, displayTitle);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>Save to Drive</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onDelete(video.video_id, displayTitle);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-400/25 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>

          {similarVideos.length > 0 && (
            <div className="pt-3 border-t border-white/10 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-400">Similar Titles</h3>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                {similarVideos.map((sim) => {
                  const simTitle = formatDisplayTitle(sim.title);
                  return (
                    <button
                      key={sim.video_id}
                      type="button"
                      onClick={() => onSelectVideo?.(sim)}
                      className="text-left group space-y-1 focus:outline-none"
                    >
                      <div className="aspect-[2/3] rounded-xl overflow-hidden bg-white/5 border border-white/10 group-hover:border-white/30 transition flex items-center justify-center">
                        {sim.poster_url ? (
                          <img src={sim.poster_url} alt={simTitle} className="w-full h-full object-cover" />
                        ) : (
                          <Film className="w-5 h-5 text-neutral-600" />
                        )}
                      </div>
                      <p className="text-[11px] font-medium text-neutral-200 truncate group-hover:text-white">
                        {simTitle}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <GenerateSubtitlesModal
        isOpen={subModalOpen}
        sourceType={video.is_hidden ? 'vault' : 'local'}
        sourceId={video.video_id}
        title={displayTitle}
        onClose={() => setSubModalOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
};
