import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  BookmarkPlus,
  Captions,
  Cloud,
  Download,
  HardDriveDownload,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  ScanSearch,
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

function srtToVtt(srtText: string): string {
  const clean = srtText.replace(/\r+/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${clean}`;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  video,
  resumeSeconds = 0,
  onClose,
  onVideoUpdated,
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
  const [quality, setQuality] = useState<string>('direct');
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
  const [localSubs, setLocalSubs] = useState<Array<{ label: string; url: string }>>([]);
  const [probing, setProbing] = useState(false);
  const [bookmarks, setBookmarks] = useState<number[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(`dc_bookmarks_${video.video_id}`) || '[]');
      return Array.isArray(raw) ? raw.map(Number).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b) : [];
    } catch {
      return [];
    }
  });

  const subInputRef = useRef<HTMLInputElement>(null);
  const resumeAppliedRef = useRef(false);

  const saveBookmarks = (next: number[]) => {
    const sorted = [...new Set(next)].sort((a, b) => a - b);
    setBookmarks(sorted);
    localStorage.setItem(`dc_bookmarks_${activeVideo.video_id}`, JSON.stringify(sorted));
  };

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

  useEffect(() => {
    setActiveVideo(video);
    resumeAppliedRef.current = false;
    setQuality(video.direct_play_compatible === false ? 'source' : 'direct');
    setHlsPlaylistUrl(null);
    setHlsSessionId(null);

    let active = true;
    api
      .getSignedMediaUrls(video.video_id)
      .then((urls) => {
        if (active) setSignedUrls(urls);
      })
      .catch(() => {
        if (active) setSignedUrls(null);
      });
    return () => {
      active = false;
    };
  }, [video]);

  // Manage HLS session lifecycle when transcode quality is selected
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

  const handleQualityChange = async (nextQuality: string) => {
    const vid = videoRef.current;
    const resumeAt = vid ? Math.floor(vid.currentTime || 0) : 0;
    await stopCurrentHls(hlsSessionId);
    setHlsSessionId(null);

    if (nextQuality === 'direct') {
      setHlsPlaylistUrl(null);
      setQuality('direct');
      return;
    }

    setQuality(nextQuality);
    setIsBuffering(true);
    try {
      const hls = await api.startLocalHls(activeVideo.video_id, {
        startSeconds: resumeAt,
        quality: nextQuality,
      });
      setHlsSessionId(hls.session_id);
      setHlsPlaylistUrl(hls.playlist_url);
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Quality switch unavailable, using Direct Play', 'error');
      setQuality('direct');
      setHlsPlaylistUrl(null);
      setIsBuffering(false);
    }
  };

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

  // Cleanup blob subtitle URLs
  useEffect(() => {
    return () => {
      localSubs.forEach((s) => {
        try {
          URL.revokeObjectURL(s.url);
        } catch {
          // ignore
        }
      });
    };
  }, [localSubs]);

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

  const seekTo = useCallback((sec: number) => {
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
  }, [activeAudioTrack, duration]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    } else {
      containerRef.current?.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    }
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

  const handleProbeTracks = async () => {
    setProbing(true);
    try {
      const updated = await api.probeMedia(activeVideo.video_id);
      setActiveVideo(updated);
      if (onVideoUpdated) onVideoUpdated(updated);
      onNotify?.(
        `Tracks scanned: ${(updated.audio_tracks || []).length} audio, ${(updated.subtitle_tracks || []).length} subtitles`,
        'success'
      );
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to scan tracks', 'error');
    } finally {
      setProbing(false);
    }
  };

  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    let text = await file.text();
    if (file.name.toLowerCase().endsWith('.srt')) {
      text = srtToVtt(text);
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
    const nextIdx = localSubs.length;
    setLocalSubs((prev) => [...prev, { label: file.name, url }]);
    setActiveSubVal(`local:${nextIdx}`);
    onNotify?.(`Loaded subtitle: ${file.name}`, 'success');
  };

  const activeTrackUrl = React.useMemo(() => {
    if (activeSubVal === 'off') return null;
    if (activeSubVal.startsWith('local:')) {
      const idx = Number(activeSubVal.split(':')[1]);
      return localSubs[idx]?.url || null;
    }
    if (activeSubVal.startsWith('server:')) {
      const idx = activeSubVal.split(':')[1];
      return signedUrls?.subtitle_urls?.[idx] || api.getSubtitleUrl(activeVideo.video_id, Number(idx));
    }
    return null;
  }, [activeSubVal, localSubs, signedUrls, activeVideo.video_id]);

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
            <p className="text-[11px] text-neutral-400 font-mono truncate">
              {activeVideo.status === 'REMOTE_ONLY' ? 'Cloud Streaming' : 'Local Playback'} •{' '}
              {formatBytes(activeVideo.file_size_bytes)}
              {activeVideo.resolution_tag ? ` • ${activeVideo.resolution_tag}` : ''}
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
          className="dc-cinema-viewport relative bg-black aspect-video w-full flex items-center justify-center overflow-hidden select-none"
        >
          <video
            ref={videoRef}
            src={hlsPlaylistUrl ? undefined : streamUrl}
            className="w-full h-full object-contain"
            playsInline
            autoPlay
            preload="auto"
            disablePictureInPicture
            onClick={() => {
              const vid = videoRef.current;
              if (!vid) return;
              vid.paused ? vid.play().catch(() => {}) : vid.pause();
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

          {/* Bottom HUD */}
          <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-2.5 sm:px-4 pt-6 sm:pt-8 pb-2.5 sm:pb-3 space-y-2">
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
                  onClick={() => seekTo(currentTime - 10)}
                  className="px-1.5 sm:px-2 py-1 rounded bg-white/10 hover:bg-white/20 font-mono text-[11px] shrink-0"
                >
                  -10s
                </button>
                <button
                  type="button"
                  onClick={() => seekTo(currentTime + 10)}
                  className="px-1.5 sm:px-2 py-1 rounded bg-white/10 hover:bg-white/20 font-mono text-[11px] shrink-0"
                >
                  +10s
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

        {/* Lower Track & Bookmark Controls */}
        <div className="dc-surface px-3 sm:px-5 py-3 bg-[#090c14] border-t border-white/10 space-y-2.5 overflow-y-auto">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2">
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
              <select
                aria-label="Stream quality"
                value={quality}
                onChange={(e) => handleQualityChange(e.target.value)}
                className="w-full sm:w-auto py-2 sm:py-1.5 px-2.5 leading-normal rounded-lg text-xs bg-white/5 border border-white/10 text-neutral-200"
              >
                <option value="direct">Direct Play</option>
                {activeVideo.status !== 'REMOTE_ONLY' && (
                  <>
                    <option value="source">Stream Copy</option>
                    <option value="1080p">1080p</option>
                    <option value="720p">720p</option>
                    <option value="480p">480p</option>
                  </>
                )}
              </select>

              <select
                aria-label="Playback speed"
                value={playbackRate}
                onChange={(e) => {
                  const rate = Number(e.target.value || 1);
                  setPlaybackRate(rate);
                  if (videoRef.current) videoRef.current.playbackRate = rate;
                  if (audioRef.current) audioRef.current.playbackRate = rate;
                }}
                className="w-full sm:w-auto py-2 sm:py-1.5 px-2.5 leading-normal rounded-lg text-xs bg-white/5 border border-white/10 text-neutral-200"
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
                className="w-full sm:w-auto py-2 sm:py-1.5 pl-2.5 pr-6 leading-normal rounded-lg text-xs bg-white/5 border border-white/10 text-neutral-200 sm:max-w-[220px]"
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
                className="w-full sm:w-auto py-2 sm:py-1.5 pl-2.5 pr-6 leading-normal rounded-lg text-xs bg-white/5 border border-white/10 text-neutral-200 sm:max-w-[180px]"
              >
                <option value="off">Subtitles: Off</option>
                {(activeVideo.subtitle_tracks || []).map((t) => (
                  <option key={`s-${t.index}`} value={`server:${t.index}`}>
                    {t.title || t.language || `Sub ${t.index + 1}`}
                  </option>
                ))}
                {localSubs.map((s, idx) => (
                  <option key={`l-${idx}`} value={`local:${idx}`}>
                    {s.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => subInputRef.current?.click()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1 h-9 sm:h-8 px-2.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"
              >
                <Captions className="w-3.5 h-3.5" />
                <span>+ Sub</span>
              </button>
              <input
                ref={subInputRef}
                type="file"
                accept=".vtt,.srt,text/vtt"
                onChange={handleSubtitleUpload}
                className="hidden"
              />

              {activeVideo.status !== 'REMOTE_ONLY' && (
                <button
                  type="button"
                  disabled={probing}
                  onClick={handleProbeTracks}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1 h-9 sm:h-8 px-2.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition disabled:opacity-50"
                >
                  <ScanSearch className="w-3.5 h-3.5" />
                  <span>{probing ? 'Scanning...' : 'Scan Tracks'}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                const sec = Math.floor(videoRef.current?.currentTime || 0);
                saveBookmarks([...bookmarks, sec]);
                onNotify?.(`Bookmarked at ${formatDuration(sec) || '0:00'}`, 'info');
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1 h-9 sm:h-8 px-2.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-accent border border-white/10 transition"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Bookmark</span>
            </button>
          </div>

          {bookmarks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {bookmarks.map((sec) => (
                <span
                  key={sec}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[11px] font-mono text-white"
                >
                  <button type="button" onClick={() => seekTo(sec)} className="hover:underline">
                    {formatDuration(sec) || '0:00'}
                  </button>
                  <button
                    type="button"
                    onClick={() => saveBookmarks(bookmarks.filter((b) => b !== sec))}
                    className="text-neutral-400 hover:text-white ml-0.5"
                  >
                    &times;
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
