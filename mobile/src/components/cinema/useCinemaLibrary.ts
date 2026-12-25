import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CatalogItem,
  HealthInfo,
  PlayerLaunchRequest,
  StorageBreakdownInfo,
  VideoItem,
  VpnStatusInfo,
} from '../../types';
import { api } from '../../services/api';
import { downloadManager } from '../../services/downloadManager';
import { getServerUrl } from '../../services/serverConfig';
import { formatBytes, formatDisplayTitle, resolveAbsoluteUrl } from '../../utils/format';
import { buildSmartShelves, findNextEpisode, isPlayableVideo } from '../../utils/libraryGrouping';
import { CinemaFilterType, CinemaSortType } from './CinemaHeader';

interface UseCinemaLibraryParams {
  isActive: boolean;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onNotify: (msg: string) => void;
}

/** Manages Cinema library loading, telemetry polling, search/discover hits, and offline-first playback. */
export function useCinemaLibrary({ isActive, onLaunchPlayer, onNotify }: UseCinemaLibraryParams) {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadErrorMsg, setLoadErrorMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<CinemaFilterType>('all');
  const [sortBy, setSortBy] = useState<CinemaSortType>('newest');
  const [search, setSearch] = useState('');
  const [discoverHits, setDiscoverHits] = useState<CatalogItem[]>([]);
  const [queuingId, setQueuingId] = useState<string | null>(null);
  const [vpnStatus, setVpnStatus] = useState<VpnStatusInfo | null>(null);
  const [serverHealth, setServerHealth] = useState<HealthInfo | null>(null);
  const [storageBreakdown, setStorageBreakdown] = useState<StorageBreakdownInfo | null>(null);
  const [statusRefreshing, setStatusRefreshing] = useState(false);

  const prewarmedRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const prevSearchRef = useRef(search);
  const serverBase = getServerUrl();

  const lastTelemetryAtRef = useRef(0);
  const refreshServerTelemetry = useCallback(async (forceVpn = false) => {
    lastTelemetryAtRef.current = Date.now();
    setStatusRefreshing(true);
    try {
      const [vpnRes, healthRes, breakdownRes] = await Promise.allSettled([
        api.getVpnStatus(forceVpn),
        api.getServerHealth(),
        api.getStorageBreakdown(),
      ]);
      if (vpnRes.status === 'fulfilled') setVpnStatus(vpnRes.value);
      if (healthRes.status === 'fulfilled') setServerHealth(healthRes.value);
      if (breakdownRes.status === 'fulfilled' && breakdownRes.value) {
        setStorageBreakdown(breakdownRes.value);
      }
    } finally {
      setStatusRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isActive) return;
    if (Date.now() - lastTelemetryAtRef.current >= 30_000) {
      refreshServerTelemetry(false);
    }
    const iv = setInterval(() => refreshServerTelemetry(false), 45000);
    return () => clearInterval(iv);
  }, [refreshServerTelemetry, isActive]);

  const loadVideos = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const res = await api.listMedia({
        page: 1,
        limit: 100,
        status: filter === 'LOCAL_READY' ? filter : undefined,
        search: search.trim() || undefined,
        excludeSource: 'GDRIVE',
      });
      if (seq !== loadSeqRef.current) return;
      let items = (res.items || []).filter((v) => String(v.source || '').toUpperCase() !== 'GDRIVE');
      if (filter === 'favorites') items = items.filter((v) => v.is_favorite);
      setVideos(items);
      setLoadError(false);
      setLoadErrorMsg(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(true);
      setLoadErrorMsg(err instanceof Error && err.message ? err.message : null);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [filter, search]);

  const wasActiveRef = useRef(isActive);
  useEffect(() => {
    const prev = wasActiveRef.current;
    wasActiveRef.current = isActive;
    if (isActive && !prev) {
      loadVideos();
    }
  }, [isActive, loadVideos]);

  useEffect(() => {
    const searchChanged = prevSearchRef.current !== search;
    prevSearchRef.current = search;
    if (searchChanged && search.trim().length > 0) {
      const timer = setTimeout(() => loadVideos(), 260);
      return () => clearTimeout(timer);
    }
    loadVideos();
  }, [loadVideos, search]);

  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setDiscoverHits([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      Promise.all([
        api.getCatalog({ type: 'movie', search: q, limit: 6 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.getCatalog({ type: 'series', search: q, limit: 4 }).catch(() => ({ items: [] as CatalogItem[] })),
      ]).then(([mRes, sRes]) => {
        if (active) setDiscoverHits([...(mRes.items || []), ...(sRes.items || [])]);
      });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    const topCw = videos.find((v) => {
      const pos = Number(v.last_position_seconds || 0);
      const dur = Number(v.duration_seconds || 0);
      return pos > 10 && !v.watched && (dur === 0 || pos / dur < 0.9);
    });
    if (!topCw || topCw.status !== 'LOCAL_READY' || prewarmedRef.current === topCw.video_id) return;
    prewarmedRef.current = topCw.video_id;
    api.prewarmVideo(topCw.video_id).catch(() => {});
  }, [videos]);

  const sortedVideos = useMemo(() => {
    const list = [...videos];
    if (sortBy === 'title') {
      list.sort((a, b) => formatDisplayTitle(a.title).localeCompare(formatDisplayTitle(b.title)));
    } else if (sortBy === 'title_desc') {
      list.sort((a, b) => formatDisplayTitle(b.title).localeCompare(formatDisplayTitle(a.title)));
    } else if (sortBy === 'largest') {
      list.sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0));
    } else if (sortBy === 'smallest') {
      list.sort((a, b) => Number(a.file_size_bytes || 0) - Number(b.file_size_bytes || 0));
    } else if (sortBy === 'oldest') {
      list.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    } else {
      list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    }
    return list;
  }, [videos, sortBy]);

  const smartShelves = useMemo(() => buildSmartShelves(sortedVideos), [sortedVideos]);
  const featuredSpotlight = useMemo(() => {
    if (videos.length === 0) return null;
    return (
      videos.find((v) => Boolean(v.poster_url) && isPlayableVideo(v)) ||
      videos.find((v) => Boolean(v.poster_url)) ||
      videos.find((v) => isPlayableVideo(v)) ||
      videos[0]
    );
  }, [videos]);

  /** Plays the phone's completed offline copy immediately when present (zero data & zero server fetch). */
  const openVideoInPlayer = useCallback(
    async (v: VideoItem, resumeSec?: number) => {
      const nextEp = findNextEpisode(v, videos);
      const offline = await downloadManager.findOfflineCopy(v.video_id).catch(() => null);
      if (offline) {
        onNotify('Playing offline copy');
        onLaunchPlayer({
          uri: offline.fileUri,
          title: formatDisplayTitle(v.title),
          subtitle: 'Playing Offline Copy',
          videoId: v.video_id,
          subtitleSource: { sourceType: v.is_hidden ? 'vault' : 'local', sourceId: v.video_id },
          resumeSeconds: resumeSec ?? Number(v.last_position_seconds || 0),
          durationSeconds: Number(v.duration_seconds || 0) || undefined,
          posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
          isLocalFile: true,
          isCloudStream: false,
          fileSizeBytes: Number(offline.totalBytes || offline.downloadedBytes || v.file_size_bytes || 0),
          nextEpisode: nextEp,
          onPlayNext: (nxt) => {
            openVideoInPlayer(nxt, 0);
          },
        });
        return;
      }

      const uri = api.getStreamUrl(v.video_id);
      const dlUrl = api.getDeviceDownloadUrl(v.video_id);
      const isCloudStream = v.status === 'REMOTE_ONLY' || (v.source === 'GDRIVE' && v.status !== 'LOCAL_READY');
      onLaunchPlayer({
        uri,
        title: formatDisplayTitle(v.title),
        subtitle: `${v.resolution_tag || 'HD'} · ${formatBytes(v.file_size_bytes)}`,
        videoId: v.video_id,
        subtitleSource: { sourceType: v.is_hidden ? 'vault' : 'local', sourceId: v.video_id },
        resumeSeconds: resumeSec ?? Number(v.last_position_seconds || 0),
        durationSeconds: Number(v.duration_seconds || 0) || undefined,
        posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
        width: v.width || null,
        height: v.height || null,
        isCloudStream,
        fileSizeBytes: Number(v.file_size_bytes || 0),
        downloadUrl: dlUrl,
        audioTracks: v.audio_tracks || [],
        subtitleTracks: v.subtitle_tracks || [],
        nextEpisode: nextEp,
        onPlayNext: (nxt) => {
          openVideoInPlayer(nxt, 0);
        },
      });
    },
    [videos, serverBase, onLaunchPlayer, onNotify]
  );

  const handleQuickGetBest = useCallback(
    async (c: CatalogItem) => {
      setQueuingId(c.id);
      try {
        let streamTargetId = c.id;
        let seasonNum: number | undefined;
        let episodeNum: number | undefined;
        if (c.type === 'series') {
          const meta = await api.getCatalogMeta('series', c.id).catch(() => ({ videos: [] }));
          const firstEp = (meta.videos || []).find((ep) => Number(ep.season || 0) > 0);
          if (firstEp) {
            streamTargetId = firstEp.id;
            seasonNum = Number(firstEp.season) || 1;
            episodeNum = Number(firstEp.episode) || 1;
          } else {
            streamTargetId = `${c.id}:1:1`;
            seasonNum = 1;
            episodeNum = 1;
          }
        }
        const res = await api.getCatalogStreams({ type: c.type, id: streamTargetId });
        const best = (res.streams || [])
          .filter((s) => Number(s.seeds ?? 0) > 0 && s.infohash)
          .sort((a, b) => Number(b.seeds ?? 0) - Number(a.seeds ?? 0))[0];
        if (!best || !best.infohash) {
          onNotify('No healthy stream found for this title');
          return;
        }
        const epTag = c.type === 'series' && seasonNum && episodeNum ? ` S${String(seasonNum).padStart(2, '0')}E${String(episodeNum).padStart(2, '0')}` : '';
        const title = `${c.name}${epTag} (${best.quality || 'HD'})`;
        await api.downloadCatalogStream({
          infohash: best.infohash,
          file_idx: Number(best.file_idx || 0),
          title,
          filename: best.behavior_hints?.filename || best.release_title || '',
          poster_url: c.poster || undefined,
          imdb_id: c.id,
          media_type: c.type,
          series_name: c.type === 'series' ? c.name : undefined,
          season_number: seasonNum,
          episode_number: episodeNum,
          network: c.network || undefined,
          sources: Array.isArray(best.sources) ? best.sources : [],
        });
        onNotify(`Queued "${title}"`);
      } catch {
        onNotify('Could not queue title');
      } finally {
        setQueuingId(null);
      }
    },
    [onNotify]
  );

  return {
    videos: sortedVideos, loading, refreshing, setRefreshing, loadError, loadErrorMsg, filter, setFilter,
    sortBy, setSortBy, search, setSearch, discoverHits, queuingId, vpnStatus, serverHealth, storageBreakdown,
    statusRefreshing, serverBase, smartShelves, featuredSpotlight,
    refreshServerTelemetry, loadVideos, openVideoInPlayer, handleQuickGetBest,
  };
}
