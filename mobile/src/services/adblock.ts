/**
 * Pure Ad/Tracker/Popup/Miner blocker + Video Stream Sniffer.
 * Zero native/RN imports so it runs in both React Native WebView and Node unit tests.
 */

import type { SniffedMediaItem } from '../types';

export const MOBILE_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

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
]);

export const AD_URL_PATTERNS: RegExp[] = [
  /\/pagead\//i,
  /\/popunder/i,
  /\/vast\.xml/i,
  /\/vpaid/i,
  /[/.](?:ads|adserver|adservice|bannerad|popads|clicktrack|trackad)[/.]/i,
  /(?:\?|&)(?:ad_?url|vast|ad_tag|click_url)=/i,
];

const VIDEO_EXT_RE = /\.(?:mp4|m3u8|mpd|webm|mkv|mov)(?:[?#]|$)/i;
const CHUNK_IGNORE_RE = /(?:^|\/)(?:seg[_-]?\d+|chunk[_-]?\d+|frag[_-]?\d+)[^/]*\.(?:m4s|ts)(?:[?#]|$)/i;
const NOISE_MEDIA_RE =
  /(?:^|[/._-])(?:preview|thumb|thumbnails?|storyboard|mediabook|teaser|hover|preroll|midroll|bumper|subtitles?|caption|audio[_-]?only)(?:$|[/._?-])|\.(?:vtt|bif|srt)(?:[?#]|$)/i;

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

  // Never block actual video stream payloads hosted on the current site
  if (pageHost && host === pageHost && VIDEO_EXT_RE.test(raw)) {
    return false;
  }

  if (isDomainBlocked(host)) {
    return true;
  }

  for (const pat of AD_URL_PATTERNS) {
    if (pat.test(raw) && !VIDEO_EXT_RE.test(raw)) {
      return true;
    }
  }

  return false;
}

export function isNoiseMediaUrl(url: string): boolean {
  const raw = String(url || '').trim();
  if (!raw) return true;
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

  let bitrateKbps: number | undefined;
  const brMatch = raw.match(/(?:^|[^a-zA-Z0-9])(\d{3,5})[kK](?:[^a-zA-Z0-9]|$)/);
  if (brMatch) {
    const k = Number(brMatch[1]);
    if (k >= 100 && k <= 80000) bitrateKbps = k;
  }

  const isMaster =
    height === 0 && /\.m3u8(?:[?#]|$)/i.test(raw) && /(?:^|\/)(?:master|playlist|index)[^/?#]*\.m3u8/i.test(raw);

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
    if (it.sizeBytes && it.sizeBytes > 0 && it.sizeBytes < 200_000) return false;
    return true;
  });

  const enriched: SniffedMediaItem[] = filtered.map((it) => {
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
  if (/\.m3u8(?:[?#]|$)/i.test(raw)) return 'hls';
  if (/\.mpd(?:[?#]|$)/i.test(raw)) return 'dash';
  if (/\.(?:mp4|m4v|webm|mkv|mov)(?:[?#]|$)/i.test(raw)) return 'mp4';
  return null;
}

/**
 * Generates pre-content JavaScript injected into the WebView:
 * - Ad Blocker: blocks popup `window.open`, cosmetic ad containers, and known ad/tracker fetches
 * - Video Sniffer: hooks `<video>`, `fetch`, `XHR`, and DOM mutations to capture direct `.mp4`/`.m3u8` URLs
 */
export function buildAdblockAndSnifferScript(adblockEnabled: boolean): string {
  const adDomainsJson = JSON.stringify(Array.from(AD_TRACKER_DOMAINS));
  return `(function() {
  if (window.__ccInjected) return;
  window.__ccInjected = true;
  var ADBLOCK_ENABLED = ${adblockEnabled ? 'true' : 'false'};
  var AD_HOSTS = new Set(${adDomainsJson});
  var seenMedia = new Set();

  function post(payload) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    } catch (e) {}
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
    if (!h) return false;
    if (AD_HOSTS.has(h)) return true;
    var parts = h.split('.');
    for (var i = 1; i < parts.length - 1; i++) {
      if (AD_HOSTS.has(parts.slice(i).join('.'))) return true;
    }
    if (/(\\/pagead\\/|\\/popunder|\\/vast\\.xml)/i.test(s) && !/\\.(mp4|m3u8|mpd|webm)/i.test(s)) return true;
    return false;
  }

  function isNoiseUrl(abs) {
    if (!abs) return true;
    if (/(?:^|\\/)(?:seg|chunk|frag)[_-]?\\d+[^/]*\\.(?:m4s|ts)(?:[?#]|$)/i.test(abs)) return true;
    if (/(?:^|[\\/_.-])(?:preview|thumb|thumbnails?|storyboard|mediabook|teaser|hover|preroll|midroll|bumper|subtitles?|caption|audio[_-]?only)(?:$|[\\/_.?-])|\\.(?:vtt|bif|srt)(?:[?#]|$)/i.test(abs)) return true;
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
    var bitrateKbps;
    var bm = abs.match(/(?:^|[^a-zA-Z0-9])(\\d{3,5})[kK](?:[^a-zA-Z0-9]|$)/);
    if (bm) {
      var kb = Number(bm[1]);
      if (kb >= 100 && kb <= 80000) bitrateKbps = kb;
    }
    var isMaster = height === 0 && /\\.m3u8(?:[?#]|$)/i.test(abs) && /(?:^|\\/)(?:master|playlist|index)[^/?#]*\\.m3u8/i.test(abs);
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
      height: h || undefined,
      qualityLabel: ql || undefined,
      bitrateKbps: br || undefined,
      sizeBytes: extra && extra.sizeBytes ? extra.sizeBytes : undefined,
      isMaster: im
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
      if (/\\.m3u8(?:[?#]|$)/i.test(abs)) kind = 'hls';
      else if (/\\.mpd(?:[?#]|$)/i.test(abs)) kind = 'dash';
      else if (/\\.(?:mp4|m4v|webm|mkv|mov)(?:[?#]|$)/i.test(abs)) kind = 'mp4';
      if (kind) emitMedia(abs, kind);
    } catch (e) {}
  }

  if (ADBLOCK_ENABLED) {
    // 1. Filter window.open: block popup ads, forward legitimate HTTP(S) tabs via OPEN_TAB
    window.open = function(u) {
      try {
        if (!u) {
          post({ type: 'BLOCKED', url: 'popup' });
          return null;
        }
        var abs = new URL(String(u), location.href).href;
        if (!/^https?:/i.test(abs) || isAdUrl(abs)) {
          post({ type: 'BLOCKED', url: abs || String(u) });
          return null;
        }
        post({ type: 'OPEN_TAB', url: abs });
      } catch (e) {
        post({ type: 'BLOCKED', url: String(u || 'popup') });
      }
      return null;
    };

    // 2. Cosmetic ad hiding CSS
    try {
      var style = document.createElement('style');
      style.textContent = [
        '.adsbygoogle, ins.adsbygoogle, [id^="google_ads"], [id*="div-gpt-ad"]',
        '[class*="ad-banner"], [class*="ad_banner"], [class*="popunder"]',
        'iframe[src*="doubleclick"], iframe[src*="googlesyndication"], iframe[src*="exoclick"]'
      ].join(', ') + ' { display: none !important; visibility: hidden !important; width: 0 !important; height: 0 !important; }';
      (document.head || document.documentElement).appendChild(style);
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

  // 4. Scan <video> & <source> elements continuously
  function scanVideos() {
    var nodes = document.querySelectorAll('video, video source');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var src = el.currentSrc || el.src || el.getAttribute('src') || '';
      if (!src || src.indexOf('blob:') === 0) continue;
      if (/^https?:/i.test(src) && !isAdUrl(src) && !isNoiseUrl(src)) {
        var kind = /\\.m3u8/i.test(src) ? 'hls' : /\\.mpd/i.test(src) ? 'dash' : 'video';
        emitMedia(src, kind);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', scanVideos);
  setInterval(scanVideos, 2000);
})();true;`;
}
