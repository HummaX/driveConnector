import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as ScreenOrientation from 'expo-screen-orientation';
import { PlayerLaunchRequest } from '../../types';
import { api } from '../../services/api';
import { getServerUrl } from '../../services/serverConfig';
import { parseSpriteVtt, SpriteCue } from '../../utils/spriteParser';
import { findActiveCueText, parseWebVttCues, VttCaptionCue } from '../../utils/vtt';
import { buildHlsPlaylistUrl, HudBannerState } from './playerTypes';

interface UsePlayerTracksSpritesParams {
  request: PlayerLaunchRequest | null;
  serverFetchActive: boolean;
  displayTime: number;
  displayDuration: number;
  nextDismissed: boolean;
  nextCountdown: number;
  isLandscape: boolean;
  subtitleCues: VttCaptionCue[];
  mountedRef: React.MutableRefObject<boolean>;
  requestRef: React.MutableRefObject<PlayerLaunchRequest | null>;
  hlsOpSeqRef: React.MutableRefObject<number>;
  hlsSessionIdRef: React.MutableRefObject<string | null>;
  pendingSeekRef: React.MutableRefObject<number | null>;
  displayTimeRef: React.MutableRefObject<number>;
  displayDurationRef: React.MutableRefObject<number>;
  setSpriteCues: (cues: SpriteCue[]) => void;
  setNextCountdown: React.Dispatch<React.SetStateAction<number>>;
  setAudioMenuOpen: (v: boolean) => void;
  setHlsSessionId: (id: string | null) => void;
  setStreamOffsetSec: (sec: number) => void;
  setCurrentTime: (sec: number) => void;
  setKnownDurationSec: (sec: number) => void;
  setSelectedAudioTrack: (idx: number) => void;
  setResolvedUri: (uri: string) => void;
  setSwitchingAudio: (v: boolean) => void;
  setIsBuffering: (v: boolean) => void;
  setSelectedSubtitleTrack: (idx: number | null) => void;
  setSubtitleCues: (cues: VttCaptionCue[]) => void;
  setLoadingSubtitle: (v: boolean) => void;
  setIsLandscape: (v: boolean) => void;
  wakeHud: () => void;
  flashBanner: (kind: HudBannerState['kind'], text: string, progress?: number) => void;
  clearBannerSoon: (delayMs?: number) => void;
}

