import React from 'react';
import {
  Cast,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { HlsQualityOption, PlaybackQualityMode, SignedMediaUrls, VideoItem } from '../../types';
import { formatDuration } from '../../utils/format';
import { PlayerSettingsPopover } from './PlayerSettingsPopover';
import { VttSpriteCue } from './vttSprites';

interface PlayerControlsBarProps {
  hudVisible: boolean;
  isPlaying: boolean;
  isMuted: boolean;
  volume: number;
  currentTime: number;
  duration: number;
  bufferedPct: number;
  effectivePct: number;
  hoverPreview: { sec: number; leftPx: number } | null;
  matchedCue: VttSpriteCue | null;
  spriteReady: boolean;
  seekbarRef: React.RefObject<HTMLDivElement>;
  draggingSeekRef: React.MutableRefObject<boolean>;
  settingsRef: React.RefObject<HTMLDivElement>;
  settingsOpen: boolean;
  hasNonDefaultTrack: boolean;
  playbackMode: 'direct' | 'hls';
  hlsQuality?: string;
  selectedQuality: PlaybackQualityMode;
  signedUrls: SignedMediaUrls | null;
  activeVideo: VideoItem;
  qualityOptionsList: HlsQualityOption[];
  playbackRate: number;
  activeAudioTrack: number;
  activeSubVal: string;
  isFullscreen: boolean;
  setHoverPreview: (v: { sec: number; leftPx: number } | null) => void;
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  seekTo: (sec: number) => void;
  onTogglePlayPause: () => void;
  onApplyVolume: (vol: number, muted: boolean) => void;
  onQualityChange: (q: PlaybackQualityMode) => void;
  onPlaybackRateChange: (rate: number) => void;
  onAudioChange: (trackIndex: number) => void;
  onSubChange: (val: string) => void;
  onTogglePiP: () => void;
  onCast: () => void;
  onToggleFullscreen: () => void;
}

export const PlayerControlsBar: React.FC<PlayerControlsBarProps> = ({
  hudVisible,
  isPlaying,
  isMuted,
  volume,
  currentTime,
  duration,
  bufferedPct,
  effectivePct,
  hoverPreview,
  matchedCue,
  spriteReady,
  seekbarRef,
  draggingSeekRef,
  settingsRef,
  settingsOpen,
  hasNonDefaultTrack,
  playbackMode,
  hlsQuality,
  selectedQuality,
  signedUrls,
  activeVideo,
  qualityOptionsList,
  playbackRate,
  activeAudioTrack,
  activeSubVal,
  isFullscreen,
  setHoverPreview,
  setSettingsOpen,
  seekTo,
  onTogglePlayPause,
  onApplyVolume,
  onQualityChange,
  onPlaybackRateChange,
  onAudioChange,
  onSubChange,
  onTogglePiP,
  onCast,
  onToggleFullscreen,
}) => (
  <div
    className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3.5 sm:px-6 pt-12 pb-[calc(0.9rem+env(safe-area-inset-bottom))] sm:pb-5 space-y-2.5 transition-opacity duration-300 ${
      hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
    }`}
  >
    <div className="relative">
      {hoverPreview && duration > 0 && (
        <div
          className="pointer-events-none absolute bottom-5 z-30 -translate-x-1/2 flex flex-col items-center gap-1"
          style={{ left: `${hoverPreview.leftPx}px` }}
        >
          {matchedCue && spriteReady && (
            <div
              className="rounded-lg border border-white/25 bg-black shadow-2xl overflow-hidden"
              style={{
                width: `${matchedCue.w}px`,
                height: `${matchedCue.h}px`,
                backgroundImage: `url(${matchedCue.url})`,
                backgroundPosition: `-${matchedCue.x}px -${matchedCue.y}px`,
                backgroundRepeat: 'no-repeat',
              }}
            />
          )}
          <span className="px-2 py-0.5 rounded bg-black/90 border border-white/20 text-[11px] font-mono text-white shadow-lg">
            {formatDuration(hoverPreview.sec) || '0:00'}
          </span>
        </div>
      )}

      <div
        ref={seekbarRef}
        role="slider"
        aria-label="Seek position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration || 0)}
        aria-valuenow={Math.round(currentTime || 0)}
        tabIndex={0}
        onPointerDown={(e) => {
          if (!duration || !seekbarRef.current) return;
          draggingSeekRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore pointer capture unsupported
          }
          const rect = seekbarRef.current.getBoundingClientRect();
          const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
          const ratio = rect.width > 0 ? x / rect.width : 0;
          const clampedLeft = Math.max(48, Math.min(rect.width - 48, x));
          setHoverPreview({ sec: ratio * duration, leftPx: clampedLeft });
          seekTo(ratio * duration);
        }}
        onPointerMove={(e) => {
          if (!duration || !seekbarRef.current) return;
          const rect = seekbarRef.current.getBoundingClientRect();
          const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
          const ratio = rect.width > 0 ? x / rect.width : 0;
          const clampedLeft = Math.max(48, Math.min(rect.width - 48, x));
          setHoverPreview({ sec: ratio * duration, leftPx: clampedLeft });
          if (draggingSeekRef.current) seekTo(ratio * duration);
        }}
        onPointerUp={(e) => {
          if (draggingSeekRef.current) {
            draggingSeekRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }
        }}
        onPointerCancel={() => {
          draggingSeekRef.current = false;
          setHoverPreview(null);
        }}
        onMouseLeave={() => {
          if (!draggingSeekRef.current) setHoverPreview(null);
        }}
        className="relative h-2 rounded-full bg-white/20 cursor-pointer overflow-hidden hover:h-2.5 transition-all touch-none"
      >
        <div
          className="absolute inset-y-0 left-0 bg-white/40 pointer-events-none"
          style={{ width: `${bufferedPct}%` }}
        />
        <div className="relative z-10 h-full bg-white pointer-events-none" style={{ width: `${effectivePct}%` }} />
      </div>
    </div>

    <div className="flex items-center justify-between gap-2 text-xs text-white">
      <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
        <button
          type="button"
          aria-label={isPlaying ? 'Pause' : 'Play'}
          onClick={onTogglePlayPause}
          className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
        >
          {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
        </button>
        <button
          type="button"
          aria-label="Mute toggle"
          onClick={() => onApplyVolume(volume, !isMuted)}
          className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
        >
          {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={isMuted ? 0 : volume}
          aria-label="Volume"
          onChange={(e) => onApplyVolume(Number(e.target.value), false)}
          onMouseUp={(e) => e.currentTarget.blur()}
          onTouchEnd={(e) => e.currentTarget.blur()}
          className="hidden sm:block w-16 sm:w-20 accent-white cursor-pointer"
        />
        <span className="text-[11px] font-mono text-neutral-300 ml-0.5 whitespace-nowrap truncate">
          {formatDuration(currentTime) || '0:00'} / {formatDuration(duration) || '0:00'}
        </span>
      </div>

      <div className="flex items-center gap-1 shrink-0 relative" ref={settingsRef}>
        {settingsOpen && (
          <PlayerSettingsPopover
            playbackMode={playbackMode}
            hlsQuality={hlsQuality}
            selectedQuality={selectedQuality}
            signedUrls={signedUrls}
            activeVideo={activeVideo}
            qualityOptionsList={qualityOptionsList}
            playbackRate={playbackRate}
            activeAudioTrack={activeAudioTrack}
            activeSubVal={activeSubVal}
            onQualityChange={onQualityChange}
            onPlaybackRateChange={onPlaybackRateChange}
            onAudioChange={onAudioChange}
            onSubChange={onSubChange}
          />
        )}

        <button
          type="button"
          aria-label="Playback and track settings"
          aria-expanded={settingsOpen}
          title="Quality, Speed, Audio & Subtitles"
          onClick={() => setSettingsOpen((o) => !o)}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full transition text-[11px] font-mono ${
            settingsOpen || hasNonDefaultTrack
              ? 'bg-white/25 text-white border border-white/30'
              : 'hover:bg-white/15 text-neutral-200'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          {playbackMode === 'hls' && <span>{(hlsQuality || selectedQuality).toUpperCase()}</span>}
          {playbackRate !== 1 && <span>{playbackRate}x</span>}
        </button>

        <button
          type="button"
          aria-label="Picture in Picture"
          title="Picture in Picture"
          onClick={onTogglePiP}
          className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
        >
          <PictureInPicture2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Cast or AirPlay"
          title="Cast / AirPlay"
          onClick={onCast}
          className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
        >
          <Cast className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Fullscreen"
          onClick={onToggleFullscreen}
          className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
        >
          {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
        </button>
      </div>
    </div>
  </div>
);
