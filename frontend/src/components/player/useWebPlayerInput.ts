import { useCallback, useEffect } from 'react';

interface UseWebPlayerInputParams {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  settingsRef: React.RefObject<HTMLDivElement | null>;
  isPlaying: boolean;
  settingsOpen: boolean;
  modalBlocked?: boolean;
  volume: number;
  isMuted: boolean;
  tapTimerRef: React.MutableRefObject<number | null>;
  skipFeedbackTimerRef: React.MutableRefObject<number | null>;
  hudTimerRef: React.MutableRefObject<number | null>;
  lastTapRef: React.MutableRefObject<{ time: number; side: 'left' | 'right' | 'center' }>;
  setHudVisible: (v: boolean) => void;
  setIsFullscreen: (v: boolean) => void;
  setSettingsOpen: (v: boolean) => void;
  setSkipFeedback: (v: 'left' | 'right' | null) => void;
  getAbsoluteTime: () => number;
  seekTo: (sec: number) => void;
  applyVolume: (vol: number, muted: boolean) => void;
  toggleFullscreen: () => void;
  onClose: () => void;
}

/** Handles web player HUD auto-hide timer, fullscreen/click-outside listeners, tap-to-seek/pause, and keyboard shortcuts. */
export function useWebPlayerInput(p: UseWebPlayerInputParams) {
  const wakeHud = useCallback(() => {
    p.setHudVisible(true);
    if (p.hudTimerRef.current) window.clearTimeout(p.hudTimerRef.current);
    if (p.isPlaying && !p.settingsOpen) {
      p.hudTimerRef.current = window.setTimeout(() => p.setHudVisible(false), 3000);
    }
  }, [p.isPlaying, p.settingsOpen, p.hudTimerRef, p.setHudVisible]);

  useEffect(() => {
    if (!p.isPlaying || p.settingsOpen) {
      p.setHudVisible(true);
      if (p.hudTimerRef.current) window.clearTimeout(p.hudTimerRef.current);
    } else {
      wakeHud();
    }
    return () => {
      if (p.hudTimerRef.current) window.clearTimeout(p.hudTimerRef.current);
    };
  }, [p.isPlaying, p.settingsOpen, wakeHud, p.hudTimerRef, p.setHudVisible]);

  useEffect(() => {
    const onFullscreen = () => p.setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreen);
    const vid = p.videoRef.current;
    const onWebkitBegin = () => p.setIsFullscreen(true);
    const onWebkitEnd = () => p.setIsFullscreen(false);
    vid?.addEventListener('webkitbeginfullscreen', onWebkitBegin);
    vid?.addEventListener('webkitendfullscreen', onWebkitEnd);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen);
      vid?.removeEventListener('webkitbeginfullscreen', onWebkitBegin);
      vid?.removeEventListener('webkitendfullscreen', onWebkitEnd);
    };
  }, [p.videoRef, p.setIsFullscreen]);

  useEffect(() => {
    if (!p.settingsOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (p.settingsRef.current && target && !p.settingsRef.current.contains(target)) p.setSettingsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [p.settingsOpen, p.settingsRef, p.setSettingsOpen]);

  const handleViewportTap = (e: React.MouseEvent<HTMLVideoElement>) => {
    wakeHud();
    if (p.settingsOpen) return p.setSettingsOpen(false);
    const vid = p.videoRef.current;
    if (!vid) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    const side: 'left' | 'right' | 'center' = xRatio < 0.35 ? 'left' : xRatio > 0.65 ? 'right' : 'center';
    const now = Date.now();
    if (p.tapTimerRef.current) {
      window.clearTimeout(p.tapTimerRef.current);
      p.tapTimerRef.current = null;
    }
    if (side !== 'center' && now - p.lastTapRef.current.time < 300 && p.lastTapRef.current.side === side) {
      p.lastTapRef.current = { time: 0, side: 'center' };
      p.seekTo(p.getAbsoluteTime() + (side === 'left' ? -10 : 10));
      p.setSkipFeedback(side);
      if (p.skipFeedbackTimerRef.current) window.clearTimeout(p.skipFeedbackTimerRef.current);
      p.skipFeedbackTimerRef.current = window.setTimeout(() => p.setSkipFeedback(null), 650);
      return;
    }
    p.lastTapRef.current = { time: now, side };
    if (side === 'center') {
      vid.paused ? vid.play().catch(() => {}) : vid.pause();
    } else {
      p.tapTimerRef.current = window.setTimeout(() => {
        p.tapTimerRef.current = null;
        const targetVid = p.videoRef.current;
        if (targetVid) targetVid.paused ? targetVid.play().catch(() => {}) : targetVid.pause();
      }, 240);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (p.modalBlocked) return;
      if (e.key === 'Escape') return p.settingsOpen ? p.setSettingsOpen(false) : p.onClose();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = (activeEl?.tagName || '').toUpperCase();
      if (activeEl?.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const vid = p.videoRef.current;
      if (!vid) return;
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') {
        e.preventDefault();
        vid.paused ? vid.play().catch(() => {}) : vid.pause();
      } else if (k === 'j') {
        e.preventDefault();
        p.seekTo(p.getAbsoluteTime() - 10);
      } else if (k === 'l') {
        e.preventDefault();
        p.seekTo(p.getAbsoluteTime() + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        p.seekTo(p.getAbsoluteTime() - 5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        p.seekTo(p.getAbsoluteTime() + 5);
      } else if (k === 'm') {
        e.preventDefault();
        p.applyVolume(p.volume, !p.isMuted);
      } else if (k === 'f') {
        e.preventDefault();
        p.toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.modalBlocked, p.seekTo, p.getAbsoluteTime, p.toggleFullscreen, p.volume, p.isMuted, p.settingsOpen, p.onClose, p.setSettingsOpen, p.videoRef, p.applyVolume]);

  return { wakeHud, handleViewportTap };
}
