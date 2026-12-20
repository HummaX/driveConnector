import * as FileSystem from 'expo-file-system';
import { nativeBrowserBridge } from './nativeBrowserBridge';

const THUMBS_DIR = FileSystem.documentDirectory ? `${FileSystem.documentDirectory}downloads/thumbs/` : '';
const VIDEO_EXT_RE = /\.(?:mp4|mkv|webm|mov|m4v|ts|avi|3gp|flv)(?:[?#]|$)/i;
const MAX_CONCURRENT_THUMBS = 2;

const resolvedCache = new Map<string, string>();
const failedCache = new Set<string>();
const inFlight = new Map<string, Promise<string | null>>();

let activeJobs = 0;
const jobQueue: Array<() => void> = [];

function runThumbSlot<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeJobs += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeJobs = Math.max(0, activeJobs - 1);
          const next = jobQueue.shift();
          if (next) next();
        });
    };
    if (activeJobs < MAX_CONCURRENT_THUMBS) {
      start();
    } else {
      jobQueue.push(start);
    }
  });
}

function safeId(raw: string): string {
  return String(raw || 'item').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

export function isThumbnailCandidateUri(fileUri: string): boolean {
  const clean = String(fileUri || '').trim();
  if (!clean) return false;
  if (/\.(?:apk|zip|pdf|txt|json|m3u8)(?:[?#]|$)/i.test(clean)) return false;
  return VIDEO_EXT_RE.test(clean) || clean.startsWith('content://');
}

/**
 * Returns a cached local JPEG thumbnail for a completed offline video, generating one
 * via Android MediaMetadataRetriever (~15ms) on first request.
 */
export function getCachedLocalThumb(downloadId: string): string | null {
  return resolvedCache.get(downloadId) || null;
}

export function hasFailedLocalThumb(downloadId: string): boolean {
  return failedCache.has(downloadId);
}

export async function deleteLocalVideoThumb(downloadId: string): Promise<void> {
  if (!downloadId) return;
  resolvedCache.delete(downloadId);
  failedCache.delete(downloadId);
  if (!THUMBS_DIR) return;
  const outUri = `${THUMBS_DIR}${safeId(downloadId)}.jpg`;
  await FileSystem.deleteAsync(outUri, { idempotent: true }).catch(() => {});
}

export async function ensureLocalVideoThumb(downloadId: string, fileUri: string): Promise<string | null> {
  if (!downloadId || !fileUri || !THUMBS_DIR) return null;
  if (!isThumbnailCandidateUri(fileUri)) {
    failedCache.add(downloadId);
    return null;
  }
  const hit = resolvedCache.get(downloadId);
  if (hit) return hit;
  if (failedCache.has(downloadId)) return null;

  const existingTask = inFlight.get(downloadId);
  if (existingTask) return existingTask;

  const task = runThumbSlot(async () => {
    try {
      const outUri = `${THUMBS_DIR}${safeId(downloadId)}.jpg`;
      const info = await FileSystem.getInfoAsync(outUri).catch(() => ({ exists: false, size: 0 }));
      const size = 'size' in info && typeof info.size === 'number' ? info.size : 0;
      if (info.exists && size > 0) {
        resolvedCache.set(downloadId, outUri);
        return outUri;
      }
      if (info.exists && size <= 0) {
        await FileSystem.deleteAsync(outUri, { idempotent: true }).catch(() => {});
      }
      const generated = await nativeBrowserBridge.generateVideoThumbnail(fileUri, outUri);
      if (generated) {
        resolvedCache.set(downloadId, generated);
        return generated;
      }
      failedCache.add(downloadId);
      return null;
    } catch {
      failedCache.add(downloadId);
      return null;
    } finally {
      inFlight.delete(downloadId);
    }
  });

  inFlight.set(downloadId, task);
  return task;
}
