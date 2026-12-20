import { useEffect } from 'react';
import { VideoPlayer } from 'expo-video';
import { PlayerLaunchRequest } from '../../types';
import { api } from '../../services/api';
import { transferStream } from '../../services/transferStream';
import { EMPTY_SERVER_FETCH, FetchStatsState, ServerFetchState, ServerSyncedTracksState } from './playerTypes';

interface UseDriveServerFetchParams {
  request: PlayerLaunchRequest | null;
  fetchAttempt: number;
  directFallback: boolean;
  serverFetchActive: boolean;
  isBuffering: boolean;
  playerRef: React.MutableRefObject<VideoPlayer>;
  statusEndpointMissingRef: React.MutableRefObject<boolean>;
  setServerSyncedTracks: (tracks: ServerSyncedTracksState) => void;
  setServerFetch: React.Dispatch<React.SetStateAction<ServerFetchState>>;
  setIsBuffering: (v: boolean) => void;
  setResolvedUri: (uri: string) => void;
  setFetchStats: React.Dispatch<React.SetStateAction<FetchStatsState>>;
}

/** Downloads entire Drive files to server SSD via SSE before streaming, or polls direct fallback telemetry. */
export function useDriveServerFetch({
  request,
  fetchAttempt,
  directFallback,
  serverFetchActive,
  isBuffering,
  playerRef,
  statusEndpointMissingRef,
  setServerSyncedTracks,
  setServerFetch,
  setIsBuffering,
  setResolvedUri,
  setFetchStats,
}: UseDriveServerFetchParams) {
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
          setServerSyncedTracks({ audio: metaItem.audio_tracks, subs: metaItem.subtitle_tracks });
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
        Number(match.speed_bytes_sec || 0) || Math.round(Number(match.speed_mbs || 0) * 1024 * 1024);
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
          if (match) applyMatch(match);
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
          error: err instanceof Error ? err.message : 'Could not start Google Drive download on server.',
        }));
      }
    })();

    return () => {
      alive = false;
      cleanupTransport();
    };
  }, [request, fetchAttempt, directFallback]);

  useEffect(() => {
    if (
      !request?.isCloudStream ||
      !directFallback ||
      serverFetchActive ||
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
  }, [request?.isCloudStream, directFallback, serverFetchActive, request?.videoId, isBuffering]);
}
