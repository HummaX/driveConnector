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
  'exdynsrv.com',
  'wpadmngr.com',
  'clickadilla.com',
  'adtago.s3.amazonaws.com', 'analyticsengine.s3.amazonaws.com', 'analytics.s3.amazonaws.com', 'advice-ads.s3.amazonaws.com',
  'analytics.google.com', 'app-measurement.com', 'firebase-settings.crashlytics.com', 'firebaseinstallations.googleapis.com',
  'ads.yahoo.com', 'analytics.yahoo.com', 'geo.yahoo.com', 'udcm.yahoo.com', 'analytics.query.yahoo.com', 'partnerads.ysm.yahoo.com', 'log.fc.yahoo.com', 'gemini.yahoo.com', 'adtech.yahooinc.com',
  'extmaps-api.yandex.net', 'appmetrica.yandex.ru', 'adfstat.yandex.ru', 'metrika.yandex.ru', 'mc.yandex.ru', 'mc.yandex.com', 'adfox.yandex.ru', 'an.yandex.ru',
  'hotjar.io', 'freshmarketer.com', 'luckyorange.com', 'luckyorange.net', 'stats.wp.com', 'sentry-cdn.com', 'getsentry.com', 'bat.bing.com', 'ads.bing.com',
  'pixel.facebook.com', 'an.facebook.com', 'ads-api.twitter.com', 'ads.linkedin.com', 'analytics.pointdrive.linkedin.com',
  'ads.pinterest.com', 'log.pinterest.com', 'analytics.pinterest.com', 'trk.pinterest.com', 'events.reddit.com', 'events.redditmedia.com',
  'ads.youtube.com', 'ads.tiktok.com', 'ads-api.tiktok.com', 'ads-sg.tiktok.com', 'analytics-sg.tiktok.com', 'business-api.tiktok.com', 'log.byteoversea.com',
  'metrics.data.hicloud.com', 'metrics2.data.hicloud.com', 'grs.hicloud.com', 'logservice.hicloud.com', 'logservice1.hicloud.com', 'logbak.hicloud.com',
  'click.oneplus.cn', 'open.oneplus.net', 'samsungads.com', 'smetrics.samsung.com', 'nmetrics.samsung.com', 'samsung-com.112.2o7.net', 'analytics-api.samsunghealthcn.com',
  'iadsdk.apple.com', 'metrics.icloud.com', 'metrics.mzstatic.com', 'api-adservices.apple.com', 'books-analytics-events.apple.com', 'weather-analytics-events.apple.com', 'notes-analytics-events.apple.com',
  'api.ad.xiaomi.com', 'data.mistat.xiaomi.com', 'data.mistat.india.xiaomi.com', 'data.mistat.rus.xiaomi.com', 'sdkconfig.ad.xiaomi.com', 'sdkconfig.ad.intl.xiaomi.com', 'tracking.rus.miui.com',
  'adsfs.oppomobile.com', 'adx.ads.oppomobile.com', 'ck.ads.oppomobile.com', 'data.ads.oppomobile.com',
  'iot-eu-logser.realme.com', 'iot-logser.realme.com', 'bdapi-ads.realmemobile.com', 'bdapi-in-ads.realmemobile.com',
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

export const VIDEO_EXT_RE = /\.(?:mp4|m3u8|mpd|webm|mkv|mov)\/?(?:[?#]|$)/i;
export const AD_CREATIVE_PATH_RE =
  /(?:\/vast(?:[.?/]|$)|\/vpaid(?:[.?/]|$)|\/preroll(?:[._/?-]|$)|\/midroll(?:[._/?-]|$)|\/postroll(?:[._/?-]|$)|\/creatives\/|\/ads\/|\/ad_video|\/banners?(?:[._/?-]|$)|\/trafficjunky|\/adtng|\/exoclick)/i;

export function extractHostname(rawUrl: string): string {
  try {
    const m = String(rawUrl || '').match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/:?#]+)/);
    return m ? m[1].toLowerCase().replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

export const CUSTOM_BLOCKED_DOMAINS = new Set<string>();
export const REMOTE_BLOCKED_DOMAINS = new Set<string>();

export function setCustomBlockedDomains(domains: string[]): void {
  CUSTOM_BLOCKED_DOMAINS.clear();
  for (const d of domains || []) {
    const clean = String(d || '').trim().toLowerCase().replace(/^www\./, '');
    if (clean && clean.includes('.')) CUSTOM_BLOCKED_DOMAINS.add(clean);
  }
}

export function setRemoteBlockedDomains(domains: string[]): void {
  REMOTE_BLOCKED_DOMAINS.clear();
  for (const d of domains || []) {
    const clean = String(d || '').trim().toLowerCase().replace(/^www\./, '');
    if (clean && clean.includes('.')) REMOTE_BLOCKED_DOMAINS.add(clean);
  }
}

export function isDomainBlocked(hostname: string): boolean {
  const clean = (hostname || '').toLowerCase().replace(/^www\./, '');
  if (!clean) return false;
  if (
    AD_TRACKER_DOMAINS.has(clean) ||
    CUSTOM_BLOCKED_DOMAINS.has(clean) ||
    REMOTE_BLOCKED_DOMAINS.has(clean)
  ) {
    return true;
  }
  const parts = clean.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join('.');
    if (
      AD_TRACKER_DOMAINS.has(parent) ||
      CUSTOM_BLOCKED_DOMAINS.has(parent) ||
      REMOTE_BLOCKED_DOMAINS.has(parent)
    ) {
      return true;
    }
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

  if (!low.startsWith('http://') && !low.startsWith('https://')) {
    return true;
  }

  const host = extractHostname(raw);
  const pageHost = (currentPageHost || '').toLowerCase().replace(/^www\./, '');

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
