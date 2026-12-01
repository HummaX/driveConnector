import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Cast,
  Cloud,
  Download,
  HardDriveDownload,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { SignedMediaUrls, VideoItem } from '../types';
import { api } from '../api/client';
import { formatBytes, formatDisplayTitle, formatDuration, isCloudVideo } from '../utils/format';

interface VideoPlayerModalProps {
  video: VideoItem;
  resumeSeconds?: number;
  onClose: () => void;
  onVideoUpdated?: (video: VideoItem) => void;
  onDownloadDevice?: (video: VideoItem) => void;
  onDownloadLocal?: (videoId: string) => void;
  onNotify?: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  video,
  resumeSeconds = 0,
  onClose,
  onDownloadDevice,
  onDownloadLocal,
  onNotify,
}) => {
  const [activeVideo, setActiveVideo] = useState<VideoItem>(video);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [signedUrls, setSignedUrls] = useState<SignedMediaUrls | null>(null);
  const [hlsSessionId, setHlsSessionId] = useState<string | null>(null);
  const [hlsPlaylistUrl, setHlsPlaylistUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(Number(video.duration_seconds || 0));
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeAudioTrack, setActiveAudioTrack] = useState<number>(-1);
  const [activeSubVal, setActiveSubVal] = useState<string>('off');

  const resumeAppliedRef = useRef(false);
  const autoSwitchedRef = useRef(false);
  const errorFallbackRef = useRef(false);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const hudTimerRef = useRef<number | null>(null);

  const [hudVisible, setHudVisible] = useState(true);
  const [autoTranscoded, setAutoTranscoded] = useState(false);
  const [skipFeedback, setSkipFeedback] = useState<'left' | 'right' | null>(null);

  const persistProgress = useCallback(async () => {
    const vid = videoRef.current;
    if (!vid || !activeVideo) return;
    const pos = Math.floor(vid.currentTime || 0);
    const dur = Math.floor(vid.duration || activeVideo.duration_seconds || 0);
    if (pos <= 0) return;
    try {
      await api.saveProgress(activeVideo.video_id, {
        positionSeconds: pos,
        durationSeconds: dur || null,
        watched: dur > 0 ? pos / dur >= 0.9 : null,
      });
      await api.saveContinueWatching({
        item_id: activeVideo.video_id,
        title: activeVideo.title,
        position_seconds: pos,
        duration_seconds: dur,
        poster_url: activeVideo.poster_url || null,
        source_type: 'library',
      });
    } catch {
      // ignore background save failure
    }
  }, [activeVideo]);

  const wakeHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    if (isPlaying) {
      hudTimerRef.current = window.setTimeout(() => setHudVisible(false), 3000);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (!isPlaying) {
      setHudVisible(true);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    } else {
      wakeHud();
    }
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    };
  }, [isPlaying, wakeHud]);

  const stopCurrentHls = useCallback(async (sid: string | null) => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (sid) {
      await api.stopHlsSession(sid).catch(() => {});
    }
  }, []);

  useEffect(() => {
    return () => {
      stopCurrentHls(hlsSessionId);
    };
  }, [hlsSessionId, stopCurrentHls]);

  const startAutoHls = useCallback(
    async (qualityProfile: string, startSeconds: number) => {
      await stopCurrentHls(hlsSessionId);
      setHlsSessionId(null);
      setIsBuffering(true);
      try {
        const hls = await api.startLocalHls(activeVideo.video_id, {
          startSeconds,
          quality: qualityProfile,
        });
        setHlsSessionId(hls.session_id);
        setHlsPlaylistUrl(hls.playlist_url);
      } catch {
        setHlsPlaylistUrl(null);
        setAutoTranscoded(false);
        setIsBuffering(false);
      }
    },
    [activeVideo.video_id, hlsSessionId, stopCurrentHls]
  );

  useEffect(() => {
    setActiveVideo(video);
    resumeAppliedRef.current = false;
    autoSwitchedRef.current = false;
    errorFallbackRef.current = false;
    setAutoTranscoded(false);
    setHlsPlaylistUrl(null);
    setHlsSessionId(null);

    let active = true;
    api
      .getSignedMediaUrls(video.video_id)
      .then((urls) => {
        if (!active) return;
        setSignedUrls(urls);
        const incompatible = urls.direct_play_compatible === false || video.direct_play_compatible === false;
        if (incompatible && video.status !== 'REMOTE_ONLY' && !autoSwitchedRef.current) {
          autoSwitchedRef.current = true;
          const autoProfile = urls.recommended_hls_quality || 'auto';
          setAutoTranscoded(true);
          api
            .startLocalHls(video.video_id, { startSeconds: Math.floor(resumeSeconds || 0), quality: autoProfile })
            .then((hls) => {
              if (!active) return;
              setHlsSessionId(hls.session_id);
              setHlsPlaylistUrl(hls.playlist_url);
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        if (active) setSignedUrls(null);
      });
    return () => {
      active = false;
    };
  }, [video, resumeSeconds]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !hlsPlaylistUrl) return;
    if (Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 90 });
      hlsRef.current = hls;
      hls.loadSource(hlsPlaylistUrl);
      hls.attachMedia(vid);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        vid.play().catch(() => {});
      });
      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    }
    if (vid.canPlayType('application/vnd.apple.mpegurl')) {
      vid.src = hlsPlaylistUrl;
      vid.play().catch(() => {});
    }
  }, [hlsPlaylistUrl]);

  // Periodic watch progress save + save on close
  useEffect(() => {
    const timer = window.setInterval(persistProgress, 10000);
    return () => {
      window.clearInterval(timer);
      persistProgress();
    };
  }, [persistProgress]);

  const syncCompanionAudio = useCallback(
    (driftThreshold = 0.35) => {
      const vid = videoRef.current;
      const aud = audioRef.current;
      if (!vid || !aud || activeAudioTrack < 0 || !aud.src) return;
      aud.playbackRate = vid.playbackRate || 1;
      aud.muted = isMuted;
      aud.volume = isMuted ? 0 : volume;
      if (Math.abs((aud.currentTime || 0) - (vid.currentTime || 0)) > driftThreshold) {
        try {
          aud.currentTime = vid.currentTime || 0;
        } catch {
          // ignore seek before ready
        }
      }
      if (vid.paused) {
        if (!aud.paused) aud.pause();
      } else if (aud.paused) {
        aud.play().catch(() => {});
      }
    },
    [activeAudioTrack, isMuted, volume]
  );

  const handleAudioChange = (trackIndex: number) => {
    const vid = videoRef.current;
    const aud = audioRef.current;
    setActiveAudioTrack(trackIndex);
    if (!vid || !aud) return;
    if (trackIndex < 0) {
      aud.pause();
      aud.removeAttribute('src');
      aud.load();
      vid.muted = isMuted;
      vid.volume = isMuted ? 0 : volume;
      return;
    }
    vid.muted = true;
    const signedAudio = signedUrls?.audio_urls?.[String(trackIndex)];
    aud.src = signedAudio || api.getAudioUrl(activeVideo.video_id, trackIndex);
    aud.currentTime = vid.currentTime || 0;
    aud.playbackRate = vid.playbackRate || 1;
    aud.muted = isMuted;
    aud.volume = isMuted ? 0 : volume;
    if (!vid.paused) aud.play().catch(() => {});
  };

  const applyVolume = (nextVol: number, nextMuted: boolean) => {
    setVolume(nextVol);
    setIsMuted(nextMuted);
    const vid = videoRef.current;
    const aud = audioRef.current;
    if (vid) {
      vid.muted = activeAudioTrack >= 0 ? true : nextMuted;
      vid.volume = nextMuted ? 0 : nextVol;
    }
    if (aud && activeAudioTrack >= 0) {
      aud.muted = nextMuted;
      aud.volume = nextMuted ? 0 : nextVol;
    }
  };

  const seekTo = useCallback(
    (sec: number) => {
      const vid = videoRef.current;
      if (!vid) return;
      const clamped = Math.max(0, Math.min(vid.duration || duration || sec, sec));
      vid.currentTime = clamped;
      setCurrentTime(clamped);
      if (audioRef.current && activeAudioTrack >= 0) {
        try {
          audioRef.current.currentTime = clamped;
        } catch {
          // ignore
        }
      }
    },
    [activeAudioTrack, duration]
  );

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    } else {
      containerRef.current?.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    }
  };

  const togglePictureInPicture = async () => {
    const vid = videoRef.current;
    if (!vid) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof vid.requestPictureInPicture === 'function') {
        await vid.requestPictureInPicture();
      } else {
        onNotify?.('Picture-in-Picture is not supported on this browser.', 'info');
      }
    } catch {
      onNotify?.('Could not start Picture-in-Picture.', 'info');
    }
  };

  const triggerCastPrompt = async () => {
    const vid = videoRef.current as (HTMLVideoElement & {
      webkitShowPlaybackTargetPicker?: () => void;
      remote?: { prompt?: () => Promise<void> };
    }) | null;
    if (!vid) return;
    try {
      if (typeof vid.webkitShowPlaybackTargetPicker === 'function') {
        vid.webkitShowPlaybackTargetPicker();
        return;
      }
      if (vid.remote && typeof vid.remote.prompt === 'function') {
        await vid.remote.prompt();
        return;
      }
      onNotify?.('Use Chrome Cast or Safari AirPlay from your browser menu to cast this video.', 'info');
    } catch {
      onNotify?.('No wireless cast targets available right now.', 'info');
    }
  };

  const handleViewportTap = (e: React.MouseEvent<HTMLVideoElement>) => {
    wakeHud();
    const vid = videoRef.current;
    if (!vid) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    const side: 'left' | 'right' | 'center' = xRatio < 0.35 ? 'left' : xRatio > 0.65 ? 'right' : 'center';
    const now = Date.now();

    if (side !== 'center' && now - lastTapRef.current.time < 320 && lastTapRef.current.side === side) {
      lastTapRef.current = { time: 0, side: 'center' };
      const delta = side === 'left' ? -10 : 10;
      seekTo((vid.currentTime || 0) + delta);
      setSkipFeedback(side);
      window.setTimeout(() => setSkipFeedback(null), 650);
      return;
    }

    lastTapRef.current = { time: now, side };
    vid.paused ? vid.play().catch(() => {}) : vid.pause();
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const vid = videoRef.current;
      if (!vid) return;
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') {
        e.preventDefault();
        vid.paused ? vid.play().catch(() => {}) : vid.pause();
      } else if (k === 'j') {
        e.preventDefault();
        seekTo((vid.currentTime || 0) - 10);
      } else if (k === 'l') {
        e.preventDefault();
        seekTo((vid.currentTime || 0) + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekTo((vid.currentTime || 0) - 5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo((vid.currentTime || 0) + 5);
      } else if (k === 'm') {
        e.preventDefault();
        applyVolume(volume, !isMuted);
      } else if (k === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [seekTo, volume, isMuted]);

  const activeTrackUrl = React.useMemo(() => {
    if (activeSubVal === 'off') return null;
    if (activeSubVal.startsWith('server:')) {
      const idx = activeSubVal.split(':')[1];
      return signedUrls?.subtitle_urls?.[idx] || api.getSubtitleUrl(activeVideo.video_id, Number(idx));
    }
    return null;
  }, [activeSubVal, signedUrls, activeVideo.video_id]);

  const effectivePct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const streamUrl = signedUrls?.stream_url || api.getStreamUrl(activeVideo.video_id);
  const startOffset = resumeSeconds > 0 ? resumeSeconds : Number(activeVideo.last_position_seconds || 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-5 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dc-modal-panel w-full max-w-5xl rounded-2xl bg-[#111114] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]">
        {/* Header */}
        <div className="px-3.5 sm:px-5 py-2.5 sm:py-3 border-b border-white/10 flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm sm:text-base font-semibold text-white truncate flex items-center gap-2">
              {isCloudVideo(activeVideo) && <Cloud className="w-4 h-4 shrink-0 text-neutral-300" />}
              <span className="truncate">{formatDisplayTitle(activeVideo.title)}</span>
            </h2>
            <p className="text-[11px] text-neutral-400 font-mono flex items-center gap-1.5 min-w-0">
              <span className="truncate min-w-0">
                {activeVideo.status === 'REMOTE_ONLY' ? 'Cloud Streaming' : 'Local Playback'} •{' '}
                {formatBytes(activeVideo.file_size_bytes)}
                {activeVideo.resolution_tag ? ` • ${activeVideo.resolution_tag}` : ''}
              </span>
              {autoTranscoded && (
                <span className="shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded bg-white/10 border border-white/20 text-[10px] text-white">
                  Auto-Transcode
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={signedUrls?.download_url || api.getDeviceDownloadUrl(activeVideo.video_id)}
              download
              onClick={(e) => {
                if (onDownloadDevice) {
                  e.preventDefault();
                  onDownloadDevice(activeVideo);
                }
              }}
              title="Download to this device"
              aria-label="Download to device"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
            >
              <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">Download</span>
            </a>
            {activeVideo.status === 'REMOTE_ONLY' && onDownloadLocal && (
              <button
                type="button"
                onClick={() => onDownloadLocal(activeVideo.video_id)}
                title="Save copy to server"
                aria-label="Cache on server"
                className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
              >
                <HardDriveDownload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden sm:inline">Save to Server</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center p-2 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/10 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Viewport */}
        <div
          ref={containerRef}
          onMouseMove={wakeHud}
          onTouchStart={wakeHud}
          className="dc-cinema-viewport relative bg-black aspect-video w-full flex items-center justify-center overflow-hidden select-none"
        >
          <video
            ref={videoRef}
            src={hlsPlaylistUrl ? undefined : streamUrl}
            className="w-full h-full object-contain"
            playsInline
            autoPlay
            preload="auto"
            onClick={handleViewportTap}
            onError={() => {
              if (!hlsPlaylistUrl && activeVideo.status !== 'REMOTE_ONLY' && !errorFallbackRef.current) {
                errorFallbackRef.current = true;
                setAutoTranscoded(true);
                const resumeAt = Math.floor(videoRef.current?.currentTime || 0);
                startAutoHls('720p', resumeAt);
              }
            }}
            onLoadedMetadata={() => {
              const vid = videoRef.current;
              if (!vid) return;
              if (vid.duration && !Number.isNaN(vid.duration)) {
                setDuration(vid.duration);
              }
              if (!resumeAppliedRef.current && startOffset > 5 && vid.duration && startOffset < vid.duration - 5) {
                resumeAppliedRef.current = true;
                vid.currentTime = startOffset;
              }
            }}
            onPlay={() => {
              setIsPlaying(true);
              syncCompanionAudio();
            }}
            onPlaying={() => {
              setIsBuffering(false);
              syncCompanionAudio(0.35);
            }}
            onPause={() => {
              setIsPlaying(false);
              setIsBuffering(false);
              syncCompanionAudio();
              persistProgress();
            }}
            onWaiting={() => {
              setIsBuffering(true);
              audioRef.current?.pause();
            }}
            onCanPlay={() => setIsBuffering(false)}
            onTimeUpdate={() => {
              const vid = videoRef.current;
              if (!vid) return;
              setCurrentTime(vid.currentTime || 0);
              if (vid.duration && !Number.isNaN(vid.duration)) setDuration(vid.duration);
              if (vid.buffered && vid.buffered.length > 0 && vid.duration > 0) {
                const end = vid.buffered.end(vid.buffered.length - 1);
                setBufferedPct(Math.min(100, (end / vid.duration) * 100));
              }
              syncCompanionAudio(0.45);
            }}
          >
            {activeTrackUrl && <track kind="subtitles" src={activeTrackUrl} default />}
          </video>

          <audio ref={audioRef} className="hidden" preload="none" />

          {isBuffering && (
            <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center gap-2 px-3.5 py-2 rounded-full bg-black/80 border border-white/20 text-xs font-mono text-white shadow-lg">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Buffering...</span>
            </div>
          )}

          {skipFeedback && (
            <div
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 px-4 py-2 rounded-full bg-black/80 border border-white/25 text-xs font-mono font-bold text-white shadow-xl ${
                skipFeedback === 'left' ? 'left-6 sm:left-12' : 'right-6 sm:right-12'
              }`}
            >
              {skipFeedback === 'left' ? '« -10s' : '+10s »'}
            </div>
          )}

          {/* Bottom HUD */}
          <div
            className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-2.5 sm:px-4 pt-6 sm:pt-8 pb-2.5 sm:pb-3 space-y-2 transition-opacity duration-300 ${
              hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            {/* Seekbar */}
            <div
              onClick={(e) => {
                if (!duration) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                seekTo(ratio * duration);
              }}
              className="relative h-2 rounded-full bg-white/20 cursor-pointer overflow-hidden hover:h-2.5 transition-all"
            >
              <div
                className="absolute inset-y-0 left-0 bg-white/40 pointer-events-none"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="relative z-10 h-full bg-white pointer-events-none"
                style={{ width: `${effectivePct}%` }}
              />
            </div>

            <div className="flex items-center justify-between gap-1.5 sm:gap-2 text-xs text-white">
              <div className="flex items-center gap-1 sm:gap-2 min-w-0">
                <button
                  type="button"
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  onClick={() => {
                    const vid = videoRef.current;
                    if (!vid) return;
                    vid.paused ? vid.play().catch(() => {}) : vid.pause();
                  }}
                  className="p-1.5 rounded-lg hover:bg-white/15 shrink-0"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  aria-label="Mute toggle"
                  onClick={() => applyVolume(volume, !isMuted)}
                  className="p-1.5 rounded-lg hover:bg-white/15 shrink-0"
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
                  onChange={(e) => applyVolume(Number(e.target.value), false)}
                  className="hidden sm:block w-16 sm:w-20 accent-white cursor-pointer"
                />
                <span className="text-[11px] font-mono text-neutral-300 ml-0.5 sm:ml-1 whitespace-nowrap truncate">
                  {formatDuration(currentTime) || '0:00'} / {formatDuration(duration) || '0:00'}
                </span>
              </div>

              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                <button
                  type="button"
                  aria-label="Picture in Picture"
                  title="Picture in Picture"
                  onClick={togglePictureInPicture}
                  className="p-1.5 rounded-lg hover:bg-white/15 shrink-0"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Cast or AirPlay"
                  title="Cast / AirPlay"
                  onClick={triggerCastPrompt}
                  className="p-1.5 rounded-lg hover:bg-white/15 shrink-0"
                >
                  <Cast className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Fullscreen"
                  onClick={toggleFullscreen}
                  className="p-1.5 rounded-lg hover:bg-white/15 shrink-0"
                >
                  {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Lower Track Controls */}
        <div className="dc-surface px-3 sm:px-5 py-3 bg-[#090c14] border-t border-white/10">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:gap-2">
            <select
              aria-label="Playback speed"
              value={playbackRate}
              onChange={(e) => {
                const rate = Number(e.target.value || 1);
                setPlaybackRate(rate);
                if (videoRef.current) videoRef.current.playbackRate = rate;
                if (audioRef.current) audioRef.current.playbackRate = rate;
              }}
              className="h-9 sm:h-8 shrink-0 px-2 sm:px-2.5 leading-normal rounded-lg text-xs bg-white/5 border border-white/10 text-neutral-200"
            >
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1.0x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2.0x</option>
            </select>

            <select
              aria-label="Audio track"
              value={activeAudioTrack}
              onChange={(e) => handleAudioChange(Number(e.target.value))}
              className="flex-1 sm:flex-none min-w-0 h-9 sm:h-8 pl-2 sm:pl-2.5 pr-5 sm:pr-6 leading-normal rounded-lg text-xs bg-white/5 border border-white/10 text-neutral-200 sm:max-w-[220px]"
            >
              <option value={-1}>Audio: Default</option>
              {(activeVideo.audio_tracks || []).map((t) => (
                <option key={t.index} value={t.index}>
                  {t.title || t.language || `Track ${t.index + 1}`}
                </option>
              ))}
            </select>

            <select
              aria-label="Subtitle track"
              value={activeSubVal}
              onChange={(e) => setActiveSubVal(e.target.value)}
              className="flex-1 sm:flex-none min-w-0 h-9 sm:h-8 pl-2 sm:pl-2.5 pr-5 sm:pr-6 leading-normal rounded-lg text-xs bg-white/5 border border-white/10 text-neutral-200 sm:max-w-[200px]"
            >
              <option value="off">Subtitles: Off</option>
              {(activeVideo.subtitle_tracks || []).map((t) => (
                <option key={`s-${t.index}`} value={`server:${t.index}`}>
                  {t.title || t.language || `Sub ${t.index + 1}`}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};
