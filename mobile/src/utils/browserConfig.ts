export type SearchEngineId = 'ddg' | 'yandex' | 'bing' | 'google';

export interface SearchEngineConfig {
  id: SearchEngineId;
  label: string;
  short: string;
  searchUrlPrefix: string;
  homeUrl: string;
}

export const SEARCH_ENGINES: Record<SearchEngineId, SearchEngineConfig> = {
  ddg: {
    id: 'ddg',
    label: 'DuckDuckGo (SafeSearch OFF)',
    short: 'DDG',
    searchUrlPrefix: 'https://duckduckgo.com/?kp=-2&q=',
    homeUrl: 'https://duckduckgo.com/?kp=-2',
  },
  yandex: {
    id: 'yandex',
    label: 'Yandex (Unfiltered)',
    short: 'Yandex',
    searchUrlPrefix: 'https://yandex.com/search/?family=no&text=',
    homeUrl: 'https://yandex.com',
  },
  bing: {
    id: 'bing',
    label: 'Bing (SafeSearch OFF)',
    short: 'Bing',
    searchUrlPrefix: 'https://www.bing.com/search?adlt=off&q=',
    homeUrl: 'https://www.bing.com',
  },
  google: {
    id: 'google',
    label: 'Google (SafeSearch OFF)',
    short: 'Google',
    searchUrlPrefix: 'https://www.google.com/search?safe=off&q=',
    homeUrl: 'https://www.google.com',
  },
};

export interface SpeedDialItem {
  id: string;
  label: string;
  url: string;
  short: string;
  color: string;
  folder?: string;
}

export const DEFAULT_SPEED_DIALS: SpeedDialItem[] = [
  { id: 'dial-ph', label: 'Pornhub', url: 'https://www.pornhub.com', short: 'PH', color: '#f97316', folder: 'Videos' },
  { id: 'dial-tvx', label: 'TrannyVideosX', url: 'https://trannyvideosx.com', short: 'TVX', color: '#ec4899', folder: 'Videos' },
  { id: 'dial-tt', label: 'Trannyteca', url: 'https://www.trannyteca.com', short: 'TT', color: '#a855f7', folder: 'Videos' },
  { id: 'dial-sb', label: 'SpankBang', url: 'https://spankbang.com/s/trans/', short: 'SB', color: '#f59e0b', folder: 'Videos' },
  { id: 'dial-ep', label: 'Eporner', url: 'https://www.eporner.com/cat/trans/', short: 'EP', color: '#ef4444', folder: 'Videos' },
  { id: 'dial-sz', label: 'ShemaleZ', url: 'https://www.shemalez.com', short: 'SZ', color: '#d946ef', folder: 'Videos' },
  { id: 'dial-tgt', label: 'TgirlTube', url: 'https://www.tgirltube.com', short: 'TGT', color: '#8b5cf6', folder: 'Videos' },
  { id: 'dial-er', label: 'Erome', url: 'https://www.erome.com/search?q=trans', short: 'ER', color: '#6366f1', folder: 'Videos' },
  { id: 'dial-rg', label: 'RedGIFs', url: 'https://www.redgifs.com', short: 'RG', color: '#fb7185', folder: 'Videos' },
  { id: 'dial-yt', label: 'YouTube', url: 'https://m.youtube.com', short: 'YT', color: '#dc2626', folder: 'General' },
  { id: 'dial-gg', label: 'Google', url: 'https://www.google.com', short: 'G', color: '#3b82f6', folder: 'General' },
];

export interface FullSceneTarget {
  id: string;
  label: string;
  url: string;
  color: string;
}

export function buildFindFullSceneTargets(
  creator: string,
  tags: string[] = []
): FullSceneTarget[] {
  const cleanCreator = String(creator || '').trim().replace(/^@/, '');
  const tagHint = (tags || [])
    .map((t) => String(t || '').trim())
    .filter((t) => t && !/^(?:gif|redgifs|mp4)$/i.test(t))
    .slice(0, 2)
    .join(' ');
  const q = [cleanCreator, tagHint].filter(Boolean).join(' ').trim() || 'trans';
  return [
    {
      id: 'google',
      label: 'Google',
      url: `https://www.google.com/search?safe=off&q=${encodeURIComponent(`${q} full video`)}`,
      color: '#3b82f6',
    },
  ];
}

export interface BrowserPrefs {
  autoMute: boolean;
  autoSkipGates: boolean;
  strictPopupLock: boolean;
  useAppPlayer: boolean;
  appPlayerExcludedHosts?: string[];
  searchEngine: SearchEngineId;
}

export const DEFAULT_BROWSER_PREFS: BrowserPrefs = {
  autoMute: true,
  autoSkipGates: true,
  strictPopupLock: true,
  useAppPlayer: true,
  appPlayerExcludedHosts: [],
  searchEngine: 'ddg',
};

