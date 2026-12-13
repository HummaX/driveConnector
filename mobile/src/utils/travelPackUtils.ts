import type { RgGifItem } from './redgifsParser';

export interface TravelPackManifestItem {
  id: string;
  source: 'rg' | 'vault';
  title: string;
  url: string;
  fallback_url?: string;
  poster_url?: string;
  duration?: number;
  user_name?: string;
  tags?: string[];
  needs_auth?: boolean;
}

export interface TravelPackEntry {
  id: string;
  source: 'rg' | 'vault';
  title: string;
  userName: string;
  tags: string[];
  duration: number;
  localUri: string;
  localPosterUri?: string;
  sizeBytes: number;
  cachedAt: number;
  remoteUrl?: string;
}

export function selectTravelPackCandidates(
  serverItems: TravelPackManifestItem[],
  fallbackRgItems: RgGifItem[],
  limit = 40
): TravelPackManifestItem[] {
  const maxItems = Math.max(1, Math.min(80, Math.floor(limit || 40)));
  const seen = new Set<string>();
  const out: TravelPackManifestItem[] = [];

  for (const item of serverItems || []) {
    if (!item || !item.id || !item.url) continue;
    const src: 'rg' | 'vault' = item.source === 'vault' ? 'vault' : 'rg';
    const key = `${src}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...item,
      source: src,
      tags: Array.isArray(item.tags) ? item.tags : [],
    });
    if (out.length >= maxItems) return out;
  }

  for (const rg of fallbackRgItems || []) {
    if (!rg || !rg.id) continue;
    const primaryUrl = rg.sdUrl || rg.hdUrl;
    if (!primaryUrl) continue;
    const key = `rg:${rg.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: rg.id,
      source: 'rg',
      title: rg.userName ? `@${rg.userName}` : `RG ${rg.id}`,
      url: primaryUrl,
      fallback_url: rg.hdUrl || rg.sdUrl,
      poster_url: rg.posterUrl || rg.thumbnailUrl || '',
      duration: rg.duration || 0,
      user_name: rg.userName || '',
      tags: rg.tags || [],
      needs_auth: false,
    });
    if (out.length >= maxItems) break;
  }

  return out;
}

export function travelPackEntryToRgItem(entry: TravelPackEntry): RgGifItem {
  return {
    id: entry.id,
    userName: entry.userName || 'vault',
    description: entry.title || '',
    duration: Number(entry.duration || 0),
    hasAudio: true,
    width: 720,
    height: 1280,
    views: 0,
    likes: 0,
    tags: Array.isArray(entry.tags) && entry.tags.length > 0 ? entry.tags : ['offline'],
    hdUrl: entry.localUri,
    sdUrl: entry.localUri,
    posterUrl: entry.localPosterUri || '',
    thumbnailUrl: entry.localPosterUri || '',
    webUrl: entry.remoteUrl || '',
    createDate: entry.cachedAt || 0,
  };
}
