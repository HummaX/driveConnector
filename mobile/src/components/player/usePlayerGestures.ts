import { useCallback, useEffect, useRef } from 'react';
import { Animated } from 'react-native';
import { VideoPlayer } from 'expo-video';
import * as Brightness from 'expo-brightness';
import * as Haptics from 'expo-haptics';
import { PlayerLaunchRequest } from '../../types';
import { api } from '../../services/api';
import { buildHlsPlaylistUrl, HudBannerState } from './playerTypes';
import { buildPlayerPanResponder, PlayerGestureLiveState } from './buildPlayerPanResponder';

interface UsePlayerGesturesParams {
  request: PlayerLaunchRequest | null;
  player: VideoPlayer;
  playerRef: React.MutableRefObject<VideoPlayer>;
  displayTime: number;
  displayDuration: number;
  streamOffsetSec: number;
  duration: number;
  locked: boolean;
  audioMenuOpen: boolean;
  helpOpen: boolean;
  moreMenuOpen: boolean;
  bookmarksOpen: boolean;
  hudVisible: boolean;
  boost2x: boolean;
  speedIdx: number;
  hudOpacity: Animated.Value;
  mountedRef: React.MutableRefObject<boolean>;
  hlsOpSeqRef: React.MutableRefObject<number>;
  hlsSessionIdRef: React.MutableRefObject<string | null>;
  brightnessRef: React.MutableRefObject<number>;
  volumeRef: React.MutableRefObject<number>;
  brightnessFallbackActiveRef: React.MutableRefObject<boolean>;
  lastBrightnessWriteRef: React.MutableRefObject<number>;
  lastVolumeWriteRef: React.MutableRefObject<number>;
  isScrubbingRef: React.MutableRefObject<boolean>;
  hudTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  longPressTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  lastTapRef: React.MutableRefObject<{ time: number; side: 'left' | 'right' | 'center' }>;
  gestureRef: React.MutableRefObject<{
    mode: 'none' | 'brightness' | 'volume' | 'seek';
    startX: number;
    startVal: number;
    seekTarget: number;
  }>;
  seekSettleUntilRef: React.MutableRefObject<number>;
  lastUiTimeCommitRef: React.MutableRefObject<number>;
  displayTimeRef: React.MutableRefObject<number>;
  displayDurationRef: React.MutableRefObject<number>;
  setDimOverlayOpacity: (v: number) => void;
  setHudVisible: (v: boolean) => void;
  setIsBuffering: (v: boolean) => void;
  setStreamOffsetSec: (v: number) => void;
  setCurrentTime: (v: number) => void;
  setKnownDurationSec: (v: number) => void;
  setResolvedUri: (v: string) => void;
  setHelpOpen: (v: boolean) => void;
  setMoreMenuOpen: (v: boolean) => void;
  setAudioMenuOpen: (v: boolean) => void;
  setBookmarksOpen: (v: boolean) => void;
  setBoost2x: (v: boolean) => void;
  onTriggerSkipRipple?: (side: 'left' | 'right', totalSec: number) => void;
  flashBanner: (kind: HudBannerState['kind'], text: string, progress?: number) => void;
  clearBannerSoon: (delayMs?: number) => void;
  onClose: () => void;
}

