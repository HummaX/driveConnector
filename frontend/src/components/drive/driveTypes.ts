export type DriveViewMode =
  | 'my_drive'
  | 'recent'
  | 'starred'
  | 'shared_with_me'
  | 'shared_drives'
  | 'trash'
  | 'insights';

export interface DriveOwner {
  display_name: string;
  email: string;
  photo_url?: string | null;
}

export interface DriveQuota {
  limit_bytes: number;
  usage_bytes: number;
  usage_in_drive_bytes?: number;
  usage_in_trash_bytes: number;
  free_bytes: number;
  percent_used: number;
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
  description?: string;
  owner_name?: string;
  owner_email?: string;
  owners?: DriveOwner[];
  can_edit?: boolean;
  can_trash?: boolean;
  can_delete?: boolean;
  can_share?: boolean;
  can_copy?: boolean;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
  account_id?: string;
  account_email?: string;
  account_label?: string;
}

export interface DriveAccountSummary {
  account_id: string;
  email: string;
  display_name: string;
  is_primary?: boolean;
  quota?: DriveQuota | null;
}

export interface DriveBreadcrumb {
  id: string;
  name: string;
}

export interface DriveSharingPermission {
  id: string;
  type: string;
  role: string;
  email: string;
  display_name: string;
  photo_url?: string | null;
}

export interface DriveSharingInfo {
  file_id: string;
  web_view_link: string;
  anyone_access: boolean;
  anyone_role: 'reader' | 'commenter' | 'writer' | null;
  anyone_permission_id: string | null;
  permissions: DriveSharingPermission[];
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

export interface DriveStreamTelemetry {
  fetching: boolean;
  speed_bytes_sec: number;
  speed_mbs: number;
  cached_bytes: number;
  total_bytes: number;
  active_workers: number;
}

export type DriveSortOption =
  | 'name_asc'
  | 'name_desc'
  | 'newest'
  | 'oldest'
  | 'largest'
  | 'smallest';

export const DRIVE_SORT_OPTIONS: Array<{ value: DriveSortOption; label: string }> = [
  { value: 'name_asc', label: 'Name A–Z' },
  { value: 'name_desc', label: 'Name Z–A' },
  { value: 'newest', label: 'Newest Modified' },
  { value: 'oldest', label: 'Oldest Modified' },
  { value: 'largest', label: 'Largest First' },
  { value: 'smallest', label: 'Smallest First' },
];

export const DRIVE_VIEW_LABELS: Record<DriveViewMode, string> = {
  my_drive: 'My Drive',
  recent: 'Recent',
  starred: 'Starred',
  shared_with_me: 'Shared with Me',
  shared_drives: 'Shared Drives',
  trash: 'Trash',
  insights: 'Storage Insights',
};

export function isDriveVideo(item: DriveBrowserItem): boolean {
  if (item.is_folder) return false;
  if ((item.mime_type || '').toLowerCase().startsWith('video/')) return true;
  return /\.(mp4|mkv|webm|mov|m4v|avi|ts|flv)$/i.test(item.name || '');
}

export function isDriveImage(item: DriveBrowserItem): boolean {
  if (item.is_folder) return false;
  if ((item.mime_type || '').toLowerCase().startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(item.name || '');
}

export function isDriveAudio(item: DriveBrowserItem): boolean {
  if (item.is_folder) return false;
  if ((item.mime_type || '').toLowerCase().startsWith('audio/')) return true;
  return /\.(mp3|m4a|aac|flac|wav|ogg)$/i.test(item.name || '');
}

export function sortDriveItems(
  items: DriveBrowserItem[],
  sortBy: DriveSortOption
): DriveBrowserItem[] {
  const list = [...items];
  list.sort((a, b) => {
    if (a.is_folder !== b.is_folder) return a.is_folder ? -1 : 1;
    if (sortBy === 'name_asc') return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (sortBy === 'name_desc') return b.name.localeCompare(a.name, undefined, { sensitivity: 'base' });
    if (sortBy === 'largest') return Number(b.size || 0) - Number(a.size || 0);
    if (sortBy === 'smallest') return Number(a.size || 0) - Number(b.size || 0);
    const tA = a.modified_time ? Date.parse(a.modified_time) || 0 : 0;
    const tB = b.modified_time ? Date.parse(b.modified_time) || 0 : 0;
    return sortBy === 'oldest' ? tA - tB : tB - tA;
  });
  return list;
}

export function formatDriveDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function getItemAccountId(item: DriveBrowserItem, fallbackAccountId: string): string {
  return (item.account_id || fallbackAccountId || 'primary').trim() || 'primary';
}
