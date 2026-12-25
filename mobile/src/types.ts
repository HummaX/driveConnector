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
  is_hidden?: boolean;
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
  storage?: {
    total_bytes: number;
    used_bytes: number;
    free_bytes: number;
    percent_free: number;
  };
  system?: {
    cpu_percent: number;
    ram_percent: number;
    ram_used_gb: number;
    ram_total_gb: number;
  };
  build?: { version?: string; git_commit?: string };
}

export interface VpnTrafficInfo {
  source?: string;
  interface?: string;
  rx_bytes: number;
  tx_bytes: number;
  total_bytes: number;
  session_rx_bytes?: number;
  session_tx_bytes?: number;
  session_total_bytes?: number;
  rx_rate_bps?: number;
  tx_rate_bps?: number;
  since?: string | null;
}

export interface VpnStatusInfo {
  connected: boolean;
  status?: string;
  provider?: string | null;
  vpn_name?: string | null;
  public_ip?: string | null;
  ip?: string | null;
  country?: string | null;
  country_code?: string | null;
  city?: string | null;
  connected_seconds?: number;
  wg_configured?: boolean;
  engines?: { torrent_engine?: boolean };
  traffic?: VpnTrafficInfo;
}

export interface StorageBreakdownInfo {
  total_bytes?: number;
  used_bytes?: number;
  free_bytes?: number;
  percent_free?: number;
  videos_bytes?: number;
  videos_count?: number;
  metadata_bytes?: number;
  database_bytes?: number;
  cloud_cache_bytes?: number;
}

export interface LocalDownloadItem {
  id: string;
  url: string;
  title: string;
  fileUri: string;
  status: 'queued' | 'downloading' | 'paused' | 'completed' | 'failed';
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number;
  headers?: Record<string, string>;
  videoId?: string;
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
  width?: number;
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

export interface SubtitleSourceRef {
  sourceType: 'drive' | 'vault' | 'local';
  sourceId: string;
  accountId?: string;
}

export interface SubtitleTrackInfo {
  track_id: string;
  source_type: string;
  source_id: string;
  language: string;
  task: string;
  label: string;
  gpu_tier: string;
  engine: string;
  fallback_reason?: string;
  cue_count: number;
  duration_seconds?: number;
  vtt_url: string;
  srt_url: string;
  json_url: string;
  created_at?: string;
}

export interface TranscriptCue {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface PlayerLaunchRequest {
  uri: string;
  title: string;
  subtitle?: string;
  videoId?: string;
  driveProgressKey?: string;
  subtitleSource?: SubtitleSourceRef;
  resumeSeconds?: number;
  durationSeconds?: number;
  posterUrl?: string | null;
  width?: number | null;
  height?: number | null;
  isPortrait?: boolean;
  isLocalFile?: boolean;
  isCloudStream?: boolean;
  fileSizeBytes?: number;
  downloadUrl?: string;
  headers?: Record<string, string>;
  audioTracks?: AudioTrack[];
  subtitleTracks?: SubtitleTrack[];
  nextEpisode?: VideoItem | null;
  onPlayNext?: (video: VideoItem) => void;
  onFallbackToWebPlayer?: () => void;
}

export interface StreamFetchStatus {
  video_id: string;
  mode: 'cloud' | 'local' | string;
  fetching: boolean;
  speed_bytes_sec: number;
  speed_mbs: number;
  cached_bytes: number;
  total_bytes: number;
  active_workers: number;
}

export interface DeviceSessionItem {
  session_id: string;
  username: string;
  role: string;
  device_label: string;
  platform: 'android' | 'ios' | 'web' | string;
  ip?: string;
  ip_history?: string[];
  login_count?: number;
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

export type AppTab = 'cinema' | 'discover' | 'drive' | 'rg' | 'browser' | 'downloads';

export type DriveViewMode =
  | 'my_drive'
  | 'recent'
  | 'starred'
  | 'shared_with_me'
  | 'shared_drives'
  | 'trash';

export interface DriveQuota {
  limit_bytes: number;
  usage_bytes: number;
  usage_in_drive_bytes?: number;
  usage_in_trash_bytes: number;
  free_bytes: number;
  percent_used: number;
}

export interface DriveAccountSummary {
  account_id: string;
  email: string;
  display_name: string;
  is_primary?: boolean;
  quota?: DriveQuota | null;
}

export interface DriveBrowserItem {
  id: string;
  name: string;
  mime_type: string;
  is_folder: boolean;
  is_shared_drive?: boolean;
  is_workspace_doc?: boolean;
  size: number;
  created_time?: string | null;
  modified_time?: string | null;
  viewed_time?: string | null;
  parents?: string[];
  starred?: boolean;
  trashed?: boolean;
  shared?: boolean;
  web_view_link?: string | null;
  has_thumbnail?: boolean;
  thumbnail_url?: string | null;
  md5_checksum?: string | null;
  owner_name?: string;
  owner_email?: string;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
  account_id?: string;
  account_email?: string;
  account_label?: string;
}

export interface DriveSharingInfo {
  file_id: string;
  web_view_link: string;
  anyone_access: boolean;
  anyone_role: 'reader' | 'commenter' | 'writer' | null;
  anyone_permission_id: string | null;
  permissions: Array<{
    id: string;
    type: string;
    role: string;
    email: string;
    display_name: string;
  }>;
}

export interface DriveStorageInsightsData {
  combined_quota: DriveQuota;
  accounts: Array<{
    account_id: string;
    email: string;
    display_name: string;
    is_primary?: boolean;
    scanned_files: number;
    quota: DriveQuota;
  }>;
  scanned_files_total: number;
  categories: Array<{ category: string; bytes: number; count: number }>;
  largest_files: DriveBrowserItem[];
  duplicate_groups: Array<{
    signature: string;
    name: string;
    mime_type: string;
    unit_size_bytes: number;
    count: number;
    reclaimable_bytes: number;
    items: DriveBrowserItem[];
  }>;
  duplicate_reclaimable_bytes: number;
}

export interface UserPermissions {
  library: boolean;
  discover: boolean;
  rg: boolean;
  browser: boolean;
  downloads: boolean;
  uploads: boolean;
  drive: boolean;
  vault: boolean;
}

export interface UserSession {
  username: string;
  display_name?: string;
  role: 'admin' | 'member' | 'user' | 'viewer' | string;
  permissions?: UserPermissions;
}

export interface WebLoginCodeInfo {
  code: string;
  expires_in: number;
  expires_at: string;
  username: string;
  role: string;
  display_name?: string;
}
