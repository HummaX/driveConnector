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
  drive_account_email?: string | null;
  drive_account_id?: string | null;
  owner_username?: string;
  file_size_bytes?: number;
  duration_seconds?: number;
  last_position_seconds?: number;
  watched?: boolean;
  is_favorite?: boolean;
  watch_later?: boolean;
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

export interface SignedMediaUrls {
  video_id: string;
  expires_in: number;
  direct_play_compatible: boolean;
  recommended_hls_quality?: string;
  hls_supported?: boolean;
  stream_url: string;
  download_url?: string;
  poster_url: string | null;
  vtt_url: string;
  audio_urls: Record<string, string>;
  subtitle_urls: Record<string, string>;
}

export interface StreamStatusInfo {
  video_id: string;
  fetching: boolean;
  speed_bytes_sec: number;
  speed_mbs: number;
  cached_bytes: number;
  total_bytes: number;
  active_workers: number;
  mode?: 'local' | 'cloud';
  file_size_bytes?: number;
}

export type PlaybackQualityMode = 'auto' | 'direct' | 'source' | '1080p' | '720p' | '480p';

export interface HlsQualityOption {
  id: string;
  label: string;
}

export interface HlsSessionResponse {
  session_id: string;
  playlist_url: string;
  seek_url?: string;
  stop_url?: string;
  stream_offset_sec: number;
  quality: string;
  audio_track?: number | null;
  direct_play_compatible?: boolean;
  hw_encoder?: string;
  duration_seconds: number;
  available_qualities?: HlsQualityOption[];
}

export interface HealthInfo {
  status: string;
  version?: string;
  uptime_seconds?: number;
  database?: string;
  db_backend?: string;
  media_count?: number;
  queue?: { backend?: string; redis_connected?: boolean };
  storage_path?: string;
  storage?: { total_bytes?: number; used_bytes?: number; free_bytes?: number; percent_free?: number };
  build?: { version?: string; git_commit?: string; last_updated?: string };
  system?: {
    cpu_percent?: number;
    ram_percent?: number;
    ram_used_gb?: number;
    ram_total_gb?: number;
    budget?: {
      cpu_threads?: number;
      processing_cpu_threads?: number;
      processing_ratio?: number;
      ram_limit_gb?: number;
      processing_ram_limit_gb?: number;
      ui_ram_limit_gb?: number;
    };
  };
}

export interface StorageBreakdown {
  total_bytes?: number;
  videos_bytes?: number;
  metadata_bytes?: number;
  db_bytes?: number;
  video_count?: number;
  cached_cloud_count?: number;
  local_only_count?: number;
}

export interface VpnTrafficStats {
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

export interface VpnStatus {
  connected?: boolean;
  tunnel_verified?: boolean;
  engines?: { torrent_engine?: boolean };
  status?: string;
  ip?: string | null;
  public_ip?: string | null;
  vpn_name?: string | null;
  provider?: string | null;
  country?: string | null;
  country_code?: string | null;
  city?: string | null;
  connected_seconds?: number;
  traffic?: VpnTrafficStats;
  error?: string | null;
}

export interface WireguardStatus {
  configured?: boolean;
  vpn_name?: string | null;
  source_filename?: string | null;
  endpoint?: string | null;
  original_endpoint?: string | null;
  address?: string | null;
  updated_at?: string | null;
  message?: string | null;
}

export interface ClientSessionInfo {
  client_id: string;
  browser_name?: string;
  os_name?: string;
  current_ip?: string;
  last_seen?: string;
  visit_count?: number;
  continue_watching_count?: number;
  language?: string;
  timezone?: string;
  screen?: string;
  ip_history?: Array<{ ip: string; seen_count?: number; last_seen?: string }>;
  ip_change_log?: Array<{ changed_at: string; event: string; ip?: string; previous_ip?: string }>;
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
  is_hidden?: boolean;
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

export interface DriveAccountInfo {
  display_name?: string;
  email?: string;
  photo_url?: string;
  storage_limit_bytes?: number | null;
  storage_used_bytes?: number;
  storage_free_bytes?: number | null;
  folder_name?: string;
}

export interface DriveConfig {
  configured: boolean;
  auth_type?: string;
  folder_id?: string;
  auto_sync_interval_minutes?: number;
  drive_account?: DriveAccountInfo | null;
  status?: string;
  last_error?: string | null;
}

export type UserRole = 'admin' | 'member' | 'user' | 'viewer' | string;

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
  role: UserRole;
  permissions?: UserPermissions;
}

export interface AuthPolicy {
  web_code_required: boolean;
}

export interface AdminUserItem {
  username: string;
  display_name?: string;
  role: UserRole;
  permissions?: UserPermissions;
  disabled?: boolean;
  created_at?: string;
  video_count?: number;
}

export interface PlaylistItem {
  playlist_id: string;
  name: string;
  video_ids: string[];
}

export interface ContinueWatchingItem {
  item_id: string;
  title: string;
  poster_url?: string | null;
  position_seconds: number;
  duration_seconds: number;
  source_type?: string;
  imdb_id?: string;
  media_type?: string;
  drive_file_id?: string | null;
  source?: string;
  status?: string;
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

export interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'error';
  message: string;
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

export interface PlaybackAnalyticsData {
  total_plays: number;
  avg_startup_ms: number;
  p95_startup_ms: number;
  total_rebuffers: number;
  total_errors: number;
  active_hls_streams: number;
  active_transfers: number;
  bandwidth_mbs: number;
  recent_events: Array<{
    username: string;
    video_id: string;
    startup_ms?: number | null;
    rebuffer_count: number;
    error_message?: string | null;
    quality: string;
    platform: string;
    timestamp: string;
  }>;
  user_storage: Array<{
    username: string;
    video_count: number;
    local_bytes: number;
    cloud_bytes: number;
    total_bytes: number;
    quota_bytes: number;
  }>;
}

export interface SeasonPackResult {
  series_name: string;
  season: number;
  total_episodes: number;
  queued_count: number;
  skipped_count: number;
  failed_count: number;
}
