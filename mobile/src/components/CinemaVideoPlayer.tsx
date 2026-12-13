import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Modal,
  PanResponder,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { VideoContentFit, VideoSource, VideoView, useVideoPlayer } from 'expo-video';
import * as Brightness from 'expo-brightness';
import * as Haptics from 'expo-haptics';
import * as ScreenOrientation from 'expo-screen-orientation';
import {
  ArrowLeft,
  Captions,
  Check,
  CircleHelp,
  Cloud,
  Download,
  EllipsisVertical,
  Languages,
  Lock,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCw,
  Sun,
  Unlock,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react-native';
import { AudioTrack, PlayerLaunchRequest, SubtitleTrack } from '../types';
import { api } from '../services/api';
import { getAuthToken } from '../services/authStorage';
import { getServerUrl } from '../services/serverConfig';
import { transferStream } from '../services/transferStream';
import { parseSpriteVtt, SpriteCue } from '../utils/spriteParser';
import {
  formatBytes,
  formatCleanTitle,
  formatDriveFetchTelemetry,
  formatDuration,
  formatEta,
  formatSpeed,
} from '../utils/format';
import {
  computeHorizontalSeek,
  computeVerticalLevel,
  resolveInitialBrightness,
} from '../utils/playerGestures';
import { findActiveCueText, parseWebVttCues, VttCaptionCue } from '../utils/vtt';
import { PlayerSeekBar } from './PlayerSeekBar';

interface CinemaVideoPlayerProps {
  request: PlayerLaunchRequest | null;
  onClose: () => void;
  onStartDownload?: (url: string, title: string, headers?: Record<string, string>) => void;
}

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0];
const ASPECT_OPTIONS: Array<{ key: VideoContentFit; label: string }> = [
  { key: 'contain', label: 'Fit' },
  { key: 'cover', label: 'Fill' },
  { key: 'fill', label: 'Stretch' },
];

type ServerFetchState = {
  active: boolean;
  phase: 'starting' | 'downloading' | 'error';
  percentage: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number;
  stage: string;
  error: string | null;
};

const EMPTY_SERVER_FETCH: ServerFetchState = {
  active: false,
  phase: 'starting',
  percentage: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  speedBps: 0,
  etaSeconds: 0,
  stage: '',
  error: null,
};

function buildHlsPlaylistUrl(playlistPath: string, tag?: string): string {
  const base = getServerUrl().replace(/\/+$/, '');
  const cleanPath = playlistPath.startsWith('/') ? playlistPath : `/${playlistPath}`;
  const sep = cleanPath.includes('?') ? '&' : '?';
  return `${base}${cleanPath}${tag ? `${sep}t=${tag}` : ''}`;
}

