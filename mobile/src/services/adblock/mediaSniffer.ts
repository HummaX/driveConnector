import type { SniffedMediaItem } from '../../types';
import { extractHostname, isBlockedRequest, isDomainBlocked } from './blocklist';

const STREAM_ENDPOINT_RE = /\/(?:get_video\?|get_file\/|videoplayback\?|vfile\/)/i;
const EMBED_HOST_PAGE_RE =
  /(?:^|\.|\/\/)(?:streamtape|strtape|stape|mixdrop|mxdrop|dood|d0000d|ds2play|doodstream|filemoon|voe|vidoza|upstream|streamwish|vidhide|lulustream|vtube|supervideo|vidmoly|wolfstream)\.[a-z]{2,6}\/(?:e|v|d|f|embed|watch)\//i;
const GENERIC_EMBED_MEDIA_PATH_RE =
  /(?:^|\/)(?:e|embed)\/[A-Za-z0-9_-]{6,}\/[^/?#]+\.(?:mp4|webm|mkv|mov)(?:[?#]|$)/i;
const CHUNK_IGNORE_RE = /(?:^|\/)(?:seg[_-]?\d+|chunk[_-]?\d+|frag[_-]?\d+)[^/]*\.(?:m4s|ts)(?:[?#]|$)/i;
const NOISE_MEDIA_RE =
  /(?:^|[/._-])(?:preview|preview[_-]?clips?|thumb|thumbnails?|tmb\d*|sample|storyboard|mediabook|teaser|hover|preroll|midroll|postroll|bumper|creatives|banner[_-]?video|ad[_-]?video|promo[_-]?clip|subtitles?|caption|audio[_-]?only)(?:$|[/._?-])|\/ads\/|\.(?:vtt|bif|srt)(?:[?#]|$)/i;

export function isEmbedPageUrl(url: string): boolean {
  const raw = String(url || '').trim();
  if (!raw) return false;
  return EMBED_HOST_PAGE_RE.test(raw) || GENERIC_EMBED_MEDIA_PATH_RE.test(raw);
}

export function isNoiseMediaUrl(url: string): boolean {
  const raw = String(url || '').trim();
  if (!raw) return true;
  if (isEmbedPageUrl(raw)) return true;
  if (CHUNK_IGNORE_RE.test(raw)) return true;
  return NOISE_MEDIA_RE.test(raw);
}

function qualityLabelForHeight(height: number): string {
  if (height >= 2160) return '4K';
  if (height >= 1440) return '1440p';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  if (height >= 360) return '360p';
  if (height >= 240) return '240p';
  return height > 0 ? `${height}p` : '';
}

export function parseQualityFromUrl(url: string): {
  height: number;
  qualityLabel: string;
  bitrateKbps?: number;
  isMaster: boolean;
} {
  const raw = String(url || '');
  let height = 0;
  let qualityLabel = '';

  const dimMatch = raw.match(/(?:^|[^0-9])(\d{3,4})x(\d{3,4})(?:[^0-9]|$)/i);
  if (dimMatch) {
    const h = Number(dimMatch[2]);
    if (h >= 240 && h <= 4320) {
      height = h;
      qualityLabel = qualityLabelForHeight(h);
    }
  }

  if (!height) {
    const tagMatch = raw.match(/(?:^|[^a-zA-Z0-9])(4k|2160p|1440p|1080p|720p|480p|360p|240p)(?:[^a-zA-Z0-9]|$)/i);
    if (tagMatch) {
      const tok = tagMatch[1].toLowerCase();
      height = tok === '4k' ? 2160 : parseInt(tok, 10) || 0;
      qualityLabel = qualityLabelForHeight(height);
    }
  }

  if (!height) {
    const symMatch = raw.match(/(?:^|[^a-zA-Z0-9])(fhd|uhd|hd|sd)(?:[^a-zA-Z0-9]|$)/i);
    if (symMatch) {
      const st = symMatch[1].toLowerCase();
      height = st === 'uhd' ? 2160 : st === 'fhd' ? 1080 : st === 'hd' ? 720 : 480;
      qualityLabel = qualityLabelForHeight(height);
    }
  }

  let bitrateKbps: number | undefined;
  const brMatch = raw.match(/(?:^|[^a-zA-Z0-9])(\d{3,5})[kK](?:[^a-zA-Z0-9]|$)/);
  if (brMatch) {
    const k = Number(brMatch[1]);
    if (k >= 100 && k <= 80000) bitrateKbps = k;
  }

  const isMaster =
    height === 0 && /\.m3u8\/?(?:[?#]|$)/i.test(raw) && /(?:^|\/)(?:master|playlist|index)[^/?#]*\.m3u8\/?/i.test(raw);

  return { height, qualityLabel, bitrateKbps, isMaster };
}

export interface HlsVariantEntry {
  url: string;
  height: number;
  qualityLabel: string;
  bitrateKbps?: number;
}

export function parseHlsMasterVariants(m3u8Text: string, masterUrl: string): HlsVariantEntry[] {
  if (!m3u8Text || m3u8Text.indexOf('#EXT-X-STREAM-INF') === -1) return [];
  const lines = m3u8Text.replace(/\r+/g, '').split('\n');
  const out: HlsVariantEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;

    let uriLine = '';
    for (let j = i + 1; j < lines.length; j++) {
      const cand = lines[j].trim();
      if (!cand) continue;
      if (cand.startsWith('#')) {
        if (cand.startsWith('#EXT-X-STREAM-INF:')) break;
        continue;
      }
      uriLine = cand;
      break;
    }
    if (!uriLine) continue;

    let absUrl = uriLine;
    try {
      absUrl = new URL(uriLine, masterUrl).href;
    } catch {
      continue;
    }
    if (!/^https?:/i.test(absUrl) || isNoiseMediaUrl(absUrl)) continue;

    let height = 0;
    const resMatch = line.match(/RESOLUTION=\s*\d+\s*x\s*(\d+)/i);
    if (resMatch) height = Number(resMatch[1]) || 0;
    if (!height) height = parseQualityFromUrl(absUrl).height;

    let bitrateKbps: number | undefined;
    const bwMatch = line.match(/BANDWIDTH=\s*(\d+)/i);
    if (bwMatch) bitrateKbps = Math.round(Number(bwMatch[1]) / 1000) || undefined;

    out.push({
      url: absUrl,
      height,
      qualityLabel: height > 0 ? qualityLabelForHeight(height) : 'Auto',
      bitrateKbps,
    });
  }
  return out;
}

function cleanPathKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return rawUrl.split('?')[0];
  }
}

export function rankAndDedupeSniffedMedia(items: SniffedMediaItem[]): SniffedMediaItem[] {
  const filtered = (items || []).filter((it) => {
    if (!it || !it.url || isNoiseMediaUrl(it.url)) return false;
    const host = extractHostname(it.url);
    if (isDomainBlocked(host) || isBlockedRequest(it.url)) return false;
    if (it.sizeBytes && it.sizeBytes > 0 && it.sizeBytes < 200_000) return false;
    return true;
  });

  const primaryHosts = new Set(
    filtered
      .filter((it) => Boolean(it.isPrimaryPlayer))
      .map((it) => extractHostname(it.url))
      .filter(Boolean)
  );
  const hasPrimary = primaryHosts.size > 0;
  const scoped = hasPrimary
    ? filtered.filter(
        (it) =>
          Boolean(it.isPrimaryPlayer) ||
          (it.kind === 'hls' && primaryHosts.has(extractHostname(it.url)))
      )
    : filtered;

  const enriched: SniffedMediaItem[] = scoped.map((it) => {
    const parsed = parseQualityFromUrl(it.url);
    const height = it.height || parsed.height || 0;
    const qualityLabel = it.qualityLabel || parsed.qualityLabel || (height > 0 ? qualityLabelForHeight(height) : undefined);
    const bitrateKbps = it.bitrateKbps || parsed.bitrateKbps;
    const isMaster = typeof it.isMaster === 'boolean' ? it.isMaster : parsed.isMaster;
    return { ...it, height, qualityLabel, bitrateKbps, isMaster };
  });

  const hasConcreteQuality = enriched.some((it) => (it.height || 0) > 0);
  const withoutRedundantMaster = hasConcreteQuality
    ? enriched.filter((it) => !(it.isMaster && !(it.height || 0)))
    : enriched;

  const bestByKey = new Map<string, SniffedMediaItem>();
  for (const item of withoutRedundantMaster) {
    const fmtGroup = item.kind === 'mp4' || item.kind === 'video' ? 'mp4' : 'hls';
    const resKey = (item.height || 0) > 0 ? String(item.height) : cleanPathKey(item.url);
    const key = `${fmtGroup}:${resKey}`;
    const existing = bestByKey.get(key);
    if (!existing) {
      bestByKey.set(key, item);
      continue;
    }
    const curScore = (item.sizeBytes || 0) * 10 + (item.bitrateKbps || 0);
    const prevScore = (existing.sizeBytes || 0) * 10 + (existing.bitrateKbps || 0);
    if (curScore > prevScore || (curScore === prevScore && (item.detectedAt || 0) > (existing.detectedAt || 0))) {
      bestByKey.set(key, item);
    }
  }

  const sorted = Array.from(bestByKey.values()).sort((a, b) => {
    const hDiff = (b.height || 0) - (a.height || 0);
    if (hDiff !== 0) return hDiff;
    const fmtRank = (k: SniffedMediaItem['kind']) => (k === 'mp4' || k === 'video' ? 2 : 1);
    const fDiff = fmtRank(b.kind) - fmtRank(a.kind);
    if (fDiff !== 0) return fDiff;
    const brDiff = (b.bitrateKbps || 0) - (a.bitrateKbps || 0);
    if (brDiff !== 0) return brDiff;
    return (b.sizeBytes || 0) - (a.sizeBytes || 0);
  });

  return sorted.map((it, idx) => ({ ...it, isRecommended: idx === 0 }));
}

export function classifySniffedMediaKind(url: string): 'mp4' | 'hls' | 'dash' | 'video' | null {
  const raw = String(url || '').trim();
  if (!raw.startsWith('http://') && !raw.startsWith('https://')) return null;
  if (isNoiseMediaUrl(raw)) return null;
  if (/\.m3u8\/?(?:[?#]|$)/i.test(raw)) return 'hls';
  if (/\.mpd\/?(?:[?#]|$)/i.test(raw)) return 'dash';
  if (/\.(?:mp4|m4v|webm|mkv|mov)\/?(?:[?#]|$)/i.test(raw)) return 'mp4';
  if (STREAM_ENDPOINT_RE.test(raw)) return 'video';
  return null;
}