/** Manages brightness/volume controls, HUD auto-hide animation, seek/skip, back handling, and PanResponder. */
export function usePlayerGestures(p: UsePlayerGesturesParams) {
  const applyBrightness = useCallback((nextB: number, flush = false) => {
    p.brightnessRef.current = nextB;
    const now = Date.now();
    if (!flush && now - p.lastBrightnessWriteRef.current < 28) return;
    p.lastBrightnessWriteRef.current = now;
    if (!p.brightnessFallbackActiveRef.current) {
      Brightness.setBrightnessAsync(nextB).catch(() => {
        p.brightnessFallbackActiveRef.current = true;
        p.setDimOverlayOpacity(Math.max(0, (1 - nextB) * 0.72));
      });
    } else {
      p.setDimOverlayOpacity(Math.max(0, (1 - nextB) * 0.72));
    }
  }, []);

  const applyVolume = useCallback((nextV: number, flush = false) => {
    p.volumeRef.current = nextV;
    const now = Date.now();
    if (!flush && now - p.lastVolumeWriteRef.current < 28) return;
    p.lastVolumeWriteRef.current = now;
    try {
      const pl = p.playerRef.current;
      if (pl) {
        pl.volume = nextV;
        pl.muted = nextV <= 0.005;
      }
    } catch {}
  }, []);

  const wakeHud = useCallback(() => {
    p.setHudVisible(true);
    if (p.hudTimerRef.current) clearTimeout(p.hudTimerRef.current);
    if (!p.audioMenuOpen && !p.helpOpen && !p.moreMenuOpen && !p.bookmarksOpen && !p.isScrubbingRef.current) {
      p.hudTimerRef.current = setTimeout(() => p.setHudVisible(false), 3800);
    }
  }, [p.audioMenuOpen, p.helpOpen, p.moreMenuOpen, p.bookmarksOpen]);

  useEffect(() => {
    Animated.timing(p.hudOpacity, {
      toValue: !p.locked && p.hudVisible ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [p.hudVisible, p.locked, p.hudOpacity]);

  useEffect(() => {
    if (p.request) wakeHud();
    return () => {
      if (p.hudTimerRef.current) clearTimeout(p.hudTimerRef.current);
    };
  }, [p.request, wakeHud]);

  const seekToAbsolute = useCallback(
    (targetSeconds: number) => {
      const upperBound = p.displayDuration > 0 ? p.displayDuration : 99999;
      const clamped = Math.max(0, Math.min(upperBound, targetSeconds));
      const activeSid = p.hlsSessionIdRef.current;
      if (activeSid) {
        const localPos = clamped - p.streamOffsetSec;
        if (localPos >= 0 && p.duration > 0 && localPos <= p.duration - 2) {
          try {
            p.player.currentTime = localPos;
          } catch {}
          return;
        }
        p.setIsBuffering(true);
        const opSeq = ++p.hlsOpSeqRef.current;
        api
          .seekHlsSession(activeSid, clamped)
          .then((res) => {
            if (!p.mountedRef.current || p.hlsOpSeqRef.current !== opSeq || p.hlsSessionIdRef.current !== activeSid) return;
            p.setStreamOffsetSec(res.stream_offset_sec ?? Math.floor(clamped));
            p.setCurrentTime(0);
            if (res.duration_seconds > 0) p.setKnownDurationSec(res.duration_seconds);
            p.setResolvedUri(buildHlsPlaylistUrl(res.playlist_url, String(Date.now())));
          })
          .catch(() => {
            if (p.mountedRef.current && p.hlsOpSeqRef.current === opSeq) p.setIsBuffering(false);
          });
        return;
      }
      p.seekSettleUntilRef.current = Date.now() + 600;
      p.displayTimeRef.current = clamped;
      p.lastUiTimeCommitRef.current = Date.now();
      p.setCurrentTime(clamped);
      try {
        p.player.currentTime = clamped;
      } catch {}
    },
    [p.displayDuration, p.streamOffsetSec, p.duration, p.player]
  );

  const handleSkipBy = useCallback(
    (delta: number, cumulativeTotalSec?: number) => {
      const target = Math.max(0, Math.min(p.displayDuration || 99999, p.displayTimeRef.current + delta));
      seekToAbsolute(target);
      Haptics.selectionAsync().catch(() => {});
      const total = Math.max(Math.abs(delta), cumulativeTotalSec || Math.abs(delta));
      if (p.onTriggerSkipRipple) {
        p.onTriggerSkipRipple(delta < 0 ? 'left' : 'right', total);
      } else {
        p.flashBanner('skip', delta < 0 ? `« -${total}s` : `+${total}s »`);
        p.clearBannerSoon(750);
      }
    },
    [p.displayDuration, p.displayTimeRef, seekToAbsolute, p.onTriggerSkipRipple, p.flashBanner, p.clearBannerSoon]
  );

  const handleScrubStart = useCallback(() => {
    p.isScrubbingRef.current = true;
    if (p.hudTimerRef.current) clearTimeout(p.hudTimerRef.current);
  }, []);

  const handleScrubEnd = useCallback(
    (targetSeconds: number) => {
      p.isScrubbingRef.current = false;
      seekToAbsolute(targetSeconds);
      wakeHud();
    },
    [seekToAbsolute, wakeHud]
  );

  const handleScrubCancel = useCallback(() => {
    p.isScrubbingRef.current = false;
    wakeHud();
  }, [wakeHud]);

  const handleRequestClose = useCallback(() => {
    if (p.locked) return wakeHud();
    if (p.bookmarksOpen) {
      p.setBookmarksOpen(false);
      return wakeHud();
    }
    if (p.helpOpen) {
      p.setHelpOpen(false);
      p.setMoreMenuOpen(false);
      return wakeHud();
    }
    if (p.audioMenuOpen) {
      p.setAudioMenuOpen(false);
      return wakeHud();
    }
    if (p.moreMenuOpen) {
      p.setMoreMenuOpen(false);
      return wakeHud();
    }
    p.onClose();
  }, [p.locked, p.bookmarksOpen, p.helpOpen, p.audioMenuOpen, p.moreMenuOpen, wakeHud, p.onClose]);

  const live = useRef<PlayerGestureLiveState>({
    locked: p.locked,
    audioMenuOpen: p.audioMenuOpen,
    helpOpen: p.helpOpen,
    moreMenuOpen: p.moreMenuOpen,
    bookmarksOpen: p.bookmarksOpen,
    boost2x: p.boost2x,
    speedIdx: p.speedIdx,
    hudVisible: p.hudVisible,
    applyBrightness,
    applyVolume,
    seekToAbsolute,
    handleSkipBy,
    wakeHud,
    flashBanner: p.flashBanner,
    clearBannerSoon: p.clearBannerSoon,
  });
  live.current = {
    locked: p.locked,
    audioMenuOpen: p.audioMenuOpen,
    helpOpen: p.helpOpen,
    moreMenuOpen: p.moreMenuOpen,
    bookmarksOpen: p.bookmarksOpen,
    boost2x: p.boost2x,
    speedIdx: p.speedIdx,
    hudVisible: p.hudVisible,
    applyBrightness,
    applyVolume,
    seekToAbsolute,
    handleSkipBy,
    wakeHud,
    flashBanner: p.flashBanner,
    clearBannerSoon: p.clearBannerSoon,
  };

  const panResponder = useRef(
    buildPlayerPanResponder({
      live,
      playerRef: p.playerRef,
      brightnessRef: p.brightnessRef,
      volumeRef: p.volumeRef,
      displayTimeRef: p.displayTimeRef,
      displayDurationRef: p.displayDurationRef,
      gestureRef: p.gestureRef,
      longPressTimerRef: p.longPressTimerRef,
      hudTimerRef: p.hudTimerRef,
      lastTapRef: p.lastTapRef,
      setBoost2x: p.setBoost2x,
      setHudVisible: p.setHudVisible,
    })
  ).current;

  return { wakeHud, seekToAbsolute, handleSkipBy, handleScrubStart, handleScrubEnd, handleScrubCancel, handleRequestClose, panResponder };
}
