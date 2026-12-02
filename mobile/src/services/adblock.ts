/**
 * Pure Ad/Tracker/Popup/Miner blocker + Video Stream Sniffer.
 * Zero native/RN imports so it runs in both React Native WebView and Node unit tests.
 */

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

export function classifySniffedMediaKind(url: string): 'mp4' | 'hls' | 'dash' | 'video' | null {
  const raw = String(url || '').trim();
  if (!raw.startsWith('http://') && !raw.startsWith('https://')) return null;
  if (CHUNK_IGNORE_RE.test(raw)) return null;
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

  function sniffUrl(u) {
    if (!u || typeof u !== 'string') return;
    try {
      var abs = new URL(u, location.href).href;
      if (!/^https?:/i.test(abs)) return;
      if (isAdUrl(abs)) return;
      if (/(?:^|\\/)(?:seg|chunk|frag)[_-]?\\d+[^/]*\\.(?:m4s|ts)(?:[?#]|$)/i.test(abs)) return;
      var kind = null;
      if (/\\.m3u8(?:[?#]|$)/i.test(abs)) kind = 'hls';
      else if (/\\.mpd(?:[?#]|$)/i.test(abs)) kind = 'dash';
      else if (/\\.(?:mp4|m4v|webm|mkv|mov)(?:[?#]|$)/i.test(abs)) kind = 'mp4';
      if (kind && !seenMedia.has(abs)) {
        seenMedia.add(abs);
        post({ type: 'MEDIA_FOUND', url: abs, kind: kind, title: document.title || 'Web Video', pageUrl: location.href });
      }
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
          if (/^(video\\/|application\\/vnd\\.apple\\.mpegurl|application\\/x-mpegurl|application\\/dash\\+xml)/i.test(ct)) {
            if (!seenMedia.has(resp.url) && /^https?:/i.test(resp.url)) {
              seenMedia.add(resp.url);
              var k = ct.indexOf('mpegurl') !== -1 ? 'hls' : ct.indexOf('dash') !== -1 ? 'dash' : 'video';
              post({ type: 'MEDIA_FOUND', url: resp.url, kind: k, title: document.title || 'Web Stream', pageUrl: location.href });
            }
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
    return origXhrSend.apply(this, arguments);
  };

  // 4. Scan <video> & <source> elements continuously
  function scanVideos() {
    var nodes = document.querySelectorAll('video, video source');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var src = el.currentSrc || el.src || el.getAttribute('src') || '';
      if (!src || src.indexOf('blob:') === 0) continue;
      if (/^https?:/i.test(src) && !isAdUrl(src) && !seenMedia.has(src)) {
        seenMedia.add(src);
        var kind = /\\.m3u8/i.test(src) ? 'hls' : /\\.mpd/i.test(src) ? 'dash' : 'video';
        post({ type: 'MEDIA_FOUND', url: src, kind: kind, title: document.title || 'Video', pageUrl: location.href });
      }
    }
  }

  document.addEventListener('DOMContentLoaded', scanVideos);
  setInterval(scanVideos, 2000);
})();true;`;
}
