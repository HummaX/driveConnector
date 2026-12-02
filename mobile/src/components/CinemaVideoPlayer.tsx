import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Modal,
  PanResponder,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { VideoContentFit, VideoSource, VideoView, useVideoPlayer } from 'expo-video';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Brightness from 'expo-brightness';
import * as Haptics from 'expo-haptics';
import * as ScreenOrientation from 'expo-screen-orientation';
import {
  ArrowLeft,
  Check,
  CircleHelp,
  Download,
  Languages,
  Lock,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sun,
  Unlock,
  Volume2,
  X,
  Zap,
} from 'lucide-react-native';
import { PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import { getAuthToken } from '../services/authStorage';
import { getServerUrl } from '../services/serverConfig';
import { formatDuration } from '../utils/format';

interface CinemaVideoPlayerProps {
  request: PlayerLaunchRequest | null;
  onClose: () => void;
  onStartDownload?: (url: string, title: string) => void;
}

type QualityId = 'auto' | 'source' | '1080p' | '720p' | '480p';

const QUALITY_OPTIONS: Array<{
  id: QualityId;
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  { id: 'auto', label: 'Auto', shortLabel: 'Auto', desc: 'Best quality for your device' },
  { id: 'source', label: 'Original', shortLabel: 'Original', desc: 'Direct stream · No conversion' },
  { id: '1080p', label: '1080p HD', shortLabel: '1080p', desc: 'Full HD · Sharp picture' },
  { id: '720p', label: '720p', shortLabel: '720p', desc: 'HD · Balanced speed & data' },
  { id: '480p', label: '480p', shortLabel: '480p', desc: 'Data saver · Smooth on slow Wi-Fi' },
];

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0];
const ASPECT_OPTIONS: Array<{ key: VideoContentFit; label: string }> = [
  { key: 'contain', label: 'Fit' },
  { key: 'cover', label: 'Fill' },
  { key: 'fill', label: 'Stretch' },
];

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
  const [duration, setDuration] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);
  const [locked, setLocked] = useState(false);
  const [aspectIdx, setAspectIdx] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [isLandscape, setIsLandscape] = useState(true);
  const [volumeLevel, setVolumeLevel] = useState(1.0);
  const [brightnessLevel, setBrightnessLevel] = useState(0.7);

  // Video quality, audio track, next-episode & telemetry state
  const [selectedQuality, setSelectedQuality] = useState<QualityId>('auto');
  const [activeQualityLabel, setActiveQualityLabel] = useState<string>('Auto');
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [switchingQuality, setSwitchingQuality] = useState(false);
  const [qualityNote, setQualityNote] = useState<string | null>(null);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number | null>(null);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [autoplayNextEnabled, setAutoplayNextEnabled] = useState(true);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [nextCountdown, setNextCountdown] = useState(5);

  const playStartRef = useRef<number>(Date.now());
  const startupReportedRef = useRef(false);
  const selectedQualityRef = useRef<QualityId>('auto');
  selectedQualityRef.current = selectedQuality;

  // Gesture overlay indicators
  const [hudBanner, setHudBanner] = useState<{
    kind: 'brightness' | 'volume' | 'seek' | 'speed' | 'skip' | 'quality';
    text: string;
  } | null>(null);
  const [boost2x, setBoost2x] = useState(false);

  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const seekBarWidthRef = useRef(260);
  const gestureRef = useRef<{
    mode: 'none' | 'brightness' | 'volume' | 'seek';
    startVal: number;
    seekTarget: number;
  }>({ mode: 'none', startVal: 0, seekTarget: 0 });

  const displayTime = hlsSessionId ? streamOffsetSec + currentTime : currentTime;
  const displayDuration = Math.max(duration, knownDurationSec);
  const displayTimeRef = useRef(0);
  const displayDurationRef = useRef(0);
  displayTimeRef.current = displayTime;
  displayDurationRef.current = displayDuration;

  const flashBanner = useCallback(
    (kind: 'brightness' | 'volume' | 'seek' | 'speed' | 'skip' | 'quality', text: string) => {
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      setHudBanner({ kind, text });
    },
    []
  );

  const clearBannerSoon = useCallback((delayMs = 850) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setHudBanner(null), delayMs);
  }, []);

  // Resolve URI (supports auto-HLS upgrade for incompatible codecs when available)
  useEffect(() => {
    if (!request) {
      setResolvedUri('');
      setHlsSessionId(null);
      hlsSessionIdRef.current = null;
      setStreamOffsetSec(0);
      setKnownDurationSec(0);
      pendingSeekRef.current = null;
      setQualityMenuOpen(false);
      setHelpOpen(false);
      return;
    }

    let active = true;
    const resumeAt = request.resumeSeconds && request.resumeSeconds > 5 ? Math.floor(request.resumeSeconds) : 0;
    setIsBuffering(true);
    setCurrentTime(0);
    setDuration(0);
    setStreamOffsetSec(0);
    setKnownDurationSec(0);
    setResolvedUri(request.uri);
    setHlsSessionId(null);
    hlsSessionIdRef.current = null;
    pendingSeekRef.current = resumeAt > 0 ? resumeAt : null;
    setQualityMenuOpen(false);
    setAudioMenuOpen(false);
    setSelectedAudioTrack(request.audioTracks?.[0]?.index ?? null);
    setHelpOpen(false);
    setNextDismissed(false);
    setNextCountdown(5);
    playStartRef.current = Date.now();
    startupReportedRef.current = false;
    AsyncStorage.getItem('cc_autoplay_next')
      .then((v) => {
        if (active) setAutoplayNextEnabled(v !== '0');
      })
      .catch(() => {});

    if (request.isLocalFile || !request.videoId) {
      setSelectedQuality('source');
      setActiveQualityLabel('Original');
      setQualityNote(request.isLocalFile ? 'Saved offline on phone (Original quality)' : null);
    } else {
      setSelectedQuality('auto');
      setActiveQualityLabel('Auto');
      setQualityNote(null);

      api
        .getSignedMediaUrls(request.videoId)
        .then((urls) => {
          if (!active) return;
          if (urls.direct_play_compatible === false) {
            api
              .startLocalHls(request.videoId!, {
                startSeconds: resumeAt,
                quality: urls.recommended_hls_quality || 'auto',
              })
              .then((hls) => {
                if (!active) return;
                hlsSessionIdRef.current = hls.session_id;
                setHlsSessionId(hls.session_id);
                setStreamOffsetSec(resumeAt);
                setKnownDurationSec(hls.duration_seconds || 0);
                pendingSeekRef.current = null;
                setResolvedUri(buildHlsPlaylistUrl(hls.playlist_url, String(Date.now())));
                const resolvedTag = hls.quality === 'source' ? 'Original' : hls.quality || 'HD';
                setActiveQualityLabel(`Auto (${resolvedTag})`);
              })
              .catch(() => {
                // Fallback directly to progressive stream
              });
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [request]);

  // Lock landscape on open; unlock & stop active HLS session ONLY when player closes
  useEffect(() => {
    if (!request) return;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    setIsLandscape(true);
    Brightness.getBrightnessAsync()
      .then((b) => {
        if (typeof b === 'number' && b >= 0 && b <= 1) setBrightnessLevel(b);
      })
      .catch(() => {});

    return () => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      const activeSid = hlsSessionIdRef.current;
      if (activeSid) {
        hlsSessionIdRef.current = null;
        api.stopHlsSession(activeSid).catch(() => {});
      }
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, [request]);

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
    p.timeUpdateEventInterval = 0.5;
    p.volume = volumeLevel;
    p.playbackRate = SPEED_OPTIONS[speedIdx];
    p.play();
  });

  useEffect(() => {
    if (!player) return;
    const s1 = player.addListener('playingChange', (ev) => {
      setIsPlaying(ev.isPlaying);
      if (ev.isPlaying) {
        setIsBuffering(false);
        if (request?.videoId && !startupReportedRef.current) {
          startupReportedRef.current = true;
          api
            .reportPlaybackTelemetry({
              video_id: request.videoId,
              startup_ms: Math.max(0, Date.now() - playStartRef.current),
              rebuffer_count: 0,
              quality: selectedQualityRef.current,
              platform: 'android',
            })
            .catch(() => {});
        }
      }
    });
    const s2 = player.addListener('statusChange', (ev) => {
      if (ev.status === 'loading') {
        setIsBuffering(true);
        if (request?.videoId && startupReportedRef.current) {
          api
            .reportPlaybackTelemetry({
              video_id: request.videoId,
              rebuffer_count: 1,
              quality: selectedQualityRef.current,
              platform: 'android',
            })
            .catch(() => {});
        }
      } else if (ev.status === 'error' && request?.videoId) {
        api
          .reportPlaybackTelemetry({
            video_id: request.videoId,
            error_message: 'Android player error',
            quality: selectedQualityRef.current,
            platform: 'android',
          })
          .catch(() => {});
      } else if (ev.status === 'readyToPlay') {
        setIsBuffering(false);
        if (player.duration > 0) setDuration(player.duration);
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
      setCurrentTime(ev.currentTime || 0);
      if (player.duration > 0) setDuration(player.duration);
    });
    return () => {
      s1.remove();
      s2.remove();
      s3.remove();
    };
  }, [player]);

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
    if (!qualityMenuOpen && !audioMenuOpen && !helpOpen) {
      hudTimerRef.current = setTimeout(() => setHudVisible(false), 3800);
    }
  }, [qualityMenuOpen, audioMenuOpen, helpOpen]);

  const showNextEpisodeCard = Boolean(
    request?.nextEpisode &&
      !nextDismissed &&
      displayDuration > 60 &&
      displayDuration - displayTime <= 30 &&
      displayDuration - displayTime > 0
  );

  useEffect(() => {
    const nextEp = request?.nextEpisode;
    const onPlayNext = request?.onPlayNext;
    if (!showNextEpisodeCard || !autoplayNextEnabled || !nextEp || !onPlayNext) return;
    setNextCountdown(5);
    const timer = setInterval(() => {
      setNextCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          onPlayNext(nextEp);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [showNextEpisodeCard, autoplayNextEnabled, request?.nextEpisode, request?.onPlayNext]);

  const handleSelectAudioTrack = useCallback(
    async (trackIdx: number) => {
      setAudioMenuOpen(false);
      wakeHud();
      if (!request?.videoId || request.isLocalFile) {
        flashBanner('quality', 'Audio switch requires cloud streaming');
        clearBannerSoon(1200);
        return;
      }
      const resumeAt = Math.max(0, Math.floor(displayTime));
      const hlsQuality = selectedQuality === 'source' ? 'auto' : selectedQuality;
      setSwitchingQuality(true);
      setIsBuffering(true);
      flashBanner('quality', 'Switching audio track...');
      try {
        const hls = await api.startLocalHls(request.videoId, {
          startSeconds: resumeAt,
          quality: hlsQuality,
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
        flashBanner('quality', 'Audio track updated');
        if (prevSid && prevSid !== hls.session_id) {
          api.stopHlsSession(prevSid).catch(() => {});
        }
      } catch {
        flashBanner('quality', 'Audio track unavailable for direct cloud video');
        setIsBuffering(false);
      } finally {
        setSwitchingQuality(false);
        clearBannerSoon(1200);
      }
    },
    [request, wakeHud, displayTime, selectedQuality, flashBanner, clearBannerSoon]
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

  const handleSelectQuality = useCallback(
    async (qualityId: QualityId) => {
      if (!request) return;
      setQualityMenuOpen(false);
      wakeHud();

      const opt = QUALITY_OPTIONS.find((q) => q.id === qualityId) || QUALITY_OPTIONS[0];
      const resumeAt = Math.max(0, Math.floor(displayTime));

      if (request.isLocalFile || !request.videoId) {
        setSelectedQuality('source');
        setActiveQualityLabel('Original');
        setQualityNote('Saved offline on phone (Original quality)');
        flashBanner('quality', 'Original quality (Offline)');
        clearBannerSoon(1200);
        return;
      }

      if (qualityId === 'source') {
        const prevSid = hlsSessionIdRef.current;
        hlsSessionIdRef.current = null;
        setHlsSessionId(null);
        setStreamOffsetSec(0);
        setCurrentTime(resumeAt);
        pendingSeekRef.current = resumeAt > 2 ? resumeAt : null;
        setIsBuffering(true);
        setResolvedUri(request.uri);
        setSelectedQuality('source');
        setActiveQualityLabel('Original');
        setQualityNote(null);
        flashBanner('quality', 'Quality: Original');
        clearBannerSoon(1100);
        if (prevSid) {
          api.stopHlsSession(prevSid).catch(() => {});
        }
        return;
      }

      setSwitchingQuality(true);
      setIsBuffering(true);
      flashBanner('quality', `Switching to ${opt.label}...`);
      try {
        const hls = await api.startLocalHls(request.videoId, {
          startSeconds: resumeAt,
          quality: qualityId,
          audioTrack: selectedAudioTrack ?? undefined,
        });
        const prevSid = hlsSessionIdRef.current;
        hlsSessionIdRef.current = hls.session_id;
        setHlsSessionId(hls.session_id);
        setStreamOffsetSec(resumeAt);
        setCurrentTime(0);
        pendingSeekRef.current = null;
        if (hls.duration_seconds > 0) setKnownDurationSec(hls.duration_seconds);
        setResolvedUri(buildHlsPlaylistUrl(hls.playlist_url, `${qualityId}-${Date.now()}`));
        setSelectedQuality(qualityId);
        const resolvedTag = hls.quality === 'source' ? 'Original' : hls.quality || opt.shortLabel;
        setActiveQualityLabel(qualityId === 'auto' ? `Auto (${resolvedTag})` : opt.shortLabel);
        setQualityNote(null);
        flashBanner('quality', `Quality: ${qualityId === 'auto' ? `Auto · ${resolvedTag}` : opt.label}`);
        if (prevSid && prevSid !== hls.session_id) {
          api.stopHlsSession(prevSid).catch(() => {});
        }
      } catch {
        // Cloud-only video (no local server file) -> gracefully stick to Original stream
        const prevSid = hlsSessionIdRef.current;
        hlsSessionIdRef.current = null;
        setHlsSessionId(null);
        setStreamOffsetSec(0);
        pendingSeekRef.current = resumeAt > 2 ? resumeAt : null;
        setResolvedUri(request.uri);
        setSelectedQuality('source');
        setActiveQualityLabel('Original');
        setQualityNote('Cloud video streams in Original quality');
        flashBanner('quality', 'Original quality (Cloud video)');
        setIsBuffering(false);
        if (prevSid) {
          api.stopHlsSession(prevSid).catch(() => {});
        }
      } finally {
        setSwitchingQuality(false);
        clearBannerSoon(1400);
      }
    },
    [request, wakeHud, displayTime, flashBanner, clearBannerSoon]
  );

  const toggleOrientation = async () => {
    const next = !isLandscape;
    setIsLandscape(next);
    await ScreenOrientation.lockAsync(
      next ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP
    ).catch(() => {});
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const { locationX } = evt.nativeEvent;
          const width = Dimensions.get('window').width || 400;
          gestureRef.current = {
            mode: 'none',
            startVal: locationX < width * 0.5 ? brightnessLevel : volumeLevel,
            seekTarget: displayTime,
          };
          if (!locked && !qualityMenuOpen && !helpOpen && longPressTimerRef.current === null) {
            longPressTimerRef.current = setTimeout(() => {
              longPressTimerRef.current = null;
              if (gestureRef.current.mode === 'none') {
                setBoost2x(true);
                try {
                  player.playbackRate = 2.0;
                } catch {}
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              }
            }, 420);
          }
        },
        onPanResponderMove: (evt, gs) => {
          if (Math.abs(gs.dx) > 10 || Math.abs(gs.dy) > 10) {
            if (longPressTimerRef.current) {
              clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
          }
          if (locked || qualityMenuOpen || helpOpen) return;

          const win = Dimensions.get('window');
          if (gestureRef.current.mode === 'none') {
            if (Math.abs(gs.dx) > 18 && Math.abs(gs.dx) > Math.abs(gs.dy)) {
              gestureRef.current.mode = 'seek';
              gestureRef.current.startVal = displayTime;
            } else if (Math.abs(gs.dy) > 18 && Math.abs(gs.dy) > Math.abs(gs.dx)) {
              const isLeft = evt.nativeEvent.locationX < (win.width || 400) * 0.5;
              gestureRef.current.mode = isLeft ? 'brightness' : 'volume';
              gestureRef.current.startVal = isLeft ? brightnessLevel : volumeLevel;
            }
          }

          if (gestureRef.current.mode === 'brightness') {
            const nextB = Math.max(0.05, Math.min(1, gestureRef.current.startVal - gs.dy / 220));
            setBrightnessLevel(nextB);
            Brightness.setBrightnessAsync(nextB).catch(() => {});
            flashBanner('brightness', `Brightness ${Math.round(nextB * 100)}%`);
          } else if (gestureRef.current.mode === 'volume') {
            const nextV = Math.max(0, Math.min(1, gestureRef.current.startVal - gs.dy / 220));
            setVolumeLevel(nextV);
            try {
              player.volume = nextV;
            } catch {}
            flashBanner('volume', `Volume ${Math.round(nextV * 100)}%`);
          } else if (gestureRef.current.mode === 'seek') {
            const deltaSec = (gs.dx / Math.max(240, win.width)) * 90;
            const target = Math.max(0, Math.min(displayDuration || 99999, gestureRef.current.startVal + deltaSec));
            gestureRef.current.seekTarget = target;
            const sign = deltaSec >= 0 ? '+' : '';
            flashBanner('seek', `${formatDuration(target) || '0:00'} (${sign}${Math.round(deltaSec)}s)`);
          }
        },
        onPanResponderRelease: (evt) => {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (boost2x) {
            setBoost2x(false);
            try {
              player.playbackRate = SPEED_OPTIONS[speedIdx];
            } catch {}
            return;
          }

          const mode = gestureRef.current.mode;
          if (mode === 'seek' && !locked) {
            seekToAbsolute(gestureRef.current.seekTarget);
            clearBannerSoon();
            return;
          }
          if (mode !== 'none') {
            clearBannerSoon();
            return;
          }

          // Tap / Double-tap
          if (locked) {
            wakeHud();
            return;
          }
          const winW = Dimensions.get('window').width || 400;
          const x = evt.nativeEvent.locationX;
          const side: 'left' | 'right' | 'center' = x < winW * 0.35 ? 'left' : x > winW * 0.65 ? 'right' : 'center';
          const now = Date.now();
          if (side !== 'center' && now - lastTapRef.current.time < 300 && lastTapRef.current.side === side) {
            lastTapRef.current = { time: 0, side: 'center' };
            handleSkipBy(side === 'left' ? -10 : 10);
            return;
          }
          lastTapRef.current = { time: now, side };
          if (hudVisible) setHudVisible(false);
          else wakeHud();
        },
      }),
    [
      brightnessLevel,
      volumeLevel,
      displayTime,
      displayDuration,
      locked,
      qualityMenuOpen,
      helpOpen,
      boost2x,
      speedIdx,
      hudVisible,
      player,
      wakeHud,
      flashBanner,
      clearBannerSoon,
      seekToAbsolute,
      handleSkipBy,
    ]
  );

  if (!request) return null;

  const pct = displayDuration > 0 ? Math.min(100, Math.max(0, (displayTime / displayDuration) * 100)) : 0;
  const aspect = ASPECT_OPTIONS[aspectIdx];
  const speed = SPEED_OPTIONS[speedIdx];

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

        {/* Full-screen Gesture Layer */}
        <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers} />

        {/* Buffering Spinner */}
        {(isBuffering || switchingQuality) && (
          <View style={styles.centerOverlay} pointerEvents="none">
            <View style={styles.bannerPill}>
              <ActivityIndicator size="small" color="#fafafa" />
              <Text style={styles.bannerText}>{switchingQuality ? 'Changing quality...' : 'Buffering...'}</Text>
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

        {/* Gesture / Quality Visual Indicator */}
        {hudBanner && (
          <View style={styles.centerOverlay} pointerEvents="none">
            <View style={styles.bannerPill}>
              {hudBanner.kind === 'brightness' && <Sun size={16} color="#fafafa" />}
              {hudBanner.kind === 'volume' && <Volume2 size={16} color="#fafafa" />}
              {hudBanner.kind === 'quality' && <SlidersHorizontal size={15} color="#fafafa" />}
              <Text style={styles.bannerText}>{hudBanner.text}</Text>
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

        {/* Synchronized Top HUD */}
        {!locked && hudVisible && (
          <View style={styles.topBar}>
            <TouchableOpacity onPress={onClose} style={styles.iconPill} accessibilityLabel="Close player">
              <ArrowLeft size={20} color="#fafafa" />
            </TouchableOpacity>

            <View style={styles.titleWrap}>
              <Text numberOfLines={1} style={styles.title}>
                {request.title}
              </Text>
              {request.subtitle ? (
                <Text numberOfLines={1} style={styles.subtitle}>
                  {request.subtitle}
                </Text>
              ) : null}
            </View>

            <View style={styles.topActions}>
              {request.downloadUrl && onStartDownload && (
                <TouchableOpacity
                  onPress={() => onStartDownload(request.downloadUrl!, request.title)}
                  style={styles.iconPill}
                  accessibilityLabel="Download offline"
                >
                  <Download size={18} color="#fafafa" />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => {
                  setAspectIdx((i) => (i + 1) % ASPECT_OPTIONS.length);
                  wakeHud();
                }}
                style={styles.chipBtn}
              >
                <Maximize2 size={14} color="#fafafa" />
                <Text style={styles.chipText}>{aspect.label}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setQualityMenuOpen(false);
                  setHelpOpen(true);
                }}
                style={styles.iconPill}
                accessibilityLabel="Controls help"
              >
                <CircleHelp size={18} color="#fafafa" />
              </TouchableOpacity>
              <TouchableOpacity onPress={toggleOrientation} style={styles.iconPill} accessibilityLabel="Rotate screen">
                <RotateCw size={17} color="#fafafa" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setLocked(true)} style={styles.iconPill} accessibilityLabel="Lock screen">
                <Lock size={17} color="#fafafa" />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Synchronized Bottom HUD */}
        {!locked && hudVisible && (
          <View style={styles.bottomBar}>
            {/* Interactive Seekbar */}
            <TouchableOpacity
              activeOpacity={1}
              onLayout={(e) => {
                seekBarWidthRef.current = e.nativeEvent.layout.width || 260;
              }}
              onPress={(e) => {
                if (!displayDuration) return;
                const ratio = Math.max(0, Math.min(1, e.nativeEvent.locationX / seekBarWidthRef.current));
                seekToAbsolute(ratio * displayDuration);
                wakeHud();
              }}
              style={styles.seekHitArea}
            >
              <View style={styles.seekTrack}>
                <View style={[styles.seekFill, { width: `${pct}%` }]} />
              </View>
            </TouchableOpacity>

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

                <TouchableOpacity
                  onPress={() => handleSkipBy(-10)}
                  style={styles.skipBtn}
                  accessibilityLabel="Rewind 10 seconds"
                >
                  <RotateCcw size={13} color="#fafafa" />
                  <Text style={styles.skipText}>10s</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => handleSkipBy(10)}
                  style={styles.skipBtn}
                  accessibilityLabel="Forward 10 seconds"
                >
                  <RotateCw size={13} color="#fafafa" />
                  <Text style={styles.skipText}>10s</Text>
                </TouchableOpacity>

                <Text style={styles.timeText}>
                  {formatDuration(displayTime) || '0:00'} / {formatDuration(displayDuration) || '0:00'}
                </Text>
              </View>

              <View style={styles.bottomRight}>
                {request?.audioTracks && request.audioTracks.length > 1 && (
                  <TouchableOpacity
                    onPress={() => {
                      setHelpOpen(false);
                      setQualityMenuOpen(false);
                      setAudioMenuOpen(true);
                      setHudVisible(true);
                    }}
                    style={styles.chipBtn}
                    accessibilityLabel="Audio tracks"
                  >
                    <Languages size={13} color="#fafafa" />
                    <Text style={styles.chipText}>Audio</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={() => {
                    setHelpOpen(false);
                    setAudioMenuOpen(false);
                    setQualityMenuOpen(true);
                    setHudVisible(true);
                  }}
                  style={styles.chipBtn}
                  accessibilityLabel="Video quality"
                >
                  <SlidersHorizontal size={13} color="#fafafa" />
                  <Text style={styles.chipText}>{activeQualityLabel}</Text>
                </TouchableOpacity>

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
        )}

        {/* Beginner-Friendly Quality Picker Overlay */}
        {qualityMenuOpen && (
          <View style={styles.overlayBackdrop}>
            <View style={styles.overlayCard}>
              <View style={styles.overlayHeader}>
                <View style={styles.overlayTitleRow}>
                  <SlidersHorizontal size={16} color="#fafafa" />
                  <Text style={styles.overlayTitle}>Video Quality</Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setQualityMenuOpen(false);
                    wakeHud();
                  }}
                  style={styles.overlayClose}
                >
                  <X size={18} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              {qualityNote ? <Text style={styles.qualityNote}>{qualityNote}</Text> : null}

              <View style={styles.qualityList}>
                {QUALITY_OPTIONS.map((opt) => {
                  const active = selectedQuality === opt.id;
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      onPress={() => handleSelectQuality(opt.id)}
                      style={[styles.qualityRow, active && styles.qualityRowActive]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>
                          {opt.label}
                        </Text>
                        <Text style={styles.qualityDesc}>{opt.desc}</Text>
                      </View>
                      {active ? <Check size={16} color="#fafafa" /> : null}
                    </TouchableOpacity>
                  );
                })}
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
                    wakeHud();
                  }}
                  style={styles.overlayClose}
                >
                  <X size={18} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={styles.helpList}>
                <Text style={styles.helpItem}>• Tap -10s / +10s or double-tap left/right to skip</Text>
                <Text style={styles.helpItem}>• Swipe left side up or down for Brightness</Text>
                <Text style={styles.helpItem}>• Swipe right side up or down for Volume</Text>
                <Text style={styles.helpItem}>• Drag across the screen to jump forward/back</Text>
                <Text style={styles.helpItem}>• Press and hold anywhere for 2x fast playback</Text>
                <Text style={styles.helpItem}>• Tap the Quality button at bottom right for HD / Data Saver</Text>
              </View>
            </View>
          </View>
        )}

        {/* Embedded Audio Track Picker Overlay */}
        {audioMenuOpen && request?.audioTracks && (
          <View style={styles.overlayBackdrop}>
            <View style={styles.overlayCard}>
              <View style={styles.overlayHeader}>
                <View style={styles.overlayTitleRow}>
                  <Languages size={16} color="#fafafa" />
                  <Text style={styles.overlayTitle}>Audio Track</Text>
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

              <View style={styles.qualityList}>
                {request.audioTracks.map((trk, i) => {
                  const active = (selectedAudioTrack ?? request.audioTracks?.[0]?.index) === trk.index;
                  const title =
                    trk.title || trk.language?.toUpperCase() || `Audio Track ${i + 1}`;
                  const desc = [trk.language?.toUpperCase(), trk.codec?.toUpperCase(), trk.channels ? `${trk.channels}ch` : '']
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <TouchableOpacity
                      key={trk.index}
                      onPress={() => handleSelectAudioTrack(trk.index)}
                      style={[styles.qualityRow, active && styles.qualityRowActive]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>
                          {title}
                        </Text>
                        {desc ? <Text style={styles.qualityDesc}>{desc}</Text> : null}
                      </View>
                      {active ? <Check size={16} color="#fafafa" /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* Netflix-Style Next Episode Countdown Card */}
        {showNextEpisodeCard && request?.nextEpisode && (
          <View style={styles.nextCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.nextEyebrow}>
                  {autoplayNextEnabled ? `Next Episode in ${nextCountdown}s` : 'Up Next'}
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
  skipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 34,
    paddingHorizontal: 9,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  skipText: {
    color: '#fafafa',
    fontSize: 11,
    fontWeight: '700',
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
  chipText: {
    color: '#fafafa',
    fontSize: 12,
    fontWeight: '700',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 20,
    backgroundColor: 'rgba(0,0,0,0.72)',
    gap: 10,
  },
  seekHitArea: {
    paddingVertical: 10,
  },
  seekTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    overflow: 'hidden',
  },
  seekFill: {
    height: '100%',
    backgroundColor: '#fafafa',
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
  qualityNote: {
    color: '#a1a1aa',
    fontSize: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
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
