import { DriveBrowserItem, DriveViewMode } from '../../types';

export type DriveSortMode =
  | 'name_asc'
  | 'name_desc'
  | 'newest'
  | 'oldest'
  | 'largest'
  | 'smallest';

export const DRIVE_SORT_OPTIONS: Array<{ id: DriveSortMode; label: string }> = [
  { id: 'name_asc', label: 'Name A–Z' },
  { id: 'name_desc', label: 'Name Z–A' },
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'largest', label: 'Largest' },
  { id: 'smallest', label: 'Smallest' },
];

export const DRIVE_VIEW_TABS: Array<{ id: DriveViewMode; label: string }> = [
  { id: 'my_drive', label: 'My Drive' },
  { id: 'recent', label: 'Recent' },
  { id: 'starred', label: 'Starred' },
  { id: 'shared_with_me', label: 'Shared' },
  { id: 'shared_drives', label: 'Drives' },
  { id: 'trash', label: 'Trash' },
];

export const DRIVE_FILTER_TYPES: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'videos', label: 'Videos' },
  { id: 'images', label: 'Photos' },
  { id: 'folders', label: 'Folders' },
  { id: 'documents', label: 'Docs' },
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

export function getItemAccountId(item: DriveBrowserItem, fallbackAccountId: string): string {
  return (item.account_id || fallbackAccountId || 'primary').trim() || 'primary';
}

export function sortDriveItems(
  items: DriveBrowserItem[],
  sortBy: DriveSortMode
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
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
