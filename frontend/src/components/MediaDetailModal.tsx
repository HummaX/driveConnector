import React, { useEffect, useState } from 'react';
import {
  Cloud,
  CloudUpload,
  Download,
  Film,
  HardDriveDownload,
  Heart,
  Play,
  RotateCcw,
  Search,
  Trash2,
  User,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { MetadataCandidate, VideoItem } from '../types';
import {
  formatBytes,
  formatDisplayTitle,
  formatDuration,
  inferResolutionTag,
  isCloudVideo,
} from '../utils/format';

interface MediaDetailModalProps {
  video: VideoItem | null;
  isAdmin?: boolean;
  onClose: () => void;
  onPlay: (video: VideoItem, resumeSeconds?: number) => void;
  onVideoUpdated?: (video: VideoItem) => void;
  onNotify?: (message: string, type?: 'info' | 'success' | 'error') => void;
  onToggleFavorite: (videoId: string, nextVal: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDelete: (videoId: string, title: string) => void;
}

export const MediaDetailModal: React.FC<MediaDetailModalProps> = ({
  video,
  isAdmin = false,
  onClose,
  onPlay,
  onVideoUpdated,
  onNotify,
  onToggleFavorite,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDelete,
}) => {
  const [fixMatchOpen, setFixMatchOpen] = useState(false);
  const [matchQuery, setMatchQuery] = useState('');
  const [matchType, setMatchType] = useState<'movie' | 'series'>('movie');
  const [searchingMatch, setSearchingMatch] = useState(false);
  const [matchCandidates, setMatchCandidates] = useState<MetadataCandidate[]>([]);
  const [applyingIdx, setApplyingIdx] = useState<number | null>(null);

  useEffect(() => {
    setFixMatchOpen(false);
    setMatchCandidates([]);
    setApplyingIdx(null);
    if (video) {
      setMatchQuery(formatDisplayTitle(video.series_name || video.title));
      setMatchType(video.media_type === 'series' ? 'series' : 'movie');
    }
  }, [video]);

  useEffect(() => {
    if (!video) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [video, onClose]);

  if (!video) return null;

  const displayTitle = formatDisplayTitle(video.title);
  const fromCloud = isCloudVideo(video);
  const isRemoteOnly = video.status === 'REMOTE_ONLY';
  const isLocalReady = video.status === 'LOCAL_READY' || video.status === 'READY';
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

  const runSearchMatch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = matchQuery.trim();
    if (!q) return;
    setSearchingMatch(true);
    try {
      const results = await api.searchMetadataCandidates(video.video_id, { q, mediaType: matchType });
      setMatchCandidates(results.slice(0, 6));
      if (results.length === 0) {
        onNotify?.(`No poster matches found for "${q}". Try simplifying the title.`, 'info');
      }
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Match search failed', 'error');
    } finally {
      setSearchingMatch(false);
    }
  };

  const applyCandidate = async (cand: MetadataCandidate, idx: number) => {
    setApplyingIdx(idx);
    try {
      const updated = await api.enrichVideo(video.video_id, {
        force: true,
        clean_title: cand.clean_title,
        poster_url: cand.poster_url || null,
        imdb_id: cand.imdb_id || null,
        tmdb_id: cand.tmdb_id || null,
        imdb_rating: cand.imdb_rating || null,
        release_year: cand.release_year || null,
        overview: cand.overview || null,
        genres: cand.genres || [],
        media_type: cand.media_type || matchType,
      });
      onVideoUpdated?.(updated);
      setFixMatchOpen(false);
      onNotify?.(`Updated match to "${cand.clean_title}"`, 'success');
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to apply match', 'error');
    } finally {
      setApplyingIdx(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-5 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dc-modal-panel w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl bg-[#111114] border border-white/15 shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
        {/* Atmospheric Banner */}
        <div className="relative p-5 sm:p-6 bg-neutral-900/90 border-b border-white/10 flex items-end gap-4 sm:gap-5 overflow-hidden">
          {video.poster_url && (
            <div
              className="absolute inset-0 bg-cover bg-center opacity-25 blur-xl scale-110 pointer-events-none"
              style={{ backgroundImage: `url(${video.poster_url})` }}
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
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-neutral-200">
                {fromCloud && <Cloud className="w-3 h-3" />}
                <span>{isRemoteOnly ? 'Cloud Stream' : fromCloud ? 'Synced Locally' : 'Local File'}</span>
              </span>
              {isAdmin && video.owner_username && video.owner_username !== 'admin' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-neutral-200 font-mono">
                  <User className="w-2.5 h-2.5" />
                  <span>@{video.owner_username}</span>
                </span>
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
            {video.overview ||
              (video.folder_path
                ? `Stored in "${video.folder_path}". Ready for instant streaming or offline device download.`
                : 'Ready for instant progressive playback with automatic codec adaptation and device downloads.')}
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onPlay(video, canResume ? pos : 0);
              }}
              className="btn-accent flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold shadow-lg"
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

              <button
                type="button"
                aria-expanded={fixMatchOpen}
                onClick={() => {
                  const next = !fixMatchOpen;
                  setFixMatchOpen(next);
                  if (next && matchCandidates.length === 0) {
                    runSearchMatch();
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border transition ${
                  fixMatchOpen
                    ? 'btn-accent font-semibold border-transparent'
                    : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Fix Match</span>
              </button>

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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/10 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>

          {fixMatchOpen && (
            <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/15 space-y-3">
              <form onSubmit={runSearchMatch} className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={matchQuery}
                    onChange={(e) => setMatchQuery(e.target.value)}
                    placeholder="Movie or TV show title..."
                    className="w-full h-9 pl-8 pr-3 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label="Match type"
                    value={matchType}
                    onChange={(e) => setMatchType(e.target.value === 'series' ? 'series' : 'movie')}
                    className="py-2 px-2.5 leading-normal rounded-xl bg-white/5 border border-white/10 text-xs text-neutral-200"
                  >
                    <option value="movie">Movie</option>
                    <option value="series">Series</option>
                  </select>
                  <button
                    type="submit"
                    disabled={searchingMatch}
                    className="btn-accent h-9 px-3.5 rounded-xl text-xs font-semibold shrink-0 disabled:opacity-60"
                  >
                    {searchingMatch ? 'Searching...' : 'Search'}
                  </button>
                </div>
              </form>

              {matchCandidates.length > 0 && (
                <div className="max-h-52 overflow-y-auto space-y-2">
                  {matchCandidates.map((cand, idx) => (
                    <div
                      key={`${cand.imdb_id || cand.tmdb_id || cand.clean_title}-${idx}`}
                      className="flex items-center justify-between gap-3 p-2 rounded-xl bg-white/[0.03] border border-white/10"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {cand.poster_url ? (
                          <img
                            src={cand.poster_url}
                            alt={cand.clean_title}
                            className="w-8 aspect-[2/3] rounded object-cover border border-white/15 shrink-0"
                          />
                        ) : (
                          <div className="w-8 aspect-[2/3] rounded bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                            <Film className="w-3.5 h-3.5 text-neutral-500" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{cand.clean_title}</p>
                          <p className="text-[11px] text-neutral-400 truncate">
                            {[
                              cand.release_year ? String(cand.release_year) : '',
                              cand.imdb_rating ? `★ ${cand.imdb_rating}` : '',
                              cand.imdb_id || '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Catalog Match'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={applyingIdx !== null}
                        onClick={() => applyCandidate(cand, idx)}
                        className="btn-accent px-3 py-1.5 rounded-lg text-[11px] font-semibold shrink-0 disabled:opacity-50"
                      >
                        {applyingIdx === idx ? 'Saving...' : 'Apply'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
