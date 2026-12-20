import { useCallback, useRef, useState } from 'react';
import type Hls from 'hls.js';
import { api } from '../../api/client';
import { HlsQualityOption, HlsSessionResponse, PlaybackQualityMode, VideoItem } from '../../types';
import { useWebPlayerHlsAttach } from './useWebPlayerHlsAttach';

export interface PlayerProgressSnapshot {
  videoId: string;
  title: string;
  posterUrl: string | null;
  isHidden: boolean;
  pos: number;
  dur: number;
}

interface UseWebPlayerHlsParams {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  activeVideoRef: React.MutableRefObject<VideoItem>;
  activeAudioTrackRef: React.MutableRefObject<number>;
  isMutedRef: React.MutableRefObject<boolean>;
  volumeRef: React.MutableRefObject<number>;
  playbackRateRef: React.MutableRefObject<number>;
  durationRef: React.MutableRefObject<number>;
  resumeAppliedRef: React.MutableRefObject<boolean>;
  progressStateRef: React.MutableRefObject<PlayerProgressSnapshot>;
  onNotifyRef: React.MutableRefObject<((message: string, type?: 'info' | 'success' | 'error') => void) | undefined>;
  setPlaybackError: (err: string | null) => void;
  setIsBuffering: (val: boolean) => void;
  setIsPlaying: (val: boolean) => void;
  setCurrentTime: (sec: number) => void;
  setDuration: (sec: number) => void;
  setBufferedPct: (pct: number) => void;
}

