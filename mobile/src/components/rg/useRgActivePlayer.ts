import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { VideoSource, useVideoPlayer } from 'expo-video';
import { rgPreloadCache } from '../../services/rgPreloadCache';
import { fetchRgGifById } from '../../services/redgifs';
import { getRgMediaHeaders } from '../../utils/redgifsParser';

export function headersForRgMediaUrl(url?: string): Record<string, string> | undefined {
  if (!url || !url.toLowerCase().includes('redgifs.com')) return undefined;
  return getRgMediaHeaders();
}

interface UseRgActivePlayerArgs {
  gifId?: string;
  streamUrl: string;
  fallbackUrl: string;
  isActive: boolean;
  muted: boolean;
  fallbackDuration: number;
}

export function useRgActivePlayer({
  gifId,
  streamUrl,
  fallbackUrl,
  isActive,
  muted,
  fallbackDuration,
}: UseRgActivePlayerArgs) {
  const [activeUrl, setActiveUrl] = useState(() => rgPreloadCache.getCachedUri(streamUrl) || streamUrl);
  const [userPaused, setUserPaused] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [duration, setDuration] = useState(fallbackDuration);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const triedFallbackRef = useRef(false);
  const triedRefreshRef = useRef(false);
  const gifIdRef = useRef(gifId);
  gifIdRef.current = gifId;
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const prevActiveRef = useRef(isActive);
  const userPausedRef = useRef(false);
  userPausedRef.current = userPaused;
  const hasStartedRef = useRef(false);
  hasStartedRef.current = hasStarted;
  const playbackErrorRef = useRef<string | null>(null);
  playbackErrorRef.current = playbackError;
  const activeUrlRef = useRef(activeUrl);
  activeUrlRef.current = activeUrl;
  const fallbackUrlRef = useRef(fallbackUrl);
  fallbackUrlRef.current = fallbackUrl;
  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTime;
  const pendingResumeTimeRef = useRef<number | null>(null);
  const prevStreamUrlRef = useRef(streamUrl);

  useEffect(() => {
    const isQualitySwitch = prevStreamUrlRef.current && prevStreamUrlRef.current !== streamUrl;
    prevStreamUrlRef.current = streamUrl;
    if (isQualitySwitch && currentTimeRef.current > 0.5) {
      pendingResumeTimeRef.current = currentTimeRef.current;
    } else {
      pendingResumeTimeRef.current = null;
      setCurrentTime(0);
      setBufferedTime(0);
    }
    triedFallbackRef.current = false;
    triedRefreshRef.current = false;
    const cached = rgPreloadCache.getCachedUri(streamUrl);
    setActiveUrl(cached || streamUrl);
    setHasStarted(false);
    setPlaybackError(null);
    setIsBuffering(!cached && !userPausedRef.current);
  }, [streamUrl]);

  // Upgrade pre-mounted inactive slides silently to local file:// the instant preload finishes
  useEffect(() => {
    if (!streamUrl || activeUrl.startsWith('file://')) return;
    return rgPreloadCache.onCached((url, fileUri) => {
      if (url === streamUrl && !isActiveRef.current && !hasStartedRef.current) {
        setActiveUrl(fileUri);
        setIsBuffering(false);
      }
    });
  }, [streamUrl, activeUrl]);

  const videoSource: VideoSource = useMemo(() => {
    if (!activeUrl) return null;
    if (activeUrl.startsWith('file://')) return activeUrl;
    const headers = headersForRgMediaUrl(activeUrl);
    return headers ? { uri: activeUrl, headers } : activeUrl;
  }, [activeUrl]);

  const player = useVideoPlayer(videoSource, (p) => {
    p.loop = true;
    p.muted = !isActiveRef.current || mutedRef.current;
    p.timeUpdateEventInterval = 0.25;
    try {
      p.bufferOptions = {
        preferredForwardBufferDuration: isActiveRef.current ? 8 : 3,
        minBufferForPlayback: 0.15,
        maxBufferBytes: 8 * 1024 * 1024,
        prioritizeTimeOverSizeThreshold: false,
      };
    } catch {
      // ignore on platforms without bufferOptions
    }
    if (isActiveRef.current && !userPausedRef.current) p.play();
  });

  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = isActive;
    try {
      if (isActive && !wasActive) {
        setUserPaused(false);
        player.muted = mutedRef.current;
        player.play();
      } else if (!isActive && wasActive) {
        setUserPaused(false);
        player.pause();
        player.muted = true;
        player.currentTime = 0;
      }
    } catch {}
  }, [player, isActive]);

  useEffect(() => {
    try {
      player.muted = !isActive || muted;
    } catch {}
  }, [player, isActive, muted]);

  useEffect(() => {
    try {
      if (isActive && !userPaused) player.play();
      else player.pause();
    } catch {}
  }, [player, isActive, userPaused]);

  // Immediately pause & mute looping RG Reels when the app goes to background or screen locks
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      try {
        if (state !== 'active') {
          player.pause();
          player.muted = true;
        } else if (isActiveRef.current && !userPausedRef.current) {
          player.muted = mutedRef.current;
          player.play();
        }
      } catch {}
    });
    return () => sub.remove();
  }, [player]);

  useEffect(() => {
    const s1 = player.addListener('statusChange', (ev) => {
      if (ev.status === 'loading') {
        if (!activeUrlRef.current.startsWith('file://')) {
          setIsBuffering(true);
        }
      } else if (ev.status === 'readyToPlay') {
        setIsBuffering(false);
        setPlaybackError(null);
        if (player.duration > 0) setDuration(player.duration);
        if (pendingResumeTimeRef.current !== null && pendingResumeTimeRef.current > 0) {
          const target = pendingResumeTimeRef.current;
          pendingResumeTimeRef.current = null;
          try {
            player.currentTime = target;
            setCurrentTime(target);
          } catch {}
        }
        if (isActiveRef.current && !userPausedRef.current) {
          try {
            player.play();
          } catch {}
        } else {
          try {
            player.pause();
          } catch {}
        }
      } else if (ev.status === 'error') {
        const fb = fallbackUrlRef.current;
        if (fb && fb !== activeUrlRef.current && !triedFallbackRef.current) {
          triedFallbackRef.current = true;
          setPlaybackError(null);
          setIsBuffering(true);
          setHasStarted(false);
          setActiveUrl(fb);
        } else if (gifIdRef.current && !triedRefreshRef.current) {
          triedRefreshRef.current = true;
          setPlaybackError(null);
          setIsBuffering(true);
          const reqId = gifIdRef.current;
          fetchRgGifById(reqId)
            .then((fresh) => {
              if (!mountedRef.current || gifIdRef.current !== reqId) return;
              const freshUrl = fresh?.sdUrl || fresh?.hdUrl || '';
              if (freshUrl && freshUrl !== activeUrlRef.current) {
                setHasStarted(false);
                setActiveUrl(freshUrl);
              } else {
                setIsBuffering(false);
                setPlaybackError('Unable to load video');
              }
            })
            .catch(() => {
              if (!mountedRef.current || gifIdRef.current !== reqId) return;
              setIsBuffering(false);
              setPlaybackError('Unable to load video');
            });
        } else {
          setIsBuffering(false);
          setPlaybackError('Unable to load video');
        }
      }
    });
    const s2 = player.addListener('playingChange', (ev) => {
      if (ev.isPlaying) {
        setIsBuffering(false);
        setHasStarted(true);
        setPlaybackError(null);
      }
    });
    const s3 = player.addListener('timeUpdate', (ev) => {
      const t = Math.max(0, Number(ev.currentTime || 0));
      setCurrentTime(t);
      setBufferedTime(Math.max(0, Number(ev.bufferedPosition || 0)));
      if (t > 0.05) {
        setHasStarted(true);
        setIsBuffering(false);
      }
      if (player.duration > 0) setDuration(player.duration);
    });
    return () => {
      s1.remove();
      s2.remove();
      s3.remove();
    };
  }, [player]);

  useEffect(() => {
    if (!isActive || hasStarted || userPaused || playbackError) return;
    const timer = setTimeout(() => {
      if (!isActiveRef.current || hasStartedRef.current || userPausedRef.current || playbackErrorRef.current) return;
      const fb = fallbackUrlRef.current;
      if (fb && fb !== activeUrlRef.current && !triedFallbackRef.current) {
        triedFallbackRef.current = true;
        setHasStarted(false);
        setIsBuffering(true);
        setActiveUrl(fb);
      } else {
        try {
          player.play();
        } catch {}
      }
    }, 4000);
    return () => clearTimeout(timer);
  }, [isActive, hasStarted, userPaused, playbackError, activeUrl, player]);

  const handleRetry = useCallback(() => {
    triedFallbackRef.current = false;
    triedRefreshRef.current = false;
    setPlaybackError(null);
    setHasStarted(false);
    setIsBuffering(true);
    setUserPaused(false);
    try {
      if (activeUrlRef.current !== streamUrl) {
        setActiveUrl(streamUrl);
      } else if (videoSource) {
        player.replace(videoSource);
        player.play();
      }
    } catch {}
  }, [player, streamUrl, videoSource]);

  const seekTo = useCallback((targetSeconds: number) => {
    try {
      player.currentTime = targetSeconds;
      setCurrentTime(targetSeconds);
    } catch {}
  }, [player]);

  return {
    player,
    userPaused,
    setUserPaused,
    isBuffering,
    hasStarted,
    playbackError,
    currentTime,
    bufferedTime,
    effectiveDuration: Math.max(duration, fallbackDuration, 0.1),
    handleRetry,
    seekTo,
  };
}
