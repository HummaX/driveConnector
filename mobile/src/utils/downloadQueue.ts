/**
 * Pure download queue concurrency and offline-copy matching helpers.
 * Zero React Native / Expo imports so Node unit tests import it directly.
 */

export const MAX_CONCURRENT_DOWNLOADS = 2;

export interface DownloadQueueEntry {
  id: string;
  url: string;
  fileUri: string;
  status: 'queued' | 'downloading' | 'paused' | 'completed' | 'failed';
  videoId?: string;
  createdAt?: number;
}

/** Extracts the library video_id from `/api/media/<id>/(stream|download)`. */
export function extractLibraryVideoIdFromUrl(url: string): string | null {
  const raw = String(url || '').trim();
  if (!raw) return null;
  const m = raw.match(/\/api\/media\/([^/?#]+)\/(?:stream|download)(?:[/?#]|$)/i);
  if (!m || !m[1]) return null;
  try {
    const decoded = decodeURIComponent(m[1]).trim();
    return decoded || null;
  } catch {
    return m[1].trim() || null;
  }
}

/**
 * Counts currently `downloading` items and returns oldest `queued` IDs
 * (ascending `createdAt`) to promote up to `maxConcurrent`.
 */
export function selectNextQueuedDownloadIds(
  items: Array<{ id: string; status: string; createdAt?: number }>,
  maxConcurrent = MAX_CONCURRENT_DOWNLOADS
): string[] {
  const cap = Math.max(1, Math.floor(maxConcurrent));
  const activeCount = (items || []).filter((it) => it && it.status === 'downloading').length;
  const slots = Math.max(0, cap - activeCount);
  if (slots <= 0) return [];
  return (items || [])
    .filter((it) => it && it.status === 'queued')
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
    .slice(0, slots)
    .map((it) => it.id);
}

/** Finds a completed local download matching the given library `videoId`. */
export function findCompletedDownloadForVideo<T extends DownloadQueueEntry>(
  items: T[],
  videoId: string
): T | null {
  const cleanId = String(videoId || '').trim();
  if (!cleanId) return null;
  for (const item of items || []) {
    if (!item || item.status !== 'completed' || !item.fileUri) continue;
    if (item.videoId && item.videoId === cleanId) return item;
    if (extractLibraryVideoIdFromUrl(item.url) === cleanId) return item;
  }
  return null;
}