/** Manages adaptive server-side HLS sessions, seeking, and quality switching. */
export function useWebPlayerHls(p: UseWebPlayerHlsParams) {
  const [playbackMode, setPlaybackMode] = useState<'direct' | 'hls'>('direct');
  const [selectedQuality, setSelectedQuality] = useState<PlaybackQualityMode>('auto');
  const [hlsSession, setHlsSession] = useState<(HlsSessionResponse & { attachNonce: number }) | null>(null);
  const [hlsQualityOptions, setHlsQualityOptions] = useState<HlsQualityOption[]>([]);

  const playbackModeRef = useRef<'direct' | 'hls'>(playbackMode);
  playbackModeRef.current = playbackMode;
  const selectedQualityRef = useRef<PlaybackQualityMode>(selectedQuality);
  selectedQualityRef.current = selectedQuality;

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

  const getAbsoluteTime = useCallback(() => {
    const vid = p.videoRef.current;
    if (!vid) return p.progressStateRef.current.pos || 0;
    return playbackModeRef.current === 'hls'
      ? Math.max(0, hlsOffsetRef.current + (vid.currentTime || 0))
      : vid.currentTime || 0;
  }, [p.videoRef, p.progressStateRef]);

  const teardownHls = useCallback(
    (opts?: { keepalive?: boolean; invalidateSeq?: boolean }) => {
      if (opts?.invalidateSeq !== false) hlsModeSeqRef.current += 1;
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
      } else if (playbackModeRef.current === 'hls' && p.videoRef.current) {
        p.videoRef.current.pause();
        p.videoRef.current.removeAttribute('src');
        p.videoRef.current.load();
      }
      const activeSid = hlsSessionRef.current?.session_id;
      hlsSessionRef.current = null;
      hlsOffsetRef.current = 0;
      hlsDurationRef.current = 0;
      setHlsSession(null);
      if (activeSid) {
        api.stopHlsSession(activeSid, { keepalive: opts?.keepalive }).catch(() => {});
      }
    },
    [p.videoRef]
  );

  const startHlsPlayback = useCallback(
    async (opts?: {
      videoItem?: VideoItem;
      quality?: PlaybackQualityMode;
      startSeconds?: number;
      audioTrack?: number;
    }) => {
      const targetVideo = opts?.videoItem || p.activeVideoRef.current;
      const requestedQuality = opts?.quality || selectedQualityRef.current;
      const hlsQualityArg = requestedQuality === 'direct' ? 'auto' : requestedQuality;
      const startSec = Math.max(0, Math.floor(opts?.startSeconds ?? getAbsoluteTime()));
      const audioIdx = opts?.audioTrack !== undefined ? opts.audioTrack : p.activeAudioTrackRef.current;

      const seq = ++hlsModeSeqRef.current;
      teardownHls({ invalidateSeq: false });
      if (p.audioRef.current) {
        p.audioRef.current.pause();
        p.audioRef.current.removeAttribute('src');
        p.audioRef.current.load();
      }

      playbackModeRef.current = 'hls';
      setPlaybackMode('hls');
      p.setPlaybackError(null);
      p.setIsBuffering(true);
      hlsOffsetRef.current = startSec;
      p.setCurrentTime(startSec);
      p.progressStateRef.current.pos = startSec;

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
          p.setDuration(res.duration_seconds);
          p.progressStateRef.current.dur = res.duration_seconds;
        }
        if (Array.isArray(res.available_qualities) && res.available_qualities.length > 0) {
          setHlsQualityOptions(res.available_qualities);
        }
        p.resumeAppliedRef.current = true;
        p.setCurrentTime(serverOffset);
        p.progressStateRef.current.pos = serverOffset;
        p.setBufferedPct(0);
        hlsAttachNonceRef.current += 1;
        setHlsSession({ ...res, attachNonce: hlsAttachNonceRef.current });
      } catch (err: unknown) {
        if (seq !== hlsModeSeqRef.current) return;
        p.setIsBuffering(false);
        p.setIsPlaying(false);
        p.setPlaybackError(err instanceof Error ? err.message : 'Could not start adaptive HLS stream.');
      }
    },
    [p, getAbsoluteTime, teardownHls]
  );

  useWebPlayerHlsAttach({
    playbackMode,
    hlsSession,
    videoRef: p.videoRef,
    activeVideoRef: p.activeVideoRef,
    hlsInstanceRef,
    hlsModeSeqRef,
    hlsMediaRecoveriesRef,
    isMutedRef: p.isMutedRef,
    volumeRef: p.volumeRef,
    playbackRateRef: p.playbackRateRef,
    setIsBuffering: p.setIsBuffering,
    setIsPlaying: p.setIsPlaying,
    setPlaybackError: p.setPlaybackError,
  });

  const seekHls = useCallback(
    (sec: number, vid: HTMLVideoElement) => {
      const totalDur =
        p.durationRef.current ||
        hlsDurationRef.current ||
        Number(p.activeVideoRef.current.duration_seconds || 0);
      const targetAbs = Math.max(0, totalDur > 0 ? Math.min(totalDur, sec) : sec);
      p.progressStateRef.current.pos = targetAbs;
      p.setCurrentTime(targetAbs);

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

      if (hlsSeekTimerRef.current) window.clearTimeout(hlsSeekTimerRef.current);
      p.setIsBuffering(true);
      hlsSeekTimerRef.current = window.setTimeout(async () => {
        hlsSeekTimerRef.current = null;
        const activeSid = hlsSessionRef.current?.session_id;
        if (!activeSid) {
          startHlsPlayback({
            quality: selectedQualityRef.current,
            startSeconds: targetAbs,
            audioTrack: p.activeAudioTrackRef.current,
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
            p.setDuration(seekRes.duration_seconds);
            p.progressStateRef.current.dur = seekRes.duration_seconds;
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
            duration_seconds: seekRes.duration_seconds || p.durationRef.current,
            available_qualities: prev?.available_qualities,
          };
          hlsSessionRef.current = updated;
          hlsAttachNonceRef.current += 1;
          p.setCurrentTime(newOffset);
          p.progressStateRef.current.pos = newOffset;
          p.setBufferedPct(0);
          setHlsSession({ ...updated, attachNonce: hlsAttachNonceRef.current });
        } catch (err: unknown) {
          if (seq !== hlsModeSeqRef.current) return;
          p.setIsBuffering(false);
          p.onNotifyRef.current?.(
            err instanceof Error ? err.message : 'Failed to seek adaptive stream.',
            'error'
          );
        }
      }, 240);
    },
    [p, startHlsPlayback]
  );

  return {
    playbackMode,
    setPlaybackMode,
    playbackModeRef,
    selectedQuality,
    setSelectedQuality,
    selectedQualityRef,
    hlsSession,
    hlsQualityOptions,
    setHlsQualityOptions,
    hlsOffsetRef,
    hlsDurationRef,
    hlsSeekTimerRef,
    hlsFallbackAttemptedRef,
    pendingDirectSeekRef,
    getAbsoluteTime,
    teardownHls,
    startHlsPlayback,
    seekHls,
  };
}
