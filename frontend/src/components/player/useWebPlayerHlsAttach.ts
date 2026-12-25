import { useEffect } from 'react';
import type Hls from 'hls.js';
import { api } from '../../api/client';
import { HlsSessionResponse, VideoItem } from '../../types';

interface UseWebPlayerHlsAttachParams {
  playbackMode: 'direct' | 'hls';
  hlsSession: (HlsSessionResponse & { attachNonce: number }) | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  activeVideoRef: React.MutableRefObject<VideoItem>;
  hlsInstanceRef: React.MutableRefObject<Hls | null>;
  hlsModeSeqRef: React.MutableRefObject<number>;
  hlsMediaRecoveriesRef: React.MutableRefObject<number>;
  isMutedRef: React.MutableRefObject<boolean>;
  volumeRef: React.MutableRefObject<number>;
  playbackRateRef: React.MutableRefObject<number>;
  setIsBuffering: (val: boolean) => void;
  setIsPlaying: (val: boolean) => void;
  setPlaybackError: (err: string | null) => void;
}

/** Lazily loads hls.js and attaches the server-transcoded playlist to the `<video>` element. */
export function useWebPlayerHlsAttach({
  playbackMode,
  hlsSession,
  videoRef,
  activeVideoRef,
  hlsInstanceRef,
  hlsModeSeqRef,
  hlsMediaRecoveriesRef,
  isMutedRef,
  volumeRef,
  playbackRateRef,
  setIsBuffering,
  setIsPlaying,
  setPlaybackError,
}: UseWebPlayerHlsAttachParams) {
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
            xhrSetup: (xhr, url) => {
              try {
                const parsed = new URL(url, window.location.origin);
                if (parsed.origin === window.location.origin) {
                  xhr.withCredentials = true;
                }
              } catch {
                // ignore malformed URL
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
  }, [
    playbackMode,
    hlsSession?.attachNonce,
    hlsSession?.playlist_url,
    hlsSession?.quality,
    videoRef,
    activeVideoRef,
    hlsInstanceRef,
    hlsModeSeqRef,
    hlsMediaRecoveriesRef,
    isMutedRef,
    volumeRef,
    playbackRateRef,
    setIsBuffering,
    setIsPlaying,
    setPlaybackError,
  ]);
}
