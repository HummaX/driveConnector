import { Dimensions, PanResponder } from 'react-native';
import { VideoPlayer } from 'expo-video';
import * as Haptics from 'expo-haptics';
import { formatDuration } from '../../utils/format';
import {
  computeCumulativeSkip,
  computeHorizontalSeek,
  computeVerticalLevel,
  SkipComboState,
} from '../../utils/playerGestures';
import { HudBannerState, SPEED_OPTIONS } from './playerTypes';

export interface PlayerGestureLiveState {
  locked: boolean;
  audioMenuOpen: boolean;
  helpOpen: boolean;
  moreMenuOpen: boolean;
  bookmarksOpen: boolean;
  boost2x: boolean;
  speedIdx: number;
  hudVisible: boolean;
  applyBrightness: (nextB: number, flush?: boolean) => void;
  applyVolume: (nextV: number, flush?: boolean) => void;
  seekToAbsolute: (sec: number) => void;
  handleSkipBy: (delta: number, cumulativeTotalSec?: number) => void;
  wakeHud: () => void;
  flashBanner: (kind: HudBannerState['kind'], text: string, progress?: number) => void;
  clearBannerSoon: (delayMs?: number) => void;
}

interface BuildPanResponderParams {
  live: React.MutableRefObject<PlayerGestureLiveState>;
  playerRef: React.MutableRefObject<VideoPlayer>;
  brightnessRef: React.MutableRefObject<number>;
  volumeRef: React.MutableRefObject<number>;
  displayTimeRef: React.MutableRefObject<number>;
  displayDurationRef: React.MutableRefObject<number>;
  gestureRef: React.MutableRefObject<{
    mode: 'none' | 'brightness' | 'volume' | 'seek';
    startX: number;
    startVal: number;
    seekTarget: number;
  }>;
  longPressTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  hudTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  lastTapRef: React.MutableRefObject<{ time: number; side: 'left' | 'right' | 'center' }>;
  setBoost2x: (v: boolean) => void;
  setHudVisible: (v: boolean) => void;
}

