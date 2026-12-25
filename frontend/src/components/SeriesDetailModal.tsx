import React, { useMemo, useState } from 'react';
import { Check, Film, Play, Trash2, X } from 'lucide-react';
import { VideoItem } from '../types';
import { extractSeasonEpisode, isPlayableVideo, SeriesGroup } from '../utils/libraryGrouping';
import { formatBytes, formatDisplayTitle, formatDuration } from '../utils/format';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';

interface SeriesDetailModalProps {
  series: SeriesGroup | null;
  onClose: () => void;
  onPlay: (episode: VideoItem, resumeSeconds?: number) => void;
  onDelete?: (videoId: string, title: string) => void;
}

export const SeriesDetailModal: React.FC<SeriesDetailModalProps> = ({ series, onClose, onPlay, onDelete }) => {
  const [selectedSeason, setSelectedSeason] = useState<number>(series?.seasons[0] || 1);

  const activeSeason = useMemo(() => {
    if (!series) return 1;
    return series.seasons.includes(selectedSeason) ? selectedSeason : series.seasons[0] || 1;
  }, [series, selectedSeason]);

  const seasonEpisodes = useMemo(() => {
    if (!series) return [];
    return series.episodes.filter((e) => extractSeasonEpisode(e).season === activeSeason);
  }, [series, activeSeason]);

  if (!series) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={series.name}
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-end sm:items-stretch sm:justify-end p-0 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dc-modal-panel w-full sm:max-w-xl rounded-t-3xl sm:rounded-none sm:rounded-l-3xl bg-[#121416]/98 backdrop-blur-2xl border-t sm:border-t-0 sm:border-l border-white/15 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-none sm:h-full flex flex-col">
        <div className="dc-on-dark relative p-5 sm:p-6 bg-[#111315] border-b border-zinc-300/15 flex items-end gap-4 overflow-hidden">
          {series.posterUrl && (
            <img
              src={series.posterUrl}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover opacity-25 blur-xl scale-110 pointer-events-none"
            />
          )}
          <div className="relative z-10 w-20 sm:w-28 aspect-[2/3] rounded-2xl bg-black/50 border border-white/15 overflow-hidden shrink-0 flex items-center justify-center">
            {series.posterUrl ? (
              <img src={series.posterUrl} alt={series.name} className="w-full h-full object-cover" />
            ) : (
              <Film className="w-7 h-7 text-neutral-600" />
            )}
          </div>
          <div className="relative z-10 min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-neutral-300">
                TV Series · {series.totalCount} {series.totalCount === 1 ? 'Episode' : 'Episodes'} ({series.watchedCount} Watched)
              </p>
              {(series.network || inferNetworkFromTitle(series.episodes[0]?.title || series.name)) && (
                <PlatformBadge
                  network={series.network || inferNetworkFromTitle(series.episodes[0]?.title || series.name)}
                  size="sm"
                />
              )}
            </div>
            <h2 className="text-lg sm:text-2xl font-extrabold text-white truncate">{series.name}</h2>
            <p className="text-xs text-neutral-300">
              {[series.releaseYear ? String(series.releaseYear) : '', series.imdbRating ? `★ ${series.imdbRating}` : '']
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close series view"
            onClick={onClose}
            className="relative z-10 p-2 rounded-full bg-black/50 hover:bg-black/80 text-neutral-200 border border-white/15"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {series.overview && <p className="text-xs text-neutral-300 leading-relaxed">{series.overview}</p>}

          <div className="flex flex-wrap items-center gap-1.5">
            {series.seasons.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSelectedSeason(s)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition ${
                  activeSeason === s
                    ? 'btn-accent border-transparent'
                    : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'
                }`}
              >
                Season {s}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {seasonEpisodes.map((ep, idx) => {
              const parsed = extractSeasonEpisode(ep);
              const epNum = parsed.ep > 0 ? parsed.ep : idx + 1;
              const dur = Number(ep.duration_seconds || 0);
              const pos = Number(ep.last_position_seconds || 0);
              const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
              const isWatched = Boolean(ep.watched || (dur > 0 && pos / dur >= 0.9));
              const playable = isPlayableVideo(ep);
              const isFailed = ep.status === 'FAILED';
              const isPending = ep.status === 'DOWNLOADING' || ep.status === 'PROCESSING';
              const statusLabel =
                ep.status === 'REMOTE_ONLY'
                  ? 'CLOUD'
                  : playable
                  ? 'LOCAL'
                  : ep.status || 'UNAVAILABLE';
              return (
                <div
                  key={ep.video_id}
                  className={`w-full rounded-2xl bg-white/[0.04] border border-white/10 flex items-center gap-2 transition group ${
                    playable ? 'hover:bg-white/[0.08]' : 'opacity-80'
                  }`}
                >
                  <button
                    type="button"
                    disabled={!playable}
                    onClick={() => {
                      if (!playable) return;
                      onClose();
                      onPlay(ep, pos > 5 && !isWatched ? pos : 0);
                    }}
                    className={`flex-1 min-w-0 p-3 text-left flex items-center gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 rounded-2xl ${
                      playable ? 'cursor-pointer' : 'cursor-default'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition ${
                        playable
                          ? 'bg-white/10 group-hover:bg-white group-hover:text-[#09090b] text-white'
                          : isFailed
                          ? 'bg-rose-500/15 text-rose-300 border border-rose-400/25'
                          : 'bg-sky-400/15 text-sky-400 border border-white/15'
                      }`}
                    >
                      {playable ? <Play className="w-4 h-4 fill-current" /> : <Film className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-neutral-400">
                          E{String(epNum).padStart(2, '0')}
                        </span>
                        <span className="text-xs sm:text-sm font-semibold text-white truncate">
                          {formatDisplayTitle(ep.title)}
                        </span>
                        {isFailed && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-400/35 text-[10px] font-bold uppercase shrink-0">
                            Failed
                          </span>
                        )}
                        {isPending && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-sky-400/20 text-sky-400 border border-white/22 text-[10px] font-bold uppercase shrink-0">
                            {ep.status === 'PROCESSING' ? 'Processing' : 'Downloading'}
                          </span>
                        )}
                        {isWatched && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-green-500/20 text-sky-400 text-[10px] font-semibold shrink-0">
                            <Check className="w-3 h-3" />
                            Watched
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-neutral-400">
                        <span>{statusLabel}</span>
                        {dur > 0 && <span>· {formatDuration(dur)}</span>}
                        {ep.file_size_bytes ? <span>· {formatBytes(ep.file_size_bytes)}</span> : null}
                        {ep.resolution_tag ? <span>· {ep.resolution_tag}</span> : null}
                      </div>
                      {pct > 0 && !isWatched && (
                        <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>
                  </button>
                  {!playable && onDelete && (
                    <button
                      type="button"
                      title="Delete failed item"
                      aria-label={`Delete ${formatDisplayTitle(ep.title)}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(ep.video_id, formatDisplayTitle(ep.title));
                      }}
                      className="mr-3 p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-400/30 shrink-0 transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
