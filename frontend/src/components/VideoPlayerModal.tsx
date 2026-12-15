import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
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
import type Hls from 'hls.js';
import { HlsQualityOption, HlsSessionResponse, PlaybackQualityMode, SignedMediaUrls, VideoItem } from '../types';
import { api, getAuthToken } from '../api/client';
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

const DEFAULT_HLS_QUALITY_OPTIONS: HlsQualityOption[] = [
  { id: 'source', label: 'Source (Remux)' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' },
];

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

  const [signedUrls, setSignedUrls] = useState<SignedMediaUrls | null>(null);
  const [signedReady, setSignedReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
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
  const [retryNonce, setRetryNonce] = useState(0);
  const [playbackMode, setPlaybackMode] = useState<'direct' | 'hls'>('direct');
  const [selectedQuality, setSelectedQuality] = useState<PlaybackQualityMode>('auto');
  const [hlsSession, setHlsSession] = useState<(HlsSessionResponse & { attachNonce: number }) | null>(null);
  const [hlsQualityOptions, setHlsQualityOptions] = useState<HlsQualityOption[]>([]);

  const resumeAppliedRef = useRef(false);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const tapTimerRef = useRef<number | null>(null);
  const skipFeedbackTimerRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const draggingSeekRef = useRef(false);

  const hlsInstanceRef = useRef<Hls | null>(null);
  const hlsSessionRef = useRef<HlsSessionResponse | null>(null);
  const hlsOffsetRef = useRef(0);
  const hlsDurationRef = useRef(0);
  const hlsModeSeqRef = useRef(0);
  const hlsAttachNonceRef = useRef(0);
  const hlsFallbackAttemptedRef = useRef(false);
  const hlsSeekTimerRef = useRef<number | null>(null);
  const hlsMediaRecoveriesRef = useRef(0);
  const pendingDirectSeekRef = useRef<number | null>(null);

  const [hudVisible, setHudVisible] = useState(true);
  const [skipFeedback, setSkipFeedback] = useState<'left' | 'right' | null>(null);

  const playStartRef = useRef<number>(Date.now());
  const startupReportedRef = useRef(false);
  const rebufferCountRef = useRef(0);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [nextCountdown, setNextCountdown] = useState(5);
  const autoNextFiredRef = useRef(false);
  const playbackModeRef = useRef<'direct' | 'hls'>(playbackMode);
  playbackModeRef.current = playbackMode;
  const selectedQualityRef = useRef<PlaybackQualityMode>(selectedQuality);
  selectedQualityRef.current = selectedQuality;
  const activeAudioTrackRef = useRef<number>(activeAudioTrack);
  activeAudioTrackRef.current = activeAudioTrack;
  const signedUrlsRef = useRef<SignedMediaUrls | null>(signedUrls);
  signedUrlsRef.current = signedUrls;
  const signedReadyRef = useRef(signedReady);
  signedReadyRef.current = signedReady;
  const activeVideoRef = useRef<VideoItem>(activeVideo);
  activeVideoRef.current = activeVideo;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const resumeSecondsRef = useRef(resumeSeconds);
  resumeSecondsRef.current = resumeSeconds;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const progressStateRef = useRef({
    videoId: video.video_id,
    title: video.title,
    posterUrl: video.poster_url || null,
    isHidden: Boolean(video.is_hidden),
    pos: 0,
    dur: Number(video.duration_seconds || 0),
  });

  useEffect(() => {
    playStartRef.current = Date.now();
    startupReportedRef.current = false;
    rebufferCountRef.current = 0;
    autoNextFiredRef.current = false;
    setNextDismissed(false);
    setNextCountdown(5);
  }, [activeVideo.video_id]);

  useEffect(() => {
    setSelectedQuality('auto');
    selectedQualityRef.current = 'auto';
    setHlsQualityOptions([]);
  }, [video.video_id]);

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
      setNextCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [showNextCard, nextEpisode, onPlayNext]);

  useEffect(() => {
    if (
      showNextCard &&
      nextCountdown === 0 &&
      nextEpisode &&
      onPlayNext &&
      !autoNextFiredRef.current &&
      localStorage.getItem('dc_autoplay_next') !== '0'
    ) {
      autoNextFiredRef.current = true;
      onPlayNext(nextEpisode);
    }
  }, [showNextCard, nextCountdown, nextEpisode, onPlayNext]);

  const getAbsoluteTime = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return progressStateRef.current.pos || 0;
    if (playbackModeRef.current === 'hls') {
      return Math.max(0, hlsOffsetRef.current + (vid.currentTime || 0));
    }
    return vid.currentTime || 0;
  }, []);

  const persistProgress = useCallback(async () => {
    const vid = videoRef.current;
    const snap = progressStateRef.current;
    const rawVidPos = vid
      ? playbackModeRef.current === 'hls'
        ? hlsOffsetRef.current + (vid.currentTime || 0)
        : vid.currentTime || 0
      : 0;
    const pos = Math.floor(rawVidPos > 0 ? rawVidPos : snap.pos || 0);
    const rawDur =
      playbackModeRef.current === 'hls'
        ? snap.dur || hlsDurationRef.current || 0
        : vid?.duration && Number.isFinite(vid.duration)
          ? vid.duration
          : snap.dur || 0;
    const dur = Math.floor(rawDur);
    if (!snap.videoId || pos <= 0) return;
    try {
      await api.saveProgress(snap.videoId, {
        positionSeconds: pos,
        durationSeconds: dur || null,
        watched: dur > 0 ? pos / dur >= 0.9 : null,
      });
      if (!snap.isHidden) {
        await api.saveContinueWatching({
          item_id: snap.videoId,
          title: snap.title,
          position_seconds: pos,
          duration_seconds: dur,
          poster_url: snap.posterUrl,
          source_type: 'library',
        });
      }
    } catch {
      // ignore background save failure
    }
  }, []);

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

  useEffect(() => {
    const onFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    const vid = videoRef.current;
    const onWebkitBegin = () => setIsFullscreen(true);
    const onWebkitEnd = () => setIsFullscreen(false);
    vid?.addEventListener('webkitbeginfullscreen', onWebkitBegin);
    vid?.addEventListener('webkitendfullscreen', onWebkitEnd);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen);
      vid?.removeEventListener('webkitbeginfullscreen', onWebkitBegin);
      vid?.removeEventListener('webkitendfullscreen', onWebkitEnd);
    };
  }, []);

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

  const teardownHls = useCallback((opts?: { keepalive?: boolean; invalidateSeq?: boolean }) => {
    if (opts?.invalidateSeq !== false) {
      hlsModeSeqRef.current += 1;
    }
    if (hlsSeekTimerRef.current) {
      window.clearTimeout(hlsSeekTimerRef.current);
      hlsSeekTimerRef.current = null;
    }
    if (hlsInstanceRef.current) {
      try {
        hlsInstanceRef.current.destroy();
      } catch {
        // ignore hls.js cleanup errors
      }
      hlsInstanceRef.current = null;
    } else if (playbackModeRef.current === 'hls' && videoRef.current) {
      videoRef.current.pause();
      videoRef.current.removeAttribute('src');
      videoRef.current.load();
    }
    const activeSid = hlsSessionRef.current?.session_id;
    hlsSessionRef.current = null;
    hlsOffsetRef.current = 0;
    hlsDurationRef.current = 0;
    setHlsSession(null);
    if (activeSid) {
      api.stopHlsSession(activeSid, { keepalive: opts?.keepalive }).catch(() => {});
    }
  }, []);

  const startHlsPlayback = useCallback(
    async (opts?: {
      videoItem?: VideoItem;
      quality?: PlaybackQualityMode;
      startSeconds?: number;
      audioTrack?: number;
    }) => {
      const targetVideo = opts?.videoItem || activeVideoRef.current;
      const requestedQuality = opts?.quality || selectedQualityRef.current;
      const hlsQualityArg = requestedQuality === 'direct' ? 'auto' : requestedQuality;
      const startSec = Math.max(0, Math.floor(opts?.startSeconds ?? getAbsoluteTime()));
      const audioIdx = opts?.audioTrack !== undefined ? opts.audioTrack : activeAudioTrackRef.current;

      const seq = ++hlsModeSeqRef.current;
      teardownHls({ invalidateSeq: false });
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }

      playbackModeRef.current = 'hls';
      setPlaybackMode('hls');
      setPlaybackError(null);
      setIsBuffering(true);
      hlsOffsetRef.current = startSec;
      setCurrentTime(startSec);
      progressStateRef.current.pos = startSec;

      try {
        const res = await api.startLocalHls(targetVideo.video_id, {
          startSeconds: startSec,
          quality: hlsQualityArg,
          audioTrack: audioIdx >= 0 ? audioIdx : null,
        });
        if (seq !== hlsModeSeqRef.current) {
          api.stopHlsSession(res.session_id).catch(() => {});
          return;
        }
        hlsSessionRef.current = res;
        const serverOffset = Number(res.stream_offset_sec || startSec || 0);
        hlsOffsetRef.current = serverOffset;
        if (res.duration_seconds > 0) {
          hlsDurationRef.current = res.duration_seconds;
          setDuration(res.duration_seconds);
          progressStateRef.current.dur = res.duration_seconds;
        }
        if (Array.isArray(res.available_qualities) && res.available_qualities.length > 0) {
          setHlsQualityOptions(res.available_qualities);
        }
        resumeAppliedRef.current = true;
        setCurrentTime(serverOffset);
        progressStateRef.current.pos = serverOffset;
        setBufferedPct(0);
        hlsAttachNonceRef.current += 1;
        setHlsSession({ ...res, attachNonce: hlsAttachNonceRef.current });
      } catch (err: unknown) {
        if (seq !== hlsModeSeqRef.current) return;
        setIsBuffering(false);
        setIsPlaying(false);
        const msg = err instanceof Error ? err.message : 'Could not start adaptive HLS stream.';
        setPlaybackError(msg);
      }
    },
    [getAbsoluteTime, teardownHls]
  );

  useEffect(() => {
    setActiveVideo(video);
    progressStateRef.current = {
      videoId: video.video_id,
      title: video.title,
      posterUrl: video.poster_url || null,
      isHidden: Boolean(video.is_hidden),
      pos: 0,
      dur: Number(video.duration_seconds || 0),
    };
    teardownHls();
    playbackModeRef.current = 'direct';
    setPlaybackMode('direct');
    hlsFallbackAttemptedRef.current = false;
    pendingDirectSeekRef.current = null;
    resumeAppliedRef.current = false;
    setSignedReady(false);
    setSignedUrls(null);
    setPlaybackError(null);
    setIsPlaying(false);
    setIsBuffering(true);
    setCurrentTime(0);
    setDuration(Number(video.duration_seconds || 0));
    setBufferedPct(0);
    setHoverPreview(null);
    setSkipFeedback(null);
    setSpriteCues([]);
    setSpriteReady(false);
    setSettingsOpen(false);
    setActiveAudioTrack(-1);
    setActiveSubVal('off');
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    if (videoRef.current) {
      videoRef.current.muted = isMutedRef.current;
      videoRef.current.volume = isMutedRef.current ? 0 : volumeRef.current;
      videoRef.current.playbackRate = playbackRateRef.current;
    }

    let active = true;
    api
      .getSignedMediaUrls(video.video_id)
      .then((urls) => {
        if (!active) return;
        setSignedUrls(urls);

        const hlsAvailable = Boolean(urls.hls_supported);
        const wantsQuality = selectedQualityRef.current;
        const initialResume =
          resumeSecondsRef.current > 0 ? resumeSecondsRef.current : Number(video.last_position_seconds || 0);
        const validResume =
          initialResume > 5 && (!video.duration_seconds || initialResume < video.duration_seconds - 5)
            ? initialResume
            : 0;
        const shouldStartHls =
          hlsAvailable &&
          (wantsQuality === 'source' ||
            wantsQuality === '1080p' ||
            wantsQuality === '720p' ||
            wantsQuality === '480p' ||
            (wantsQuality === 'auto' && urls.direct_play_compatible === false));

        if (shouldStartHls) {
          hlsFallbackAttemptedRef.current = true;
          startHlsPlayback({
            videoItem: video,
            quality: wantsQuality,
            startSeconds: validResume,
            audioTrack: activeAudioTrackRef.current,
          });
        } else {
          playbackModeRef.current = 'direct';
          setPlaybackMode('direct');
        }

        const vttHref = urls.vtt_url || api.getThumbnailsVttUrl(video.video_id);
        fetch(vttHref)
          .then((r) => (r.ok ? r.text() : ''))
          .then((txt) => {
            if (active && txt) setSpriteCues(parseVttSpriteCues(txt, vttHref));
          })
          .catch(() => {});
      })
      .catch(() => {
        if (active) {
          setSignedUrls(null);
        }
        const fallbackVttHref = api.getThumbnailsVttUrl(video.video_id);
        fetch(fallbackVttHref)
          .then((r) => (r.ok ? r.text() : ''))
          .then((txt) => {
            if (active && txt) setSpriteCues(parseVttSpriteCues(txt, fallbackVttHref));
          })
          .catch(() => {});
      })
      .finally(() => {
        if (active) setSignedReady(true);
      });
    return () => {
      active = false;
    };
  }, [video, retryNonce, teardownHls, startHlsPlayback]);

  // Lazily load hls.js and attach playlist after React commits <video src={undefined}>
  useEffect(() => {
    if (playbackMode !== 'hls' || !hlsSession?.playlist_url) return;
    const vid = videoRef.current;
    if (!vid) return;

    let cancelled = false;
    const seq = hlsModeSeqRef.current;
    hlsMediaRecoveriesRef.current = 0;

    if (hlsInstanceRef.current) {
      try {
        hlsInstanceRef.current.destroy();
      } catch {
        // ignore previous cleanup failure
      }
      hlsInstanceRef.current = null;
    }

    const absPlaylistUrl = new URL(hlsSession.playlist_url, window.location.origin).toString();
    const attach = async () => {
      try {
        const { default: HlsLib } = await import('hls.js');
        if (cancelled || seq !== hlsModeSeqRef.current) return;
        const currentVid = videoRef.current;
        if (!currentVid) return;

        if (HlsLib.isSupported()) {
          const hls = new HlsLib({
            enableWorker: true,
            lowLatencyMode: false,
            backBufferLength: 30,
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            xhrSetup: (xhr) => {
              const token = getAuthToken();
              if (token) {
                xhr.setRequestHeader('Authorization', `Bearer ${token}`);
              }
            },
          });
          hlsInstanceRef.current = hls;

          hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
            if (cancelled || seq !== hlsModeSeqRef.current) return;
            currentVid.muted = isMutedRef.current;
            currentVid.volume = isMutedRef.current ? 0 : volumeRef.current;
            currentVid.playbackRate = playbackRateRef.current;
            currentVid.play().catch(() => {});
          });

          hls.on(HlsLib.Events.ERROR, (_event, data) => {
            if (cancelled || seq !== hlsModeSeqRef.current || !data.fatal) return;
            if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR && hlsMediaRecoveriesRef.current < 2) {
              hlsMediaRecoveriesRef.current += 1;
              hls.startLoad();
              return;
            }
            if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR && hlsMediaRecoveriesRef.current < 2) {
              hlsMediaRecoveriesRef.current += 1;
              hls.recoverMediaError();
              return;
            }
            setIsBuffering(false);
            setIsPlaying(false);
            setPlaybackError(
              'Adaptive HLS stream encountered a fatal playback error. Click Retry to restart the transcode.'
            );
            api
              .reportPlaybackTelemetry({
                video_id: activeVideoRef.current.video_id,
                error_message: `HLS fatal error: ${data.type} / ${data.details}`,
                quality: hlsSession.quality || 'auto',
                platform: 'web',
              })
              .catch(() => {});
          });

          hls.loadSource(absPlaylistUrl);
          hls.attachMedia(currentVid);
          return;
        }

        if (currentVid.canPlayType('application/vnd.apple.mpegurl')) {
          currentVid.muted = isMutedRef.current;
          currentVid.volume = isMutedRef.current ? 0 : volumeRef.current;
          currentVid.playbackRate = playbackRateRef.current;
          currentVid.src = absPlaylistUrl;
          currentVid.play().catch(() => {});
          return;
        }

        setIsBuffering(false);
        setPlaybackError('Your browser does not support HLS playback for this video format.');
      } catch {
        if (!cancelled && seq === hlsModeSeqRef.current) {
          setIsBuffering(false);
          setPlaybackError('Failed to initialize the adaptive HLS player.');
        }
      }
    };

    attach();
    return () => {
      cancelled = true;
    };
  }, [playbackMode, hlsSession?.attachNonce, hlsSession?.playlist_url, hlsSession?.quality]);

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
    if (!isPlaying) return;
    const timer = window.setInterval(persistProgress, 10_000);
    return () => window.clearInterval(timer);
  }, [isPlaying, persistProgress]);

  useEffect(() => {
    const onPageHide = () => {
      persistProgress();
      teardownHls({ keepalive: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') persistProgress();
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      if (skipFeedbackTimerRef.current) window.clearTimeout(skipFeedbackTimerRef.current);
      persistProgress();
      teardownHls({ keepalive: true });
    };
  }, [persistProgress, teardownHls]);

  const syncCompanionAudio = useCallback(
    (driftThreshold = 0.35) => {
      if (playbackModeRef.current === 'hls') return;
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
    setActiveAudioTrack(trackIndex);
    activeAudioTrackRef.current = trackIndex;
    if (playbackModeRef.current === 'hls') {
      startHlsPlayback({
        quality: selectedQualityRef.current,
        startSeconds: getAbsoluteTime(),
        audioTrack: trackIndex,
      });
      return;
    }
    const vid = videoRef.current;
    const aud = audioRef.current;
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

  const handleQualityChange = (nextMode: PlaybackQualityMode) => {
    const curPos = getAbsoluteTime();
    setSelectedQuality(nextMode);
    selectedQualityRef.current = nextMode;
    setPlaybackError(null);

    const canDirect =
      nextMode === 'direct' ||
      (nextMode === 'auto' && Boolean(signedUrlsRef.current?.direct_play_compatible));
    if (canDirect) {
      if (playbackModeRef.current === 'hls') {
        teardownHls();
        pendingDirectSeekRef.current = curPos > 1 ? curPos : null;
        resumeAppliedRef.current = false;
        playbackModeRef.current = 'direct';
        setPlaybackMode('direct');
        setIsBuffering(true);
        const vid = videoRef.current;
        const aud = audioRef.current;
        const trackIdx = activeAudioTrackRef.current;
        if (trackIdx >= 0 && aud && vid) {
          aud.src =
            signedUrlsRef.current?.audio_urls?.[String(trackIdx)] ||
            api.getAudioUrl(activeVideoRef.current.video_id, trackIdx);
          aud.currentTime = curPos;
          aud.playbackRate = playbackRateRef.current;
          aud.muted = isMutedRef.current;
          aud.volume = isMutedRef.current ? 0 : volumeRef.current;
          vid.muted = true;
        } else if (vid) {
          vid.muted = isMutedRef.current;
          vid.volume = isMutedRef.current ? 0 : volumeRef.current;
        }
      }
      return;
    }

    if (signedUrlsRef.current?.hls_supported) {
      hlsFallbackAttemptedRef.current = true;
      startHlsPlayback({
        quality: nextMode,
        startSeconds: curPos,
        audioTrack: activeAudioTrackRef.current,
      });
    }
  };

  const applyVolume = (nextVol: number, nextMuted: boolean) => {
    setVolume(nextVol);
    setIsMuted(nextMuted);
    const vid = videoRef.current;
    const aud = audioRef.current;
    if (vid) {
      vid.muted = playbackModeRef.current === 'direct' && activeAudioTrack >= 0 ? true : nextMuted;
      vid.volume = nextMuted ? 0 : nextVol;
    }
    if (aud && playbackModeRef.current === 'direct' && activeAudioTrack >= 0) {
      aud.muted = nextMuted;
      aud.volume = nextMuted ? 0 : nextVol;
    }
  };

  const seekTo = useCallback(
    (sec: number) => {
      const vid = videoRef.current;
      if (!vid) return;

      if (playbackModeRef.current === 'hls') {
        const totalDur =
          durationRef.current ||
          hlsDurationRef.current ||
          Number(activeVideoRef.current.duration_seconds || 0);
        const targetAbs = Math.max(0, totalDur > 0 ? Math.min(totalDur, sec) : sec);
        progressStateRef.current.pos = targetAbs;
        setCurrentTime(targetAbs);

        const localTarget = targetAbs - hlsOffsetRef.current;
        let inBuffer = false;
        if (localTarget >= 0 && vid.buffered && vid.buffered.length > 0) {
          for (let i = 0; i < vid.buffered.length; i += 1) {
            if (localTarget >= vid.buffered.start(i) && localTarget <= vid.buffered.end(i)) {
              inBuffer = true;
              break;
            }
          }
        }
        if (inBuffer) {
          if (hlsSeekTimerRef.current) {
            window.clearTimeout(hlsSeekTimerRef.current);
            hlsSeekTimerRef.current = null;
          }
          vid.currentTime = localTarget;
          return;
        }

        if (hlsSeekTimerRef.current) {
          window.clearTimeout(hlsSeekTimerRef.current);
        }
        setIsBuffering(true);
        hlsSeekTimerRef.current = window.setTimeout(async () => {
          hlsSeekTimerRef.current = null;
          const activeSid = hlsSessionRef.current?.session_id;
          if (!activeSid) {
            startHlsPlayback({
              quality: selectedQualityRef.current,
              startSeconds: targetAbs,
              audioTrack: activeAudioTrackRef.current,
            });
            return;
          }
          const seq = hlsModeSeqRef.current;
          try {
            const seekRes = await api.seekHlsSession(activeSid, Math.floor(targetAbs));
            if (seq !== hlsModeSeqRef.current) return;
            const newOffset = Number(seekRes.stream_offset_sec ?? Math.floor(targetAbs));
            hlsOffsetRef.current = newOffset;
            if (seekRes.duration_seconds > 0) {
              hlsDurationRef.current = seekRes.duration_seconds;
              setDuration(seekRes.duration_seconds);
              progressStateRef.current.dur = seekRes.duration_seconds;
            }
            const prev = hlsSessionRef.current;
            const updated: HlsSessionResponse = {
              session_id: seekRes.session_id,
              playlist_url: seekRes.playlist_url,
              seek_url: prev?.seek_url,
              stop_url: prev?.stop_url,
              stream_offset_sec: newOffset,
              quality: prev?.quality || selectedQualityRef.current,
              audio_track: prev?.audio_track,
              direct_play_compatible: prev?.direct_play_compatible,
              hw_encoder: prev?.hw_encoder,
              duration_seconds: seekRes.duration_seconds || durationRef.current,
              available_qualities: prev?.available_qualities,
            };
            hlsSessionRef.current = updated;
            hlsAttachNonceRef.current += 1;
            setCurrentTime(newOffset);
            progressStateRef.current.pos = newOffset;
            setBufferedPct(0);
            setHlsSession({ ...updated, attachNonce: hlsAttachNonceRef.current });
          } catch (err: unknown) {
            if (seq !== hlsModeSeqRef.current) return;
            setIsBuffering(false);
            const msg = err instanceof Error ? err.message : 'Failed to seek adaptive stream.';
            onNotifyRef.current?.(msg, 'error');
          }
        }, 240);
        return;
      }

      const clamped = Math.max(0, Math.min(vid.duration || duration || sec, sec));
      vid.currentTime = clamped;
      progressStateRef.current.pos = clamped;
      setCurrentTime(clamped);
      if (audioRef.current && activeAudioTrack >= 0) {
        try {
          audioRef.current.currentTime = clamped;
        } catch {
          // ignore
        }
      }
    },
    [activeAudioTrack, duration, startHlsPlayback]
  );

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (containerRef.current?.requestFullscreen) {
      containerRef.current.requestFullscreen().catch(() => {});
      return;
    }
    const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (typeof vid?.webkitEnterFullscreen === 'function') {
      try {
        vid.webkitEnterFullscreen();
      } catch {
        // ignore iOS fullscreen fallback errors
      }
    }
  }, []);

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

    if (tapTimerRef.current) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
    }

    if (side !== 'center' && now - lastTapRef.current.time < 300 && lastTapRef.current.side === side) {
      lastTapRef.current = { time: 0, side: 'center' };
      const delta = side === 'left' ? -10 : 10;
      seekTo(getAbsoluteTime() + delta);
      setSkipFeedback(side);
      if (skipFeedbackTimerRef.current) window.clearTimeout(skipFeedbackTimerRef.current);
      skipFeedbackTimerRef.current = window.setTimeout(() => setSkipFeedback(null), 650);
      return;
    }

    lastTapRef.current = { time: now, side };
    if (side === 'center') {
      vid.paused ? vid.play().catch(() => {}) : vid.pause();
    } else {
      tapTimerRef.current = window.setTimeout(() => {
        tapTimerRef.current = null;
        const targetVid = videoRef.current;
        if (!targetVid) return;
        targetVid.paused ? targetVid.play().catch(() => {}) : targetVid.pause();
      }, 240);
    }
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
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = (activeEl?.tagName || '').toUpperCase();
      if (activeEl?.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const vid = videoRef.current;
      if (!vid) return;
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') {
        e.preventDefault();
        vid.paused ? vid.play().catch(() => {}) : vid.pause();
      } else if (k === 'j') {
        e.preventDefault();
        seekTo(getAbsoluteTime() - 10);
      } else if (k === 'l') {
        e.preventDefault();
        seekTo(getAbsoluteTime() + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekTo(getAbsoluteTime() - 5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo(getAbsoluteTime() + 5);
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
  }, [seekTo, getAbsoluteTime, toggleFullscreen, volume, isMuted, settingsOpen, onClose]);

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
  const streamUrl = signedReady ? (signedUrls?.stream_url || api.getStreamUrl(activeVideo.video_id)) : undefined;
  const directVideoSrc = playbackMode === 'direct' ? streamUrl : undefined;
  const startOffset = resumeSeconds > 0 ? resumeSeconds : Number(activeVideo.last_position_seconds || 0);
  const hasNonDefaultTrack =
    playbackRate !== 1 || activeAudioTrack >= 0 || activeSubVal !== 'off' || selectedQuality !== 'auto' || playbackMode === 'hls';
  const activeQualityTag = playbackMode === 'hls' ? hlsSession?.quality || selectedQuality : 'direct';
  const qualityOptionsList =
    hlsQualityOptions.length > 0 ? hlsQualityOptions : DEFAULT_HLS_QUALITY_OPTIONS;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${formatDisplayTitle(activeVideo.title)}`}
      onMouseMove={wakeHud}
      onTouchStart={wakeHud}
      className="dc-theater-player dc-backdrop fixed inset-0 z-[70] bg-black flex items-center justify-center overflow-hidden select-none"
    >
      {/* Full-Bleed Theater Video Canvas */}
      <video
        ref={videoRef}
        src={directVideoSrc}
        className="w-full h-full object-contain"
        playsInline
        autoPlay
        preload="auto"
        onClick={handleViewportTap}
        onError={() => {
          if (
            playbackModeRef.current === 'direct' &&
            signedReadyRef.current &&
            signedUrlsRef.current?.hls_supported &&
            !hlsFallbackAttemptedRef.current
          ) {
            hlsFallbackAttemptedRef.current = true;
            const curPos = getAbsoluteTime();
            onNotifyRef.current?.('Direct play failed — switching to adaptive HLS transcode.', 'info');
            startHlsPlayback({
              quality: 'auto',
              startSeconds: curPos > 1 ? curPos : (pendingDirectSeekRef.current ?? startOffset),
              audioTrack: activeAudioTrackRef.current,
            });
            return;
          }
          setIsBuffering(false);
          setIsPlaying(false);
          setPlaybackError('This video file could not be loaded. It may be missing from storage or still downloading.');
          api
            .reportPlaybackTelemetry({
              video_id: activeVideo.video_id,
              error_message: playbackModeRef.current === 'hls' ? 'HLS playback error' : 'Direct playback error',
              quality: activeQualityTag,
              platform: 'web',
            })
            .catch(() => {});
        }}
        onLoadedMetadata={() => {
          const vid = videoRef.current;
          if (!vid) return;
          const isHls = playbackModeRef.current === 'hls';
          if (
            !isHls &&
            vid.videoWidth === 0 &&
            signedUrlsRef.current?.hls_supported &&
            !hlsFallbackAttemptedRef.current
          ) {
            hlsFallbackAttemptedRef.current = true;
            onNotifyRef.current?.('Unsupported video codec — switching to adaptive HLS transcode.', 'info');
            startHlsPlayback({
              quality: 'auto',
              startSeconds: pendingDirectSeekRef.current ?? startOffset,
              audioTrack: activeAudioTrackRef.current,
            });
            return;
          }
          vid.playbackRate = playbackRateRef.current;
          if (!isHls && vid.duration && Number.isFinite(vid.duration)) {
            setDuration(vid.duration);
            progressStateRef.current.dur = vid.duration;
          }
          if (!isHls) {
            const seekTarget = pendingDirectSeekRef.current ?? startOffset;
            if (
              !resumeAppliedRef.current &&
              seekTarget > 5 &&
              vid.duration &&
              Number.isFinite(vid.duration) &&
              seekTarget < vid.duration - 5
            ) {
              resumeAppliedRef.current = true;
              pendingDirectSeekRef.current = null;
              vid.currentTime = seekTarget;
              progressStateRef.current.pos = seekTarget;
              setCurrentTime(seekTarget);
            } else {
              pendingDirectSeekRef.current = null;
            }
          }
        }}
        onPlay={() => {
          if (videoRef.current) videoRef.current.playbackRate = playbackRateRef.current;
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
                quality: activeQualityTag,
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
                quality: activeQualityTag,
                platform: 'web',
              })
              .catch(() => {});
          }
        }}
        onCanPlay={() => setIsBuffering(false)}
        onTimeUpdate={() => {
          const vid = videoRef.current;
          if (!vid) return;
          if (hlsSeekTimerRef.current) return;
          const isHls = playbackModeRef.current === 'hls';
          const t = isHls ? hlsOffsetRef.current + (vid.currentTime || 0) : vid.currentTime || 0;
          progressStateRef.current.pos = t;
          setCurrentTime(t);
          if (!isHls && vid.duration && Number.isFinite(vid.duration)) {
            setDuration(vid.duration);
            progressStateRef.current.dur = vid.duration;
          } else if (isHls) {
            const knownDur = hlsDurationRef.current || Number(activeVideoRef.current.duration_seconds || 0);
            if (knownDur > 0) {
              setDuration(knownDur);
              progressStateRef.current.dur = knownDur;
            } else if (vid.duration && Number.isFinite(vid.duration)) {
              const est = hlsOffsetRef.current + vid.duration;
              setDuration(est);
              progressStateRef.current.dur = est;
            }
          }
          const totalDur = isHls
            ? hlsDurationRef.current || Number(activeVideoRef.current.duration_seconds || 0) || durationRef.current
            : vid.duration;
          if (vid.buffered && vid.buffered.length > 0 && totalDur > 0 && Number.isFinite(totalDur)) {
            const end = (isHls ? hlsOffsetRef.current : 0) + vid.buffered.end(vid.buffered.length - 1);
            setBufferedPct(Math.min(100, (end / totalDur) * 100));
          }
          syncCompanionAudio(0.45);
        }}
      >
        {activeTrackUrl && <track key={activeTrackUrl} kind="subtitles" src={activeTrackUrl} default />}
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
                {playbackMode === 'hls'
                  ? `HLS · ${(hlsSession?.quality || selectedQuality).toUpperCase()}`
                  : activeVideo.status === 'REMOTE_ONLY'
                    ? 'Cloud Streaming'
                    : 'Direct Play'}{' '}
                • {formatBytes(activeVideo.file_size_bytes)}
                {activeVideo.resolution_tag ? ` • ${activeVideo.resolution_tag}` : ''}
              </span>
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

      {/* Playback Error State */}
      {playbackError ? (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 backdrop-blur-md p-6">
          <div className="max-w-sm w-full rounded-2xl bg-[#111114] border border-rose-500/35 p-5 text-center space-y-3 shadow-2xl">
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
                onClick={() => {
                  setPlaybackError(null);
                  setIsBuffering(true);
                  setRetryNonce((n) => n + 1);
                }}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={onClose}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
              >
                Close Player
              </button>
            </div>
          </div>
        </div>
      ) : (
        isBuffering && (
          <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center gap-2 px-4 py-2 rounded-full bg-black/80 border border-white/20 text-xs font-mono text-white shadow-xl backdrop-blur-md">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Buffering...</span>
          </div>
        )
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
              onMouseUp={(e) => e.currentTarget.blur()}
              onTouchEnd={(e) => e.currentTarget.blur()}
              className="hidden sm:block w-16 sm:w-20 accent-white cursor-pointer"
            />
            <span className="text-[11px] font-mono text-neutral-300 ml-0.5 whitespace-nowrap truncate">
              {formatDuration(currentTime) || '0:00'} / {formatDuration(duration) || '0:00'}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0 relative" ref={settingsRef}>
            {/* Glass Popover for Quality, Speed, Audio Track, Subtitle Track */}
            {settingsOpen && (
              <div className="dc-glass-popover dc-modal-panel absolute bottom-full right-0 mb-3 w-64 sm:w-72 rounded-2xl p-3.5 shadow-2xl space-y-3 z-30">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                      Quality
                    </span>
                    <span className="text-[10px] font-mono text-neutral-400">
                      {playbackMode === 'hls'
                        ? `HLS (${hlsSession?.quality || selectedQuality})`
                        : activeVideo.status === 'REMOTE_ONLY'
                          ? 'Cloud'
                          : 'Direct'}
                    </span>
                  </div>
                  <select
                    aria-label="Stream quality"
                    value={selectedQuality}
                    onChange={(e) => handleQualityChange(e.target.value as PlaybackQualityMode)}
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
              title="Quality, Speed, Audio & Subtitles"
              onClick={() => setSettingsOpen((o) => !o)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full transition text-[11px] font-mono ${
                settingsOpen || hasNonDefaultTrack
                  ? 'bg-white/25 text-white border border-white/30'
                  : 'hover:bg-white/15 text-neutral-200'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              {playbackMode === 'hls' && (
                <span>{(hlsSession?.quality || selectedQuality).toUpperCase()}</span>
              )}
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
