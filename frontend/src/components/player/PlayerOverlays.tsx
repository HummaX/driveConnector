import React from 'react';
import { AlertCircle, Play, X } from 'lucide-react';
import { VideoItem } from '../../types';
import { formatDisplayTitle } from '../../utils/format';
import { PlayerBufferingPopup } from './PlayerBufferingPopup';

interface PlayerOverlaysProps {
  playbackError: string | null;
  isBuffering: boolean;
  hasPlayedOnce: boolean;
  videoId: string;
  isCloudStream: boolean;
  playbackMode: 'direct' | 'hls';
  qualityLabel: string;
  bufferedPct: number;
  skipFeedback: 'left' | 'right' | null;
  showNextCard: boolean;
  nextEpisode: VideoItem | null;
  autoplayNext: boolean;
  nextCountdown: number;
  onRetry: () => void;
  onClose: () => void;
  onPlayNext?: (video: VideoItem) => void;
  onDismissNext: () => void;
}

export const PlayerOverlays: React.FC<PlayerOverlaysProps> = ({
  playbackError,
  isBuffering,
  hasPlayedOnce,
  videoId,
  isCloudStream,
  playbackMode,
  qualityLabel,
  bufferedPct,
  skipFeedback,
  showNextCard,
  nextEpisode,
  autoplayNext,
  nextCountdown,
  onRetry,
  onClose,
  onPlayNext,
  onDismissNext,
}) => (
  <>
    {playbackError ? (
      <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 backdrop-blur-md p-6">
        <div className="max-w-sm w-full rounded-2xl bg-[#141210]/95 backdrop-blur-2xl border border-rose-500/35 p-5 text-center space-y-3 shadow-2xl">
          <div className="w-11 h-11 mx-auto rounded-full bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-300">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white">Playback Unavailable</h3>
            <p className="text-xs text-neutral-300 leading-relaxed">{playbackError}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={onRetry}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15"
            >
              Retry
            </button>
            <button type="button" onClick={onClose} className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold">
              Close Player
            </button>
          </div>
        </div>
      </div>
    ) : (
      <PlayerBufferingPopup
        isBuffering={isBuffering}
        hasPlayedOnce={hasPlayedOnce}
        videoId={videoId}
        isCloudStream={isCloudStream}
        playbackMode={playbackMode}
        qualityLabel={qualityLabel}
        bufferedPct={bufferedPct}
        onRetry={onRetry}
      />
    )}

    {skipFeedback && (
      <div
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 px-4 py-2 rounded-full bg-black/80 border border-white/25 text-xs font-mono font-bold text-white shadow-xl ${
          skipFeedback === 'left' ? 'left-6 sm:left-14' : 'right-6 sm:right-14'
        }`}
      >
        {skipFeedback === 'left' ? '« -10s' : '+10s »'}
      </div>
    )}

    {showNextCard && nextEpisode && (
      <div className="absolute bottom-24 right-4 sm:right-8 z-30 w-72 sm:w-80 p-4 rounded-2xl bg-[#141210]/95 backdrop-blur-2xl border border-amber-400/25 shadow-2xl space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
              {autoplayNext ? `Next Episode in ${nextCountdown}s` : 'Up Next'}
            </p>
            <p className="text-sm font-bold text-white truncate mt-0.5">{formatDisplayTitle(nextEpisode.title)}</p>
            {nextEpisode.season_number && nextEpisode.episode_number && (
              <p className="text-[11px] text-neutral-400 font-mono">
                S{String(nextEpisode.season_number).padStart(2, '0')} · E
                {String(nextEpisode.episode_number).padStart(2, '0')}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onDismissNext}
            aria-label="Cancel next episode"
            className="p-1 rounded-full hover:bg-white/10 text-neutral-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onPlayNext?.(nextEpisode)}
            className="btn-accent flex-1 py-2 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Play Now</span>
          </button>
          <button
            type="button"
            onClick={onDismissNext}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-neutral-200"
          >
            Cancel
          </button>
        </div>
      </div>
    )}
  </>
);
