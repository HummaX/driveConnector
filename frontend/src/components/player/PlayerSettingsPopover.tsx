import React from 'react';
import { HlsQualityOption, PlaybackQualityMode, SignedMediaUrls, VideoItem } from '../../types';
import { GeneratedSubtitleTrack } from '../GenerateSubtitlesModal';

interface PlayerSettingsPopoverProps {
  playbackMode: 'direct' | 'hls';
  hlsQuality?: string;
  selectedQuality: PlaybackQualityMode;
  signedUrls: SignedMediaUrls | null;
  activeVideo: VideoItem;
  aiTracks?: GeneratedSubtitleTrack[];
  qualityOptionsList: HlsQualityOption[];
  playbackRate: number;
  activeAudioTrack: number;
  activeSubVal: string;
  onQualityChange: (q: PlaybackQualityMode) => void;
  onPlaybackRateChange: (rate: number) => void;
  onAudioChange: (trackIndex: number) => void;
  onSubChange: (val: string) => void;
}

export const PlayerSettingsPopover: React.FC<PlayerSettingsPopoverProps> = ({
  playbackMode,
  hlsQuality,
  selectedQuality,
  signedUrls,
  activeVideo,
  aiTracks = [],
  qualityOptionsList,
  playbackRate,
  activeAudioTrack,
  activeSubVal,
  onQualityChange,
  onPlaybackRateChange,
  onAudioChange,
  onSubChange,
}) => (
  <div className="dc-glass-popover dc-modal-panel absolute bottom-full right-0 mb-3 w-64 sm:w-72 rounded-2xl p-3.5 shadow-2xl space-y-3 z-30">
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
          Quality
        </span>
        <span className="text-[10px] font-mono text-neutral-400">
          {playbackMode === 'hls'
            ? `HLS (${hlsQuality || selectedQuality})`
            : activeVideo.status === 'REMOTE_ONLY'
              ? 'Cloud'
              : 'Direct'}
        </span>
      </div>
      <select
        aria-label="Stream quality"
        value={selectedQuality}
        onChange={(e) => onQualityChange(e.target.value as PlaybackQualityMode)}
        disabled={!signedUrls?.hls_supported}
        className="w-full h-9 px-2.5 rounded-xl bg-white/10 border border-white/15 text-xs text-white focus:outline-none disabled:opacity-50"
      >
        <option value="auto">
          Auto (
          {signedUrls?.direct_play_compatible === false && signedUrls?.hls_supported
            ? `HLS ${signedUrls?.recommended_hls_quality || 'Smart'}`
            : 'Direct'}
          )
        </option>
        <option value="direct">Direct Play (Original)</option>
        {qualityOptionsList
          .filter((q) => q.id !== 'auto' && q.id !== 'direct')
          .map((q) => (
            <option key={q.id} value={q.id}>
              {q.label}
            </option>
          ))}
      </select>
    </div>

    <div className="space-y-1">
      <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
        Playback Speed
      </span>
      <select
        aria-label="Playback speed"
        value={playbackRate}
        onChange={(e) => onPlaybackRateChange(Number(e.target.value || 1))}
        className="w-full h-9 px-2.5 rounded-xl bg-white/10 border border-white/15 text-xs text-white focus:outline-none"
      >
        <option value={0.5}>0.5x</option>
        <option value={0.75}>0.75x</option>
        <option value={1}>1.0x (Normal)</option>
        <option value={1.25}>1.25x</option>
        <option value={1.5}>1.5x</option>
        <option value={2}>2.0x</option>
      </select>
    </div>

    <div className="space-y-1">
      <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
        Audio Track
      </span>
      <select
        aria-label="Audio track"
        value={activeAudioTrack}
        onChange={(e) => onAudioChange(Number(e.target.value))}
        className="w-full h-9 px-2.5 rounded-xl bg-white/10 border border-white/15 text-xs text-white focus:outline-none"
      >
        <option value={-1}>Audio: Default</option>
        {(activeVideo.audio_tracks || []).map((t) => (
          <option key={t.index} value={t.index}>
            {t.title || t.language || `Track ${t.index + 1}`}
          </option>
        ))}
      </select>
    </div>

    <div className="space-y-1">
      <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
        Subtitles
      </span>
      <select
        aria-label="Subtitle track"
        value={activeSubVal}
        onChange={(e) => onSubChange(e.target.value)}
        className="w-full h-9 px-2.5 rounded-xl bg-white/10 border border-white/15 text-xs text-white focus:outline-none"
      >
        <option value="off">Subtitles: Off</option>
        {aiTracks.map((tr) => (
          <option key={`ai-${tr.track_id}`} value={`ai:${tr.track_id}`}>
            {tr.label || tr.language?.toUpperCase() || 'Subtitles'}
          </option>
        ))}
        {(activeVideo.subtitle_tracks || []).map((t) => (
          <option key={`s-${t.index}`} value={`server:${t.index}`}>
            {t.title || t.language || `Sub ${t.index + 1}`}
          </option>
        ))}
      </select>
    </div>
  </div>
);
