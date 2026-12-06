#!/usr/bin/env node
/**
 * Generates mobile/assets/adblock_domains.txt from public open-source filter lists
 * plus a curated list of adult, popunder, video-ad, and tracker domains.
 * Fails gracefully per source so offline/partial network never aborts generation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOBILE_ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(MOBILE_ROOT, 'assets', 'adblock_domains.txt');
const MAX_DOMAINS = 45000;

const SOURCES = [
  {
    name: 'Peter Lowe Adservers',
    url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=nohtml&showintro=0',
    kind: 'hosts',
  },
  {
    name: 'HaGeZi Light DNS',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/domains/light.txt',
    kind: 'hosts',
  },
  {
    name: 'EasyList',
    url: 'https://easylist.to/easylist/easylist.txt',
    kind: 'adblock',
  },
  {
    name: 'EasyPrivacy',
    url: 'https://easylist.to/easylist/easyprivacy.txt',
    kind: 'adblock',
  },
];

const CURATED_DOMAINS = [
  // Adult / Tube / Popunder / Redirect Ad Networks
  'trafficjunky.net',
  'trafficjunky.com',
  'adtng.com',
  'hubtraffic.com',
  'etahub.com',
  'exoclick.com',
  'exosrv.com',
  'realsrv.com',
  'syndication.realsrv.com',
  'magsrv.com',
  'a.magsrv.com',
  'pemsrv.com',
  'tsyndicate.com',
  'tsyndicate.net',
  'juicyads.com',
  'jads.co',
  'trafficstars.com',
  'trafficfactory.biz',
  'ero-advertising.com',
  'plugrush.com',
  'adspyglass.com',
  'adxadserv.com',
  'crakrevenue.com',
  'xlirdr.com',
  'mnaspm.com',
  'go.oclasrv.com',
  'betterbannerscloud.com',
  'onclickads.net',
  'onclickmax.com',
  'onclickalgo.com',
  'wpadmngr.com',
  'dtscout.com',
  'popads.net',
  'popcash.net',
  'popmyads.com',
  'popunderjs.com',
  'propellerads.com',
  'propellerclick.com',
  'propu.sh',
  'acscdn.com',
  'al5sm.com',
  'adsterra.com',
  'adsterratech.com',
  'highperformanceformat.com',
  'topcreativeformat.com',
  'hilltopads.net',
  'monetag.com',
  'clickadu.com',
  'admaven.com',
  'adcash.com',
  'acint.net',
  'richpush.co',
  'pushnami.com',
  'a-ads.com',
  'bidgear.com',
  // Adult Cam Redirect / Pop Domains
  'stripchat.com',
  'chaturbate.com',
  'bongacams.com',
  'livejasmin.com',
  'cam4.com',
  'camsoda.com',
  'myfreecams.com',
  'imlive.com',
  'jerkmate.com',
  'flirt4free.com',
  // Mainstream Ad / Video-Ad / Tracking / Programmatic Networks
  'doubleclick.net',
  'googlesyndication.com',
  'pagead2.googlesyndication.com',
  'tpc.googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'adservice.google.com',
  'imasdk.googleapis.com',
  '2mdn.net',
  'amazon-adsystem.com',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'mgid.com',
  'revcontent.com',
  'zedo.com',
  'adnxs.com',
  'adsrvr.org',
  'advertising.com',
  'adroll.com',
  'adform.net',
  'serving-sys.com',
  'indexww.com',
  'pubmatic.com',
  'ads.pubmatic.com',
  'openx.net',
  'rubiconproject.com',
  'casalemedia.com',
  'sharethrough.com',
  '3lift.com',
  'bidswitch.net',
  'contextweb.com',
  'smartadserver.com',
  'teads.tv',
  'spotxchange.com',
  'spotx.tv',
  'springserve.com',
  'innovid.com',
  'fwmrm.net',
  'yieldmo.com',
  'undertone.com',
  'moatads.com',
  'doubleverify.com',
  'adsafeprotected.com',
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
  'connect.facebook.net',
  'ads.twitter.com',
  'ads-twitter.com',
  'analytics.tiktok.com',
  'bugsnag.com',
  'newrelic.com',
  'nr-data.net',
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
  'skimresources.com',
  'viglink.com',
  'media.net',
  'buysellads.com',
  'carbonads.com',
  'adcolony.com',
  'unityads.unity3d.com',
  'applovin.com',
  'ironsrc.com',
  'chartboost.com',
  'vungle.com',
  'inmobi.com',
  'mopub.com',
  // Shortener / Interstitial Ad Gates
  'adf.ly',
  'linkvertise.com',
  'ouo.io',
  'shorte.st',
  'bc.vc',
  // Crypto Miners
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
  // Extra Pop / Ad-Tech / Push / Adult Trackers
  'traffichaus.com',
  'trafficforce.com',
  'trafficbroker.com',
  'tsyndicate.org',
  'exdynsrv.com',
  'mc.yandex.ru',
  'an.yandex.ru',
  'adfox.ru',
  'begun.ru',
  'adcolony.net',
  'adjust.com',
  'appsflyer.com',
  'branch.io',
  'kochava.com',
  'singular.net',
  'tenjin.com',
  'chartbeat.com',
  'chartbeat.net',
  'parsely.com',
  'optimizely.com',
  'kissmetrics.com',
  'crazyegg.com',
  'luckyorange.com',
  'logrocket.com',
  'heapanalytics.com',
  'pendo.io',
  'intercom.io',
  'drift.com',
  'hubspot.com',
  'hs-analytics.net',
  'hsadspixel.net',
  'marketo.net',
  'mktoresp.com',
  'pardot.com',
  'bounceexchange.com',
  'klaviyo.com',
  'cquotient.com',
  'richrelevance.com',
  'narrativ.com',
  'lockerdome.com',
  'nativo.com',
  'triplelift.com',
  'sonobi.com',
  'lkqd.net',
  'connatix.com',
  'vidazoo.com',
  'primis.tech',
  'aniview.com',
  'jwpltx.com',
  'cedexis.com',
  'mxptint.net',
  'agkn.com',
  'exelator.com',
  'crwdcntrl.net',
  'turn.com',
  'mathtag.com',
  'mediamath.com',
  'rfihub.com',
  'adtech.de',
  'adtechus.com',
  'atwola.com',
  'aolcdn.com',
  'yieldlab.net',
  'improvedigital.com',
  'smartclip.net',
  'stickyadstv.com',
  'kargo.com',
  'gumgum.com',
  'seedtag.com',
  'minutemediaservices.com',
  'playbuzz.com',
  'zemanta.com',
  'dianomi.com',
  'adblade.com',
  'content.ad',
  'perfectmarket.com',
  'taboolanews.com',
  'adtrue.com',
  'adskeeper.com',
  'adskeeper.co.uk',
  'trafficshop.com',
  'adultadworld.com',
  'ero-ads.com',
  'adxpansion.com',
  'xhamsterlive.com',
  'camcontacts.com',
  'streamate.com',
  'awempire.com',
  'awejmp.com',
  'reallaunch.com',
  'chaturbate.global',
];

const SAFE_ALLOWLIST = new Set([
  'pornhub.com',
  'phncdn.com',
  'youtube.com',
  'youtu.be',
  'googlevideo.com',
  'ytimg.com',
  'google.com',
  'gstatic.com',
  'googleapis.com',
  'vimeo.com',
  'vimeocdn.com',
  'github.com',
  'githubusercontent.com',
  'drive.google.com',
  'driveconnector.site',
  'trannyvideosx.com',
  'trannyteca.com',
  'cloudflare.com',
  'cdnjs.cloudflare.com',
  'jsdelivr.net',
  'unpkg.com',
  'stripe.com',
  'paypal.com',
  'apple.com',
  'microsoft.com',
  'reddit.com',
  'redd.it',
  'x.com',
  'twitter.com',
  'instagram.com',
  'cdninstagram.com',
  'fbcdn.net',
  'facebook.com',
  'whatsapp.com',
  'tiktok.com',
  'twitch.tv',
  'ttvnw.net',
  'netflix.com',
  'nflxvideo.net',
  'spotify.com',
  'localhost',
]);

const VALID_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function normalizeDomain(raw) {
  let d = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, '')
    .replace(/^www\./, '');
  if (!d || d.length > 253) return '';
  if (IPV4_RE.test(d)) return '';
  if (!VALID_DOMAIN_RE.test(d)) return '';
  return d;
}

function isAllowlisted(domain) {
  if (SAFE_ALLOWLIST.has(domain)) return true;
  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    if (SAFE_ALLOWLIST.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

function parseLines(text, kind) {
  const results = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('!') || line.startsWith('#') || line.startsWith('[')) continue;

    if (kind === 'adblock') {
      // Skip exception rules or cosmetic rules or rules with extra modifiers that imply path-only filtering
      if (line.startsWith('@@') || line.includes('##') || line.includes('#@#') || line.includes('#?#')) continue;
      // Extract pure domain-level ||domain^ (optionally followed by $third-party etc., but skip path rules like ||domain.com/ads/)
      const m = line.match(/^\|\|([a-z0-9.-]+)\^(?:\$([^/]*))?$/i);
      if (!m) continue;
      const opts = (m[2] || '').toLowerCase();
      // Skip rules scoped only to specific first-party script/document exceptions unless third-party/network
      if (opts.includes('domain=')) continue;
      const d = normalizeDomain(m[1]);
      if (d) results.push(d);
    } else {
      // Hosts / plain domains format (e.g., "0.0.0.0 ad.example.com" or "ad.example.com")
      const noComment = line.split('#')[0].trim();
      if (!noComment) continue;
      const tokens = noComment.split(/\s+/);
      const candidate = tokens.length >= 2 && (tokens[0] === '0.0.0.0' || tokens[0] === '127.0.0.1') ? tokens[1] : tokens[0];
      const d = normalizeDomain(candidate);
      if (d) results.push(d);
    }
  }
  return results;
}

async function fetchSource(source) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(source.url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'CloudCinema-AdblockListUpdater/1.0' },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const text = await resp.text();
    const parsed = parseLines(text, source.kind);
    console.log(`[ok] ${source.name}: parsed ${parsed.length} domains`);
    return parsed;
  } catch (err) {
    console.warn(`[warn] ${source.name} skipped: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const domainSet = new Set();

  // Always insert curated domains first so they never get cut off by MAX_DOMAINS cap
  for (const raw of CURATED_DOMAINS) {
    const d = normalizeDomain(raw);
    if (d && !isAllowlisted(d)) {
      domainSet.add(d);
    }
  }
  const curatedCount = domainSet.size;

  const fetchedLists = await Promise.all(SOURCES.map((s) => fetchSource(s)));
  for (const list of fetchedLists) {
    for (const d of list) {
      if (domainSet.size >= MAX_DOMAINS) break;
      if (!isAllowlisted(d)) {
        domainSet.add(d);
      }
    }
    if (domainSet.size >= MAX_DOMAINS) break;
  }

  // Ensure curated domains remain guaranteed and sort deterministically
  const sorted = Array.from(domainSet).sort();

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, `${sorted.join('\n')}\n`, 'utf8');
  const sizeKb = Math.round(fs.statSync(OUT_FILE).size / 1024);
  console.log(
    `Wrote ${sorted.length} unique domains (${curatedCount} curated) to ${OUT_FILE} (${sizeKb} KB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
