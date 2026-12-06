export interface AudioTrack {
  index: number;
  language?: string;
  title?: string;
  codec?: string;
  channels?: number;
}

export interface SubtitleTrack {
  index: number;
  language?: string;
  title?: string;
  url?: string;
}

export interface VideoItem {
  video_id: string;
  title: string;
  source?: string;
  status: 'REMOTE_ONLY' | 'LOCAL_READY' | 'READY' | 'DOWNLOADING' | 'PROCESSING' | 'FAILED' | string;
  drive_file_id?: string | null;
  owner_username?: string;
  file_size_bytes?: number;
  duration_seconds?: number;
  last_position_seconds?: number;
  watched?: boolean;
  is_favorite?: boolean;
  folder_path?: string;
  poster_url?: string | null;
  resolution_tag?: string | null;
  width?: number | null;
  height?: number | null;
  vtt_url?: string | null;
  audio_tracks?: AudioTrack[];
  subtitle_tracks?: SubtitleTrack[];
  direct_play_compatible?: boolean;
  codec?: string | null;
  audio_codec?: string | null;
  media_type?: 'movie' | 'series' | string | null;
  series_name?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
  release_year?: number | null;
  imdb_id?: string | null;
  tmdb_id?: string | null;
  imdb_rating?: string | null;
  network?: string | null;
  genres?: string[];
  overview?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SignedMediaUrls {
  video_id: string;
  expires_in: number;
  direct_play_compatible: boolean;
  recommended_hls_quality?: string;
  stream_url: string;
  download_url?: string;
  poster_url: string | null;
  vtt_url: string;
  audio_urls: Record<string, string>;
  subtitle_urls: Record<string, string>;
}

export interface MetadataCandidate {
  clean_title: string;
  poster_url?: string | null;
  imdb_id?: string | null;
  tmdb_id?: string | null;
  imdb_rating?: string | null;
  network?: string | null;
  release_year?: number | null;
  genres?: string[];
  overview?: string | null;
  media_type?: 'movie' | 'series' | string;
}

export interface CatalogItem {
  id: string;
  type: 'movie' | 'series';
  name: string;
  poster?: string | null;
  release_info?: string;
  imdb_rating?: string;
  network?: string | null;
  genres?: string[];
  description?: string;
}

export interface CatalogEpisode {
  id: string;
  season: number;
  episode: number;
  title?: string;
}

export interface CatalogStream {
  infohash?: string;
  file_idx?: number;
  name?: string;
  title?: string;
  clean_name?: string;
  release_title?: string;
  quality?: string;
  video_codec?: string;
  hdr?: string;
  audio?: string;
  seeds?: number;
  leechers?: number;
  size?: string;
  provider?: string;
  sources?: string[];
  behavior_hints?: {
    filename?: string;
  };
}

export interface TransferItem {
  video_id: string;
  id?: string;
  title?: string;
  owner_username?: string;
  source?: string;
  infohash?: string | null;
  series_name?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
  pack_id?: string | null;
  pack_title?: string | null;
  status: 'DOWNLOADING' | 'PROCESSING' | 'UPLOADING' | 'PAUSED' | 'LOCAL_READY' | 'FAILED' | 'CANCELLED' | string;
  stage?: string;
  percentage?: number;
  downloaded_bytes?: number;
  total_bytes?: number;
  speed_bytes_sec?: number;
  speed_mbs?: number;
  eta_seconds?: number;
  peers?: number;
  seeds?: number;
  leechers?: number;
  error?: string | null;
  updated_at?: string;
}

export interface HealthInfo {
  status: string;
  version?: string;
  uptime_seconds?: number;
  database?: string;
  db_backend?: string;
  media_count?: number;
  build?: { version?: string; git_commit?: string };
}

export interface LocalDownloadItem {
  id: string;
  url: string;
  title: string;
  fileUri: string;
  status: 'downloading' | 'paused' | 'completed' | 'failed';
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number;
  headers?: Record<string, string>;
  nativeDownloadId?: string;
  resumeData?: string;
  error?: string;
  createdAt: number;
}

export interface SniffedMediaItem {
  url: string;
  kind: 'mp4' | 'hls' | 'dash' | 'video';
  title: string;
  pageUrl: string;
  detectedAt: number;
  headers?: Record<string, string>;
  qualityLabel?: string;
  height?: number;
  bitrateKbps?: number;
  sizeBytes?: number;
  isMaster?: boolean;
  isRecommended?: boolean;
  isPrimaryPlayer?: boolean;
}

export interface BrowserTab {
  id: string;
  initialUrl: string;
  url: string;
  title: string;
  blockedCount: number;
  adblockEnabled: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  loading?: boolean;
  error?: string | null;
  reloadNonce?: number;
  isPrivate?: boolean;
  desktopMode?: boolean;
  progress?: number;
}

export interface PlayerLaunchRequest {
  uri: string;
  title: string;
  subtitle?: string;
  videoId?: string;
  resumeSeconds?: number;
  posterUrl?: string | null;
  isLocalFile?: boolean;
  downloadUrl?: string;
  headers?: Record<string, string>;
  audioTracks?: AudioTrack[];
  subtitleTracks?: SubtitleTrack[];
  nextEpisode?: VideoItem | null;
  onPlayNext?: (video: VideoItem) => void;
}

export interface DeviceSessionItem {
  session_id: string;
  username: string;
  role: string;
  device_label: string;
  platform: 'android' | 'ios' | 'web' | string;
  ip?: string;
  created_at?: string;
  last_seen?: string;
  is_current?: boolean;
}

export interface SeasonPackResult {
  series_name: string;
  season: number;
  total_episodes: number;
  queued_count: number;
  skipped_count: number;
  failed_count: number;
}

export type AppTab = 'cinema' | 'discover' | 'browser' | 'downloads';

export interface UserSession {
  username: string;
  display_name?: string;
  role: 'admin' | 'member' | 'user' | 'viewer' | string;
}

export interface WebLoginCodeInfo {
  code: string;
  expires_in: number;
  expires_at: string;
  username: string;
  role: string;
  display_name?: string;
}
