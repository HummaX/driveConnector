import { VideoItem } from '../types';

export function formatDisplayTitle(rawTitle?: string | null): string {
  const raw = String(rawTitle || '').trim();
  if (!raw) return 'Untitled Media';
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
  const isLongToken = raw.length >= 36 && !/[\s._-]/.test(raw);
  if (isUuid) return `Media · ${raw.slice(0, 8).toUpperCase()}`;
  if (isLongToken) return `Media · ${raw.slice(0, 10)}…${raw.slice(-6)}`;

  let cleaned = raw
    .replace(/\.(mp4|mkv|webm|mov|m4v|avi|ts)$/i, '')
    .replace(/_/g, ' ')
    .replace(/\.{2,}/g, ' ');
  if (/(?:[A-Za-z0-9]{2,}\.){2,}[A-Za-z0-9]{2,}/.test(cleaned)) {
    cleaned = cleaned.replace(/(?<=[A-Za-z0-9])\.(?=[A-Za-z0-9])/g, ' ');
  }
  cleaned = cleaned
    .replace(/\b(x265|x264|h\.?265|h\.?264|hevc|webrip|web-dl|bluray|blu-ray|brrip|hdtv|remux|10bit|aac|ac3|ddp\d*(?:\.\d)?|dts(?:-hd)?)\b(?:-[A-Za-z0-9]+)?/gi, ' ')
    .replace(/-[A-Z0-9]{3,}$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw;
}

export function formatBytes(bytes?: number | null): string {
  const b = Number(bytes || 0);
  if (b <= 0) return '0 MB';
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(sec?: number | null): string {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

export function formatEta(sec?: number | null): string {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s <= 0) return '';
  if (s < 60) return `ETA ${s}s`;
  return `ETA ${Math.floor(s / 60)}m ${s % 60}s`;
}

export function formatUptime(sec?: number | null): string {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  return `${m}m ${rem}s`;
}

export function isCloudVideo(v?: Partial<VideoItem> | null): boolean {
  return Boolean(v && (v.source === 'GDRIVE' || v.status === 'REMOTE_ONLY' || v.drive_file_id));
}

export function inferResolutionTag(v?: Partial<VideoItem> | null): string {
  if (v && v.resolution_tag) return String(v.resolution_tag);
  const w = Number((v && v.width) || 0);
  const h = Number((v && v.height) || 0);
  if (w > 0 || h > 0) {
    if (w >= 7600 || h >= 4200) return '8K';
    if (w >= 3800 || h >= 2000) return '4K';
    if (w >= 2500 || h >= 1400) return '1440p';
    if (w >= 1880 || h >= 1000) return '1080p';
    if (w >= 1240 || h >= 700) return '720p';
    if (w >= 800 || h >= 460) return '480p';
    return 'SD';
  }
  const name = String((v && v.title) || '');
  const m = name.match(/(?:^|[\s._\-([[])(8k|4k|2160p|1440p|1080p|720p|480p)(?:$|[\s._\-)\]])/i);
  if (!m) return '';
  const tok = m[1].toUpperCase();
  return tok === '2160P' ? '4K' : tok.replace('P', 'p');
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
