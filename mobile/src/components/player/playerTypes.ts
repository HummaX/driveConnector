import { AudioTrack, PlayerLaunchRequest, SubtitleTrack } from '../../types';
import { getServerUrl } from '../../services/serverConfig';

export interface CinemaVideoPlayerProps {
  request: PlayerLaunchRequest | null;
  onClose: () => void;
  onMinimize?: (currentPositionSec: number) => void;
  onStartDownload?: (url: string, title: string, headers?: Record<string, string>) => void;
}

export const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0];

export type ServerFetchState = {
  active: boolean;
  phase: 'starting' | 'downloading' | 'error';
  percentage: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number;
  stage: string;
  error: string | null;
};

export const EMPTY_SERVER_FETCH: ServerFetchState = {
  active: false,
  phase: 'starting',
  percentage: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  speedBps: 0,
  etaSeconds: 0,
  stage: '',
  error: null,
};

export type FetchStatsState = {
  speedBps: number;
  cachedBytes: number;
  activeWorkers: number;
  fetching: boolean;
};

export type HudBannerState = {
  kind: 'brightness' | 'volume' | 'seek' | 'speed' | 'skip' | 'audio';
  text: string;
  progress?: number;
};

export type ServerSyncedTracksState = {
  audio?: AudioTrack[];
  subs?: SubtitleTrack[];
} | null;

export function buildHlsPlaylistUrl(playlistPath: string, tag?: string): string {
  const base = getServerUrl().replace(/\/+$/, '');
  const cleanPath = playlistPath.startsWith('/') ? playlistPath : `/${playlistPath}`;
  const sep = cleanPath.includes('?') ? '&' : '?';
  return `${base}${cleanPath}${tag ? `${sep}t=${tag}` : ''}`;
}
