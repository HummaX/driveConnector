export interface VideoItem {
  id: string;
  filename: string;
  title: string;
  duration?: number;
  size?: number;
  drive_file_id?: string | null;
  drive_source?: boolean;
  favorite?: boolean;
  created_at?: string;
  width?: number;
  height?: number;
  codec?: string;
  has_poster?: boolean;
  has_sprite?: boolean;
  resume_position?: number;
  resolution_label?: string;
}

export type TransferStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface TransferItem {
  id: string;
  type: 'download' | 'upload' | 'metadata' | 'drive';
  status: TransferStatus;
  progress: number;
  speed?: string | number;
  eta?: string | number;
  filename: string;
  title?: string;
  bytes_transferred?: number;
  total_bytes?: number;
  error?: string | null;
  created_at?: string;
  completed_at?: string;
}

export interface DriveFolder {
  id: string;
  name: string;
  is_primary?: boolean;
}

export interface DriveConfig {
  connected: boolean;
  account_email?: string;
  account_name?: string;
  primary_folder_id?: string;
  folders?: DriveFolder[];
  auto_sync_interval_minutes?: number;
  last_sync_time?: string;
  last_sync_error?: string | null;
  in_progress?: boolean;
}

export interface UserSession {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'user';
  is_admin: boolean;
  token?: string;
}

export interface ContinueWatchingItem {
  video_id: string;
  video: VideoItem;
  position_seconds: number;
  duration_seconds: number;
  percentage: number;
  updated_at: string;
}

export interface SystemHealth {
  status: string;
  version?: string;
  storage_free_bytes?: number;
  storage_total_bytes?: number;
  redis_connected?: boolean;
  queue_mode?: string;
  active_transfers_count?: number;
}
