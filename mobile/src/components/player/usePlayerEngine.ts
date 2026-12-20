import { useEffect, useMemo, useRef, useState } from 'react';
import { VideoPlayer, VideoSource, useVideoPlayer } from 'expo-video';
import * as Brightness from 'expo-brightness';
import * as ScreenOrientation from 'expo-screen-orientation';
import { PlayerLaunchRequest } from '../../types';
import { api } from '../../services/api';
import { getAuthToken } from '../../services/authStorage';
import { getServerUrl } from '../../services/serverConfig';
import { nativeBrowserBridge } from '../../services/nativeBrowserBridge';
import { resolveInitialBrightness, isPortraitVideoRequest } from '../../utils/playerGestures';
import { HudBannerState, SPEED_OPTIONS } from './playerTypes';

interface UsePlayerEngineParams {
  request: PlayerLaunchRequest | null;
  resolvedUri: string;
  speedIdx: number;
  volumeRef: React.MutableRefObject<number>;
  brightnessRef: React.MutableRefObject<number>;
  brightnessFallbackActiveRef: React.MutableRefObject<boolean>;
  hlsSessionIdRef: React.MutableRefObject<string | null>;
  pendingSeekRef: React.MutableRefObject<number | null>;
  bufferShowTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  bannerTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  longPressTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  playStartRef: React.MutableRefObject<number>;
  startupReportedRef: React.MutableRefObject<boolean>;
  hudBannerRef: React.MutableRefObject<HudBannerState | null>;
  gestureModeRef: React.MutableRefObject<{ mode: 'none' | 'brightness' | 'volume' | 'seek' }>;
  lastBannerKeyRef: React.MutableRefObject<string>;
  isScrubbingRef: React.MutableRefObject<boolean>;
  seekSettleUntilRef: React.MutableRefObject<number>;
  streamOffsetSecRef: React.MutableRefObject<number>;
  durationRef: React.MutableRefObject<number>;
  displayTimeRef: React.MutableRefObject<number>;
  displayDurationRef: React.MutableRefObject<number>;
  hudVisibleRef: React.MutableRefObject<boolean>;
  hasSubtitleCuesRef: React.MutableRefObject<boolean>;
  lastUiTimeCommitRef: React.MutableRefObject<number>;
  lastCommittedBufRef: React.MutableRefObject<number>;
  lastBufSampleRef: React.MutableRefObject<{ t: number; pos: number }>;
  requestRef: React.MutableRefObject<PlayerLaunchRequest | null>;
  playerRef: React.MutableRefObject<VideoPlayer>;
  setIsLandscape: (v: boolean) => void;
  setDimOverlayOpacity: (v: number) => void;
  setIsPlaying: (v: boolean) => void;
  setIsBuffering: (v: boolean) => void;
  setHudBanner: (v: HudBannerState | null) => void;
  setDuration: (v: number) => void;
  setCurrentTime: (v: number) => void;
  setBufferedTime: (v: number) => void;
  setClientSpeedBps: React.Dispatch<React.SetStateAction<number>>;
  onClose?: () => void;
}

