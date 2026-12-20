export function formatBytes(bytes?: number | null): string {
  const b = Number(bytes || 0);
  if (!Number.isFinite(b) || b <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  const val = b / Math.pow(1024, i);
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatSpeed(bps?: number | null): string {
  const v = Number(bps || 0);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB/s`;
  if (v >= 1024) return `${(v / 1024).toFixed(0)} KB/s`;
  return `${Math.round(v)} B/s`;
}

export function formatDuration(totalSec?: number | null): string {
  const sec = Math.max(0, Math.floor(Number(totalSec || 0)));
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatEta(seconds?: number | null): string {
  const s = Math.max(0, Math.floor(Number(seconds || 0)));
  if (!s) return '';
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export function formatUptime(seconds?: number | null): string {
  const s = Math.max(0, Math.floor(Number(seconds || 0)));
  if (!s) return '—';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function parseMagnetLink(rawInput: string): {
  isTorrent: boolean;
  infohash: string;
  title: string;
  sources: string[];
} {
  const s = String(rawInput || '').trim();
  if (!s) return { isTorrent: false, infohash: '', title: '', sources: [] };
  if (/^magnet:\?/i.test(s)) {
    const xtMatch = s.match(/xt=urn:btih:([a-zA-Z0-9]+)/i);
    const dnMatch = s.match(/[?&]dn=([^&]+)/i);
    const trackers: string[] = [];
    const trRe = /[?&]tr=([^&]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = trRe.exec(s)) !== null) {
      try {
        trackers.push(decodeURIComponent(m[1]));
      } catch {
        // ignore malformed tracker URL
      }
    }
    let ih = (xtMatch && xtMatch[1]) || '';
    if (ih.length === 32 && /^[A-Z2-7]+$/i.test(ih)) {
      const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      let bits = '';
      for (const ch of ih.toUpperCase()) {
        const idx = alpha.indexOf(ch);
        if (idx >= 0) bits += idx.toString(2).padStart(5, '0');
      }
      let hex = '';
      for (let i = 0; i + 4 <= bits.length && hex.length < 40; i += 4) {
        hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
      }
      ih = hex;
    }
    ih = ih.toLowerCase();
    let title = '';
    if (dnMatch && dnMatch[1]) {
      try {
        title = decodeURIComponent(dnMatch[1].replace(/\+/g, ' '));
      } catch {
        title = dnMatch[1];
      }
    }
    return {
      isTorrent: /^[a-f0-9]{40}$/.test(ih),
      infohash: ih,
      title,
      sources: trackers,
    };
  }
  if (/^[a-fA-F0-9]{40}$/.test(s)) {
    return { isTorrent: true, infohash: s.toLowerCase(), title: '', sources: [] };
  }
  return { isTorrent: false, infohash: '', title: '', sources: [] };
}

export function formatDisplayTitle(rawTitle?: string | null): string {
  const clean = String(rawTitle || 'Untitled Video')
    .replace(/\.(mp4|mkv|webm|mov|avi|m4v|ts)$/i, '')
    .replace(/^Media\s*[·•-]\s*/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return clean || 'Untitled Video';
}

export function formatCleanTitle(rawTitle?: string | null): string {
  const base = formatDisplayTitle(rawTitle);
  const stripped = base
    .replace(
      /\b(?:2160p|4k|1440p|1080p|720p|480p|web[-.\s]?dl|webrip|bluray|blu[-.\s]?ray|brrip|hdrip|dvdrip|hdr10\+?|hdr|dv|dovi|hevc|x265|h\.?265|x264|h\.?264|aac|ac3|eac3|dts|ddp(?:\d(?:\.\d)?)?|remux|10bit|8bit|proper|repack|bone|yts|yify|rarbg|evo|tigole)\b/gi,
      ' '
    )
    .replace(/\b5\s*1\b/g, ' ')
    .replace(/\b7\s*1\b/g, ' ')
    .replace(/\s+(?:19\d\d|20\d\d)\s*$/g, ' ')
    .replace(/\((?:[^)]*?\b(?:1080p|720p|4k|web|bluray|hevc|x265|x264)\b[^)]*)\)/gi, ' ')
    .replace(/[()[\]]+/g, ' ')
    .replace(/\s*[-·•]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return stripped || base;
}

export function resolveAbsoluteUrl(baseUrl: string, maybeRelative?: string | null): string | null {
  if (!maybeRelative) return null;
  const trimmed = maybeRelative.trim();
  if (!trimmed) return null;
  if (/^(https?:|file:|data:)/i.test(trimmed)) return trimmed;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `${cleanBase}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

export function formatDriveFetchTelemetry(opts: {
  speedBps?: number;
  bufferedAheadSec?: number;
  cachedBytes?: number;
  activeWorkers?: number;
}): string {
  const parts: string[] = [];
  const speedText = formatSpeed(opts.speedBps);
  if (speedText) parts.push(speedText);

  const bufSec = Math.max(0, Math.round(Number(opts.bufferedAheadSec || 0)));
  if (bufSec > 0) {
    parts.push(`${bufSec}s buffered`);
  } else if (Number(opts.cachedBytes || 0) > 0) {
    parts.push(`${formatBytes(opts.cachedBytes)} cached`);
  }

  const workers = Math.max(0, Math.floor(Number(opts.activeWorkers || 0)));
  if (workers > 1 && parts.length < 3) {
    parts.push(`${workers} streams`);
  }

  return parts.length > 0 ? parts.join(' · ') : 'Connecting at full speed...';
}

export interface NativeWebViewDownloadEvent {
  url: string;
  userAgent?: string;
  contentDisposition?: string;
  mimetype?: string;
  fileName?: string;
  pageUrl?: string;
  pageTitle?: string;
  contentLength?: number;
}

export function parseNativeWebViewDownloadPayload(
  raw: unknown
): NativeWebViewDownloadEvent | null {
  if (!raw) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;
  const url = typeof obj.url === 'string' ? obj.url.trim() : '';
  if (!url) return null;
  return {
    url,
    userAgent: typeof obj.userAgent === 'string' ? obj.userAgent : undefined,
    contentDisposition:
      typeof obj.contentDisposition === 'string' ? obj.contentDisposition : undefined,
    mimetype: typeof obj.mimetype === 'string' ? obj.mimetype : undefined,
    fileName: typeof obj.fileName === 'string' ? obj.fileName : undefined,
    pageUrl: typeof obj.pageUrl === 'string' ? obj.pageUrl : undefined,
    pageTitle: typeof obj.pageTitle === 'string' ? obj.pageTitle : undefined,
    contentLength: typeof obj.contentLength === 'number' ? obj.contentLength : undefined,
  };
}

export interface NativeWebViewMediaEvent {
  url: string;
  kind: 'mp4' | 'hls' | 'dash' | 'video';
  referer?: string;
  origin?: string;
  userAgent?: string;
}

export function parseNativeWebViewMediaPayload(
  raw: unknown
): NativeWebViewMediaEvent | null {
  if (!raw) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;
  const url = typeof obj.url === 'string' ? obj.url.trim() : '';
  if (!/^https?:\/\//i.test(url)) return null;
  const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : 'video';
  const kind: NativeWebViewMediaEvent['kind'] =
    rawKind === 'mp4' || rawKind === 'hls' || rawKind === 'dash' ? rawKind : 'video';
  return {
    url,
    kind,
    referer: typeof obj.referer === 'string' && obj.referer.trim() ? obj.referer.trim() : undefined,
    origin: typeof obj.origin === 'string' && obj.origin.trim() ? obj.origin.trim() : undefined,
    userAgent:
      typeof obj.userAgent === 'string' && obj.userAgent.trim() ? obj.userAgent.trim() : undefined,
  };
}

export function looksLikeHtmlOrPlaylistPayload(sampleText: string): boolean {
  const s = String(sampleText || '')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (!s) return false;
  return (
    s.startsWith('<!doctype') ||
    s.startsWith('<html') ||
    s.startsWith('<head') ||
    s.startsWith('<body') ||
    s.startsWith('<script') ||
    s.startsWith('<?xml') ||
    s.startsWith('#extm3u')
  );
}

export function hasCatalogTrailer(
  video?: { imdb_id?: string | null; tmdb_id?: string | null } | null
): boolean {
  if (!video) return false;
  const imdb = typeof video.imdb_id === 'string' ? video.imdb_id.trim() : '';
  const tmdb = video.tmdb_id != null ? String(video.tmdb_id).trim() : '';
  return Boolean(imdb || tmdb);
}

export interface DownloadNotificationSummary {
  activeCount: number;
  title: string;
  progressPct: number;
  detailText: string;
}

export function summarizeActiveDownloadsForNotification(
  items: Array<{
    status: string;
    title?: string;
    downloadedBytes?: number;
    totalBytes?: number;
    speedBps?: number;
  }>
): DownloadNotificationSummary {
  const active = (items || []).filter((it) => it && it.status === 'downloading');
  if (active.length === 0) {
    return { activeCount: 0, title: '', progressPct: 0, detailText: '' };
  }
  const totalSpeed = active.reduce((sum, it) => sum + Math.max(0, Number(it.speedBps || 0)), 0);
  const totalDone = active.reduce((sum, it) => sum + Math.max(0, Number(it.downloadedBytes || 0)), 0);
  const totalSize = active.reduce((sum, it) => sum + Math.max(0, Number(it.totalBytes || 0)), 0);
  const progressPct =
    totalSize > 0 ? Math.max(0, Math.min(100, Math.round((totalDone / totalSize) * 100))) : 0;
  const speedStr = formatSpeed(totalSpeed);
  const title =
    active.length === 1
      ? (active[0].title || 'Downloading video').trim()
      : `Downloading ${active.length} files`;
  const parts: string[] = [];
  if (active.length > 1) parts.push(`${active.length} active`);
  if (progressPct > 0) parts.push(`${progressPct}%`);
  if (speedStr) parts.push(speedStr);
  const detailText = parts.length > 0 ? parts.join(' · ') : 'Keeping download alive in background...';
  return { activeCount: active.length, title, progressPct, detailText };
}
