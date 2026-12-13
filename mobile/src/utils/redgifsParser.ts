export interface RgGifItem {
  id: string;
  userName: string;
  description: string;
  duration: number;
  hasAudio: boolean;
  width: number;
  height: number;
  views: number;
  likes: number;
  tags: string[];
  hdUrl: string;
  sdUrl: string;
  posterUrl: string;
  thumbnailUrl: string;
  webUrl: string;
  createDate: number;
}

export interface RgTagItem {
  name: string;
  count: number;
}

export const RG_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export function getRgMediaHeaders(): Record<string, string> {
  return {
    'User-Agent': RG_MOBILE_UA,
    Referer: 'https://www.redgifs.com/',
    Origin: 'https://www.redgifs.com',
    Accept: '*/*',
  };
}

export function formatCompactCount(n?: number | null): string {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.floor(num));
}

function pickStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function pickNum(val: unknown): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

export function parseRgGifList(payload: unknown): {
  items: RgGifItem[];
  page: number;
  pages: number;
  total: number;
} {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawGifs = Array.isArray(obj.gifs) ? obj.gifs : [];
  const seen = new Set<string>();
  const items: RgGifItem[] = [];

  for (const entry of rawGifs) {
    if (!entry || typeof entry !== 'object') continue;
    const g = entry as Record<string, unknown>;
    const id = pickStr(g.id);
    if (!id || seen.has(id)) continue;

    const urls = g.urls && typeof g.urls === 'object' ? (g.urls as Record<string, unknown>) : {};
    const hdRaw = pickStr(urls.hd);
    const sdRaw = pickStr(urls.sd);
    const silentRaw = pickStr(urls.silent);
    const hdUrl = hdRaw || sdRaw || silentRaw;
    const sdUrl = sdRaw || hdRaw || silentRaw;
    if (!hdUrl && !sdUrl) continue;

    const posterUrl = pickStr(urls.poster) || pickStr(urls.thumbnail);
    const thumbnailUrl = pickStr(urls.thumbnail) || posterUrl;
    const rawTags = Array.isArray(g.tags) ? g.tags : [];
    const tags = rawTags
      .map((t) => (typeof t === 'string' ? t.trim() : ''))
      .filter(Boolean);

    seen.add(id);
    items.push({
      id,
      userName: pickStr(g.userName) || 'creator',
      description: pickStr(g.description),
      duration: Math.max(0, pickNum(g.duration)),
      hasAudio: Boolean(g.hasAudio),
      width: Math.max(0, Math.floor(pickNum(g.width))),
      height: Math.max(0, Math.floor(pickNum(g.height))),
      views: Math.max(0, Math.floor(pickNum(g.views))),
      likes: Math.max(0, Math.floor(pickNum(g.likes))),
      tags,
      hdUrl,
      sdUrl,
      posterUrl,
      thumbnailUrl,
      webUrl: pickStr(urls.html) || `https://www.redgifs.com/watch/${id}`,
      createDate: Math.max(0, pickNum(g.createDate)),
    });
  }

  return {
    items,
    page: Math.max(1, Math.floor(pickNum(obj.page) || 1)),
    pages: Math.max(1, Math.floor(pickNum(obj.pages) || 1)),
    total: Math.max(items.length, Math.floor(pickNum(obj.total) || items.length)),
  };
}

export function parseRgTrendingTags(payload: unknown): RgTagItem[] {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawTags = Array.isArray(obj.tags) ? obj.tags : Array.isArray(payload) ? payload : [];
  const seen = new Set<string>();
  const out: RgTagItem[] = [];

  for (const entry of rawTags) {
    let name = '';
    let count = 0;
    if (typeof entry === 'string') {
      name = entry.trim();
    } else if (entry && typeof entry === 'object') {
      const t = entry as Record<string, unknown>;
      name = pickStr(t.name);
      count = Math.max(0, Math.floor(pickNum(t.count)));
    }
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, count });
    if (out.length >= 24) break;
  }

  return out;
}