export const CinemaVideoPlayer: React.FC<CinemaVideoPlayerProps> = ({ request, onClose, onStartDownload }) => {
  const videoViewRef = useRef<VideoView>(null);
  const [resolvedUri, setResolvedUri] = useState<string>('');
  const [hlsSessionId, setHlsSessionId] = useState<string | null>(null);
  const hlsSessionIdRef = useRef<string | null>(null);
  const [streamOffsetSec, setStreamOffsetSec] = useState(0);
  const [knownDurationSec, setKnownDurationSec] = useState(0);
  const pendingSeekRef = useRef<number | null>(null);

  const [isBuffering, setIsBuffering] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [fetchStats, setFetchStats] = useState<{
    speedBps: number;
    cachedBytes: number;
    activeWorkers: number;
    fetching: boolean;
  }>({ speedBps: 0, cachedBytes: 0, activeWorkers: 0, fetching: false });
  const [clientSpeedBps, setClientSpeedBps] = useState(0);
  const lastBufSampleRef = useRef<{ t: number; pos: number }>({ t: 0, pos: 0 });
  const statusEndpointMissingRef = useRef(false);
  const [serverFetch, setServerFetch] = useState<ServerFetchState>(EMPTY_SERVER_FETCH);
  const [fetchAttempt, setFetchAttempt] = useState(0);
  const [directFallback, setDirectFallback] = useState(false);
  const [serverSyncedTracks, setServerSyncedTracks] = useState<{
    audio?: AudioTrack[];
    subs?: SubtitleTrack[];
  } | null>(null);
  const [spriteCues, setSpriteCues] = useState<SpriteCue[]>([]);
  const [hudVisible, setHudVisible] = useState(true);
  const [locked, setLocked] = useState(false);
  const [aspectIdx, setAspectIdx] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [isLandscape, setIsLandscape] = useState(true);
  const [dimOverlayOpacity, setDimOverlayOpacity] = useState(0);

  const brightnessRef = useRef(0.6);
  const volumeRef = useRef(1.0);
  const brightnessFallbackActiveRef = useRef(false);
  const lastBrightnessWriteRef = useRef(0);
  const lastVolumeWriteRef = useRef(0);
  const isScrubbingRef = useRef(false);
  const hudOpacity = useRef(new Animated.Value(1)).current;

  // Audio track, subtitle, next-episode & telemetry state
  const [switchingAudio, setSwitchingAudio] = useState(false);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(-1);
  const [selectedSubtitleTrack, setSelectedSubtitleTrack] = useState<number | null>(null);
  const [subtitleCues, setSubtitleCues] = useState<VttCaptionCue[]>([]);
  const [loadingSubtitle, setLoadingSubtitle] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [nextCountdown, setNextCountdown] = useState(5);

  const playStartRef = useRef<number>(Date.now());
  const startupReportedRef = useRef(false);

  // Gesture overlay indicators
  const [hudBanner, setHudBanner] = useState<{
    kind: 'brightness' | 'volume' | 'seek' | 'speed' | 'skip' | 'audio';
    text: string;
    progress?: number;
  } | null>(null);
  const [boost2x, setBoost2x] = useState(false);

  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const gestureRef = useRef<{
    mode: 'none' | 'brightness' | 'volume' | 'seek';
    startX: number;
    startVal: number;
    seekTarget: number;
  }>({ mode: 'none', startX: 0, startVal: 0, seekTarget: 0 });

  const displayTime = hlsSessionId ? streamOffsetSec + currentTime : currentTime;
  const displayDuration = Math.max(duration, knownDurationSec);
  const displayTimeRef = useRef(0);
  const displayDurationRef = useRef(0);
  displayTimeRef.current = displayTime;
  displayDurationRef.current = displayDuration;

  const flashBanner = useCallback(
    (
      kind: 'brightness' | 'volume' | 'seek' | 'speed' | 'skip' | 'audio',
      text: string,
      progress?: number
    ) => {
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      setHudBanner({ kind, text, progress });
    },
    []
  );

  const clearBannerSoon = useCallback((delayMs = 850) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setHudBanner(null), delayMs);
  }, []);

  // Play Original URI directly
  useEffect(() => {
    if (!request) {
      setResolvedUri('');
      setHlsSessionId(null);
      hlsSessionIdRef.current = null;
      setStreamOffsetSec(0);
      setKnownDurationSec(0);
      pendingSeekRef.current = null;
      setHelpOpen(false);
    setMoreMenuOpen(false);
      return;
    }

    const resumeAt = request.resumeSeconds && request.resumeSeconds > 5 ? Math.floor(request.resumeSeconds) : 0;
    const shouldDownloadFirst = Boolean(request.isCloudStream && request.videoId);
    setDirectFallback(false);
    setFetchAttempt(0);
    setServerSyncedTracks(null);
    setSpriteCues([]);
    setCurrentTime(0);
    setBufferedTime(0);
    setDuration(0);
    setStreamOffsetSec(0);
    setKnownDurationSec(0);
    setFetchStats({ speedBps: 0, cachedBytes: 0, activeWorkers: 0, fetching: Boolean(request.isCloudStream) });
    setClientSpeedBps(0);
    lastBufSampleRef.current = { t: Date.now(), pos: 0 };
    statusEndpointMissingRef.current = false;
    if (shouldDownloadFirst) {
      setIsBuffering(false);
      setResolvedUri('');
      setServerFetch({
        active: true,
        phase: 'starting',
        percentage: 0,
        downloadedBytes: 0,
        totalBytes: Number(request.fileSizeBytes || 0),
        speedBps: 0,
        etaSeconds: 0,
        stage: 'Fetching full file from Google Drive to server...',
        error: null,
      });
    } else {
      setIsBuffering(true);
      setServerFetch(EMPTY_SERVER_FETCH);
      setResolvedUri(request.uri);
    }
    setHlsSessionId(null);
    hlsSessionIdRef.current = null;
    pendingSeekRef.current = resumeAt > 0 ? resumeAt : null;
    setAudioMenuOpen(false);
    setSelectedAudioTrack(-1);
    setSelectedSubtitleTrack(null);
    setSubtitleCues([]);
    setLoadingSubtitle(false);
    setHelpOpen(false);
    setMoreMenuOpen(false);
    setNextDismissed(false);
    setNextCountdown(5);
    playStartRef.current = Date.now();
    startupReportedRef.current = false;
  }, [request]);

  // Lock landscape on open; initialize brightness & clean up on close
  useEffect(() => {
    if (!request) return;
    let activeInit = true;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    setIsLandscape(true);
    setDimOverlayOpacity(0);
    brightnessFallbackActiveRef.current = false;

    (async () => {
      try {
        const appB = await Brightness.getBrightnessAsync().catch(() => -1);
        const sysB = appB < 0 ? await Brightness.getSystemBrightnessAsync().catch(() => -1) : -1;
        if (!activeInit) return;
        brightnessRef.current = resolveInitialBrightness(appB, sysB, 0.6);
      } catch {
        // keep default 0.6
      }
    })();

    return () => {
      activeInit = false;
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      Brightness.restoreSystemBrightnessAsync().catch(() => {});
      const activeSid = hlsSessionIdRef.current;
      if (activeSid) {
        hlsSessionIdRef.current = null;
        api.stopHlsSession(activeSid).catch(() => {});
      }
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };
  }, [request]);

  const spriteHeaders = useMemo(() => {
    const token = getAuthToken();
    const serverBase = getServerUrl().replace(/\/+$/, '');
    const merged: Record<string, string> = { ...(request?.headers || {}) };
    if (token && serverBase) {
      merged.Authorization = `Bearer ${token}`;
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
  }, [request?.videoId, request?.headers]);

  const videoSource: VideoSource = useMemo(() => {
    if (!resolvedUri) return null;
    const token = getAuthToken();
    const serverBase = getServerUrl().replace(/\/+$/, '');
    const mergedHeaders: Record<string, string> = { ...(request?.headers || {}) };
    if (token && serverBase && resolvedUri.startsWith(serverBase)) {
      mergedHeaders.Authorization = `Bearer ${token}`;
    }
    if (Object.keys(mergedHeaders).length > 0) {
      return {
        uri: resolvedUri,
        headers: mergedHeaders,
      };
    }
    return resolvedUri;
  }, [resolvedUri, request?.headers]);

  const player = useVideoPlayer(videoSource, (p) => {
    p.loop = false;
    p.timeUpdateEventInterval = 0.25;
    try {
      p.bufferOptions = {
        preferredForwardBufferDuration: 60,
        minBufferForPlayback: 1.5,
        maxBufferBytes: 64 * 1024 * 1024,
        prioritizeTimeOverSizeThreshold: false,
      };
    } catch {
      // ignore if platform does not support bufferOptions
    }
    p.volume = volumeRef.current;
    p.muted = volumeRef.current <= 0.005;
    p.playbackRate = SPEED_OPTIONS[speedIdx];
    p.play();
  });

  const requestRef = useRef(request);
  requestRef.current = request;
  const playerRef = useRef(player);
  playerRef.current = player;

  const applyBrightness = useCallback((nextB: number, flush = false) => {
    brightnessRef.current = nextB;
    const now = Date.now();
    if (!flush && now - lastBrightnessWriteRef.current < 28) return;
    lastBrightnessWriteRef.current = now;
    if (!brightnessFallbackActiveRef.current) {
      Brightness.setBrightnessAsync(nextB).catch(() => {
        brightnessFallbackActiveRef.current = true;
        setDimOverlayOpacity(Math.max(0, (1 - nextB) * 0.72));
      });
    } else {
      setDimOverlayOpacity(Math.max(0, (1 - nextB) * 0.72));
    }
  }, []);

  const applyVolume = useCallback((nextV: number, flush = false) => {
    volumeRef.current = nextV;
    const now = Date.now();
    if (!flush && now - lastVolumeWriteRef.current < 28) return;
    lastVolumeWriteRef.current = now;
    try {
      const p = playerRef.current;
      if (p) {
        p.volume = nextV;
        p.muted = nextV <= 0.005;
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!player) return;
    const s1 = player.addListener('playingChange', (ev) => {
      setIsPlaying(ev.isPlaying);
      if (ev.isPlaying) {
        setIsBuffering(false);
        const curReq = requestRef.current;
        if (curReq?.videoId && !startupReportedRef.current) {
          startupReportedRef.current = true;
          api
            .reportPlaybackTelemetry({
              video_id: curReq.videoId,
              startup_ms: Math.max(0, Date.now() - playStartRef.current),
              rebuffer_count: 0,
              quality: 'source',
              platform: 'android',
            })
            .catch(() => {});
        }
      }
    });
    const s2 = player.addListener('statusChange', (ev) => {
      const curReq = requestRef.current;
      if (ev.status === 'loading') {
        setIsBuffering(true);
        if (curReq?.videoId && startupReportedRef.current) {
          api
            .reportPlaybackTelemetry({
              video_id: curReq.videoId,
              rebuffer_count: 1,
              quality: 'source',
              platform: 'android',
            })
            .catch(() => {});
        }
      } else if (ev.status === 'error' && curReq?.videoId) {
        api
          .reportPlaybackTelemetry({
            video_id: curReq.videoId,
            error_message: 'Android player error',
            quality: 'source',
            platform: 'android',
          })
          .catch(() => {});
      } else if (ev.status === 'readyToPlay') {
        setIsBuffering(false);
        if (player.duration > 0) setDuration(player.duration);
        try {
          player.volume = volumeRef.current;
          player.muted = volumeRef.current <= 0.005;
        } catch {}
        if (pendingSeekRef.current !== null && !hlsSessionIdRef.current) {
          const target = pendingSeekRef.current;
          pendingSeekRef.current = null;
          try {
            player.currentTime = target;
          } catch {}
        }
      }
    });
    const s3 = player.addListener('timeUpdate', (ev) => {
      if (isScrubbingRef.current) return;
      setCurrentTime(ev.currentTime || 0);
      if (player.duration > 0) setDuration(player.duration);
      const bufPos = Math.max(0, Number(ev.bufferedPosition || 0));
      setBufferedTime(bufPos);
      const curReq = requestRef.current;
      const totalDur = player.duration > 0 ? player.duration : displayDurationRef.current;
      const fileBytes = Number(curReq?.fileSizeBytes || 0);
      const now = Date.now();
      if (bufPos > lastBufSampleRef.current.pos + 0.12 && totalDur > 0 && fileBytes > 0) {
        const dt = (now - lastBufSampleRef.current.t) / 1000;
        if (dt >= 0.25) {
          const deltaSec = bufPos - lastBufSampleRef.current.pos;
          const estBps = Math.min(250 * 1024 * 1024, Math.round((deltaSec * (fileBytes / totalDur)) / dt));
          if (estBps > 0) {
            setClientSpeedBps((prev) => (prev > 0 ? Math.round(prev * 0.65 + estBps * 0.35) : estBps));
          }
          lastBufSampleRef.current = { t: now, pos: bufPos };
        }
      } else if (bufPos < lastBufSampleRef.current.pos) {
        lastBufSampleRef.current = { t: now, pos: bufPos };
      } else if (now - lastBufSampleRef.current.t > 2800) {
        setClientSpeedBps((prev) => (prev > 0 ? 0 : prev));
      }
    });
    return () => {
      s1.remove();
      s2.remove();
      s3.remove();
    };
  }, [player]);

  // Download entire Drive file to server SSD before starting local server stream playback (driven by SSE)
  useEffect(() => {
    if (!request?.isCloudStream || !request?.videoId || directFallback) return;
    let alive = true;
    const vid = request.videoId;
    const baseStreamUrl = request.uri;
    const readyStreamUrl = `${baseStreamUrl}${baseStreamUrl.includes('?') ? '&' : '?'}local=${Date.now()}`;
    let safetyTimer: ReturnType<typeof setInterval> | null = null;
    let unsubSse: (() => void) | null = null;
    let activated = false;

    try {
      playerRef.current?.pause();
    } catch {}

    const cleanupTransport = () => {
      if (safetyTimer) {
        clearInterval(safetyTimer);
        safetyTimer = null;
      }
      if (unsubSse) {
        unsubSse();
        unsubSse = null;
      }
    };

    const activateLocalStream = async () => {
      if (activated || !alive) return;
      activated = true;
      cleanupTransport();
      try {
        const metaItem = await api.getMediaItem(vid);
        if (!alive) return;
        if (metaItem?.audio_tracks?.length || metaItem?.subtitle_tracks?.length) {
          setServerSyncedTracks({
            audio: metaItem.audio_tracks,
            subs: metaItem.subtitle_tracks,
          });
        }
      } catch {
        // non-fatal
      }
      if (!alive) return;
      setServerFetch(EMPTY_SERVER_FETCH);
      setIsBuffering(true);
      setResolvedUri(readyStreamUrl);
    };

    const applyMatch = async (match: {
      status?: string;
      error?: string | null;
      speed_bytes_sec?: number;
      speed_mbs?: number;
      percentage?: number;
      downloaded_bytes?: number;
      total_bytes?: number;
      eta_seconds?: number;
      stage?: string;
    }) => {
      if (!alive || activated) return;
      const st = (match.status || '').toUpperCase();
      if (st === 'LOCAL_READY' || st === 'READY' || st === 'PROCESSING') {
        await activateLocalStream();
        return;
      }
      if (st === 'FAILED' || st === 'CANCELLED') {
        cleanupTransport();
        setServerFetch((prev) => ({
          ...prev,
          active: true,
          phase: 'error',
          error: match.error || 'Server failed to download video from Google Drive.',
        }));
        return;
      }
      const speedBps =
        Number(match.speed_bytes_sec || 0) ||
        Math.round(Number(match.speed_mbs || 0) * 1024 * 1024);
      setServerFetch((prev) => ({
        ...prev,
        active: true,
        phase: 'downloading',
        percentage: Math.max(0, Math.min(100, Number(match.percentage || 0))),
        downloadedBytes: Number(match.downloaded_bytes || prev.downloadedBytes || 0),
        totalBytes: Number(match.total_bytes || prev.totalBytes || request.fileSizeBytes || 0),
        speedBps,
        etaSeconds: Number(match.eta_seconds || 0),
        stage: match.stage || 'Downloading full file to server...',
        error: null,
      }));
    };

    const checkMediaSafety = async () => {
      if (!alive || activated) return;
      try {
        const item = await api.getMediaItem(vid).catch(() => null);
        if (!alive || activated || !item) return;
        const st = (item.status || '').toUpperCase();
        if (st === 'LOCAL_READY' || st === 'READY' || st === 'PROCESSING') {
          await activateLocalStream();
        } else if (st === 'FAILED') {
          cleanupTransport();
          setServerFetch((prev) => ({
            ...prev,
            active: true,
            phase: 'error',
            error: 'Server failed to download video from Google Drive.',
          }));
        }
      } catch {
        // transient poll error
      }
    };

    (async () => {
      try {
        setServerFetch({
          active: true,
          phase: 'starting',
          percentage: 0,
          downloadedBytes: 0,
          totalBytes: Number(request.fileSizeBytes || 0),
          speedBps: 0,
          etaSeconds: 0,
          stage: 'Starting full-speed server fetch from Google Drive...',
          error: null,
        });
        const res = await api.downloadCloudToServer(vid);
        if (!alive) return;
        if (res.status === 'already_ready') {
          await activateLocalStream();
          return;
        }
        unsubSse = transferStream.subscribe(({ transfers }) => {
          const match = transfers.find((t) => t.video_id === vid);
          if (match) {
            applyMatch(match);
          }
        });
        transferStream.refresh().catch(() => {});
        await checkMediaSafety();
        if (alive && !activated && !safetyTimer) {
          safetyTimer = setInterval(checkMediaSafety, 2500);
        }
      } catch (err) {
        if (!alive) return;
        cleanupTransport();
        setServerFetch((prev) => ({
          ...prev,
          active: true,
          phase: 'error',
          error:
            err instanceof Error
              ? err.message
              : 'Could not start Google Drive download on server.',
        }));
      }
    })();

    return () => {
      alive = false;
      cleanupTransport();
    };
  }, [request, fetchAttempt, directFallback]);

  // Fetch seekbar thumbnail sprites once playable (including background Drive sprite generation)
  useEffect(() => {
    const vid = request?.videoId;
    if (!vid || request?.isLocalFile || serverFetch.active) return;
    let alive = true;
    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const loadSprites = async () => {
      if (!alive) return;
      attempts += 1;
      try {
        const { text, statusHeader } = await api.fetchThumbnailsVtt(vid);
        if (!alive) return;
        const cues = parseSpriteVtt(text, getServerUrl());
        if (cues.length > 0) {
          setSpriteCues(cues);
          return;
        }
        if ((statusHeader === 'generating' || attempts < 8) && attempts < 8) {
          retryTimer = setTimeout(loadSprites, 4000);
        }
      } catch {
        if (alive && attempts < 4) {
          retryTimer = setTimeout(loadSprites, 4000);
        }
      }
    };

    loadSprites();
    return () => {
      alive = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [request?.videoId, request?.isLocalFile, serverFetch.active]);

  // Poll backend Drive stream telemetry ONLY when playing via direct Drive fallback
  useEffect(() => {
    if (
      !request?.isCloudStream ||
      !directFallback ||
      serverFetch.active ||
      !request?.videoId ||
      statusEndpointMissingRef.current
    ) {
      return;
    }
    let alive = true;
    const vid = request.videoId;
    const pollMs = isBuffering ? 1000 : 3000;
    const tick = async () => {
      if (!alive || statusEndpointMissingRef.current) return;
      try {
        const st = await api.getStreamStatus(vid);
        if (!alive) return;
        setFetchStats({
          speedBps: Number(st.speed_bytes_sec || 0),
          cachedBytes: Number(st.cached_bytes || 0),
          activeWorkers: Number(st.active_workers || 0),
          fetching: Boolean(st.fetching),
        });
      } catch (err) {
        if (err instanceof Error && err.message.includes('HTTP 404')) {
          statusEndpointMissingRef.current = true;
        }
      }
    };
    tick();
    const iv = setInterval(tick, pollMs);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [request?.isCloudStream, directFallback, serverFetch.active, request?.videoId, isBuffering]);

  // Periodically persist watch progress to Cloud Cinema backend (10s interval + unmount)
  useEffect(() => {
    if (!request?.videoId) return;
    const vidId = request.videoId;
    const saveCur = () => {
      const t = displayTimeRef.current;
      const d = displayDurationRef.current;
      if (t > 3) {
        api
          .saveProgress(vidId, {
            positionSeconds: t,
            durationSeconds: d || undefined,
          })
          .catch(() => {});
      }
    };
    const iv = setInterval(saveCur, 10000);
    return () => {
      clearInterval(iv);
      saveCur();
    };
  }, [request?.videoId]);

  const wakeHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    if (!audioMenuOpen && !helpOpen && !moreMenuOpen && !isScrubbingRef.current) {
      hudTimerRef.current = setTimeout(() => setHudVisible(false), 3800);
    }
  }, [audioMenuOpen, helpOpen, moreMenuOpen]);

  useEffect(() => {
    Animated.timing(hudOpacity, {
      toValue: !locked && hudVisible ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [hudVisible, locked, hudOpacity]);

  const showNextEpisodeCard = Boolean(
    request?.nextEpisode &&
      !nextDismissed &&
      displayDuration > 60 &&
      displayDuration - displayTime <= 30 &&
      displayDuration - displayTime > 0
  );

  useEffect(() => {
    if (!showNextEpisodeCard || !request?.nextEpisode || !request?.onPlayNext) return;
    setNextCountdown(5);
    const timer = setInterval(() => {
      setNextCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [showNextEpisodeCard, request?.nextEpisode, request?.onPlayNext]);

  useEffect(() => {
    if (showNextEpisodeCard && nextCountdown === 0 && request?.nextEpisode && request?.onPlayNext) {
      request.onPlayNext(request.nextEpisode);
    }
  }, [showNextEpisodeCard, nextCountdown, request]);

  const handleSelectAudioTrack = useCallback(
    async (trackIdx: number) => {
      setAudioMenuOpen(false);
      wakeHud();
      const resumeAt = Math.max(0, Math.floor(displayTime));
      if (trackIdx < 0) {
        const prevSid = hlsSessionIdRef.current;
        hlsSessionIdRef.current = null;
        setHlsSessionId(null);
        setStreamOffsetSec(0);
        setCurrentTime(resumeAt);
        pendingSeekRef.current = resumeAt > 2 ? resumeAt : null;
        setSelectedAudioTrack(-1);
        if (request?.uri) setResolvedUri(request.uri);
        flashBanner('audio', 'Audio: Default');
        clearBannerSoon(1100);
        if (prevSid) api.stopHlsSession(prevSid).catch(() => {});
        return;
      }
      if (!request?.videoId || request.isLocalFile) {
        flashBanner('audio', 'Audio switch requires cloud streaming');
        clearBannerSoon(1200);
        return;
      }
      setSwitchingAudio(true);
      setIsBuffering(true);
      flashBanner('audio', 'Switching audio track...');
      try {
        const hls = await api.startLocalHls(request.videoId, {
          startSeconds: resumeAt,
          quality: 'source',
          audioTrack: trackIdx,
        });
        const prevSid = hlsSessionIdRef.current;
        hlsSessionIdRef.current = hls.session_id;
        setHlsSessionId(hls.session_id);
        setStreamOffsetSec(resumeAt);
        setCurrentTime(0);
        pendingSeekRef.current = null;
        if (hls.duration_seconds > 0) setKnownDurationSec(hls.duration_seconds);
        setSelectedAudioTrack(trackIdx);
        setResolvedUri(buildHlsPlaylistUrl(hls.playlist_url, `aud-${trackIdx}-${Date.now()}`));
        flashBanner('audio', 'Audio track updated');
        if (prevSid && prevSid !== hls.session_id) {
          api.stopHlsSession(prevSid).catch(() => {});
        }
      } catch {
        flashBanner('audio', 'Audio track unavailable for this stream');
        setIsBuffering(false);
      } finally {
        setSwitchingAudio(false);
        clearBannerSoon(1200);
      }
    },
    [request, wakeHud, displayTime, flashBanner, clearBannerSoon]
  );

  const handleSelectSubtitleTrack = useCallback(
    async (trackIdx: number | null) => {
      setAudioMenuOpen(false);
      wakeHud();
      if (trackIdx === null) {
        setSelectedSubtitleTrack(null);
        setSubtitleCues([]);
        flashBanner('audio', 'Subtitles: Off');
        clearBannerSoon(1000);
        return;
      }
      if (!request?.videoId || request.isLocalFile) {
        flashBanner('audio', 'Subtitles require cloud streaming');
        clearBannerSoon(1200);
        return;
      }
      setLoadingSubtitle(true);
      try {
        const vtt = await api.fetchSubtitleText(request.videoId, trackIdx);
        const cues = parseWebVttCues(vtt);
        setSubtitleCues(cues);
        setSelectedSubtitleTrack(trackIdx);
        flashBanner('audio', cues.length > 0 ? 'Subtitles enabled' : 'Empty subtitle track');
      } catch {
        flashBanner('audio', 'Could not load subtitle track');
      } finally {
        setLoadingSubtitle(false);
        clearBannerSoon(1200);
      }
    },
    [request, wakeHud, flashBanner, clearBannerSoon]
  );

  useEffect(() => {
    if (request) wakeHud();
    return () => {
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    };
  }, [request, wakeHud]);

  const seekToAbsolute = useCallback(
    (targetSeconds: number) => {
      const upperBound = displayDuration > 0 ? displayDuration : 99999;
      const clamped = Math.max(0, Math.min(upperBound, targetSeconds));
      const activeSid = hlsSessionIdRef.current;

      if (activeSid) {
        const localPos = clamped - streamOffsetSec;
        if (localPos >= 0 && duration > 0 && localPos <= duration - 2) {
          try {
            player.currentTime = localPos;
          } catch {}
          return;
        }
        setIsBuffering(true);
        api
          .seekHlsSession(activeSid, clamped)
          .then((res) => {
            setStreamOffsetSec(res.stream_offset_sec ?? Math.floor(clamped));
            setCurrentTime(0);
            if (res.duration_seconds > 0) setKnownDurationSec(res.duration_seconds);
            setResolvedUri(buildHlsPlaylistUrl(res.playlist_url, String(Date.now())));
          })
          .catch(() => {
            setIsBuffering(false);
          });
        return;
      }

      try {
        player.currentTime = clamped;
      } catch {}
    },
    [displayDuration, streamOffsetSec, duration, player]
  );

  const handleSkipBy = useCallback(
    (delta: number) => {
      const target = Math.max(0, Math.min(displayDuration || 99999, displayTime + delta));
      seekToAbsolute(target);
      Haptics.selectionAsync().catch(() => {});
      flashBanner('skip', delta < 0 ? '« -10s' : '+10s »');
      clearBannerSoon(750);
      wakeHud();
    },
    [displayDuration, displayTime, seekToAbsolute, flashBanner, clearBannerSoon, wakeHud]
  );

  const toggleOrientation = async () => {
    const next = !isLandscape;
    setIsLandscape(next);
    await ScreenOrientation.lockAsync(
      next ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP
    ).catch(() => {});
  };

  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const audioMenuOpenRef = useRef(audioMenuOpen);
  audioMenuOpenRef.current = audioMenuOpen;
  const helpOpenRef = useRef(helpOpen);
  helpOpenRef.current = helpOpen;
  const boost2xRef = useRef(boost2x);
  boost2xRef.current = boost2x;
  const speedIdxRef = useRef(speedIdx);
  speedIdxRef.current = speedIdx;
  const hudVisibleRef = useRef(hudVisible);
  hudVisibleRef.current = hudVisible;
  const applyBrightnessRef = useRef(applyBrightness);
  applyBrightnessRef.current = applyBrightness;
  const applyVolumeRef = useRef(applyVolume);
  applyVolumeRef.current = applyVolume;
  const seekToAbsoluteRef = useRef(seekToAbsolute);
  seekToAbsoluteRef.current = seekToAbsolute;
  const handleSkipByRef = useRef(handleSkipBy);
  handleSkipByRef.current = handleSkipBy;
  const wakeHudRef = useRef(wakeHud);
  wakeHudRef.current = wakeHud;
  const flashBannerRef = useRef(flashBanner);
  flashBannerRef.current = flashBanner;
  const clearBannerSoonRef = useRef(clearBannerSoon);
  clearBannerSoonRef.current = clearBannerSoon;

  // Permanent single PanResponder instance reading live values from refs so active drags never drop
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const pageX = Number.isFinite(evt.nativeEvent.pageX)
          ? evt.nativeEvent.pageX
          : evt.nativeEvent.locationX;
        const width = Dimensions.get('window').width || 400;
        const isLeft = pageX < width * 0.5;
        gestureRef.current = {
          mode: 'none',
          startX: pageX,
          startVal: isLeft ? brightnessRef.current : volumeRef.current,
          seekTarget: displayTimeRef.current,
        };
        if (
          !lockedRef.current &&
          !audioMenuOpenRef.current &&
          !helpOpenRef.current &&
          longPressTimerRef.current === null
        ) {
          longPressTimerRef.current = setTimeout(() => {
            longPressTimerRef.current = null;
            if (gestureRef.current.mode === 'none') {
              setBoost2x(true);
              try {
                if (playerRef.current) playerRef.current.playbackRate = 2.0;
              } catch {}
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            }
          }, 420);
        }
      },
      onPanResponderMove: (_evt, gs) => {
        if (Math.abs(gs.dx) > 10 || Math.abs(gs.dy) > 10) {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
        }
        if (lockedRef.current || audioMenuOpenRef.current || helpOpenRef.current) return;

        const win = Dimensions.get('window');
        const winW = win.width || 400;
        const winH = win.height || 400;

        if (gestureRef.current.mode === 'none') {
          if (Math.abs(gs.dy) > 14 && Math.abs(gs.dy) > Math.abs(gs.dx) * 1.15) {
            const isLeft = gestureRef.current.startX < winW * 0.5;
            gestureRef.current.mode = isLeft ? 'brightness' : 'volume';
            gestureRef.current.startVal = isLeft ? brightnessRef.current : volumeRef.current;
          } else if (Math.abs(gs.dx) > 16 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.15) {
            gestureRef.current.mode = 'seek';
            gestureRef.current.startVal = displayTimeRef.current;
            gestureRef.current.seekTarget = displayTimeRef.current;
          }
        }

        if (gestureRef.current.mode === 'brightness') {
          const nextB = computeVerticalLevel(gestureRef.current.startVal, gs.dy, winH, 0.02, 1);
          applyBrightnessRef.current(nextB, false);
          flashBannerRef.current('brightness', `Brightness ${Math.round(nextB * 100)}%`, nextB);
        } else if (gestureRef.current.mode === 'volume') {
          const nextV = computeVerticalLevel(gestureRef.current.startVal, gs.dy, winH, 0, 1);
          applyVolumeRef.current(nextV, false);
          flashBannerRef.current('volume', `Volume ${Math.round(nextV * 100)}%`, nextV);
        } else if (gestureRef.current.mode === 'seek') {
          const { targetSec, deltaSec } = computeHorizontalSeek(
            gestureRef.current.startVal,
            gs.dx,
            winW,
            displayDurationRef.current
          );
          gestureRef.current.seekTarget = targetSec;
          const sign = deltaSec >= 0 ? '+' : '';
          flashBannerRef.current(
            'seek',
            `${formatDuration(targetSec) || '0:00'} (${sign}${Math.round(deltaSec)}s)`
          );
        }
      },
      onPanResponderRelease: (evt) => {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        if (boost2xRef.current) {
          setBoost2x(false);
          try {
            if (playerRef.current) playerRef.current.playbackRate = SPEED_OPTIONS[speedIdxRef.current];
          } catch {}
          return;
        }

        const mode = gestureRef.current.mode;
        gestureRef.current.mode = 'none';
        if (mode === 'brightness') {
          applyBrightnessRef.current(brightnessRef.current, true);
          clearBannerSoonRef.current();
          return;
        }
        if (mode === 'volume') {
          applyVolumeRef.current(volumeRef.current, true);
          clearBannerSoonRef.current();
          return;
        }
        if (mode === 'seek' && !lockedRef.current) {
          seekToAbsoluteRef.current(gestureRef.current.seekTarget);
          clearBannerSoonRef.current();
          return;
        }

        // Tap / Double-tap
        if (lockedRef.current) {
          wakeHudRef.current();
          return;
        }
        const winW = Dimensions.get('window').width || 400;
        const pageX = Number.isFinite(evt.nativeEvent.pageX)
          ? evt.nativeEvent.pageX
          : evt.nativeEvent.locationX;
        const side: 'left' | 'right' | 'center' =
          pageX < winW * 0.35 ? 'left' : pageX > winW * 0.65 ? 'right' : 'center';
        const now = Date.now();
        if (side !== 'center' && now - lastTapRef.current.time < 300 && lastTapRef.current.side === side) {
          lastTapRef.current = { time: 0, side: 'center' };
          handleSkipByRef.current(side === 'left' ? -10 : 10);
          return;
        }
        lastTapRef.current = { time: now, side };
        if (hudVisibleRef.current) {
          if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
          setHudVisible(false);
        } else {
          wakeHudRef.current();
        }
      },
      onPanResponderTerminate: () => {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        if (boost2xRef.current) {
          setBoost2x(false);
          try {
            if (playerRef.current) playerRef.current.playbackRate = SPEED_OPTIONS[speedIdxRef.current];
          } catch {}
        }
        const mode = gestureRef.current.mode;
        gestureRef.current.mode = 'none';
        if (mode === 'brightness') applyBrightnessRef.current(brightnessRef.current, true);
        if (mode === 'volume') applyVolumeRef.current(volumeRef.current, true);
        if (mode !== 'none') clearBannerSoonRef.current();
      },
    })
  ).current;

  const activeSubtitleText = useMemo(
    () => findActiveCueText(subtitleCues, displayTime),
    [subtitleCues, displayTime]
  );

  if (!request) return null;

  const effectiveAudioTracks = serverSyncedTracks?.audio?.length
    ? serverSyncedTracks.audio
    : request?.audioTracks || [];
  const effectiveSubtitleTracks = serverSyncedTracks?.subs?.length
    ? serverSyncedTracks.subs
    : request?.subtitleTracks || [];

  const aspect = ASPECT_OPTIONS[aspectIdx];
  const speed = SPEED_OPTIONS[speedIdx];
  const canOpenTrackMenu = Boolean(
    request?.videoId || effectiveAudioTracks.length > 0 || effectiveSubtitleTracks.length > 0
  );

  const effectiveBufferedSec = hlsSessionId ? streamOffsetSec + bufferedTime : bufferedTime;
  const bufferedAheadSec = Math.max(0, bufferedTime - currentTime);
  const loadedPct =
    displayDuration > 0
      ? Math.min(100, Math.max(0, Math.round((effectiveBufferedSec / displayDuration) * 100)))
      : 0;
  const effectiveSpeedBps = fetchStats.speedBps > 0 ? fetchStats.speedBps : clientSpeedBps;
  const driveTelemetryText = formatDriveFetchTelemetry({
    speedBps: effectiveSpeedBps,
    bufferedAheadSec,
    cachedBytes: fetchStats.cachedBytes,
    activeWorkers: fetchStats.activeWorkers,
  });
  const driveSpeedStr = formatSpeed(effectiveSpeedBps);
  const drivePillText =
    fetchStats.fetching && driveSpeedStr
      ? `Drive · ${driveSpeedStr}`
      : bufferedAheadSec >= 1
      ? `Drive · ${Math.round(bufferedAheadSec)}s`
      : 'Google Drive';
  const showCornerTelemetry =
    !serverFetch.active &&
    !locked &&
    (hudVisible || isBuffering) &&
    (Boolean(driveSpeedStr) || loadedPct > 0);

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={onClose}>
      <StatusBar hidden />
      <View style={styles.root}>
        <VideoView
          ref={videoViewRef}
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit={aspect.key}
          nativeControls={false}
          allowsPictureInPicture
        />

        {/* Software dim fallback overlay (only non-zero if OS rejects setBrightnessAsync) */}
        {dimOverlayOpacity > 0 && (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: dimOverlayOpacity }]}
          />
        )}

        {/* Full-screen Gesture Layer */}
        <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers} />

        {/* Buffering / Drive Fetching Spinner */}
        {!serverFetch.active && (isBuffering || switchingAudio) && (
          <View style={styles.centerOverlay} pointerEvents="none">
            {request.isCloudStream && !switchingAudio ? (
              <View style={styles.driveFetchCard}>
                <View style={styles.driveFetchTop}>
                  <Cloud size={17} color="#c4b5fd" />
                  <Text style={styles.driveFetchTitle}>Fetching from Google Drive...</Text>
                  <ActivityIndicator size="small" color="#a78bfa" />
                </View>
                <Text style={styles.driveFetchMeta}>{driveTelemetryText}</Text>
                <View style={styles.driveFetchTrack}>
                  <View
                    style={[
                      styles.driveFetchFill,
                      {
                        width: `${Math.max(12, Math.min(100, Math.round((bufferedAheadSec / 4) * 100)))}%`,
                      },
                    ]}
                  />
                </View>
              </View>
            ) : (
              <View style={styles.bannerPill}>
                <ActivityIndicator size="small" color="#fafafa" />
                <Text style={styles.bannerText}>{switchingAudio ? 'Switching audio...' : 'Buffering...'}</Text>
              </View>
            )}
          </View>
        )}

        {/* Full-File Server Download Progress Overlay before Streaming */}
        {serverFetch.active && (
          <View style={styles.serverFetchOverlay}>
            <View style={styles.serverFetchHeader}>
              <TouchableOpacity onPress={onClose} style={styles.iconPill} accessibilityLabel="Close player">
                <ArrowLeft size={20} color="#fafafa" />
              </TouchableOpacity>
              <Text numberOfLines={1} style={[styles.title, { flex: 1 }]}>
                {formatCleanTitle(request.title)}
              </Text>
            </View>

            <View style={styles.serverFetchCard}>
              <View style={styles.serverFetchTopRow}>
                <View style={styles.serverFetchIconBox}>
                  <Cloud size={18} color="#c4b5fd" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.serverFetchHeading}>Downloading to Server First</Text>
                  <Text numberOfLines={1} style={styles.serverFetchSub}>
                    {serverFetch.stage || 'Fetching full file from Google Drive...'}
                  </Text>
                </View>
                <Text style={styles.serverFetchPct}>{Math.round(serverFetch.percentage)}%</Text>
              </View>

              <View style={styles.serverFetchTrack}>
                <View
                  style={[
                    styles.serverFetchFill,
                    { width: `${Math.max(3, Math.round(serverFetch.percentage))}%` },
                  ]}
                />
              </View>

              <View style={styles.serverFetchStatsRow}>
                <Text style={styles.serverFetchStatText}>
                  {formatSpeed(serverFetch.speedBps) || (serverFetch.phase === 'starting' ? 'Connecting...' : '0 MB/s')}
                </Text>
                <Text style={styles.serverFetchStatText}>
                  {serverFetch.totalBytes > 0
                    ? `${formatBytes(serverFetch.downloadedBytes)} / ${formatBytes(serverFetch.totalBytes)}`
                    : formatBytes(serverFetch.downloadedBytes)}
                  {serverFetch.etaSeconds > 0 ? ` · ${formatEta(serverFetch.etaSeconds)} left` : ''}
                </Text>
              </View>

              {serverFetch.phase === 'error' && serverFetch.error ? (
                <View style={styles.serverFetchErrBox}>
                  <Text style={styles.serverFetchErrText}>{serverFetch.error}</Text>
                  <View style={styles.serverFetchErrBtns}>
                    <TouchableOpacity
                      onPress={() => setFetchAttempt((n) => n + 1)}
                      style={styles.serverFetchRetryBtn}
                    >
                      <Text style={styles.serverFetchRetryText}>Retry Fetch</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setDirectFallback(true);
                        setServerFetch(EMPTY_SERVER_FETCH);
                        setIsBuffering(true);
                        setResolvedUri(request.uri);
                      }}
                      style={styles.serverFetchFallbackBtn}
                    >
                      <Text style={styles.serverFetchFallbackText}>Stream Directly</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <Text style={styles.serverFetchHint}>
                  Playback starts automatically at full server speed once the download finishes.
                </Text>
              )}
            </View>
          </View>
        )}

        {/* Long-Press 2x Boost Badge */}
        {boost2x && (
          <View style={styles.topCenterBoost} pointerEvents="none">
            <View style={styles.bannerPill}>
              <Zap size={14} color="#fafafa" />
              <Text style={styles.bannerText}>2.0x Speed</Text>
            </View>
          </View>
        )}

        {/* Corner Transfer Speed & Loaded Progress Pill */}
        {showCornerTelemetry && (
          <View
            pointerEvents="none"
            style={[
              styles.cornerTelemetryWrap,
              hudVisible ? styles.cornerTelemetryWithHud : styles.cornerTelemetryNoHud,
            ]}
          >
            <View style={styles.cornerTelemetryPill}>
              <View style={styles.cornerTelemetryDot} />
              <Text style={styles.cornerTelemetryText}>
                {driveSpeedStr ? `${driveSpeedStr} · ` : ''}
                {loadedPct}% loaded
              </Text>
            </View>
          </View>
        )}

        {/* Gesture / Audio Visual Indicator */}
        {hudBanner && (
          <View style={styles.centerOverlay} pointerEvents="none">
            <View style={styles.bannerPill}>
              {hudBanner.kind === 'brightness' && <Sun size={16} color="#fafafa" />}
              {hudBanner.kind === 'volume' &&
                ((hudBanner.progress ?? 1) <= 0.01 ? (
                  <VolumeX size={16} color="#f87171" />
                ) : (
                  <Volume2 size={16} color="#fafafa" />
                ))}
              {hudBanner.kind === 'audio' && <Languages size={15} color="#fafafa" />}
              <View style={{ gap: 5 }}>
                <Text style={styles.bannerText}>{hudBanner.text}</Text>
                {typeof hudBanner.progress === 'number' && (
                  <View style={styles.levelTrack}>
                    <View
                      style={[
                        styles.levelFill,
                        { width: `${Math.round(Math.max(0, Math.min(1, hudBanner.progress)) * 100)}%` },
                      ]}
                    />
                  </View>
                )}
              </View>
            </View>
          </View>
        )}

        {/* Lock Mode Minimal Unlock Button */}
        {locked && hudVisible && (
          <TouchableOpacity
            onPress={() => {
              setLocked(false);
              wakeHud();
            }}
            style={styles.unlockFab}
          >
            <Unlock size={18} color="#fafafa" />
            <Text style={styles.unlockText}>Unlock Screen</Text>
          </TouchableOpacity>
        )}

        {/* Synchronized Top & Bottom HUD (mounted continuously for smooth native opacity fade) */}
        <Animated.View
          pointerEvents={!locked && hudVisible ? 'box-none' : 'none'}
          style={[StyleSheet.absoluteFill, { opacity: hudOpacity }]}
        >
          <View style={styles.topBar}>
            <TouchableOpacity onPress={onClose} style={styles.iconPill} accessibilityLabel="Close player">
              <ArrowLeft size={20} color="#fafafa" />
            </TouchableOpacity>

            <View style={styles.titleWrap}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text numberOfLines={1} style={[styles.title, { flexShrink: 1 }]}>
                  {formatCleanTitle(request.title)}
                </Text>
                {request.isCloudStream && (
                  <View style={styles.driveHudPill}>
                    <Cloud size={11} color="#c4b5fd" />
                    <Text style={styles.driveHudPillText}>{drivePillText}</Text>
                  </View>
                )}
              </View>
              {request.subtitle ? (
                <Text numberOfLines={1} style={styles.subtitle}>
                  {request.subtitle}
                </Text>
              ) : null}
            </View>

            <View style={styles.topActions}>
              <TouchableOpacity onPress={() => setLocked(true)} style={styles.iconPill} accessibilityLabel="Lock screen">
                <Lock size={17} color="#fafafa" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setAudioMenuOpen(false);
                  setHelpOpen(false);
                  setMoreMenuOpen(true);
                  setHudVisible(true);
                }}
                style={styles.iconPill}
                accessibilityLabel="More player options"
              >
                <EllipsisVertical size={18} color="#fafafa" />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.bottomBar}>
            {/* Lightweight 60fps Draggable Seekbar with Sprites */}
            <PlayerSeekBar
              currentTime={displayTime}
              bufferedTime={effectiveBufferedSec}
              duration={displayDuration}
              disabled={locked}
              spriteCues={spriteCues}
              spriteHeaders={spriteHeaders}
              onScrubStart={() => {
                isScrubbingRef.current = true;
                if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
              }}
              onScrubEnd={(targetSeconds) => {
                isScrubbingRef.current = false;
                seekToAbsolute(targetSeconds);
                wakeHud();
              }}
            />

            <View style={styles.bottomControls}>
              <View style={styles.bottomLeft}>
                <TouchableOpacity
                  onPress={() => {
                    try {
                      if (isPlaying) player.pause();
                      else player.play();
                    } catch {}
                    wakeHud();
                  }}
                  style={styles.iconPill}
                  accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? <Pause size={18} color="#fafafa" /> : <Play size={18} color="#fafafa" />}
                </TouchableOpacity>

                <Text style={styles.timeText}>
                  {formatDuration(displayTime) || '0:00'} / {formatDuration(displayDuration) || '0:00'}
                  {displayDuration > 0 ? ` · ${loadedPct}%` : ''}
                </Text>
              </View>

              <View style={styles.bottomRight}>
                {canOpenTrackMenu && (
                  <TouchableOpacity
                    onPress={() => {
                      setHelpOpen(false);
    setMoreMenuOpen(false);
                      setAudioMenuOpen(true);
                      setHudVisible(true);
                    }}
                    style={[
                      styles.chipBtn,
                      (selectedSubtitleTrack !== null || selectedAudioTrack >= 0) && styles.chipBtnAccent,
                    ]}
                    accessibilityLabel="Audio and subtitles"
                  >
                    <Captions size={14} color="#fafafa" />
                    <Text style={styles.chipText}>
                      {loadingSubtitle ? 'Loading...' : selectedSubtitleTrack !== null ? 'CC On' : 'Audio & CC'}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={() => {
                    const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length;
                    setSpeedIdx(nextIdx);
                    try {
                      player.playbackRate = SPEED_OPTIONS[nextIdx];
                    } catch {}
                    wakeHud();
                  }}
                  style={styles.chipBtn}
                >
                  <Text style={styles.chipText}>{speed}x</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    videoViewRef.current?.startPictureInPicture().catch(() => {});
                  }}
                  style={styles.iconPill}
                  accessibilityLabel="Picture in Picture"
                >
                  <PictureInPicture2 size={17} color="#fafafa" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Animated.View>

        {/* Synchronized Subtitle Captions */}
        {activeSubtitleText ? (
          <View
            style={[styles.captionWrap, hudVisible && !locked ? styles.captionWrapHudUp : null]}
            pointerEvents="none"
          >
            <Text style={styles.captionText}>{activeSubtitleText}</Text>
          </View>
        ) : null}

        {/* Minimal Player More Options Sheet */}
        {moreMenuOpen && (
          <View style={styles.overlayBackdrop}>
            <View style={styles.overlayCard}>
              <View style={styles.overlayHeader}>
                <View style={styles.overlayTitleRow}>
                  <EllipsisVertical size={16} color="#fafafa" />
                  <Text style={styles.overlayTitle}>Player Options</Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setMoreMenuOpen(false);
                    wakeHud();
                  }}
                  style={styles.overlayClose}
                >
                  <X size={18} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={{ gap: 10 }}>
                <Text style={styles.sectionHeading}>ASPECT RATIO</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {ASPECT_OPTIONS.map((opt, idx) => {
                    const active = aspectIdx === idx;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        onPress={() => setAspectIdx(idx)}
                        style={[
                          styles.qualityRow,
                          { flex: 1, justifyContent: 'center', paddingVertical: 10 },
                          active && styles.qualityRowActive,
                        ]}
                      >
                        <Maximize2 size={13} color={active ? '#c4b5fd' : '#a1a1aa'} />
                        <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TouchableOpacity
                  onPress={() => {
                    toggleOrientation();
                    setMoreMenuOpen(false);
                  }}
                  style={styles.qualityRow}
                >
                  <RotateCw size={16} color="#fafafa" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.qualityLabel}>Rotate Screen</Text>
                    <Text style={styles.qualityDesc}>
                      Current: {isLandscape ? 'Landscape' : 'Portrait'}
                    </Text>
                  </View>
                </TouchableOpacity>

                {request.downloadUrl && onStartDownload && (
                  <TouchableOpacity
                    onPress={() => {
                      onStartDownload(request.downloadUrl!, request.title, request.headers);
                      setMoreMenuOpen(false);
                      flashBanner('audio', 'Added to Downloads');
                      clearBannerSoon(1300);
                    }}
                    style={styles.qualityRow}
                  >
                    <Download size={16} color="#34d399" />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.qualityLabel}>Download Offline</Text>
                      <Text style={styles.qualityDesc}>Save privately inside app Downloads</Text>
                    </View>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={() => {
                    setMoreMenuOpen(false);
                    setHelpOpen(true);
                  }}
                  style={styles.qualityRow}
                >
                  <CircleHelp size={16} color="#fafafa" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.qualityLabel}>Controls &amp; Gestures Guide</Text>
                    <Text style={styles.qualityDesc}>Brightness, volume, seek, and 2x hold gestures</Text>
                  </View>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        {/* Quick Controls Guide Overlay */}
        {helpOpen && (
          <View style={styles.overlayBackdrop}>
            <View style={styles.overlayCard}>
              <View style={styles.overlayHeader}>
                <View style={styles.overlayTitleRow}>
                  <CircleHelp size={16} color="#fafafa" />
                  <Text style={styles.overlayTitle}>Player Controls</Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setHelpOpen(false);
    setMoreMenuOpen(false);
                    wakeHud();
                  }}
                  style={styles.overlayClose}
                >
                  <X size={18} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={styles.helpList}>
                <Text style={styles.helpItem}>• Double-tap left or right side to skip -10s / +10s</Text>
                <Text style={styles.helpItem}>• Swipe left side up or down for Brightness</Text>
                <Text style={styles.helpItem}>• Swipe right side up or down for Volume</Text>
                <Text style={styles.helpItem}>• Drag across the screen to jump forward/back</Text>
                <Text style={styles.helpItem}>• Press and hold anywhere for 2x fast playback</Text>
              </View>
            </View>
          </View>
        )}

        {/* Audio & Subtitles Picker Overlay */}
        {audioMenuOpen && (
          <View style={styles.overlayBackdrop}>
            <View style={[styles.overlayCard, { maxHeight: '82%' }]}>
              <View style={styles.overlayHeader}>
                <View style={styles.overlayTitleRow}>
                  <Captions size={17} color="#a78bfa" />
                  <Text style={styles.overlayTitle}>Audio &amp; Subtitles</Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setAudioMenuOpen(false);
                    wakeHud();
                  }}
                  style={styles.overlayClose}
                >
                  <X size={18} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14 }}>
                <View style={styles.qualityList}>
                  <Text style={styles.sectionHeading}>AUDIO TRACK</Text>
                  <TouchableOpacity
                    onPress={() => handleSelectAudioTrack(-1)}
                    style={[styles.qualityRow, selectedAudioTrack === -1 && styles.qualityRowActive]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.qualityLabel, selectedAudioTrack === -1 && styles.qualityLabelActive]}>
                        Original / Default
                      </Text>
                      <Text style={styles.qualityDesc}>Primary stream audio</Text>
                    </View>
                    {selectedAudioTrack === -1 ? <Check size={16} color="#a78bfa" /> : null}
                  </TouchableOpacity>
                  {effectiveAudioTracks.map((trk, i) => {
                    const active = selectedAudioTrack === trk.index;
                    const title = trk.title || trk.language?.toUpperCase() || `Audio Track ${i + 1}`;
                    const desc = [
                      trk.language?.toUpperCase(),
                      trk.codec?.toUpperCase(),
                      trk.channels ? `${trk.channels}ch` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <TouchableOpacity
                        key={`aud-${trk.index}`}
                        onPress={() => handleSelectAudioTrack(trk.index)}
                        style={[styles.qualityRow, active && styles.qualityRowActive]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>{title}</Text>
                          {desc ? <Text style={styles.qualityDesc}>{desc}</Text> : null}
                        </View>
                        {active ? <Check size={16} color="#a78bfa" /> : null}
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={styles.qualityList}>
                  <Text style={styles.sectionHeading}>SUBTITLES (CC)</Text>
                  <TouchableOpacity
                    onPress={() => handleSelectSubtitleTrack(null)}
                    style={[styles.qualityRow, selectedSubtitleTrack === null && styles.qualityRowActive]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.qualityLabel, selectedSubtitleTrack === null && styles.qualityLabelActive]}>
                        Off
                      </Text>
                    </View>
                    {selectedSubtitleTrack === null ? <Check size={16} color="#a78bfa" /> : null}
                  </TouchableOpacity>
                  {effectiveSubtitleTracks.length === 0 ? (
                    <Text style={styles.qualityDesc}>No embedded subtitle tracks detected for this video.</Text>
                  ) : (
                    effectiveSubtitleTracks.map((sub, i) => {
                      const active = selectedSubtitleTrack === sub.index;
                      const title = sub.title || sub.language?.toUpperCase() || `Subtitle ${i + 1}`;
                      return (
                        <TouchableOpacity
                          key={`sub-${sub.index}`}
                          onPress={() => handleSelectSubtitleTrack(sub.index)}
                          style={[styles.qualityRow, active && styles.qualityRowActive]}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>{title}</Text>
                            {sub.language ? <Text style={styles.qualityDesc}>{sub.language.toUpperCase()}</Text> : null}
                          </View>
                          {active ? <Check size={16} color="#a78bfa" /> : null}
                        </TouchableOpacity>
                      );
                    })
                  )}
                </View>
              </ScrollView>
            </View>
          </View>
        )}

        {/* Netflix-Style Next Episode Countdown Card */}
        {showNextEpisodeCard && request?.nextEpisode && (
          <View style={styles.nextCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.nextEyebrow}>
                  Next Episode in {nextCountdown}s
                </Text>
                <Text numberOfLines={1} style={styles.nextTitle}>
                  {request.nextEpisode.title}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setNextDismissed(true)}>
                <X size={16} color="#a1a1aa" />
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => request.onPlayNext?.(request.nextEpisode!)}
                style={styles.nextPlayBtn}
              >
                <Play size={13} color="#09090b" />
                <Text style={styles.nextPlayText}>Play Now</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setNextDismissed(true)} style={styles.nextCancelBtn}>
                <Text style={styles.nextCancelText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCenterBoost: {
    position: 'absolute',
    top: 64,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  bannerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(17,17,20,0.85)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  bannerText: {
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '700',
  },
  driveFetchCard: {
    backgroundColor: 'rgba(13,13,22,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.4)',
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 13,
    gap: 8,
    minWidth: 256,
    maxWidth: 320,
    alignItems: 'center',
  },
  driveFetchTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  driveFetchTitle: {
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '800',
  },
  driveFetchMeta: {
    color: '#c4b5fd',
    fontSize: 11,
    fontWeight: '600',
  },
  driveFetchTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  driveFetchFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#a78bfa',
  },
  driveHudPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: 'rgba(139,92,246,0.22)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.45)',
  },
  driveHudPillText: {
    color: '#ddd6fe',
    fontSize: 10,
    fontWeight: '700',
  },
  serverFetchOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6,8,16,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    zIndex: 25,
  },
  serverFetchHeader: {
    position: 'absolute',
    top: 18,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  serverFetchCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#11121d',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.38)',
    borderRadius: 20,
    padding: 18,
    gap: 12,
  },
  serverFetchTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  serverFetchIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(139,92,246,0.2)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  serverFetchHeading: {
    color: '#fafafa',
    fontSize: 15,
    fontWeight: '800',
  },
  serverFetchSub: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 2,
  },
  serverFetchPct: {
    color: '#c4b5fd',
    fontSize: 18,
    fontWeight: '900',
  },
  serverFetchTrack: {
    width: '100%',
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  serverFetchFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#a78bfa',
  },
  serverFetchStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  serverFetchStatText: {
    color: '#d4d4d8',
    fontSize: 12,
    fontWeight: '700',
  },
  serverFetchHint: {
    color: '#71717a',
    fontSize: 11,
    lineHeight: 16,
  },
  serverFetchErrBox: {
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(248,113,113,0.35)',
  },
  serverFetchErrText: {
    color: '#fca5a5',
    fontSize: 12,
    lineHeight: 17,
  },
  serverFetchErrBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  serverFetchRetryBtn: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
  },
  serverFetchRetryText: {
    color: '#09090b',
    fontSize: 12,
    fontWeight: '800',
  },
  serverFetchFallbackBtn: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  serverFetchFallbackText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '700',
  },
  levelTrack: {
    width: 120,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  levelFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#a78bfa',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: 'rgba(0,0,0,0.68)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cornerTelemetryWrap: {
    position: 'absolute',
    right: 16,
    zIndex: 14,
  },
  cornerTelemetryWithHud: {
    top: 78,
  },
  cornerTelemetryNoHud: {
    top: 16,
  },
  cornerTelemetryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(13,13,22,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.38)',
  },
  cornerTelemetryDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#a78bfa',
  },
  cornerTelemetryText: {
    color: '#e4e4e7',
    fontSize: 11,
    fontWeight: '700',
  },
  titleWrap: {
    flex: 1,
  },
  title: {
    color: '#fafafa',
    fontSize: 15,
    fontWeight: '700',
  },
  subtitle: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 2,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconPill: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  chipBtnAccent: {
    backgroundColor: 'rgba(99,102,241,0.35)',
    borderColor: 'rgba(167,139,250,0.6)',
  },
  chipText: {
    color: '#fafafa',
    fontSize: 12,
    fontWeight: '700',
  },
  captionWrap: {
    position: 'absolute',
    left: 28,
    right: 28,
    bottom: 24,
    alignItems: 'center',
  },
  captionWrapHudUp: {
    bottom: 108,
  },
  captionText: {
    color: '#fafafa',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.78)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
    overflow: 'hidden',
  },
  sectionHeading: {
    color: '#a1a1aa',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 2,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 18,
    backgroundColor: 'rgba(0,0,0,0.68)',
    gap: 6,
  },
  bottomControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bottomLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  bottomRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timeText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 2,
  },
  unlockFab: {
    position: 'absolute',
    bottom: 28,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(17,17,20,0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  unlockText: {
    color: '#fafafa',
    fontSize: 12,
    fontWeight: '700',
  },
  overlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  overlayCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#111114',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    padding: 16,
    gap: 12,
  },
  overlayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  overlayTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overlayTitle: {
    color: '#fafafa',
    fontSize: 16,
    fontWeight: '800',
  },
  overlayClose: {
    padding: 4,
  },
  qualityList: {
    gap: 6,
  },
  qualityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  qualityRowActive: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderColor: 'rgba(255,255,255,0.35)',
  },
  qualityLabel: {
    color: '#e4e4e7',
    fontSize: 13,
    fontWeight: '700',
  },
  qualityLabelActive: {
    color: '#fafafa',
  },
  qualityDesc: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 1,
  },
  helpList: {
    gap: 8,
  },
  helpItem: {
    color: '#d4d4d8',
    fontSize: 13,
    lineHeight: 19,
  },
  nextCard: {
    position: 'absolute',
    right: 16,
    bottom: 84,
    width: 265,
    backgroundColor: 'rgba(17,17,20,0.95)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    padding: 12,
    gap: 10,
  },
  nextEyebrow: {
    color: '#a1a1aa',
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  nextTitle: {
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
  },
  nextPlayBtn: {
    flex: 1,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#fafafa',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  nextPlayText: {
    color: '#09090b',
    fontSize: 12,
    fontWeight: '800',
  },
  nextCancelBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextCancelText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '600',
  },
});