/** Manages expo-video player initialization, listeners, screen orientation, wake lock, and HLS cleanup. */
export function usePlayerEngine(p: UsePlayerEngineParams) {
  const isPlayerOpen = Boolean(p.request);
  const reqUri = p.request?.uri || '';
  const activeUri = p.resolvedUri || reqUri;
  const isLocalFile = Boolean(p.request?.isLocalFile) || /^(?:file|content):\/\//i.test(activeUri);
  const isLocalFileRef = useRef(isLocalFile);
  isLocalFileRef.current = isLocalFile;

  const [detectedPortrait, setDetectedPortrait] = useState<boolean | null>(null);
  const [dimsReady, setDimsReady] = useState<boolean>(true);
  const hasExplicitDims = Boolean(p.request?.width && p.request?.height);

  useEffect(() => {
    setDetectedPortrait(null);
    if (!isPlayerOpen || !isLocalFile || hasExplicitDims || !activeUri) {
      setDimsReady(true);
      return;
    }
    let cancelled = false;
    setDimsReady(false);
    const fallbackTimer = setTimeout(() => {
      if (!cancelled) setDimsReady(true);
    }, 220);
    nativeBrowserBridge
      .getVideoDimensions(activeUri)
      .then((dims) => {
        if (!cancelled && dims && dims.width > 0 && dims.height > 0) {
          setDetectedPortrait(dims.height > dims.width);
        }
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(fallbackTimer);
        if (!cancelled) setDimsReady(true);
      });
    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
    };
  }, [isPlayerOpen, isLocalFile, hasExplicitDims, activeUri]);

  useEffect(() => {
    if (isLocalFile) {
      if (p.bufferShowTimerRef.current) {
        clearTimeout(p.bufferShowTimerRef.current);
        p.bufferShowTimerRef.current = null;
      }
      p.setIsBuffering(false);
    }
  }, [isLocalFile, activeUri]);

  const isPortrait = detectedPortrait !== null ? detectedPortrait : isPortraitVideoRequest(p.request);

  useEffect(() => {
    if (!isPlayerOpen) return;
    let activeInit = true;
    nativeBrowserBridge.setKeepScreenOn(true);
    p.setDimOverlayOpacity(0);
    p.brightnessFallbackActiveRef.current = false;

    (async () => {
      try {
        const nativeB = await nativeBrowserBridge.getActualSystemBrightness().catch(() => -1);
        if (!activeInit) return;
        if (nativeB >= 0) {
          p.brightnessRef.current = resolveInitialBrightness(nativeB, -1, 0.35);
          return;
        }
        const sysB = await Brightness.getSystemBrightnessAsync().catch(() => -1);
        const appB = sysB < 0 ? await Brightness.getBrightnessAsync().catch(() => -1) : -1;
        if (!activeInit) return;
        p.brightnessRef.current = resolveInitialBrightness(sysB, appB, 0.35);
      } catch {
        // keep default 0.35
      }
    })();

    return () => {
      activeInit = false;
      nativeBrowserBridge.setKeepScreenOn(false);
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      Brightness.restoreSystemBrightnessAsync().catch(() => {});
    };
  }, [isPlayerOpen]);

  useEffect(() => {
    if (!isPlayerOpen || !dimsReady) return;
    ScreenOrientation.lockAsync(
      isPortrait
        ? ScreenOrientation.OrientationLock.PORTRAIT_UP
        : ScreenOrientation.OrientationLock.LANDSCAPE
    ).catch(() => {});
    p.setIsLandscape(!isPortrait);
  }, [isPlayerOpen, isPortrait, dimsReady]);

  useEffect(() => {
    if (!p.request) return;
    return () => {
      const activeSid = p.hlsSessionIdRef.current;
      if (activeSid) {
        p.hlsSessionIdRef.current = null;
        api.stopHlsSession(activeSid).catch(() => {});
      }
      if (p.bannerTimerRef.current) clearTimeout(p.bannerTimerRef.current);
      if (p.bufferShowTimerRef.current) {
        clearTimeout(p.bufferShowTimerRef.current);
        p.bufferShowTimerRef.current = null;
      }
      if (p.longPressTimerRef.current) {
        clearTimeout(p.longPressTimerRef.current);
        p.longPressTimerRef.current = null;
      }
    };
  }, [p.request]);

  const spriteHeaders = useMemo(() => {
    const token = getAuthToken();
    const serverBase = getServerUrl().replace(/\/+$/, '');
    const merged: Record<string, string> = { ...(p.request?.headers || {}) };
    if (token && serverBase) {
      merged.Authorization = `Bearer ${token}`;
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
  }, [p.request?.videoId, p.request?.headers]);

  const videoSource: VideoSource = useMemo(() => {
    if (!p.resolvedUri) return null;
    const token = getAuthToken();
    const serverBase = getServerUrl().replace(/\/+$/, '');
    const mergedHeaders: Record<string, string> = { ...(p.request?.headers || {}) };
    if (token && serverBase && p.resolvedUri.startsWith(serverBase)) {
      mergedHeaders.Authorization = `Bearer ${token}`;
    }
    if (Object.keys(mergedHeaders).length > 0) {
      return { uri: p.resolvedUri, headers: mergedHeaders };
    }
    return p.resolvedUri;
  }, [p.resolvedUri, p.request?.headers]);

  const player = useVideoPlayer(videoSource, (inst) => {
    inst.loop = false;
    inst.timeUpdateEventInterval = 0.25;
    try {
      inst.bufferOptions = {
        preferredForwardBufferDuration: 60,
        minBufferForPlayback: 1.5,
        maxBufferBytes: 64 * 1024 * 1024,
        prioritizeTimeOverSizeThreshold: false,
      };
    } catch {
      // ignore if platform does not support bufferOptions
    }
    inst.volume = p.volumeRef.current;
    inst.muted = p.volumeRef.current <= 0.005;
    inst.playbackRate = SPEED_OPTIONS[p.speedIdx];
    inst.play();
  });

  p.requestRef.current = p.request;
  p.playerRef.current = player;

  useEffect(() => {
    if (!player) return;
    const applyReadyState = () => {
      if (p.bufferShowTimerRef.current) {
        clearTimeout(p.bufferShowTimerRef.current);
        p.bufferShowTimerRef.current = null;
      }
      p.setIsBuffering(false);
      if (player.duration > 0) p.setDuration(player.duration);
      try {
        player.volume = p.volumeRef.current;
        player.muted = p.volumeRef.current <= 0.005;
      } catch {}
      if (p.pendingSeekRef.current !== null && !p.hlsSessionIdRef.current) {
        const target = p.pendingSeekRef.current;
        p.pendingSeekRef.current = null;
        try {
          player.currentTime = target;
        } catch {}
      }
    };
    if (player.status === 'readyToPlay') {
      applyReadyState();
    }
    const s1 = player.addListener('playingChange', (ev) => {
      p.setIsPlaying(ev.isPlaying);
      if (ev.isPlaying) {
        if (p.bufferShowTimerRef.current) {
          clearTimeout(p.bufferShowTimerRef.current);
          p.bufferShowTimerRef.current = null;
        }
        p.setIsBuffering(false);
        const curReq = p.requestRef.current;
        if (curReq?.videoId && !p.startupReportedRef.current) {
          p.startupReportedRef.current = true;
          api
            .reportPlaybackTelemetry({
              video_id: curReq.videoId,
              startup_ms: Math.max(0, Date.now() - p.playStartRef.current),
              rebuffer_count: 0,
              quality: 'source',
              platform: 'android',
            })
            .catch(() => {});
        }
      }
    });
    const s2 = player.addListener('statusChange', (ev) => {
      const curReq = p.requestRef.current;
      if (ev.status === 'loading') {
        if (isLocalFileRef.current) {
          p.setIsBuffering(false);
          return;
        }
        if (p.bufferShowTimerRef.current) clearTimeout(p.bufferShowTimerRef.current);
        p.bufferShowTimerRef.current = setTimeout(() => {
          p.bufferShowTimerRef.current = null;
          p.setIsBuffering(true);
          const curBanner = p.hudBannerRef.current;
          if (p.gestureModeRef.current.mode === 'none' && (curBanner?.kind === 'seek' || curBanner?.kind === 'skip')) {
            if (p.bannerTimerRef.current) {
              clearTimeout(p.bannerTimerRef.current);
              p.bannerTimerRef.current = null;
            }
            p.lastBannerKeyRef.current = '';
            p.setHudBanner(null);
          }
        }, 180);
        if (curReq?.videoId && p.startupReportedRef.current) {
          api.reportPlaybackTelemetry({ video_id: curReq.videoId, rebuffer_count: 1, quality: 'source', platform: 'android' }).catch(() => {});
        }
      } else if (ev.status === 'error') {
        if (p.bufferShowTimerRef.current) {
          clearTimeout(p.bufferShowTimerRef.current);
          p.bufferShowTimerRef.current = null;
        }
        p.setIsBuffering(false);
        if (curReq?.videoId) {
          api.reportPlaybackTelemetry({ video_id: curReq.videoId, error_message: 'Android player error', quality: 'source', platform: 'android' }).catch(() => {});
        }
        if (curReq?.onFallbackToWebPlayer && !p.startupReportedRef.current) {
          const fallback = curReq.onFallbackToWebPlayer;
          p.onClose?.();
          fallback();
          return;
        }
      } else if (ev.status === 'readyToPlay') {
        applyReadyState();
      }
    });
    const s3 = player.addListener('timeUpdate', (ev) => {
      const now = Date.now();
      if (p.isScrubbingRef.current || p.gestureModeRef.current.mode === 'seek' || now < p.seekSettleUntilRef.current) return;
      const nextSec = ev.currentTime || 0;
      p.displayTimeRef.current = p.hlsSessionIdRef.current ? p.streamOffsetSecRef.current + nextSec : nextSec;
      if (p.hudVisibleRef.current || p.hasSubtitleCuesRef.current || now - p.lastUiTimeCommitRef.current >= 1000) {
        p.lastUiTimeCommitRef.current = now;
        p.setCurrentTime(nextSec);
      }
      if (player.duration > 0 && Math.abs(player.duration - p.durationRef.current) > 0.5) p.setDuration(player.duration);
      const bufPos = Math.max(0, Number(ev.bufferedPosition || 0));
      if (Math.abs(bufPos - p.lastCommittedBufRef.current) >= 0.5) {
        p.lastCommittedBufRef.current = bufPos;
        p.setBufferedTime(bufPos);
      }
      const curReq = p.requestRef.current;
      const totalDur = player.duration > 0 ? player.duration : p.displayDurationRef.current;
      const fileBytes = Number(curReq?.fileSizeBytes || 0);
      if (bufPos > p.lastBufSampleRef.current.pos + 0.12 && totalDur > 0 && fileBytes > 0) {
        const dt = (now - p.lastBufSampleRef.current.t) / 1000;
        if (dt >= 0.25) {
          const deltaSec = bufPos - p.lastBufSampleRef.current.pos;
          const estBps = Math.min(250 * 1024 * 1024, Math.round((deltaSec * (fileBytes / totalDur)) / dt));
          if (estBps > 0) p.setClientSpeedBps((prev) => (prev > 0 ? Math.round(prev * 0.65 + estBps * 0.35) : estBps));
          p.lastBufSampleRef.current = { t: now, pos: bufPos };
        }
      } else if (bufPos < p.lastBufSampleRef.current.pos) {
        p.lastBufSampleRef.current = { t: now, pos: bufPos };
      } else if (now - p.lastBufSampleRef.current.t > 2800) {
        p.setClientSpeedBps((prev) => (prev > 0 ? 0 : prev));
      }
    });
    return () => {
      s1.remove();
      s2.remove();
      s3.remove();
    };
  }, [player]);

  return { player, videoSource, spriteHeaders };
}
