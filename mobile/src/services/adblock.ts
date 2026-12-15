/**
 * Pure Ad/Tracker/Popup/Miner blocker + Video Stream Sniffer.
 * Zero native/RN imports so it runs in both React Native WebView and Node unit tests.
 */

import type { SniffedMediaItem } from '../types';

export const MOBILE_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

export const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const AD_TRACKER_DOMAINS = new Set<string>([
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'adservice.google.com',
  'pagead2.googlesyndication.com',
  'tpc.googlesyndication.com',
  'ads.pubmatic.com',
  'pubmatic.com',
  'openx.net',
  'rubiconproject.com',
  'casalemedia.com',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'propellerclick.com',
  'propu.sh',
  'acscdn.com',
  'al5sm.com',
  'exoclick.com',
  'exosrv.com',
  'juicyads.com',
  'trafficjunky.net',
  'adsterra.com',
  'adsterratech.com',
  'highperformanceformat.com',
  'topcreativeformat.com',
  'adcash.com',
  'acint.net',
  'clickadu.com',
  'hilltopads.net',
  'monetag.com',
  'richpush.co',
  'pushnami.com',
  'mgid.com',
  'revcontent.com',
  'zedo.com',
  'adnxs.com',
  'advertising.com',
  'adroll.com',
  'adcolony.com',
  'unityads.unity3d.com',
  'applovin.com',
  'ironsrc.com',
  'chartboost.com',
  'vungle.com',
  'inmobi.com',
  'mopub.com',
  'amazon-adsystem.com',
  'media.net',
  'scorecardresearch.com',
  'quantserve.com',
  'hotjar.com',
  'mixpanel.com',
  'amplitude.com',
  'segment.io',
  'segment.com',
  'fullstory.com',
  'mouseflow.com',
  'clarity.ms',
  'facebook.net',
  'connect.facebook.net',
  'ads.twitter.com',
  'analytics.tiktok.com',
  'sentry.io',
  'bugsnag.com',
  'newrelic.com',
  'nr-data.net',
  'coinhive.com',
  'coin-hive.com',
  'coinimp.com',
  'crypto-loot.org',
  'cryptoloot.pro',
  'minero.cc',
  'webminepool.com',
  'jsecoin.com',
  'authedmine.com',
  'histats.com',
  'statcounter.com',
  'onclickads.net',
  'onclickmax.com',
  'popmyads.com',
  'popunderjs.com',
  'trafficstars.com',
  'tsyndicate.com',
  'realsrv.com',
  'syndication.realsrv.com',
  'betterbannerscloud.com',
  'magsrv.com',
  'go.oclasrv.com',
  'admaven.com',
  'ads-twitter.com',
  'buysellads.com',
  'carbonads.com',
  'sharethrough.com',
  '3lift.com',
  'bidswitch.net',
  'contextweb.com',
  'demdex.net',
  'omtrdc.net',
  'krxd.net',
  'bluekai.com',
  'rlcdn.com',
  'tapad.com',
  'everesttech.net',
  'eyeota.net',
  'liadm.com',
  'pippio.com',
  'smartadserver.com',
  'teads.tv',
  'spotxchange.com',
  'springserve.com',
  'innovid.com',
  'moatads.com',
  'doubleverify.com',
  'adsafeprotected.com',
  'skimresources.com',
  'viglink.com',
  'adf.ly',
  'linkvertise.com',
  'ouo.io',
  'shorte.st',
  'bc.vc',
  'magsrv.com',
  'a.magsrv.com',
  'pemsrv.com',
  'tsyndicate.net',
  'tsyndicate.com',
  'dtscout.com',
  'wpadmngr.com',
  'onclickalgo.com',
  'a-ads.com',
  'adspyglass.com',
  'trafficfactory.biz',
  'ero-advertising.com',
  'plugrush.com',
  'adxadserv.com',
  'jads.co',
  'bidgear.com',
  'trafficjunky.com',
  'adtng.com',
  'hubtraffic.com',
  'etahub.com',
  'stripchat.com',
  'chaturbate.com',
  'livejasmin.com',
  'bongacams.com',
  'cam4.com',
  'camsoda.com',
  'myfreecams.com',
  'crakrevenue.com',
  'xlirdr.com',
  'mnaspm.com',
  'imasdk.googleapis.com',
  '2mdn.net',
  'adsrvr.org',
  'indexww.com',
  'adform.net',
  'serving-sys.com',
  'spotx.tv',
  'fwmrm.net',
  'yieldmo.com',
  'undertone.com',
  'traffichaus.com',
  'trafficforce.com',
  'adskeeper.com',
  'awempire.com',
]);

export const AD_URL_PATTERNS: RegExp[] = [
  /\/pagead\//i,
  /\/popunder/i,
  /\/vast\.xml/i,
  /\/vast\?/i,
  /\/vpaid/i,
  /\/creatives\//i,
  /\/preroll/i,
  /\/midroll/i,
  /\/postroll/i,
  /\/ad_video/i,
  /\/get_ads/i,
  /\/trafficjunky/i,
  /\/adtng/i,
  /\/exoclick/i,
  /\/imasdk/i,
  /\/gpt\/pubads/i,
  /[/.](?:ads|adserver|adservice|bannerad|popads|clicktrack|trackad)[/.]/i,
  /(?:\?|&)(?:ad_?url|vast|ad_tag|click_url)=/i,
];

