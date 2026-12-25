export interface DriveBrowserItem {
  id: string;
  name: string;
  mime_type: string;
  is_folder: boolean;
  is_workspace_doc?: boolean;
  size: number;
  modified_time?: string | null;
  parents?: string[];
  has_thumbnail?: boolean;
  thumbnail_url?: string | null;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
}

export interface DriveAccountSummary {
  account_id: string;
  email: string;
  display_name: string;
  is_primary?: boolean;
}

export interface DriveBreadcrumb {
  id: string;
  name: string;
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
    // Always keep folders grouped before files (just like Google Drive)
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