/** Builds a permanent PanResponder instance reading live refs so active drags never drop. */
export function buildPlayerPanResponder(p: BuildPanResponderParams) {
  let boost2xActive = false;
  let skipCombo: SkipComboState = { side: null, totalSec: 0, expiresAt: 0 };

  const stopBoostIfActive = () => {
    const cur = p.live.current;
    if (boost2xActive || cur.boost2x) {
      boost2xActive = false;
      p.setBoost2x(false);
      try {
        if (p.playerRef.current) p.playerRef.current.playbackRate = SPEED_OPTIONS[cur.speedIdx];
      } catch {}
      return true;
    }
    return false;
  };

  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (evt) => {
      const pageX = Number.isFinite(evt.nativeEvent.pageX) ? evt.nativeEvent.pageX : evt.nativeEvent.locationX;
      const width = Dimensions.get('window').width || 400;
      const isLeft = pageX < width * 0.5;
      p.gestureRef.current = {
        mode: 'none',
        startX: pageX,
        startVal: isLeft ? p.brightnessRef.current : p.volumeRef.current,
        seekTarget: p.displayTimeRef.current,
      };
      const cur = p.live.current;
      if (
        !cur.locked &&
        !cur.audioMenuOpen &&
        !cur.helpOpen &&
        !cur.moreMenuOpen &&
        !cur.bookmarksOpen &&
        p.longPressTimerRef.current === null
      ) {
        p.longPressTimerRef.current = setTimeout(() => {
          p.longPressTimerRef.current = null;
          if (p.gestureRef.current.mode === 'none') {
            boost2xActive = true;
            p.setBoost2x(true);
            p.setHudVisible(false);
            try {
              if (p.playerRef.current) p.playerRef.current.playbackRate = 2.0;
            } catch {}
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
          }
        }, 320);
      }
    },
    onPanResponderMove: (_evt, gs) => {
      if (boost2xActive) return;
      if (Math.abs(gs.dx) > 10 || Math.abs(gs.dy) > 10) {
        if (p.longPressTimerRef.current) {
          clearTimeout(p.longPressTimerRef.current);
          p.longPressTimerRef.current = null;
        }
      }
      const cur = p.live.current;
      if (cur.locked || cur.audioMenuOpen || cur.helpOpen || cur.moreMenuOpen || cur.bookmarksOpen) return;
      const win = Dimensions.get('window');
      const winW = win.width || 400;
      const winH = win.height || 400;
      if (p.gestureRef.current.mode === 'none') {
        if (Math.abs(gs.dy) > 14 && Math.abs(gs.dy) > Math.abs(gs.dx) * 1.15) {
          const isLeft = p.gestureRef.current.startX < winW * 0.5;
          p.gestureRef.current.mode = isLeft ? 'brightness' : 'volume';
          p.gestureRef.current.startVal = isLeft ? p.brightnessRef.current : p.volumeRef.current;
        } else if (Math.abs(gs.dx) > 16 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.15) {
          p.gestureRef.current.mode = 'seek';
          p.gestureRef.current.startVal = p.displayTimeRef.current;
          p.gestureRef.current.seekTarget = p.displayTimeRef.current;
        }
      }
      if (p.gestureRef.current.mode === 'brightness') {
        const nextB = computeVerticalLevel(p.gestureRef.current.startVal, gs.dy, winH, 0.02, 1);
        cur.applyBrightness(nextB, false);
        cur.flashBanner('brightness', `Brightness ${Math.round(nextB * 100)}%`, nextB);
      } else if (p.gestureRef.current.mode === 'volume') {
        const nextV = computeVerticalLevel(p.gestureRef.current.startVal, gs.dy, winH, 0, 1);
        cur.applyVolume(nextV, false);
        cur.flashBanner('volume', `Volume ${Math.round(nextV * 100)}%`, nextV);
      } else if (p.gestureRef.current.mode === 'seek') {
        const dur = p.displayDurationRef.current;
        const { targetSec, deltaSec } = computeHorizontalSeek(p.gestureRef.current.startVal, gs.dx, winW, dur);
        p.gestureRef.current.seekTarget = targetSec;
        const sign = deltaSec >= 0 ? '+' : '';
        cur.flashBanner('seek', `${formatDuration(targetSec) || '0:00'} (${sign}${Math.round(deltaSec)}s)`, dur > 0 ? targetSec / dur : undefined);
      }
    },
    onPanResponderRelease: (evt) => {
      if (p.longPressTimerRef.current) {
        clearTimeout(p.longPressTimerRef.current);
        p.longPressTimerRef.current = null;
      }
      const cur = p.live.current;
      const mode = p.gestureRef.current.mode;
      p.gestureRef.current.mode = 'none';
      if (stopBoostIfActive()) {
        if (mode !== 'none') cur.clearBannerSoon(150);
        return;
      }
      if (cur.bookmarksOpen) return;
      if (mode === 'brightness') {
        cur.applyBrightness(p.brightnessRef.current, true);
        return cur.clearBannerSoon();
      }
      if (mode === 'volume') {
        cur.applyVolume(p.volumeRef.current, true);
        return cur.clearBannerSoon();
      }
      if (mode === 'seek' && !cur.locked) {
        cur.seekToAbsolute(p.gestureRef.current.seekTarget);
        return cur.clearBannerSoon(300);
      }
      if (cur.locked) return cur.wakeHud();
      const winW = Dimensions.get('window').width || 400;
      const pageX = Number.isFinite(evt.nativeEvent.pageX) ? evt.nativeEvent.pageX : evt.nativeEvent.locationX;
      const side: 'left' | 'right' | 'center' = pageX < winW * 0.35 ? 'left' : pageX > winW * 0.65 ? 'right' : 'center';
      const now = Date.now();
      const inCombo = side !== 'center' && skipCombo.side === side && now <= skipCombo.expiresAt;
      const isDoubleTap = side !== 'center' && now - p.lastTapRef.current.time < 320 && p.lastTapRef.current.side === side;
      if (inCombo || isDoubleTap) {
        skipCombo = computeCumulativeSkip(skipCombo, side, now, 10, 750);
        p.lastTapRef.current = { time: now, side };
        return cur.handleSkipBy(side === 'left' ? -10 : 10, skipCombo.totalSec);
      }
      skipCombo = { side: null, totalSec: 0, expiresAt: 0 };
      p.lastTapRef.current = { time: now, side };
      if (cur.hudVisible) {
        if (p.hudTimerRef.current) clearTimeout(p.hudTimerRef.current);
        p.setHudVisible(false);
      } else {
        cur.wakeHud();
      }
    },
    onPanResponderTerminate: () => {
      if (p.longPressTimerRef.current) {
        clearTimeout(p.longPressTimerRef.current);
        p.longPressTimerRef.current = null;
      }
      const cur = p.live.current;
      stopBoostIfActive();
      const mode = p.gestureRef.current.mode;
      p.gestureRef.current.mode = 'none';
      if (mode === 'brightness') cur.applyBrightness(p.brightnessRef.current, true);
      if (mode === 'volume') cur.applyVolume(p.volumeRef.current, true);
      if (mode !== 'none') cur.clearBannerSoon();
    },
  });
}