const VIDEO_EXT_RE = /\.(?:mp4|m3u8|mpd|webm|mkv|mov)\/?(?:[?#]|$)/i;
const STREAM_ENDPOINT_RE = /\/(?:get_video\?|get_file\/|videoplayback\?|vfile\/)/i;
const EMBED_HOST_PAGE_RE =
  /(?:^|\.|\/\/)(?:streamtape|strtape|stape|mixdrop|mxdrop|dood|d0000d|ds2play|doodstream|filemoon|voe|vidoza|upstream|streamwish|vidhide|lulustream|vtube|supervideo|vidmoly|wolfstream)\.[a-z]{2,6}\/(?:e|v|d|f|embed|watch)\//i;
const GENERIC_EMBED_MEDIA_PATH_RE =
  /(?:^|\/)(?:e|embed)\/[A-Za-z0-9_-]{6,}\/[^/?#]+\.(?:mp4|webm|mkv|mov)(?:[?#]|$)/i;
const AD_CREATIVE_PATH_RE = /(?:\/vast|\/vpaid|\/preroll|\/midroll|\/postroll|\/creatives\/|\/ads\/|\/ad_video|\/banner|\/trafficjunky|\/adtng|\/exoclick)/i;
const CHUNK_IGNORE_RE = /(?:^|\/)(?:seg[_-]?\d+|chunk[_-]?\d+|frag[_-]?\d+)[^/]*\.(?:m4s|ts)(?:[?#]|$)/i;
const NOISE_MEDIA_RE =
  /(?:^|[/._-])(?:preview|preview[_-]?clips?|thumb|thumbnails?|tmb\d*|sample|storyboard|mediabook|teaser|hover|preroll|midroll|postroll|bumper|creatives|banner[_-]?video|ad[_-]?video|promo[_-]?clip|subtitles?|caption|audio[_-]?only)(?:$|[/._?-])|\/ads\/|\.(?:vtt|bif|srt)(?:[?#]|$)/i;

function extractHostname(rawUrl: string): string {
  try {
    const m = String(rawUrl || '').match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/:?#]+)/);
    return m ? m[1].toLowerCase().replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

export function isDomainBlocked(hostname: string): boolean {
  const clean = (hostname || '').toLowerCase().replace(/^www\./, '');
  if (!clean) return false;
  if (AD_TRACKER_DOMAINS.has(clean)) return true;
  const parts = clean.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join('.');
    if (AD_TRACKER_DOMAINS.has(parent)) return true;
  }
  return false;
}

/**
 * Determine if a WebView navigation or subresource URL should be blocked by the ad blocker.
 * Strictly allows only http://, https://, and about:blank schemes.
 */
export function isBlockedRequest(url: string, currentPageHost?: string): boolean {
  const raw = String(url || '').trim();
  if (!raw || raw === 'about:blank') return false;
  const low = raw.toLowerCase();

  // Only allow safe HTTP(S) navigations/subresources; block javascript:, file:, content:, data:, blob:, intent:, market:, tel:, sms:, etc.
  if (!low.startsWith('http://') && !low.startsWith('https://')) {
    return true;
  }

  const host = extractHostname(raw);
  const pageHost = (currentPageHost || '').toLowerCase().replace(/^www\./, '');

  // Never block actual main video stream payloads hosted on the current site unless they match explicit ad creative/VAST paths
  if (pageHost && host === pageHost && VIDEO_EXT_RE.test(raw) && !AD_CREATIVE_PATH_RE.test(raw)) {
    return false;
  }

  if (isDomainBlocked(host)) {
    return true;
  }

  if (AD_CREATIVE_PATH_RE.test(raw)) {
    return true;
  }

  for (const pat of AD_URL_PATTERNS) {
    if (pat.test(raw) && !VIDEO_EXT_RE.test(raw)) {
      return true;
    }
  }

  return false;
}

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
    return {
      ...it,
      height,
      qualityLabel,
      bitrateKbps,
      isMaster,
    };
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

  return sorted.map((it, idx) => ({
    ...it,
    isRecommended: idx === 0,
  }));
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

export interface AdblockScriptOptions {
  adblockEnabled: boolean;
  autoMute?: boolean;
  autoSkipGates?: boolean;
  strictPopupLock?: boolean;
}

/**
 * Generates pre-content JavaScript injected into the WebView:
 * - Ad Blocker: blocks popup `window.open`, cosmetic ad containers, and known ad/tracker fetches
 * - Comfort & Privacy: auto-mutes media on load, auto-skips 18+/cookie gates, and locks cross-domain redirects
 * - Video Sniffer: hooks `<video>`, `fetch`, `XHR`, and DOM mutations to capture direct `.mp4`/`.m3u8` URLs
 */
export function buildAdblockAndSnifferScript(input: boolean | AdblockScriptOptions): string {
  const opts: AdblockScriptOptions =
    typeof input === 'boolean' ? { adblockEnabled: input } : input;
  const adblockEnabled = Boolean(opts.adblockEnabled);
  const autoMute = opts.autoMute ?? false;
  const autoSkipGates = opts.autoSkipGates ?? false;
  const strictPopupLock = opts.strictPopupLock ?? false;
  const adDomainsJson = JSON.stringify(Array.from(AD_TRACKER_DOMAINS));
  return `(function() {
  if (window.__ccInjected) return;
  window.__ccInjected = true;
  var ADBLOCK_ENABLED = ${adblockEnabled ? 'true' : 'false'};
  var AUTO_MUTE = ${autoMute ? 'true' : 'false'};
  var AUTO_SKIP_GATES = ${autoSkipGates ? 'true' : 'false'};
  var STRICT_POPUP_LOCK = ${strictPopupLock ? 'true' : 'false'};
  var AD_HOSTS = new Set(${adDomainsJson});
  var seenMedia = new Set();
  var lastHrefBase = (location.href || '').split('#')[0];
  var lastPerfIdx = 0;

  function checkSpaNavigation() {
    var curBase = (location.href || '').split('#')[0];
    if (curBase && curBase !== lastHrefBase) {
      lastHrefBase = curBase;
      seenMedia.clear();
      fetchedMeta.clear();
      lastPerfIdx = 0;
    }
  }

  function post(payload) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      } else if (window.top && window.top !== window && window.top.postMessage) {
        window.top.postMessage({ __ccRelay: true, payload: payload }, '*');
      }
    } catch (e) {}
  }

  if (window === window.top) {
    window.addEventListener('message', function(ev) {
      try {
        if (ev && ev.data && ev.data.__ccRelay && ev.data.payload) {
          post(ev.data.payload);
        }
      } catch (e) {}
    });
  }

  function hostOf(u) {
    try { return new URL(u, location.href).hostname.toLowerCase().replace(/^www\\./, ''); }
    catch (e) { return ''; }
  }

  function isAdUrl(u) {
    if (!ADBLOCK_ENABLED || !u) return false;
    var s = String(u);
    if (/^(intent:|market:)/i.test(s)) return true;
    var h = hostOf(s);
    if (h) {
      if (AD_HOSTS.has(h)) return true;
      var parts = h.split('.');
      for (var i = 1; i < parts.length - 1; i++) {
        if (AD_HOSTS.has(parts.slice(i).join('.'))) return true;
      }
    }
    if (/(\\/vast|\\/vpaid|\\/preroll|\\/midroll|\\/postroll|\\/creatives\\/|\\/ads\\/|\\/ad_video|\\/banner|\\/trafficjunky|\\/adtng|\\/exoclick|\\/get_ads|\\/imasdk|\\/gpt\\/pubads)/i.test(s)) return true;
    if (/(\\/pagead\\/|\\/popunder|\\/vast\\.xml)/i.test(s) && !/\\.(mp4|m3u8|mpd|webm)/i.test(s)) return true;
    return false;
  }

  var EMBED_PAGE_RE = /(?:^|\\.|\\/\\/)(?:streamtape|strtape|stape|mixdrop|mxdrop|dood|d0000d|ds2play|doodstream|filemoon|voe|vidoza|upstream|streamwish|vidhide|lulustream|vtube|supervideo|vidmoly|wolfstream)\\.[a-z]{2,6}\\/(?:e|v|d|f|embed|watch)\\//i;
  var GENERIC_EMBED_MEDIA_RE = /(?:^|\\/)(?:e|embed)\\/[A-Za-z0-9_-]{6,}\\/[^/?#]+\\.(?:mp4|webm|mkv|mov)(?:[?#]|$)/i;

  function isNoiseUrl(abs) {
    if (!abs) return true;
    if (EMBED_PAGE_RE.test(abs) || GENERIC_EMBED_MEDIA_RE.test(abs)) return true;
    if (/(?:^|\\/)(?:seg|chunk|frag)[_-]?\\d+[^/]*\\.(?:m4s|ts)(?:[?#]|$)/i.test(abs)) return true;
    if (/(?:^|[\\/_.-])(?:preview|preview[_-]?clips?|thumb|thumbnails?|tmb\\d*|sample|storyboard|mediabook|teaser|hover|preroll|midroll|postroll|bumper|creatives|banner[_-]?video|ad[_-]?video|promo[_-]?clip|subtitles?|caption|audio[_-]?only)(?:$|[\\/_.?-])|\\/ads\\/|\\.(?:vtt|bif|srt)(?:[?#]|$)/i.test(abs)) return true;
    return false;
  }

  function labelForHeight(h) {
    if (h >= 2160) return '4K';
    if (h >= 1440) return '1440p';
    if (h >= 1080) return '1080p';
    if (h >= 720) return '720p';
    if (h >= 480) return '480p';
    if (h >= 360) return '360p';
    if (h >= 240) return '240p';
    return h > 0 ? (h + 'p') : '';
  }

  function parseMetaFromUrl(abs) {
    var height = 0;
    var qualityLabel = '';
    var dm = abs.match(/(?:^|[^0-9])(\\d{3,4})x(\\d{3,4})(?:[^0-9]|$)/i);
    if (dm) {
      var dh = Number(dm[2]);
      if (dh >= 240 && dh <= 4320) { height = dh; qualityLabel = labelForHeight(dh); }
    }
    if (!height) {
      var tm = abs.match(/(?:^|[^a-zA-Z0-9])(4k|2160p|1440p|1080p|720p|480p|360p|240p)(?:[^a-zA-Z0-9]|$)/i);
      if (tm) {
        var tok = tm[1].toLowerCase();
        height = tok === '4k' ? 2160 : (parseInt(tok, 10) || 0);
        qualityLabel = labelForHeight(height);
      }
    }
    if (!height) {
      var sm = abs.match(/(?:^|[^a-zA-Z0-9])(fhd|uhd|hd|sd)(?:[^a-zA-Z0-9]|$)/i);
      if (sm) {
        var st = sm[1].toLowerCase();
        height = st === 'uhd' ? 2160 : st === 'fhd' ? 1080 : st === 'hd' ? 720 : 480;
        qualityLabel = labelForHeight(height);
      }
    }
    var bitrateKbps;
    var bm = abs.match(/(?:^|[^a-zA-Z0-9])(\\d{3,5})[kK](?:[^a-zA-Z0-9]|$)/);
    if (bm) {
      var kb = Number(bm[1]);
      if (kb >= 100 && kb <= 80000) bitrateKbps = kb;
    }
    var isMaster = height === 0 && /\\.m3u8\\/?(?:[?#]|$)/i.test(abs) && /(?:^|\\/)(?:master|playlist|index)[^/?#]*\\.m3u8\\/?/i.test(abs);
    return { height: height, qualityLabel: qualityLabel, bitrateKbps: bitrateKbps, isMaster: isMaster };
  }

  function emitMedia(abs, kind, extra) {
    if (!abs || !/^https?:/i.test(abs) || isAdUrl(abs) || isNoiseUrl(abs)) return;
    if (seenMedia.has(abs)) return;
    seenMedia.add(abs);
    var m = parseMetaFromUrl(abs);
    var h = (extra && extra.height) || m.height || 0;
    var ql = (extra && extra.qualityLabel) || m.qualityLabel || (h > 0 ? labelForHeight(h) : '');
    var br = (extra && extra.bitrateKbps) || m.bitrateKbps;
    var im = (extra && typeof extra.isMaster === 'boolean') ? extra.isMaster : m.isMaster;
    post({
      type: 'MEDIA_FOUND',
      url: abs,
      kind: kind,
      title: document.title || 'Web Video',
      pageUrl: location.href,
      pageOrigin: location.origin || '',
      height: h || undefined,
      qualityLabel: ql || undefined,
      bitrateKbps: br || undefined,
      sizeBytes: extra && extra.sizeBytes ? extra.sizeBytes : undefined,
      isMaster: im,
      isPrimaryPlayer: Boolean(extra && extra.isPrimaryPlayer)
    });
  }

  function parseM3u8Variants(txt, baseUrl) {
    if (!txt || txt.indexOf('#EXT-X-STREAM-INF') === -1) return;
    var lines = txt.replace(/\\r+/g, '').split('\\n');
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) continue;
      var uriLine = '';
      for (var j = i + 1; j < lines.length; j++) {
        var cand = lines[j].trim();
        if (!cand) continue;
        if (cand.charAt(0) === '#') {
          if (cand.indexOf('#EXT-X-STREAM-INF:') === 0) break;
          continue;
        }
        uriLine = cand;
        break;
      }
      if (!uriLine) continue;
      try {
        var abs = new URL(uriLine, baseUrl).href;
        var rm = line.match(/RESOLUTION=\\s*\\d+\\s*x\\s*(\\d+)/i);
        var vh = rm ? (Number(rm[1]) || 0) : 0;
        var bwm = line.match(/BANDWIDTH=\\s*(\\d+)/i);
        var vbr = bwm ? Math.round(Number(bwm[1]) / 1000) : undefined;
        emitMedia(abs, 'hls', { height: vh, qualityLabel: vh > 0 ? labelForHeight(vh) : undefined, bitrateKbps: vbr, isMaster: false });
      } catch (e) {}
    }
  }

  function sniffUrl(u) {
    if (!u || typeof u !== 'string') return;
    try {
      var abs = new URL(u, location.href).href;
      if (!/^https?:/i.test(abs)) return;
      if (isAdUrl(abs) || isNoiseUrl(abs)) return;
      var kind = null;
      if (/\\.m3u8\\/?(?:[?#]|$)/i.test(abs)) kind = 'hls';
      else if (/\\.mpd\\/?(?:[?#]|$)/i.test(abs)) kind = 'dash';
      else if (/\\.(?:mp4|m4v|webm|mkv|mov)\\/?(?:[?#]|$)/i.test(abs)) kind = 'mp4';
      else if (/\\/(?:get_video\\?|get_file\\/|videoplayback\\?|vfile\\/)/i.test(abs)) kind = 'video';
      if (kind) emitMedia(abs, kind);
    } catch (e) {}
  }

  if (ADBLOCK_ENABLED || STRICT_POPUP_LOCK) {
    // 1. Filter window.open: block popup ads and strict cross-domain popunders
    window.open = function(u) {
      try {
        if (!u) {
          post({ type: 'BLOCKED', url: 'popup' });
          return null;
        }
        var abs = new URL(String(u), location.href).href;
        if (!/^https?:/i.test(abs) || (ADBLOCK_ENABLED && isAdUrl(abs))) {
          post({ type: 'BLOCKED', url: abs || String(u) });
          return null;
        }
        if (STRICT_POPUP_LOCK) {
          var curRoot = hostOf(location.href).split('.').slice(-2).join('.');
          var dstRoot = hostOf(abs).split('.').slice(-2).join('.');
          if (curRoot && dstRoot && curRoot !== dstRoot) {
            post({ type: 'BLOCKED_REDIRECT', url: abs });
            return null;
          }
        }
        post({ type: 'OPEN_TAB', url: abs });
      } catch (e) {
        post({ type: 'BLOCKED', url: String(u || 'popup') });
      }
      return null;
    };
  }

  if (ADBLOCK_ENABLED) {
    // 2. Cosmetic ad hiding CSS + DOM MutationObserver cleanup
    try {
      var style = document.createElement('style');
      style.textContent = [
        '.adsbygoogle, ins.adsbygoogle, [id^="google_ads"], [id*="div-gpt-ad"]',
        '[class*="ad-banner"], [class*="ad_banner"], [class*="popunder"]',
        '.adsbytrafficjunky, [class*="trafficjunky"], [id*="trafficjunky"]',
        '.ads-box, .ad-link, .adContainer, .adLinks, .underplayerAd, .abovePlayer',
        '.mgp_adContainer, .mgp_preRoll, .mgp_postRoll, .mgp_pauseRoll, .mhp1138_adContainer',
        '[class*="smartbanner"], [id*="smartbanner"], [class*="app-install"], [class*="open-in-app"]',
        'iframe[src*="doubleclick"], iframe[src*="googlesyndication"], iframe[src*="exoclick"]',
        'iframe[src*="adtng"], iframe[src*="trafficjunky"], iframe[src*="etahub"], iframe[src*="hubtraffic"]',
        'iframe[src*="exosrv"], iframe[src*="juicyads"], iframe[src*="magsrv"], iframe[src*="realsrv"], iframe[src*="tsyndicate"]',
        'a[href*="adtng.com"], a[href*="trafficjunky"], a[href*="hubtraffic"], a[href*="exoclick"]'
      ].join(', ') + ' { display: none !important; visibility: hidden !important; width: 0 !important; height: 0 !important; pointer-events: none !important; }';
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {}

    var AD_BOX_SEL = '[class^="ad-"], [class*=" ad-"], [class^="ad_"], [class*=" ad_"], [id^="ad-"], [id^="ad_"], [class*="trafficjunky"], [id*="trafficjunky"], [class*="preroll"], [class*="mgp_ad"], [class*="ad-banner"], [class*="ad_banner"], .promo-banner, .ads-box, .adContainer, .underplayerAd, .abovePlayer';

    function purgeAdDomNodes() {
      try {
        var iframes = document.querySelectorAll('iframe');
        for (var ii = 0; ii < iframes.length; ii++) {
          var ifr = iframes[ii];
          var isrc = ifr.getAttribute('src') || ifr.getAttribute('data-src') || '';
          if (isrc && isAdUrl(isrc)) {
            post({ type: 'BLOCKED', url: isrc });
            if (ifr.parentNode) ifr.parentNode.removeChild(ifr);
          }
        }
        var scripts = document.querySelectorAll('script[src]');
        for (var si = 0; si < scripts.length; si++) {
          var sc = scripts[si];
          var ssrc = sc.getAttribute('src') || '';
          if (ssrc && isAdUrl(ssrc)) {
            post({ type: 'BLOCKED', url: ssrc });
            if (sc.parentNode) sc.parentNode.removeChild(sc);
          }
        }
        var vids = document.querySelectorAll('video');
        for (var vi = 0; vi < vids.length; vi++) {
          var v = vids[vi];
          var vsrc = v.currentSrc || v.src || '';
          var isLargePrimary = (v.clientWidth >= 260 && v.clientHeight >= 180) && !(vsrc && isAdUrl(vsrc));
          if ((vsrc && isAdUrl(vsrc)) || (!isLargePrimary && v.closest && (v.closest('a[href]') || v.closest(AD_BOX_SEL)))) {
            try { v.pause(); } catch (e) {}
            if (vsrc && isAdUrl(vsrc)) post({ type: 'BLOCKED', url: vsrc });
            if (v.parentNode) v.parentNode.removeChild(v);
          }
        }
        var overlays = document.querySelectorAll('div[style*="position: fixed"], div[style*="position:fixed"], div[style*="z-index"]');
        for (var oi = 0; oi < overlays.length; oi++) {
          var ov = overlays[oi];
          if (!ov || !ov.style) continue;
          var op = parseFloat(ov.style.opacity || '1');
          var zi = parseInt(ov.style.zIndex || '0', 10);
          var hasLink = ov.tagName === 'A' || (ov.querySelector && ov.querySelector('a[href]'));
          if (hasLink && zi >= 999 && (op <= 0.05 || (ov.textContent || '').trim() === '')) {
            ov.style.setProperty('display', 'none', 'important');
            ov.style.setProperty('pointer-events', 'none', 'important');
          }
        }
      } catch (e) {}
    }

    try {
      var purgeQueued = false;
      var observer = new MutationObserver(function() {
        if (purgeQueued) return;
        purgeQueued = true;
        setTimeout(function() {
          purgeQueued = false;
          purgeAdDomNodes();
        }, 250);
      });
      var obsRoot = document.documentElement || document.body;
      if (obsRoot) observer.observe(obsRoot, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', purgeAdDomNodes);
      setTimeout(purgeAdDomNodes, 600);
    } catch (e) {}
  }

  // 3. Wrap fetch & XHR for both ad blocking and video stream sniffing
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      var u = typeof input === 'string' ? input : (input && input.url ? input.url : '');
      if (isAdUrl(u)) {
        post({ type: 'BLOCKED', url: u });
        return Promise.resolve(new Response('', { status: 204 }));
      }
      sniffUrl(u);
      return origFetch.apply(this, arguments).then(function(resp) {
        try {
          var ct = (resp.headers && resp.headers.get && resp.headers.get('content-type')) || '';
          var clRaw = (resp.headers && resp.headers.get && resp.headers.get('content-length')) || '';
          var clNum = Number(clRaw) || 0;
          var rUrl = resp.url || '';
          if (/text\\/html|application\\/xhtml/i.test(ct)) return resp;
          if (/\\.m3u8(?:[?#]|$)|mpegurl/i.test(rUrl + ' ' + ct) && resp.clone) {
            resp.clone().text().then(function(txt) {
              parseM3u8Variants(txt, rUrl || u);
            }).catch(function() {});
          }
          if (/^(video\\/|application\\/vnd\\.apple\\.mpegurl|application\\/x-mpegurl|application\\/dash\\+xml)/i.test(ct)) {
            if (clNum > 0 && clNum < 200000 && ct.indexOf('video/') === 0) return resp;
            var k = ct.indexOf('mpegurl') !== -1 ? 'hls' : ct.indexOf('dash') !== -1 ? 'dash' : 'video';
            emitMedia(rUrl, k, { sizeBytes: clNum > 0 ? clNum : undefined });
          }
        } catch (e) {}
        return resp;
      });
    };
  }

  var origXhrOpen = XMLHttpRequest.prototype.open;
  var origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__ccUrl = url;
    this.__ccBlocked = false;
    if (isAdUrl(url)) {
      post({ type: 'BLOCKED', url: String(url) });
      this.__ccBlocked = true;
      return;
    }
    sniffUrl(String(url || ''));
    return origXhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    if (this.__ccBlocked) {
      return;
    }
    try {
      this.addEventListener('load', function() {
        try {
          var ct = (this.getResponseHeader && this.getResponseHeader('content-type')) || '';
          if (/text\\/html|application\\/xhtml/i.test(ct)) return;
          var rUrl = this.responseURL || this.__ccUrl || '';
          if (/\\.m3u8(?:[?#]|$)|mpegurl/i.test(rUrl + ' ' + ct) && typeof this.responseText === 'string') {
            var absBase = new URL(String(rUrl), location.href).href;
            parseM3u8Variants(this.responseText, absBase);
          }
        } catch (e) {}
      });
    } catch (e) {}
    return origXhrSend.apply(this, arguments);
  };

  if (AUTO_MUTE) {
    function muteMediaOnce(el) {
      try {
        if (!el || !el.dataset || el.dataset.ccMutedInit === '1') return;
        el.dataset.ccMutedInit = '1';
        el.defaultMuted = true;
        el.muted = true;
      } catch (e) {}
    }
    try {
      var origMediaPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function() {
        muteMediaOnce(this);
        return origMediaPlay.apply(this, arguments);
      };
      var muteQueued = false;
      var muteObserver = new MutationObserver(function() {
        if (muteQueued) return;
        muteQueued = true;
        setTimeout(function() {
          muteQueued = false;
          var nodes = document.querySelectorAll('video, audio');
          for (var i = 0; i < nodes.length; i++) muteMediaOnce(nodes[i]);
        }, 150);
      });
      var mRoot = document.documentElement || document.body;
      if (mRoot) muteObserver.observe(mRoot, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', function() {
        var nodes = document.querySelectorAll('video, audio');
        for (var i = 0; i < nodes.length; i++) muteMediaOnce(nodes[i]);
      });
    } catch (e) {}
  }

  function reportVideoPlayingState() {
    try {
      var vids = document.querySelectorAll('video');
      var anyPlaying = false;
      for (var i = 0; i < vids.length; i++) {
        if (!vids[i].paused && !vids[i].ended && vids[i].readyState >= 2) {
          anyPlaying = true;
          break;
        }
      }
      post({ type: 'VIDEO_STATE', playing: anyPlaying });
    } catch (e) {}
  }
  try {
    document.addEventListener('play', reportVideoPlayingState, true);
    document.addEventListener('pause', reportVideoPlayingState, true);
    document.addEventListener('ended', reportVideoPlayingState, true);
  } catch (e) {}

  if (AUTO_SKIP_GATES) {
    var SAFE_GATE_RE = /^(?:i\\s*am\\s*(?:18|21)\\+?|yes,?\\s*i\\s*(?:am|agree).*|enter|continue|proceed|accept(?:\\s*all)?(?:\\s*cookies)?|i\\s*agree|agree|allow\\s*all|got\\s*it|ok(?:ay)?|confirm)$/i;
    var UNSAFE_GATE_RE = /(?:leave|exit|cancel|decline|reject|under\\s*18|logout|sign\\s*out|download|install|register|sign\\s*up|subscribe|buy|upgrade|chat|cam|live)/i;
    var GATE_BOX_RE = /(?:age|18|21|adult|verify|warning|disclaimer|cookie|consent|gdpr|privacy|modal|popup|overlay|gate|dialog)/i;

    function dismissAgeAndCookieGates() {
      try {
        var btns = document.querySelectorAll('button, a[role="button"], input[type="button"], input[type="submit"], [class*="enter" i], [class*="accept" i], [id*="accept" i], [id*="age" i] a, [class*="age" i] button');
        for (var i = 0; i < btns.length; i++) {
          var b = btns[i];
          if (!b || !b.dataset || b.dataset.ccGateClicked === '1') continue;
          var txt = (b.textContent || b.value || b.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
          if (!txt || txt.length > 48) continue;
          if (UNSAFE_GATE_RE.test(txt)) continue;
          if (!SAFE_GATE_RE.test(txt)) continue;
          var box = b.closest ? b.closest('div, section, aside, form, [role="dialog"]') : null;
          var boxMeta = box ? ((box.id || '') + ' ' + (box.getAttribute('class') || '') + ' ' + (box.getAttribute('role') || '')) : '';
          var boxText = box ? (box.textContent || '').slice(0, 300) : '';
          if (GATE_BOX_RE.test(boxMeta) || GATE_BOX_RE.test(boxText)) {
            b.dataset.ccGateClicked = '1';
            try { b.click(); } catch (e) {}
          }
        }
      } catch (e) {}
    }

    try {
      document.addEventListener('DOMContentLoaded', dismissAgeAndCookieGates);
      setTimeout(dismissAgeAndCookieGates, 500);
      setTimeout(dismissAgeAndCookieGates, 1500);
      var gateQueued = false;
      var gateObs = new MutationObserver(function() {
        if (gateQueued) return;
        gateQueued = true;
        setTimeout(function() {
          gateQueued = false;
          dismissAgeAndCookieGates();
        }, 400);
      });
      var gRoot = document.documentElement || document.body;
      if (gRoot) gateObs.observe(gRoot, { childList: true, subtree: true });
    } catch (e) {}
  }

  if (STRICT_POPUP_LOCK || (ADBLOCK_ENABLED && window !== window.top)) {
    try {
      document.addEventListener('click', function(ev) {
        try {
          var a = ev.target && ev.target.closest ? ev.target.closest('a') : null;
          if (!a) return;
          var href = a.getAttribute('href') || '';
          var tgt = (a.getAttribute('target') || '').toLowerCase();
          var hHost = hostOf(href);
          var cHost = hostOf(location.href);
          var cRoot = cHost.split('.').slice(-2).join('.');
          var hRoot = hHost.split('.').slice(-2).join('.');
          var isSearchHost = /^(?:duckduckgo|yandex|bing|google)\\./.test(cRoot);
          var isCrossHost = Boolean(hRoot && cRoot && hRoot !== cRoot);
          if (ADBLOCK_ENABLED && href && isAdUrl(href)) {
            ev.preventDefault();
            ev.stopPropagation();
            post({ type: 'BLOCKED', url: href });
            return;
          }
          if (STRICT_POPUP_LOCK && href && isCrossHost && !isSearchHost && (tgt === '_blank' || tgt === '_top' || (a.querySelector && a.querySelector('video')))) {
            ev.preventDefault();
            ev.stopPropagation();
            post({ type: 'BLOCKED_REDIRECT', url: new URL(href, location.href).href });
            return;
          }
          if (ADBLOCK_ENABLED && window !== window.top && href && (tgt === '_top' || tgt === '_blank') && isCrossHost) {
            ev.preventDefault();
            ev.stopPropagation();
            post({ type: 'BLOCKED', url: href });
          }
        } catch (e) {}
      }, true);
    } catch (e) {}
  }

  var fetchedMeta = new Set();

  function parseHeightHint(val) {
    if (val == null) return 0;
    var s = String(val).trim().toLowerCase();
    if (s === '4k' || s === 'uhd') return 2160;
    if (s === 'fhd' || s === 'fullhd') return 1080;
    if (s === 'hd') return 720;
    if (s === 'sd') return 480;
    var m = s.match(/(\\d{3,4})/);
    if (!m) return 0;
    var n = Number(m[1]) || 0;
    return n >= 240 && n <= 4320 ? n : 0;
  }

  var AD_CONTAINER_SEL = '[class^="ad-"], [class*=" ad-"], [class^="ad_"], [class*=" ad_"], [id^="ad-"], [id^="ad_"], [class*="trafficjunky"], [id*="trafficjunky"], [class*="preroll"], [class*="mgp_ad"], [class*="ad-banner"], [class*="ad_banner"], .ads-box, .adContainer, .underplayerAd, .abovePlayer';

  // 4. Scan <video>, <source>, player globals, inline scripts, and Performance resources
  function scanVideos() {
    if (document.hidden) return;
    checkSpaNavigation();
    try {
      var nodes = document.querySelectorAll('video, video source');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var vidEl = el.tagName === 'VIDEO' ? el : (el.closest ? el.closest('video') : null);
        if (vidEl) {
          if (vidEl.closest && (vidEl.closest('a[href]') || vidEl.closest(AD_CONTAINER_SEL))) continue;
          if (vidEl.duration > 0 && vidEl.duration < 4) continue;
          if (vidEl.loop && vidEl.muted && vidEl.clientWidth > 0 && vidEl.clientWidth < 400) continue;
        }
        var src = el.currentSrc || el.src || el.getAttribute('src') || el.getAttribute('data-src') || '';
        if (!src || src.indexOf('blob:') === 0) continue;
        try { src = new URL(src, location.href).href; } catch (e) { continue; }
        if (/^https?:/i.test(src) && !isAdUrl(src) && !isNoiseUrl(src)) {
          var kind = /\\.m3u8\\/?(?:[?#]|$)/i.test(src) ? 'hls' : /\\.mpd\\/?(?:[?#]|$)/i.test(src) ? 'dash' : /\\.(?:mp4|m4v|webm|mkv|mov)\\/?(?:[?#]|$)/i.test(src) ? 'mp4' : 'video';
          var vh = parseHeightHint(el.getAttribute('res') || el.getAttribute('data-res') || el.getAttribute('size') || el.getAttribute('label') || el.getAttribute('title') || '');
          if (!vh && el.tagName === 'VIDEO' && el.videoHeight >= 240) vh = el.videoHeight;
          emitMedia(src, kind, vh > 0 ? { height: vh, qualityLabel: labelForHeight(vh) } : undefined);
        }
      }
    } catch (e) {}

    // Extract Pornhub flashvars.mediaDefinitions + KVS flashvars (video_url / video_alt_url*)
    try {
      var keys = Object.keys(window);
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        if (key.indexOf('flashvars') === 0 || key === 'media_info') {
          var fv = window[key];
          if (!fv || typeof fv !== 'object') continue;
          var kvsFields = [
            ['video_url', 'video_url_text'],
            ['video_alt_url', 'video_alt_url_text'],
            ['video_alt_url2', 'video_alt_url2_text'],
            ['video_alt_url3', 'video_alt_url3_text'],
            ['video_alt_url4', 'video_alt_url4_text'],
          ];
          for (var kf = 0; kf < kvsFields.length; kf++) {
            var uVal = fv[kvsFields[kf][0]];
            if (typeof uVal === 'string' && /^https?:\\/\\//i.test(uVal) && uVal.indexOf('function/0/') !== 0) {
              var kH = parseHeightHint(fv[kvsFields[kf][1]] || uVal);
              var kKind = /\\.m3u8\\/?(?:[?#]|$)/i.test(uVal) ? 'hls' : 'mp4';
              emitMedia(uVal, kKind, kH > 0 ? { height: kH, qualityLabel: labelForHeight(kH), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
          var defs = fv && Array.isArray(fv.mediaDefinitions) ? fv.mediaDefinitions : null;
          if (defs) {
            for (var d = 0; d < defs.length; d++) {
              var item = defs[d];
              if (!item || !item.videoUrl || typeof item.videoUrl !== 'string') continue;
              if ((item.videoUrl.indexOf('get_media') !== -1 || Array.isArray(item.quality)) && origFetch) {
                if (!fetchedMeta.has(item.videoUrl)) {
                  fetchedMeta.add(item.videoUrl);
                  (function(metaUrl) {
                    origFetch.call(window, metaUrl, { credentials: 'include' })
                      .then(function(r) { return r.json(); })
                      .then(function(arr) {
                        if (!Array.isArray(arr)) return;
                        for (var a = 0; a < arr.length; a++) {
                          var ent = arr[a];
                          if (!ent || !ent.videoUrl || typeof ent.videoUrl !== 'string') continue;
                          var eh = parseHeightHint(ent.quality);
                          var ek = /\\.m3u8/i.test(ent.videoUrl) ? 'hls' : 'mp4';
                          emitMedia(ent.videoUrl, ek, eh > 0 ? { height: eh, qualityLabel: labelForHeight(eh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
                        }
                      }).catch(function() {});
                  })(item.videoUrl);
                }
                continue;
              }
              var qh = parseHeightHint(item.quality);
              var dk = String(item.format || '').toLowerCase() === 'hls' || /\\.m3u8/i.test(item.videoUrl) ? 'hls' : 'mp4';
              emitMedia(item.videoUrl, dk, qh > 0 ? { height: qh, qualityLabel: labelForHeight(qh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
        }
      }
    } catch (e) {}

    // Extract Mixdrop, Streamtape, XVideos/XNXX (html5player), XHamster (initials), SpankBang (stream_data), & JWPlayer
    try {
      if (window.MDCore && typeof window.MDCore.wurl === 'string' && window.MDCore.wurl.length > 5) {
        var mw = new URL(window.MDCore.wurl, location.href).href;
        if (/^https?:/i.test(mw)) emitMedia(mw, /\\.m3u8/i.test(mw) ? 'hls' : 'mp4', { height: 720, qualityLabel: '720p', isPrimaryPlayer: true });
      }
      var stIds = ['robotlink', 'ideoolink', 'norobotlink'];
      for (var si = 0; si < stIds.length; si++) {
        var stEl = document.getElementById(stIds[si]);
        var stTxt = stEl && stEl.textContent ? stEl.textContent.trim() : '';
        if (stTxt && stTxt.indexOf('get_video') !== -1) {
          var stUrl = new URL(stTxt.charAt(0) === '/' ? stTxt : ('//' + stTxt), location.href).href;
          emitMedia(stUrl, 'video', { height: 720, qualityLabel: '720p', isPrimaryPlayer: true });
        }
      }
      if (window.html5player && typeof window.html5player === 'object') {
        var hp = window.html5player;
        if (typeof hp.url_high === 'string' && /^https?:/i.test(hp.url_high)) {
          emitMedia(hp.url_high, 'mp4', { height: 720, qualityLabel: '720p', isPrimaryPlayer: true });
        }
        if (typeof hp.url_low === 'string' && /^https?:/i.test(hp.url_low)) {
          emitMedia(hp.url_low, 'mp4', { height: 360, qualityLabel: '360p', isPrimaryPlayer: true });
        }
        if (typeof hp.url_hls === 'string' && /^https?:/i.test(hp.url_hls)) {
          emitMedia(hp.url_hls, 'hls', { isPrimaryPlayer: true });
        }
      }
      var xSrc = window.initials && window.initials.xplayerSettings && window.initials.xplayerSettings.sources;
      if (xSrc && typeof xSrc === 'object') {
        var xCats = ['h264', 'hls', 'standard'];
        for (var xc = 0; xc < xCats.length; xc++) {
          var xGroup = xSrc[xCats[xc]];
          if (!xGroup) continue;
          var xList = Array.isArray(xGroup) ? xGroup : Object.keys(xGroup).map(function(qk) {
            var v = xGroup[qk];
            return typeof v === 'string' ? { url: v, quality: qk } : (v && typeof v === 'object' ? { url: v.url, quality: v.quality || qk } : null);
          });
          for (var xi = 0; xi < xList.length; xi++) {
            var xe = xList[xi];
            if (xe && typeof xe.url === 'string' && /^https?:/i.test(xe.url)) {
              var xh = parseHeightHint(xe.quality || xe.url);
              var xk = /\\.m3u8/i.test(xe.url) || xCats[xc] === 'hls' ? 'hls' : 'mp4';
              emitMedia(xe.url, xk, xh > 0 ? { height: xh, qualityLabel: labelForHeight(xh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
        }
      }
      if (window.stream_data && typeof window.stream_data === 'object') {
        var sbKeys = ['4k', '1080p', '720p', '480p', '240p', 'm3u8'];
        for (var sk = 0; sk < sbKeys.length; sk++) {
          var sbArr = window.stream_data[sbKeys[sk]];
          var sbUrl = Array.isArray(sbArr) ? sbArr[0] : (typeof sbArr === 'string' ? sbArr : '');
          if (typeof sbUrl === 'string' && /^https?:/i.test(sbUrl)) {
            var sbh = parseHeightHint(sbKeys[sk]);
            var sbk = sbKeys[sk] === 'm3u8' || /\\.m3u8/i.test(sbUrl) ? 'hls' : 'mp4';
            emitMedia(sbUrl, sbk, sbh > 0 ? { height: sbh, qualityLabel: labelForHeight(sbh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
          }
        }
      }
      if (typeof window.jwplayer === 'function') {
        var jwInst = window.jwplayer();
        var jwItem = jwInst && typeof jwInst.getPlaylistItem === 'function' ? jwInst.getPlaylistItem() : null;
        var jwSrcs = jwItem && Array.isArray(jwItem.sources) ? jwItem.sources : null;
        if (jwSrcs) {
          for (var ji = 0; ji < jwSrcs.length; ji++) {
            var js = jwSrcs[ji];
            var ju = js && (js.file || js.src);
            if (typeof ju === 'string' && /^https?:/i.test(ju)) {
              var jh = parseHeightHint(js.label || js.res || ju);
              var jk = /\\.m3u8/i.test(ju) ? 'hls' : 'mp4';
              emitMedia(ju, jk, jh > 0 ? { height: jh, qualityLabel: labelForHeight(jh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
        }
      }
    } catch (e) {}

    // Extract Video.js players (e.g. TrannyVideosX / embeds)
    try {
      if (window.videojs && window.videojs.players) {
        var pids = Object.keys(window.videojs.players);
        for (var p = 0; p < pids.length; p++) {
          var pl = window.videojs.players[pids[p]];
          if (!pl) continue;
          var curSrc = typeof pl.currentSrc === 'function' ? pl.currentSrc() : '';
          if (curSrc && curSrc.indexOf('blob:') !== 0) {
            var ck = /\\.m3u8(?:[?#]|$)/i.test(curSrc) ? 'hls' : /\\.mpd(?:[?#]|$)/i.test(curSrc) ? 'dash' : 'mp4';
            emitMedia(curSrc, ck, { isPrimaryPlayer: true });
          }
          if (typeof pl.currentSources === 'function') {
            var srcs = pl.currentSources() || [];
            for (var s = 0; s < srcs.length; s++) {
              if (srcs[s] && srcs[s].src) {
                var sh = parseHeightHint(srcs[s].label || srcs[s].res);
                var sk = /\\.m3u8/i.test(srcs[s].src) ? 'hls' : 'mp4';
                emitMedia(srcs[s].src, sk, sh > 0 ? { height: sh, qualityLabel: labelForHeight(sh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
              }
            }
          }
        }
      }
    } catch (e) {}

    // Extract incremental Resource Timing entries loaded natively by <video> or player scripts
    try {
      if (window.performance && typeof window.performance.getEntriesByType === 'function') {
        var res = window.performance.getEntriesByType('resource') || [];
        if (lastPerfIdx > res.length) lastPerfIdx = 0;
        for (var r = lastPerfIdx; r < res.length; r++) {
          if (res[r] && res[r].name) sniffUrl(res[r].name);
        }
        lastPerfIdx = res.length;
      }
    } catch (e) {}
  }

  function scanInlineScriptsOnce() {
    try {
      var scripts = document.querySelectorAll('script');
      for (var i = 0; i < scripts.length; i++) {
        var txt = scripts[i].textContent || '';
        if (!txt || txt.length > 250000) continue;
        if (txt.indexOf('.mp4') === -1 && txt.indexOf('.m3u8') === -1 && txt.indexOf('mediaDefinitions') === -1 && txt.indexOf('video_url') === -1 && txt.indexOf('setVideoUrl') === -1 && txt.indexOf('setVideoHLS') === -1) continue;
        var cleanTxt = txt.replace(/\\\\\\//g, '/');
        var hvMatch = cleanTxt.match(/setVideoUrl(?:High|Low)\\s*\\(\\s*['"](https?:\\/\\/[^'"]+)['"]/gi);
        if (hvMatch) {
          for (var hi = 0; hi < hvMatch.length; hi++) {
            var uOnly = hvMatch[hi].match(/https?:\\/\\/[^'"]+/i);
            if (uOnly) emitMedia(uOnly[0], 'mp4', { height: /High/i.test(hvMatch[hi]) ? 720 : 360, qualityLabel: /High/i.test(hvMatch[hi]) ? '720p' : '360p', isPrimaryPlayer: true });
          }
        }
        var hlsMatch = cleanTxt.match(/setVideoHLS\\s*\\(\\s*['"](https?:\\/\\/[^'"]+\\.m3u8[^'"]*)['"]/i);
        if (hlsMatch && hlsMatch[1]) {
          emitMedia(hlsMatch[1], 'hls', { isPrimaryPlayer: true });
        }
        var matches = cleanTxt.match(/https?:\\/\\/[^"'\\s<>\\\\]+\\.(?:mp4|m3u8)\\/?(?:\\?[^"'\\s<>\\\\]*)?/gi);
        if (matches) {
          for (var m = 0; m < Math.min(matches.length, 20); m++) {
            sniffUrl(matches[m]);
          }
        }
      }
    } catch (e) {}
  }

  try {
    var origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      setTimeout(scanVideos, 150);
      return origPlay.apply(this, arguments);
    };
    var origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function() {
      setTimeout(scanVideos, 150);
      return origLoad.apply(this, arguments);
    };
  } catch (e) {}

  document.addEventListener('DOMContentLoaded', function() {
    scanVideos();
    scanInlineScriptsOnce();
  });
  setTimeout(function() { scanVideos(); scanInlineScriptsOnce(); }, 1200);
  setInterval(scanVideos, 2000);

  if (window === window.top) {
    try {
      var lastScrollY = window.scrollY || 0;
      var lastScrollHidden = false;
      var scrollTicking = false;
      window.addEventListener('scroll', function() {
        if (scrollTicking) return;
        scrollTicking = true;
        setTimeout(function() {
          scrollTicking = false;
          var y = window.scrollY || document.documentElement.scrollTop || 0;
          var delta = y - lastScrollY;
          lastScrollY = y;
          if ((y <= 40 || delta < -14) && lastScrollHidden) {
            lastScrollHidden = false;
            post({ type: 'SCROLL_DIR', hidden: false });
          } else if (y > 90 && delta > 18 && !lastScrollHidden) {
            lastScrollHidden = true;
            post({ type: 'SCROLL_DIR', hidden: true });
          }
        }, 120);
      }, { passive: true });
    } catch (e) {}
  }
})();true;`;
}
