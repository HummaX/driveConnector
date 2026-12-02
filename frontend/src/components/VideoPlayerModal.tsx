import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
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
  SlidersHorizontal,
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
  nextEpisode?: VideoItem | null;
  onPlayNext?: (video: VideoItem) => void;
  onClose: () => void;
  onVideoUpdated?: (video: VideoItem) => void;
  onDownloadDevice?: (video: VideoItem) => void;
  onDownloadLocal?: (videoId: string) => void;
  onNotify?: (message: string, type?: 'info' | 'success' | 'error') => void;
}

interface VttSpriteCue {
  start: number;
  end: number;
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function parseVttTimestamp(raw: string): number {
  const parts = raw.trim().split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(raw) || 0;
}

function resolveSpriteCueUrl(rawUrl: string, baseHref?: string): string {
  if (!baseHref) return rawUrl;
  try {
    const base = new URL(baseHref, window.location.origin);
    const resolved = new URL(rawUrl, base);
    if (base.search && !resolved.search) {
      resolved.search = base.search;
    }
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return rawUrl;
  }
}

function parseVttSpriteCues(vttText: string, baseHref?: string): VttSpriteCue[] {
  const lines = vttText.replace(/\r+/g, '').split('\n');
  const cues: VttSpriteCue[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.includes('-->')) continue;
    const [startRaw, endRaw] = line.split('-->').map((s) => s.trim());
    const payload = (lines[i + 1] || '').trim();
    const match = payload.match(/^([^#]+)#xywh=(\d+),(\d+),(\d+),(\d+)/i);
    if (!match) continue;
    cues.push({
      start: parseVttTimestamp(startRaw),
      end: parseVttTimestamp(endRaw),
      url: resolveSpriteCueUrl(match[1].trim(), baseHref),
      x: Number(match[2]),
      y: Number(match[3]),
      w: Number(match[4]),
      h: Number(match[5]),
    });
  }
  return cues;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  video,
  resumeSeconds = 0,
  nextEpisode = null,
  onPlayNext,
  onClose,
  onDownloadDevice,
  onDownloadLocal,
  onNotify,
}) => {
  const [activeVideo, setActiveVideo] = useState<VideoItem>(video);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const seekbarRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [spriteCues, setSpriteCues] = useState<VttSpriteCue[]>([]);
  const [spriteReady, setSpriteReady] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<{ sec: number; leftPx: number } | null>(null);

  const resumeAppliedRef = useRef(false);
  const autoSwitchedRef = useRef(false);
  const errorFallbackRef = useRef(false);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const hudTimerRef = useRef<number | null>(null);

  const [hudVisible, setHudVisible] = useState(true);
  const [autoTranscoded, setAutoTranscoded] = useState(false);
  const [pendingAutoHls, setPendingAutoHls] = useState<boolean>(
    () => video.direct_play_compatible === false && video.status !== 'REMOTE_ONLY'
  );
  const [skipFeedback, setSkipFeedback] = useState<'left' | 'right' | null>(null);

  const playStartRef = useRef<number>(Date.now());
  const startupReportedRef = useRef(false);
  const rebufferCountRef = useRef(0);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [nextCountdown, setNextCountdown] = useState(5);

  useEffect(() => {
    playStartRef.current = Date.now();
    startupReportedRef.current = false;
    rebufferCountRef.current = 0;
    setNextDismissed(false);
    setNextCountdown(5);
  }, [activeVideo.video_id]);

  const showNextCard = Boolean(
    nextEpisode &&
      !nextDismissed &&
      duration > 60 &&
      duration - currentTime <= 30 &&
      duration - currentTime > 0
  );

  useEffect(() => {
    if (!showNextCard || !nextEpisode || !onPlayNext) return;
    if (localStorage.getItem('dc_autoplay_next') === '0') return;
    setNextCountdown(5);
    const interval = window.setInterval(() => {
      setNextCountdown((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          onPlayNext(nextEpisode);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [showNextCard, nextEpisode, onPlayNext]);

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
    if (isPlaying && !settingsOpen) {
      hudTimerRef.current = window.setTimeout(() => setHudVisible(false), 3000);
    }
  }, [isPlaying, settingsOpen]);

  useEffect(() => {
    if (!isPlaying || settingsOpen) {
      setHudVisible(true);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    } else {
      wakeHud();
    }
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    };
  }, [isPlaying, settingsOpen, wakeHud]);

  // Close track settings popover when clicking outside
  useEffect(() => {
    if (!settingsOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (settingsRef.current && target && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [settingsOpen]);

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
    setPendingAutoHls(video.direct_play_compatible === false && video.status !== 'REMOTE_ONLY');
    setHlsPlaylistUrl(null);
    setHlsSessionId(null);
    setSpriteCues([]);
    setSpriteReady(false);
    setSettingsOpen(false);

    let active = true;
    api
      .getSignedMediaUrls(video.video_id)
      .then((urls) => {
        if (!active) return;
        setSignedUrls(urls);
        const vttHref = urls.vtt_url || api.getThumbnailsVttUrl(video.video_id);
        fetch(vttHref)
          .then((r) => (r.ok ? r.text() : ''))
          .then((txt) => {
            if (active && txt) setSpriteCues(parseVttSpriteCues(txt, vttHref));
          })
          .catch(() => {});

        const incompatible = urls.direct_play_compatible === false || video.direct_play_compatible === false;
        if (incompatible && video.status !== 'REMOTE_ONLY' && !autoSwitchedRef.current) {
          autoSwitchedRef.current = true;
          const autoProfile = urls.recommended_hls_quality || 'auto';
          setPendingAutoHls(true);
          setAutoTranscoded(true);
          api
            .startLocalHls(video.video_id, { startSeconds: Math.floor(resumeSeconds || 0), quality: autoProfile })
            .then((hls) => {
              if (!active) return;
              setHlsSessionId(hls.session_id);
              setHlsPlaylistUrl(hls.playlist_url);
              setPendingAutoHls(false);
            })
            .catch(() => {
              if (!active) return;
              setAutoTranscoded(false);
              setPendingAutoHls(false);
            });
        } else {
          setPendingAutoHls(false);
        }
      })
      .catch(() => {
        if (active) {
          setSignedUrls(null);
          setPendingAutoHls(false);
        }
        const fallbackVttHref = api.getThumbnailsVttUrl(video.video_id);
        fetch(fallbackVttHref)
          .then((r) => (r.ok ? r.text() : ''))
          .then((txt) => {
            if (active && txt) setSpriteCues(parseVttSpriteCues(txt, fallbackVttHref));
          })
          .catch(() => {});
      });
    return () => {
      active = false;
    };
  }, [video, resumeSeconds]);

  useEffect(() => {
    if (spriteCues.length === 0) {
      setSpriteReady(false);
      return;
    }
    let active = true;
    const img = new Image();
    img.onload = () => {
      if (active) setSpriteReady(true);
    };
    img.onerror = () => {
      if (active) {
        setSpriteReady(false);
        setSpriteCues([]);
      }
    };
    img.src = spriteCues[0].url;
    return () => {
      active = false;
    };
  }, [spriteCues]);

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
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (!data || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        // HLS playlist/transcode failed: cleanly fall back to direct playback
        api
          .reportPlaybackTelemetry({
            video_id: activeVideo.video_id,
            error_message: `HLS fatal: ${String(data.details || data.type)}`.slice(0, 200),
            quality: autoTranscoded ? '720p' : 'auto',
            platform: 'web',
          })
          .catch(() => {});
        errorFallbackRef.current = true;
        hls.destroy();
        hlsRef.current = null;
        setHlsPlaylistUrl(null);
        setAutoTranscoded(false);
        setPendingAutoHls(false);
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
    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else {
          onClose();
        }
        return;
      }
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
  }, [seekTo, volume, isMuted, settingsOpen, onClose]);

  const activeTrackUrl = React.useMemo(() => {
    if (activeSubVal === 'off') return null;
    if (activeSubVal.startsWith('server:')) {
      const idx = activeSubVal.split(':')[1];
      return signedUrls?.subtitle_urls?.[idx] || api.getSubtitleUrl(activeVideo.video_id, Number(idx));
    }
    return null;
  }, [activeSubVal, signedUrls, activeVideo.video_id]);

  const matchedCue = React.useMemo(() => {
    if (!hoverPreview || spriteCues.length === 0) return null;
    return spriteCues.find((c) => hoverPreview.sec >= c.start && hoverPreview.sec < c.end) || null;
  }, [hoverPreview, spriteCues]);

  const effectivePct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const streamUrl = signedUrls?.stream_url || api.getStreamUrl(activeVideo.video_id);
  const startOffset = resumeSeconds > 0 ? resumeSeconds : Number(activeVideo.last_position_seconds || 0);
  const hasNonDefaultTrack = playbackRate !== 1 || activeAudioTrack >= 0 || activeSubVal !== 'off';

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${formatDisplayTitle(activeVideo.title)}`}
      onMouseMove={wakeHud}
      onTouchStart={wakeHud}
      className="dc-theater-player dc-backdrop fixed inset-0 z-50 bg-black flex items-center justify-center overflow-hidden select-none"
    >
      {/* Full-Bleed Theater Video Canvas */}
      <video
        ref={videoRef}
        src={hlsPlaylistUrl || pendingAutoHls ? undefined : streamUrl}
        className="w-full h-full object-contain"
        playsInline
        autoPlay
        preload="auto"
        onClick={handleViewportTap}
        onError={() => {
          api
            .reportPlaybackTelemetry({
              video_id: activeVideo.video_id,
              error_message: hlsPlaylistUrl ? 'HLS playback error' : 'Direct playback error',
              quality: autoTranscoded ? '720p' : 'auto',
              platform: 'web',
            })
            .catch(() => {});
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
          if (!startupReportedRef.current) {
            startupReportedRef.current = true;
            const startupMs = Math.max(0, Date.now() - playStartRef.current);
            api
              .reportPlaybackTelemetry({
                video_id: activeVideo.video_id,
                startup_ms: startupMs,
                rebuffer_count: 0,
                quality: autoTranscoded ? '720p' : 'auto',
                platform: 'web',
              })
              .catch(() => {});
          }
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
          if (startupReportedRef.current) {
            rebufferCountRef.current += 1;
            api
              .reportPlaybackTelemetry({
                video_id: activeVideo.video_id,
                rebuffer_count: 1,
                quality: autoTranscoded ? '720p' : 'auto',
                platform: 'web',
              })
              .catch(() => {});
          }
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

      {/* Synchronized Top Gradient Overlay */}
      <div
        className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/90 via-black/45 to-transparent px-3.5 sm:px-6 pt-3.5 sm:pt-5 pb-10 flex items-center justify-between gap-2.5 transition-opacity duration-300 ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to library"
            className="min-h-[38px] min-w-[38px] rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center shrink-0 backdrop-blur-md transition"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="min-w-0 flex-1">
            <h2 className="text-sm sm:text-base font-bold text-white truncate flex items-center gap-2">
              {isCloudVideo(activeVideo) && <Cloud className="w-4 h-4 shrink-0 text-neutral-300" />}
              <span className="truncate">{formatDisplayTitle(activeVideo.title)}</span>
            </h2>
            <p className="text-[11px] text-neutral-300 font-mono flex items-center gap-1.5 min-w-0">
              <span className="truncate min-w-0">
                {activeVideo.status === 'REMOTE_ONLY' ? 'Cloud Streaming' : 'Local Playback'} •{' '}
                {formatBytes(activeVideo.file_size_bytes)}
                {activeVideo.resolution_tag ? ` • ${activeVideo.resolution_tag}` : ''}
              </span>
              {autoTranscoded && (
                <span className="shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-[10px] text-white">
                  Auto-Transcode
                </span>
              )}
            </p>
          </div>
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
            className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-md transition"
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
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-md transition"
            >
              <HardDriveDownload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">Save to Server</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close player"
            className="min-h-[36px] min-w-[36px] hidden sm:flex items-center justify-center p-2 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-md transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Buffering Pill */}
      {isBuffering && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center gap-2 px-4 py-2 rounded-full bg-black/80 border border-white/20 text-xs font-mono text-white shadow-xl backdrop-blur-md">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Buffering...</span>
        </div>
      )}

      {/* Double-Tap Seek Feedback */}
      {skipFeedback && (
        <div
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 px-4 py-2 rounded-full bg-black/80 border border-white/25 text-xs font-mono font-bold text-white shadow-xl ${
            skipFeedback === 'left' ? 'left-6 sm:left-14' : 'right-6 sm:right-14'
          }`}
        >
          {skipFeedback === 'left' ? '« -10s' : '+10s »'}
        </div>
      )}

