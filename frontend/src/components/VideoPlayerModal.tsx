import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  X,
  RotateCcw,
  RotateCw,
  Settings,
} from 'lucide-react';
import { VideoItem } from '../types';
import { api } from '../api/client';

interface VideoPlayerModalProps {
  video: VideoItem;
  resumeSeconds?: number;
  onClose: () => void;
}

function formatPlayerTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  video,
  resumeSeconds = 0,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(video.duration || 0);
  const [volume, setVolume] = useState<number>(1);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [showSettings, setShowSettings] = useState<boolean>(false);

  // Hover scrub preview state
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);

  const controlsTimeoutRef = useRef<number | null>(null);
  const progressSaveIntervalRef = useRef<number | null>(null);

  // Setup HLS or Direct Video Stream
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    const directSrc = `/api/media/stream/${video.id}`;
    const hlsSrc = `/api/media/stream/${video.id}/hls/master.m3u8`;

    let isHlsActive = false;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 90,
      });
      hlsRef.current = hls;

      hls.loadSource(hlsSrc);
      hls.attachMedia(videoEl);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        isHlsActive = true;
        if (resumeSeconds > 0) {
          videoEl.currentTime = resumeSeconds;
        }
        videoEl.play().catch(() => {});
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal && !isHlsActive) {
          // Fall back to direct progressive MP4
          hls.destroy();
          hlsRef.current = null;
          videoEl.src = directSrc;
          if (resumeSeconds > 0) {
            videoEl.currentTime = resumeSeconds;
          }
          videoEl.play().catch(() => {});
        }
      });
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = hlsSrc;
      if (resumeSeconds > 0) {
        videoEl.currentTime = resumeSeconds;
      }
      videoEl.play().catch(() => {});
    } else {
      videoEl.src = directSrc;
      if (resumeSeconds > 0) {
        videoEl.currentTime = resumeSeconds;
      }
      videoEl.play().catch(() => {});
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [video.id, resumeSeconds]);

  // Periodic watch progress reporting
  useEffect(() => {
    progressSaveIntervalRef.current = window.setInterval(() => {
      const el = videoRef.current;
      if (el && !el.paused && el.duration > 0) {
        api.updateProgress(video.id, el.currentTime, el.duration);
      }
    }, 5000);

    return () => {
      if (progressSaveIntervalRef.current) {
        clearInterval(progressSaveIntervalRef.current);
      }
      // Save on unmount
      const el = videoRef.current;
      if (el && el.duration > 0) {
        api.updateProgress(video.id, el.currentTime, el.duration);
      }
    };
  }, [video.id]);

  // Mouse activity timer for hiding HUD
  const handleMouseMove = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }
    controlsTimeoutRef.current = window.setTimeout(() => {
      if (isPlaying) {
        setShowControls(false);
      }
    }, 3000);
  }, [isPlaying]);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, []);

  const seekRelative = useCallback((delta: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta));
  }, []);

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
  }, []);

  const changeVolume = useCallback((val: number) => {
    const el = videoRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(1, val));
    el.volume = clamped;
    el.muted = clamped === 0;
    setVolume(clamped);
    setIsMuted(clamped === 0);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    if (!document.fullscreenElement) {
      container.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      switch (e.key) {
        case ' ':
          e.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          seekRelative(-10);
          break;
        case 'ArrowRight':
          e.preventDefault();
          seekRelative(10);
          break;
        case 'ArrowUp':
          e.preventDefault();
          changeVolume(volume + 0.1);
          break;
        case 'ArrowDown':
          e.preventDefault();
          changeVolume(volume - 0.1);
          break;
        case 'm':
        case 'M':
          e.preventDefault();
          toggleMute();
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'Escape':
          e.preventDefault();
          onClose();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, seekRelative, changeVolume, volume, toggleMute, toggleFullscreen, onClose]);

  // Handle Scrubbing Bar click
  const handleSeekClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const bar = progressBarRef.current;
    const el = videoRef.current;
    if (!bar || !el) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    el.currentTime = pct * (el.duration || 0);
  };

  const handleProgressBarMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const bar = progressBarRef.current;
    const el = videoRef.current;
    if (!bar || !el) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverX(e.clientX - rect.left);
    setHoverTime(pct * (el.duration || 0));
  };

  const progressPct = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      className="fixed inset-0 z-[100] bg-black flex items-center justify-center select-none overflow-hidden"
    >
      {/* Video Element */}
      <video
        ref={videoRef}
        className="w-full h-full object-contain cursor-pointer"
        onClick={togglePlay}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={() => {
          if (videoRef.current) {
            setCurrentTime(videoRef.current.currentTime);
          }
        }}
        onDurationChange={() => {
          if (videoRef.current) {
            setDuration(videoRef.current.duration);
          }
        }}
        playsInline
      />

      {/* Top Header Bar */}
      <div
        className={`absolute top-0 left-0 right-0 p-4 sm:p-6 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-center justify-between transition-opacity duration-300 z-20 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex flex-col">
          <h2 className="text-sm sm:text-base font-bold text-white tracking-tight line-clamp-1">
            {video.title || video.filename}
          </h2>
          <span className="text-[10px] text-neutral-400 font-mono mt-0.5">
            {video.resolution_label || 'HD'} • {video.codec || 'H.264'}
          </span>
        </div>

        <button
          onClick={onClose}
          className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white backdrop-blur-md border border-white/10 transition"
          title="Close Player (Esc)"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Bottom HUD Controls */}
      <div
        className={`absolute bottom-0 left-0 right-0 p-4 sm:p-6 bg-gradient-to-t from-black/90 via-black/50 to-transparent flex flex-col gap-3 transition-opacity duration-300 z-20 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Progress Bar with Tooltip Hover Preview */}
        <div
          ref={progressBarRef}
          onClick={handleSeekClick}
          onMouseMove={handleProgressBarMouseMove}
          onMouseLeave={() => setHoverTime(null)}
          className="relative group w-full h-2 hover:h-3 rounded-full bg-neutral-800/80 cursor-pointer transition-all duration-150 flex items-center"
        >
          {/* Progress Filled */}
          <div
            className="h-full bg-white rounded-full relative"
            style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
          >
            <div className="absolute right-0 top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-lg opacity-0 group-hover:opacity-100 transition-opacity" />
          </div>

          {/* Hover Time Tooltip */}
          {hoverTime !== null && (
            <div
              className="absolute bottom-5 -translate-x-1/2 px-2 py-1 rounded-md text-[10px] font-mono font-bold bg-neutral-900 border border-neutral-700 text-white shadow-xl pointer-events-none"
              style={{ left: `${hoverX}px` }}
            >
              {formatPlayerTime(hoverTime)}
            </div>
          )}
        </div>

        {/* Buttons Row */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 sm:gap-4">
            {/* Play / Pause */}
            <button
              onClick={togglePlay}
              className="p-2 sm:p-2.5 rounded-xl bg-white text-neutral-950 hover:bg-neutral-200 transition shadow-lg"
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-neutral-950" /> : <Play className="w-4 h-4 fill-neutral-950 ml-0.5" />}
            </button>

            {/* Skip -10s */}
            <button
              onClick={() => seekRelative(-10)}
              className="p-2 rounded-xl text-neutral-300 hover:text-white hover:bg-white/10 transition"
              title="Rewind 10s"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            {/* Skip +10s */}
            <button
              onClick={() => seekRelative(10)}
              className="p-2 rounded-xl text-neutral-300 hover:text-white hover:bg-white/10 transition"
              title="Forward 10s"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            {/* Volume */}
            <div className="flex items-center gap-2 group">
              <button
                onClick={toggleMute}
                className="p-2 rounded-xl text-neutral-300 hover:text-white hover:bg-white/10 transition"
                title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
              >
                {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={(e) => changeVolume(parseFloat(e.target.value))}
                className="w-16 sm:w-20 h-1 bg-neutral-700 rounded-lg cursor-pointer opacity-70 group-hover:opacity-100 transition"
              />
            </div>

            {/* Time Stamp */}
            <div className="text-[11px] font-mono text-neutral-300">
              <span>{formatPlayerTime(currentTime)}</span>
              <span className="text-neutral-500 mx-1">/</span>
              <span className="text-neutral-500">{formatPlayerTime(duration)}</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Playback Speed Setting */}
            <div className="relative">
              <button
                onClick={() => setShowSettings((prev) => !prev)}
                className="p-2 rounded-xl text-neutral-300 hover:text-white hover:bg-white/10 transition"
                title="Playback Settings"
              >
                <Settings className="w-4 h-4" />
              </button>

              {showSettings && (
                <div className="absolute right-0 bottom-full mb-2 w-32 p-1.5 rounded-xl bg-neutral-900 border border-neutral-800 shadow-2xl backdrop-blur-md text-xs">
                  <div className="px-2 py-1 text-[10px] uppercase font-mono text-neutral-400 font-semibold">
                    Speed
                  </div>
                  {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
                    <button
                      key={rate}
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.playbackRate = rate;
                          setPlaybackRate(rate);
                        }
                        setShowSettings(false);
                      }}
                      className={`w-full text-left px-2 py-1 rounded-lg text-xs transition ${
                        playbackRate === rate
                          ? 'bg-white text-neutral-950 font-bold'
                          : 'text-neutral-300 hover:bg-neutral-800'
                      }`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Fullscreen */}
            <button
              onClick={toggleFullscreen}
              className="p-2 rounded-xl text-neutral-300 hover:text-white hover:bg-white/10 transition"
              title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
