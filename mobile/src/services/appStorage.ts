import * as FileSystem from 'expo-file-system';

export interface AppStorageUsage {
  downloadsBytes: number;
  downloadsCount: number;
  travelPackBytes: number;
  travelPackCount: number;
  cacheBytes: number;
  otherDocsBytes: number;
  totalBytes: number;
  deviceFreeBytes: number | null;
}

function ensureTrailingSlash(uri: string): string {
  return uri.endsWith('/') ? uri : `${uri}/`;
}

async function measureDirectory(
  dirUri: string | null | undefined,
  maxDepth = 4
): Promise<{ bytes: number; fileCount: number }> {
  if (!dirUri || maxDepth < 0) return { bytes: 0, fileCount: 0 };
  const base = ensureTrailingSlash(dirUri);
  let entries: string[] = [];
  try {
    const info = await FileSystem.getInfoAsync(base);
    if (!info.exists || !info.isDirectory) return { bytes: 0, fileCount: 0 };
    entries = await FileSystem.readDirectoryAsync(base);
  } catch {
    return { bytes: 0, fileCount: 0 };
  }

  let bytes = 0;
  let fileCount = 0;
  for (const name of entries) {
    const entryUri = `${base}${name}`;
    try {
      const info = await FileSystem.getInfoAsync(entryUri);
      if (!info.exists) continue;
      if (info.isDirectory) {
        const sub = await measureDirectory(entryUri, maxDepth - 1);
        bytes += sub.bytes;
        fileCount += sub.fileCount;
      } else if (name !== '.nomedia') {
        bytes += typeof info.size === 'number' && info.size > 0 ? info.size : 0;
        fileCount += 1;
      }
    } catch {
      // skip unreadable entry
    }
  }
  return { bytes, fileCount };
}

export async function getAppStorageUsage(): Promise<AppStorageUsage> {
  const docsBase = FileSystem.documentDirectory ? ensureTrailingSlash(FileSystem.documentDirectory) : '';
  const downloadsUri = docsBase ? `${docsBase}downloads/` : '';
  const travelPackUri = docsBase ? `${docsBase}vault_pack/` : '';

  const [downloadsStats, travelPackStats, cacheStats, deviceFreeBytes] = await Promise.all([
    measureDirectory(downloadsUri),
    measureDirectory(travelPackUri),
    measureDirectory(FileSystem.cacheDirectory),
    FileSystem.getFreeDiskStorageAsync().catch(() => null),
  ]);

  let otherDocsBytes = 0;
  if (docsBase) {
    try {
      const topEntries = await FileSystem.readDirectoryAsync(docsBase);
      for (const name of topEntries) {
        if (name === 'downloads' || name === 'vault_pack') continue;
        const entryUri = `${docsBase}${name}`;
        try {
          const info = await FileSystem.getInfoAsync(entryUri);
          if (!info.exists) continue;
          if (info.isDirectory) {
            const sub = await measureDirectory(entryUri, 3);
            otherDocsBytes += sub.bytes;
          } else {
            otherDocsBytes += typeof info.size === 'number' && info.size > 0 ? info.size : 0;
          }
        } catch {
          // skip unreadable entry
        }
      }
    } catch {
      // ignore missing documentDirectory
    }
  }

  return {
    downloadsBytes: downloadsStats.bytes,
    downloadsCount: downloadsStats.fileCount,
    travelPackBytes: travelPackStats.bytes,
    travelPackCount: travelPackStats.fileCount,
    cacheBytes: cacheStats.bytes,
    otherDocsBytes,
    totalBytes: downloadsStats.bytes + travelPackStats.bytes + otherDocsBytes + cacheStats.bytes,
    deviceFreeBytes: typeof deviceFreeBytes === 'number' && deviceFreeBytes >= 0 ? deviceFreeBytes : null,
  };
}

export async function clearAppCache(): Promise<void> {
  if (!FileSystem.cacheDirectory) return;
  const cacheBase = ensureTrailingSlash(FileSystem.cacheDirectory);
  let entries: string[] = [];
  try {
    entries = await FileSystem.readDirectoryAsync(cacheBase);
  } catch {
    return;
  }
  for (const name of entries) {
    try {
      await FileSystem.deleteAsync(`${cacheBase}${name}`, { idempotent: true });
    } catch {
      // skip locked cache entry
    }
  }
}