/** Handles sprite polling, watch progress saving, next-episode countdown, audio/CC switching, and rotation. */
export function usePlayerTracksSprites(p: UsePlayerTracksSpritesParams) {
  useEffect(() => {
    const vid = p.request?.videoId;
    if (!vid || p.request?.isLocalFile || p.serverFetchActive) return;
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
          p.setSpriteCues(cues);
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
  }, [p.request?.videoId, p.request?.isLocalFile, p.serverFetchActive]);

  useEffect(() => {
    const vidId = p.request?.videoId;
    const driveKey = p.request?.driveProgressKey;
    if (!vidId && !driveKey) return;
    const title = p.request?.title || 'Google Drive Video';
    const posterUrl = p.request?.posterUrl || null;
    const saveCur = () => {
      const t = p.displayTimeRef.current;
      const d = p.displayDurationRef.current;
      if (t > 3) {
        if (vidId) {
          api.saveProgress(vidId, { positionSeconds: t, durationSeconds: d || undefined }).catch(() => {});
        } else if (driveKey) {
          api
            .saveContinueWatching({
              item_id: driveKey,
              title,
              position_seconds: Math.floor(t),
              duration_seconds: d ? Math.floor(d) : undefined,
              poster_url: posterUrl,
            })
            .catch(() => {});
        }
      }
    };
    const iv = setInterval(saveCur, 10000);
    return () => {
      clearInterval(iv);
      saveCur();
    };
  }, [p.request?.videoId, p.request?.driveProgressKey, p.request?.title, p.request?.posterUrl]);

  const showNextEpisodeCard = Boolean(
    p.request?.nextEpisode &&
      !p.nextDismissed &&
      p.displayDuration > 60 &&
      p.displayDuration - p.displayTime <= 10 &&
      p.displayDuration - p.displayTime > 0
  );

  const nextTriggeredRef = useRef(false);
  const nextArmedRef = useRef(false);
  const subOpSeqRef = useRef(0);

  useEffect(() => {
    nextTriggeredRef.current = false;
    nextArmedRef.current = false;
    subOpSeqRef.current += 1;
  }, [p.request?.uri, p.request?.videoId]);

  useEffect(() => {
    if (!showNextEpisodeCard || !p.request?.nextEpisode || !p.request?.onPlayNext) {
      nextArmedRef.current = false;
      return;
    }
    nextArmedRef.current = true;
    p.setNextCountdown(5);
    const timer = setInterval(() => p.setNextCountdown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearInterval(timer);
  }, [showNextEpisodeCard, p.request?.nextEpisode, p.request?.onPlayNext]);

  useEffect(() => {
    if (
      showNextEpisodeCard &&
      nextArmedRef.current &&
      !nextTriggeredRef.current &&
      p.nextCountdown === 0 &&
      p.request?.nextEpisode &&
      p.request?.onPlayNext
    ) {
      nextTriggeredRef.current = true;
      p.request.onPlayNext(p.request.nextEpisode);
    }
  }, [showNextEpisodeCard, p.nextCountdown, p.request]);

  const handleSelectAudioTrack = useCallback(
    async (trackIdx: number) => {
      p.setAudioMenuOpen(false);
      p.wakeHud();
      const resumeAt = Math.max(0, Math.floor(p.displayTime));
      const opSeq = ++p.hlsOpSeqRef.current;
      if (trackIdx < 0) {
        const prevSid = p.hlsSessionIdRef.current;
        p.hlsSessionIdRef.current = null;
        p.setHlsSessionId(null);
        p.setStreamOffsetSec(0);
        p.setCurrentTime(resumeAt);
        p.pendingSeekRef.current = resumeAt > 2 ? resumeAt : null;
        p.setSelectedAudioTrack(-1);
        if (p.request?.uri) p.setResolvedUri(p.request.uri);
        p.flashBanner('audio', 'Audio: Default');
        p.clearBannerSoon(1100);
        if (prevSid) api.stopHlsSession(prevSid).catch(() => {});
        return;
      }
      if (!p.request?.videoId || p.request.isLocalFile) {
        p.flashBanner('audio', 'Audio switch requires cloud streaming');
        p.clearBannerSoon(1200);
        return;
      }
      p.setSwitchingAudio(true);
      p.setIsBuffering(true);
      p.flashBanner('audio', 'Switching audio track...');
      try {
        const hls = await api.startLocalHls(p.request.videoId, {
          startSeconds: resumeAt,
          quality: 'source',
          audioTrack: trackIdx,
        });
        if (!p.mountedRef.current || p.hlsOpSeqRef.current !== opSeq || p.requestRef.current?.videoId !== p.request.videoId) {
          if (hls?.session_id) api.stopHlsSession(hls.session_id).catch(() => {});
          return;
        }
        const prevSid = p.hlsSessionIdRef.current;
        p.hlsSessionIdRef.current = hls.session_id;
        p.setHlsSessionId(hls.session_id);
        p.setStreamOffsetSec(resumeAt);
        p.setCurrentTime(0);
        p.pendingSeekRef.current = null;
        if (hls.duration_seconds > 0) p.setKnownDurationSec(hls.duration_seconds);
        p.setSelectedAudioTrack(trackIdx);
        p.setResolvedUri(buildHlsPlaylistUrl(hls.playlist_url, `aud-${trackIdx}-${Date.now()}`));
        p.flashBanner('audio', 'Audio track updated');
        if (prevSid && prevSid !== hls.session_id) api.stopHlsSession(prevSid).catch(() => {});
      } catch {
        if (!p.mountedRef.current || p.hlsOpSeqRef.current !== opSeq) return;
        p.flashBanner('audio', 'Audio track unavailable for this stream');
        p.setIsBuffering(false);
      } finally {
        if (p.mountedRef.current && p.hlsOpSeqRef.current === opSeq) {
          p.setSwitchingAudio(false);
          p.clearBannerSoon(1200);
        }
      }
    },
    [p.request, p.wakeHud, p.displayTime, p.flashBanner, p.clearBannerSoon]
  );

  const handleSelectSubtitleTrack = useCallback(
    async (trackIdx: number | null) => {
      p.setAudioMenuOpen(false);
      p.wakeHud();
      const opSeq = ++subOpSeqRef.current;
      if (trackIdx === null) {
        p.setSelectedSubtitleTrack(null);
        p.setSubtitleCues([]);
        p.setLoadingSubtitle(false);
        p.flashBanner('audio', 'Subtitles: Off');
        p.clearBannerSoon(1000);
        return;
      }
      if (!p.request?.videoId || p.request.isLocalFile) {
        p.flashBanner('audio', 'Subtitles require cloud streaming');
        p.clearBannerSoon(1200);
        return;
      }
      const targetVid = p.request.videoId;
      p.setLoadingSubtitle(true);
      try {
        const vtt = await api.fetchSubtitleText(targetVid, trackIdx);
        if (!p.mountedRef.current || subOpSeqRef.current !== opSeq || p.requestRef.current?.videoId !== targetVid) {
          return;
        }
        const cues = parseWebVttCues(vtt);
        p.setSubtitleCues(cues);
        p.setSelectedSubtitleTrack(trackIdx);
        p.flashBanner('audio', cues.length > 0 ? 'Subtitles enabled' : 'Empty subtitle track');
      } catch {
        if (!p.mountedRef.current || subOpSeqRef.current !== opSeq) return;
        p.flashBanner('audio', 'Could not load subtitle track');
      } finally {
        if (p.mountedRef.current && subOpSeqRef.current === opSeq) {
          p.setLoadingSubtitle(false);
          p.clearBannerSoon(1200);
        }
      }
    },
    [p.request, p.wakeHud, p.flashBanner, p.clearBannerSoon]
  );

  const toggleOrientation = async () => {
    const next = !p.isLandscape;
    p.setIsLandscape(next);
    await ScreenOrientation.lockAsync(
      next ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP
    ).catch(() => {});
  };

  const activeSubtitleText = useMemo(
    () => findActiveCueText(p.subtitleCues, p.displayTime),
    [p.subtitleCues, p.displayTime]
  );

  return {
    showNextEpisodeCard,
    handleSelectAudioTrack,
    handleSelectSubtitleTrack,
    toggleOrientation,
    activeSubtitleText,
  };
}