const SEARCH_ENGINE_ROOTS = new Set([
  'duckduckgo.com',
  'yandex.com',
  'yandex.ru',
  'bing.com',
  'google.com',
  'startpage.com',
  'brave.com',
]);

const KNOWN_VIDEO_EMBED_RE =
  /(?:^|\.)(?:streamtape|strtape|stape|mixdrop|mxdrop|dood|d0000d|ds2play|doodstream|filemoon|voe|vidoza|upstream|streamwish|vidhide|lulustream|vtube|supervideo|vidmoly|wolfstream|redgifs|phncdn|ahcdn|earnvids|streamhg|vidguard|bigwarp|luluvdo|abyss|uqload|mp4upload|sendvid|sibnet|eporner|spankbang|xvideos|xhamster|erome|pornhub)\.[a-z]{2,8}$/i;

export function getRootDomain(urlOrHost: string): string {
  let host = String(urlOrHost || '').trim().toLowerCase();
  if (!host) return '';
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      host = host.split('/')[2] || '';
    }
  }
  host = host.replace(/^www\./, '').split(':')[0];
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  return parts.slice(-2).join('.');
}

export function getFaviconUrl(urlOrHost: string): string {
  const raw = String(urlOrHost || '').trim();
  if (!raw || raw.startsWith('about:') || raw.startsWith('brave://')) return '';
  let host = '';
  try {
    host = raw.includes('://') ? new URL(raw).hostname : raw.split('/')[0];
  } catch {
    host = '';
  }
  host = host.trim().toLowerCase().replace(/^www\./, '').split(':')[0];
  if (!host || !host.includes('.')) return '';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
}

export function isAppPlayerEnabledForUrl(prefs: BrowserPrefs, url: string): boolean {
  if (prefs.useAppPlayer === false) return false;
  const root = getRootDomain(url);
  if (!root) return true;
  const excluded = Array.isArray(prefs.appPlayerExcludedHosts) ? prefs.appPlayerExcludedHosts : [];
  return !excluded.some((h) => getRootDomain(h) === root);
}

export function toggleAppPlayerHostException(
  prefs: BrowserPrefs,
  urlOrHost: string,
  enableForSite: boolean
): string[] {
  const root = getRootDomain(urlOrHost);
  const existing = Array.isArray(prefs.appPlayerExcludedHosts) ? prefs.appPlayerExcludedHosts : [];
  const filtered = existing.filter((h) => getRootDomain(h) !== root);
  if (!root || enableForSite) return filtered;
  return [root, ...filtered].slice(0, 100);
}

export function isSearchEngineHost(urlOrHost: string): boolean {
  const root = getRootDomain(urlOrHost);
  return SEARCH_ENGINE_ROOTS.has(root);
}

export function normalizeSpeedDialUrl(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

export function makeShortBadge(label: string): string {
  const words = String(label || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase().slice(0, 3);
  }
  const clean = (words[0] || 'WEB').replace(/[^a-zA-Z0-9]/g, '');
  return (clean || 'WEB').slice(0, 3).toUpperCase();
}

export function buildSearchUrl(
  rawInput: string,
  engineId: SearchEngineId = 'ddg',
  siteHost?: string
): string {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return 'about:newtab';
  const low = trimmed.toLowerCase();
  if (low === 'about:newtab' || low === 'about:blank' || low === 'brave://newtab') {
    return 'about:newtab';
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!siteHost && /^[^\s]+\.[a-z]{2,}(?:\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  const cleanSite = siteHost
    ? String(siteHost)
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/^www\./i, '')
        .split('/')[0]
    : '';
  const query = cleanSite ? `site:${cleanSite} ${trimmed}` : trimmed;
  const engine = SEARCH_ENGINES[engineId] || SEARCH_ENGINES.ddg;
  return `${engine.searchUrlPrefix}${encodeURIComponent(query)}`;
}

export function shouldBlockStrictRedirect(
  targetUrl: string,
  currentUrl: string,
  opts: { strictMode: boolean; isIntentionalNav: boolean }
): boolean {
  if (!opts.strictMode || opts.isIntentionalNav) return false;
  if (!/^https?:\/\//i.test(targetUrl) || !/^https?:\/\//i.test(currentUrl)) return false;

  const currentRoot = getRootDomain(currentUrl);
  const targetRoot = getRootDomain(targetUrl);
  if (!currentRoot || !targetRoot) return false;
  if (currentRoot === targetRoot) return false;
  if (isSearchEngineHost(currentRoot)) return false;

  let targetHost = '';
  try {
    targetHost = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    targetHost = targetRoot;
  }
  if (KNOWN_VIDEO_EMBED_RE.test(targetHost)) return false;
  return true;
}
