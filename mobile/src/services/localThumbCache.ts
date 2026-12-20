import * as FileSystem from 'expo-file-system';
import { nativeBrowserBridge } from './nativeBrowserBridge';

const THUMBS_DIR = FileSystem.documentDirectory ? `${FileSystem.documentDirectory}downloads/thumbs/` : '';
const resolvedCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();

function safeId(raw: string): string {
  return String(raw || 'item').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

/**
 * Returns a cached local JPEG thumbnail for a completed offline video, generating one
 * via Android MediaMetadataRetriever (~15ms) on first request.
 */
export function getCachedLocalThumb(downloadId: string): string | null {
  return resolvedCache.get(downloadId) || null;
}

export async function ensureLocalVideoThumb(downloadId: string, fileUri: string): Promise<string | null> {
  if (!downloadId || !fileUri || !THUMBS_DIR) return null;
  const hit = resolvedCache.get(downloadId);
  if (hit) return hit;

  const existingTask = inFlight.get(downloadId);
  if (existingTask) return existingTask;

  const task = (async () => {
    try {
      const outUri = `${THUMBS_DIR}${safeId(downloadId)}.jpg`;
      const info = await FileSystem.getInfoAsync(outUri).catch(() => ({ exists: false }));
      if (info.exists) {
        resolvedCache.set(downloadId, outUri);
        return outUri;
      }
      const generated = await nativeBrowserBridge.generateVideoThumbnail(fileUri, outUri);
      if (generated) {
        resolvedCache.set(downloadId, generated);
        return generated;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlight.delete(downloadId);
    }
  })();

  inFlight.set(downloadId, task);
  return task;
}
