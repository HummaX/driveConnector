/**
 * Pure RG Reels preload window, filename hashing, and LRU eviction logic.
 * Zero React Native / Expo imports so Node unit tests import it directly.
 */

export interface RgPreloadCandidate {
  id: string;
  hdUrl?: string;
  sdUrl?: string;
}

export interface RgLruEntry {
  url: string;
  fileUri: string;
  bytes: number;
  lastUsedAt: number;
}

export interface RgEvictedEntry {
  url: string;
  fileUri: string;
}

/** Deterministic safe filename for a media URL so HD/SD never collide. */
export function buildRgPreloadCacheFilename(url: string): string {
  const raw = String(url || '').trim();
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 33) ^ ch) >>> 0;
  }
  return `rg_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}.mp4`;
}

/**
 * Returns deduplicated HTTP(S) URLs to pre-warm around activeIndex,
 * prioritizing upcoming clips (`activeIndex + 1..lookahead`) before `activeIndex`.
 */
export function computePreloadTargets(
  items: RgPreloadCandidate[],
  activeIndex: number,
  quality: 'hd' | 'sd',
  lookahead = 2
): string[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const safeLookahead = Math.max(0, Math.min(5, Math.floor(lookahead)));
  const orderedIndices: number[] = [];
  for (let offset = 1; offset <= safeLookahead; offset += 1) {
    orderedIndices.push(activeIndex + offset);
  }
  orderedIndices.push(activeIndex);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const idx of orderedIndices) {
    if (idx < 0 || idx >= items.length) continue;
    const item = items[idx];
    if (!item) continue;
    const url = ((quality === 'hd' ? item.hdUrl || item.sdUrl : item.sdUrl || item.hdUrl) || '').trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

/** Returns in-flight URLs that are no longer part of the desired preload window. */
export function selectStaleActiveUrls(inFlightUrls: string[], desiredUrls: string[]): string[] {
  const desired = new Set(desiredUrls);
  return inFlightUrls.filter((u) => !desired.has(u));
}

export class RgLruIndex {
  private readonly maxFiles: number;
  private readonly maxBytes: number;
  private entries = new Map<string, RgLruEntry>();
  private totalBytes = 0;

  constructor(maxFiles = 24, maxBytes = 75 * 1024 * 1024) {
    this.maxFiles = Math.max(1, maxFiles);
    this.maxBytes = Math.max(1024, maxBytes);
  }

  has(url: string): boolean {
    return this.entries.has(url);
  }

  touch(url: string, now = Date.now()): string | null {
    const existing = this.entries.get(url);
    if (!existing) return null;
    existing.lastUsedAt = now;
    return existing.fileUri;
  }

  put(url: string, fileUri: string, bytes: number, now = Date.now()): RgEvictedEntry[] {
    const safeBytes = Math.max(0, Math.floor(bytes));
    const prev = this.entries.get(url);
    if (prev) {
      this.totalBytes -= prev.bytes;
    }
    this.entries.set(url, { url, fileUri, bytes: safeBytes, lastUsedAt: now });
    this.totalBytes += safeBytes;

    const evicted: RgEvictedEntry[] = [];
    while (this.entries.size > this.maxFiles || this.totalBytes > this.maxBytes) {
      let oldestKey: string | null = null;
      let oldestAt = Infinity;
      for (const [k, v] of this.entries.entries()) {
        if (k === url && this.entries.size > 1) continue;
        if (v.lastUsedAt < oldestAt) {
          oldestAt = v.lastUsedAt;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const victim = this.entries.get(oldestKey);
      if (!victim) break;
      this.entries.delete(oldestKey);
      this.totalBytes = Math.max(0, this.totalBytes - victim.bytes);
      evicted.push({ url: victim.url, fileUri: victim.fileUri });
    }
    return evicted;
  }

  remove(url: string): void {
    const existing = this.entries.get(url);
    if (!existing) return;
    this.entries.delete(url);
    this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  getStats(): { count: number; totalBytes: number } {
    return { count: this.entries.size, totalBytes: this.totalBytes };
  }
}