      {/* Synchronized Bottom Gradient HUD Overlay */}
      <div
        className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3.5 sm:px-6 pt-12 pb-[calc(0.9rem+env(safe-area-inset-bottom))] sm:pb-5 space-y-2.5 transition-opacity duration-300 ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Seekbar with Hover Sprite / Timestamp Preview */}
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
            onMouseMove={(e) => {
              if (!duration || !seekbarRef.current) return;
              const rect = seekbarRef.current.getBoundingClientRect();
              const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
              const ratio = rect.width > 0 ? x / rect.width : 0;
              const clampedLeft = Math.max(48, Math.min(rect.width - 48, x));
              setHoverPreview({ sec: ratio * duration, leftPx: clampedLeft });
            }}
            onMouseLeave={() => setHoverPreview(null)}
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
            <div className="relative z-10 h-full bg-white pointer-events-none" style={{ width: `${effectivePct}%` }} />
          </div>
        </div>

        {/* Bottom HUD Controls Row */}
        <div className="flex items-center justify-between gap-2 text-xs text-white">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <button
              type="button"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              onClick={() => {
                const vid = videoRef.current;
                if (!vid) return;
                vid.paused ? vid.play().catch(() => {}) : vid.pause();
              }}
              className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            </button>
            <button
              type="button"
              aria-label="Mute toggle"
              onClick={() => applyVolume(volume, !isMuted)}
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
              onChange={(e) => applyVolume(Number(e.target.value), false)}
              className="hidden sm:block w-16 sm:w-20 accent-white cursor-pointer"
            />
            <span className="text-[11px] font-mono text-neutral-300 ml-0.5 whitespace-nowrap truncate">
              {formatDuration(currentTime) || '0:00'} / {formatDuration(duration) || '0:00'}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0 relative" ref={settingsRef}>
            {/* Glass Popover for Speed, Audio Track, Subtitle Track */}
            {settingsOpen && (
              <div className="dc-glass-popover dc-modal-panel absolute bottom-full right-0 mb-3 w-64 sm:w-72 rounded-2xl p-3.5 shadow-2xl space-y-3 z-30">
                <div className="space-y-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Playback Speed
                  </span>
                  <select
                    aria-label="Playback speed"
                    value={playbackRate}
                    onChange={(e) => {
                      const rate = Number(e.target.value || 1);
                      setPlaybackRate(rate);
                      if (videoRef.current) videoRef.current.playbackRate = rate;
                      if (audioRef.current) audioRef.current.playbackRate = rate;
                    }}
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
                    onChange={(e) => handleAudioChange(Number(e.target.value))}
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
                    onChange={(e) => setActiveSubVal(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl bg-white/10 border border-white/15 text-xs text-white focus:outline-none"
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
            )}

            <button
              type="button"
              aria-label="Playback and track settings"
              aria-expanded={settingsOpen}
              title="Speed, Audio & Subtitles"
              onClick={() => setSettingsOpen((o) => !o)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full transition text-[11px] font-mono ${
                settingsOpen || hasNonDefaultTrack
                  ? 'bg-white/25 text-white border border-white/30'
                  : 'hover:bg-white/15 text-neutral-200'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              {playbackRate !== 1 && <span>{playbackRate}x</span>}
            </button>

            <button
              type="button"
              aria-label="Picture in Picture"
              title="Picture in Picture"
              onClick={togglePictureInPicture}
              className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
            >
              <PictureInPicture2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Cast or AirPlay"
              title="Cast / AirPlay"
              onClick={triggerCastPrompt}
              className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
            >
              <Cast className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Fullscreen"
              onClick={toggleFullscreen}
              className="p-2 rounded-full hover:bg-white/15 shrink-0 transition"
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Netflix-Style Next Episode Countdown Overlay */}
      {showNextCard && nextEpisode && (
        <div className="absolute bottom-24 right-4 sm:right-8 z-30 w-72 sm:w-80 p-4 rounded-2xl bg-[#111114]/95 backdrop-blur-xl border border-white/20 shadow-2xl space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                {localStorage.getItem('dc_autoplay_next') !== '0'
                  ? `Next Episode in ${nextCountdown}s`
                  : 'Up Next'}
              </p>
              <p className="text-sm font-bold text-white truncate mt-0.5">
                {formatDisplayTitle(nextEpisode.title)}
              </p>
              {nextEpisode.season_number && nextEpisode.episode_number && (
                <p className="text-[11px] text-neutral-400 font-mono">
                  S{String(nextEpisode.season_number).padStart(2, '0')} · E
                  {String(nextEpisode.episode_number).padStart(2, '0')}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setNextDismissed(true)}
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
              onClick={() => setNextDismissed(true)}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-neutral-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
