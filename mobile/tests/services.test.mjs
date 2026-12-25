import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AD_TRACKER_DOMAINS,
  isDomainBlocked,
  isBlockedRequest,
  isEmbedPageUrl,
  isNoiseMediaUrl,
  parseQualityFromUrl,
  parseHlsMasterVariants,
  rankAndDedupeSniffedMedia,
  classifySniffedMediaKind,
  buildAdblockAndSnifferScript,
  EMPTY_CUSTOM_AD_RULES,
  addCustomCosmeticRule,
  removeCustomCosmeticRule,
  addCustomBlockedDomain,
  removeCustomBlockedDomain,
  countCustomAdRules,
  mergeCustomAdRules,
  parseCustomAdRulesJson,
  buildLiveHideRuleJs,
  setCustomBlockedDomains,
} from '../src/services/adblock.ts';
import { parseReleaseUpdateStatus } from '../src/utils/updateParser.ts';
import {
  buildFindFullSceneTargets,
  DEFAULT_BROWSER_PREFS,
  DEFAULT_SPEED_DIALS,
  buildSearchUrl,
  getFaviconUrl,
  isAppPlayerEnabledForUrl,
  shouldBlockStrictRedirect,
  toggleAppPlayerHostException,
} from '../src/utils/browserConfig.ts';
import { computeCumulativeSkip, isPortraitVideoRequest } from '../src/utils/playerGestures.ts';
import {
  canAccessFeature,
  defaultPermissionsForRole,
  getAllowedTabs,
  resolveUserPermissions,
} from '../src/utils/permissions.ts';
import {
  hashPin,
  isValidPin,
  sha256Hex,
  shouldRelockOnResume,
  verifyPin,
} from '../src/utils/securityLock.ts';
import {
  selectTravelPackCandidates,
  travelPackEntryToRgItem,
} from '../src/utils/travelPackUtils.ts';
import {
  formatDriveFetchTelemetry,
  formatUptime,
  hasCatalogTrailer,
  looksLikeHtmlOrPlaylistPayload,
  parseMagnetLink,
  parseNativeWebViewDownloadPayload,
  parseNativeWebViewMediaPayload,
  summarizeActiveDownloadsForNotification,
} from '../src/utils/format.ts';
import {
  buildRgPreloadCacheFilename,
  computePreloadTargets,
  RgLruIndex,
  selectStaleActiveUrls,
} from '../src/utils/rgPreloadQueue.ts';
import {
  extractLibraryVideoIdFromUrl,
  findCompletedDownloadForVideo,
  MAX_CONCURRENT_DOWNLOADS,
  selectNextQueuedDownloadIds,
} from '../src/utils/downloadQueue.ts';
import {
  formatCompactCount,
  getRgMediaHeaders,
  isTransScopedTag,
  parseRgGifList,
  parseRgNiches,
  parseRgTagSuggestions,
  parseRgTrendingTags,
  resolveRgSearchInput,
  RG_TRANS_PRESETS,
} from '../src/utils/redgifsParser.ts';
import {
  parseSseChunks,
  parseTransferEventPayload,
} from '../src/utils/sseParser.ts';
import {
  findSpriteCueAt,
  parseSpriteVtt,
} from '../src/utils/spriteParser.ts';

test('isDomainBlocked catches exact tracker domains and subdomains', () => {
  assert.equal(AD_TRACKER_DOMAINS.has('doubleclick.net'), true);
  assert.equal(isDomainBlocked('doubleclick.net'), true);
  assert.equal(isDomainBlocked('ads.doubleclick.net'), true);
  assert.equal(isDomainBlocked('www.popads.net'), true);
  assert.equal(isDomainBlocked('coinhive.com'), true);
  assert.equal(isDomainBlocked('example.com'), false);
  assert.equal(isDomainBlocked('51.195.233.244'), false);
});

test('isBlockedRequest blocks hijack intents, ad networks, and ad URL paths while allowing video streams', () => {
  // Block dangerous or non-HTTP(S) schemes
  assert.equal(isBlockedRequest('javascript:alert(1)'), true);
  assert.equal(isBlockedRequest('file:///etc/passwd'), true);
  assert.equal(isBlockedRequest('content://media/external/file/1'), true);
  assert.equal(isBlockedRequest('data:text/html,<script>alert(1)</script>'), true);
  assert.equal(isBlockedRequest('intent://scan/#Intent;scheme=zxing;end'), true);
  assert.equal(isBlockedRequest('market://details?id=com.fake.app'), true);
  assert.equal(isBlockedRequest('tel:+1234567890'), true);
  assert.equal(isBlockedRequest('about:blank'), false);
  assert.equal(isBlockedRequest('https://stats.doubleclick.net/pixel'), true);
  assert.equal(isBlockedRequest('https://example.com/pagead/show_ads.js'), true);
  assert.equal(isBlockedRequest('https://example.com/vast.xml'), true);

  // Direct stream on page host must not be blocked
  assert.equal(isBlockedRequest('https://cdn.example.com/movie/master.m3u8', 'cdn.example.com'), false);
  assert.equal(isBlockedRequest('https://cdn.example.com/watch/film.mp4', 'cdn.example.com'), false);
  assert.equal(isBlockedRequest('http://51.195.233.244/api/library'), false);
});

test('classifySniffedMediaKind detects HLS, DASH, and MP4 while ignoring small TS/M4S chunks', () => {
  assert.equal(classifySniffedMediaKind('https://stream.host/hls/master.m3u8?token=abc'), 'hls');
  assert.equal(classifySniffedMediaKind('https://stream.host/dash/manifest.mpd'), 'dash');
  assert.equal(classifySniffedMediaKind('https://cdn.host/files/movie_1080p.mp4?dl=1'), 'mp4');
  assert.equal(classifySniffedMediaKind('https://cdn.host/files/video.mkv'), 'mp4');

  // Segment chunks and non-http schemes must be ignored
  assert.equal(classifySniffedMediaKind('https://cdn.host/hls/seg_042.ts'), null);
  assert.equal(classifySniffedMediaKind('https://cdn.host/dash/chunk-12.m4s'), null);
  assert.equal(classifySniffedMediaKind('blob:https://example.com/1234-5678'), null);
});

test('buildAdblockAndSnifferScript emits valid JS toggling ADBLOCK_ENABLED flag', () => {
  const onScript = buildAdblockAndSnifferScript(true);
  assert.match(onScript, /var ADBLOCK_ENABLED = true;/);
  assert.match(onScript, /window\.__ccInjected/);
  assert.match(onScript, /type:\s*'OPEN_TAB'/);
  assert.match(onScript, /XMLHttpRequest\.prototype\.send/);
  assert.match(onScript, /pageUrl:\s*location\.href/);
  assert.doesNotThrow(() => new Function(onScript));

  const offScript = buildAdblockAndSnifferScript(false);
  assert.match(offScript, /var ADBLOCK_ENABLED = false;/);
  assert.doesNotThrow(() => new Function(offScript));
});

test('noise filter, quality extraction, HLS variant parsing, and ranking select best playable file', () => {
  assert.equal(isNoiseMediaUrl('https://cdn.site.com/videos/mediabook/1080_preview.mp4'), true);
  assert.equal(isNoiseMediaUrl('https://cdn.site.com/videos/storyboard/thumbs.vtt'), true);
  assert.equal(isNoiseMediaUrl('https://cdn.site.com/hls/audio_only.m3u8'), true);
  assert.equal(isNoiseMediaUrl('https://cdn.site.com/videos/1080P_4000K_clip.mp4'), false);

  const q1080 = parseQualityFromUrl('https://cdn.site.com/videos/1080P_4000K_12345.mp4?token=abc');
  assert.equal(q1080.height, 1080);
  assert.equal(q1080.qualityLabel, '1080p');
  assert.equal(q1080.bitrateKbps, 4000);
  assert.equal(q1080.isMaster, false);

  const qMaster = parseQualityFromUrl('https://cdn.site.com/hls/master.m3u8?valid=1');
  assert.equal(qMaster.isMaster, true);

  const manifest = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=950000,RESOLUTION=854x480',
    'index-480p.m3u8?tok=1',
    '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720',
    'index-720p.m3u8?tok=1',
    '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080',
    'index-1080p.m3u8?tok=1',
  ].join('\n');
  const variants = parseHlsMasterVariants(manifest, 'https://cdn.site.com/hls/master.m3u8');
  assert.equal(variants.length, 3);
  assert.equal(variants[2].qualityLabel, '1080p');
  assert.equal(variants[2].bitrateKbps, 4500);
  assert.equal(variants[2].url, 'https://cdn.site.com/hls/index-1080p.m3u8?tok=1');

  const ranked = rankAndDedupeSniffedMedia([
    { url: 'https://cdn.site.com/videos/mediabook/preview.mp4', kind: 'mp4', title: 'Preview', pageUrl: 'https://site.com', detectedAt: 1 },
    { url: 'https://cdn.site.com/hls/master.m3u8', kind: 'hls', title: 'Clip', pageUrl: 'https://site.com', detectedAt: 2 },
    { url: 'https://cdn.site.com/hls/index-480p.m3u8', kind: 'hls', title: 'Clip', pageUrl: 'https://site.com', detectedAt: 3 },
    { url: 'https://cdn.site.com/hls/index-1080p.m3u8', kind: 'hls', title: 'Clip', pageUrl: 'https://site.com', detectedAt: 4 },
    { url: 'https://cdn.site.com/videos/720P_2000K_clip.mp4', kind: 'mp4', title: 'Clip', pageUrl: 'https://site.com', detectedAt: 5 },
    { url: 'https://cdn.site.com/videos/1080P_4000K_clip.mp4', kind: 'mp4', title: 'Clip', pageUrl: 'https://site.com', detectedAt: 6 },
    { url: 'https://cdn.site.com/videos/1080P_3500K_clip.mp4', kind: 'mp4', title: 'Clip', pageUrl: 'https://site.com', detectedAt: 7 },
  ]);

  assert.equal(ranked.some((x) => /master\.m3u8/.test(x.url)), false);
  assert.equal(ranked.some((x) => /preview\.mp4/.test(x.url)), false);
  // Top pick is Direct MP4 1080p (4000K beats 3500K & beats HLS 1080p on tie)
  assert.equal(ranked[0].url, 'https://cdn.site.com/videos/1080P_4000K_clip.mp4');
  assert.equal(ranked[0].qualityLabel, '1080p');
  assert.equal(ranked[0].isRecommended, true);
  assert.equal(ranked[1].qualityLabel, '1080p');
  assert.equal(ranked[1].kind, 'hls');
  assert.equal(ranked[1].isRecommended, false);
});

test('adult/creative ad blocking, primary player isolation, and bundled domain list integrity', () => {
  for (const adUrl of [
    'https://hw-cdn.trafficjunky.net/creatives/123/ad.mp4',
    'https://a.trafficjunky.com/delivery/banner.mp4',
    'https://cdn.adtng.com/a/banner_video.webm',
    'https://syndication.etahub.com/video/preroll.mp4',
    'https://hubtraffic.com/ads/popunder.js',
    'https://www.pornhub.com/creatives/promo.mp4',
  ]) {
    assert.equal(isBlockedRequest(adUrl, 'pornhub.com'), true, `expected blocked: ${adUrl}`);
  }

  assert.equal(isNoiseMediaUrl('https://cdn.site.com/creatives/ad_video.mp4'), true);
  assert.equal(isNoiseMediaUrl('https://cdn.site.com/postroll/promo.webm'), true);

  // Main Pornhub/tube primary player streams survive and hide secondary background banner <video> clips
  const deduped = rankAndDedupeSniffedMedia([
    {
      url: 'https://cdn.adtng.com/creatives/banner.mp4',
      kind: 'mp4',
      title: 'Ad Video',
      pageUrl: 'https://www.pornhub.com/view_video.php?viewkey=1',
      detectedAt: 1,
    },
    {
      url: 'https://randomcdn.example.net/looping-banner.mp4',
      kind: 'mp4',
      title: 'Background Promo',
      pageUrl: 'https://www.pornhub.com/view_video.php?viewkey=1',
      detectedAt: 2,
      isPrimaryPlayer: false,
    },
    {
      url: 'https://ev-h.phncdn.com/hls/videos/720P_4000K_123.mp4',
      kind: 'mp4',
      title: 'Main Video',
      pageUrl: 'https://www.pornhub.com/view_video.php?viewkey=1',
      detectedAt: 3,
      isPrimaryPlayer: true,
    },
  ]);

  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].url, 'https://ev-h.phncdn.com/hls/videos/720P_4000K_123.mp4');
  assert.equal(deduped[0].isRecommended, true);

  const script = buildAdblockAndSnifferScript(true);
  assert.match(script, /MutationObserver/);
  assert.match(script, /isPrimaryPlayer/);
  assert.doesNotThrow(() => new Function(script));

  const here = path.dirname(fileURLToPath(import.meta.url));
  const domainAssetPath = path.resolve(here, '..', 'assets', 'adblock_domains.txt');
  assert.equal(fs.existsSync(domainAssetPath), true);
  const domains = new Set(
    fs
      .readFileSync(domainAssetPath, 'utf8')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  );
  assert.ok(domains.size >= 5000, `Expected >= 5000 domains, got ${domains.size}`);
  for (const required of ['trafficjunky.net', 'adtng.com', 'doubleclick.net', 'exoclick.com']) {
    assert.equal(domains.has(required), true, `Missing blocked domain: ${required}`);
  }
  for (const allowed of ['pornhub.com', 'phncdn.com', 'youtube.com', 'driveconnector.site']) {
    assert.equal(domains.has(allowed), false, `Domain must not be blocked: ${allowed}`);
  }
});

test('parseReleaseUpdateStatus detects new android-latest builds, formats label/size, and validates GitHub URLs', () => {
  const newer = parseReleaseUpdateStatus(
    {
      tag_name: 'android-latest',
      name: 'Cloud Cinema Android APK (Latest)',
      body: 'Automated Android release build of Cloud Cinema (`75b7d50`) with native adblocker.',
      published_at: '2026-12-06T02:00:00Z',
      assets: [
        {
          name: 'CloudCinema-Android.apk',
          size: 66_200_000,
          browser_download_url:
            'https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk',
        },
      ],
    },
    '1d4a174',
    '2.2.0'
  );
  assert.equal(newer.updateAvailable, true);
  assert.equal(newer.checkedCommit, '75b7d50');
  assert.equal(newer.assetSizeBytes, 66_200_000);
  assert.equal(newer.latestLabel, 'Build 75b7d50');
  assert.equal(
    newer.downloadUrl,
    'https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk'
  );

  // Matching commit prefix must NOT flag a false update even if release body mentions a version or longer hash
  const same = parseReleaseUpdateStatus(
    {
      tag_name: 'android-latest',
      name: 'Cloud Cinema Android APK (Latest)',
      body: 'Automated Android release build (`75b7d50abc123`)',
      assets: [
        {
          name: 'CloudCinema-Android.apk',
          browser_download_url: 'https://evil.example.com/fake.apk',
        },
      ],
    },
    '75b7d50',
    '2.2.0'
  );
  assert.equal(same.updateAvailable, false);
  assert.equal(
    same.downloadUrl,
    'https://github.com/HummaX/driveConnector/releases/tag/android-latest'
  );
});

test('formatDriveFetchTelemetry formats speed, buffer seconds, cached bytes, and parallel streams', () => {
  assert.equal(
    formatDriveFetchTelemetry({
      speedBps: 24.5 * 1024 * 1024,
      bufferedAheadSec: 14.2,
      activeWorkers: 4,
    }),
    '24.5 MB/s · 14s buffered · 4 streams'
  );
  assert.equal(
    formatDriveFetchTelemetry({
      speedBps: 8 * 1024 * 1024,
      cachedBytes: 12 * 1024 * 1024,
    }),
    '8.0 MB/s · 12.0 MB cached'
  );
  assert.equal(
    formatDriveFetchTelemetry({ bufferedAheadSec: 6.4 }),
    '6s buffered'
  );
  assert.equal(
    formatDriveFetchTelemetry({}),
    'Connecting at full speed...'
  );
});

test('parseNativeWebViewDownloadPayload parses native WebView download events safely', () => {
  const raw = JSON.stringify({
    url: 'https://cdn.site.com/stream/movie.mp4?token=123',
    userAgent: 'Mozilla/5.0',
    fileName: 'movie.mp4',
    pageUrl: 'https://site.com/watch/1',
    pageTitle: 'Sample Video',
    contentLength: 104857600,
  });
  const parsed = parseNativeWebViewDownloadPayload(raw);
  assert.ok(parsed);
  assert.equal(parsed.url, 'https://cdn.site.com/stream/movie.mp4?token=123');
  assert.equal(parsed.fileName, 'movie.mp4');
  assert.equal(parsed.pageUrl, 'https://site.com/watch/1');
  assert.equal(parsed.contentLength, 104857600);

  assert.equal(parseNativeWebViewDownloadPayload('not-json{'), null);
  assert.equal(parseNativeWebViewDownloadPayload({ url: '   ' }), null);
  assert.equal(parseNativeWebViewDownloadPayload(null), null);
});

test('withNativeAdblock plugin patches RNCWebViewManagerImpl download intercept', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrc = fs.readFileSync(path.join(here, '..', 'plugins', 'withNativeAdblock.js'), 'utf8');
  assert.match(pluginSrc, /CLOUDCINEMA_NATIVE_DOWNLOAD_INTERCEPT/);
  assert.match(pluginSrc, /CCWebViewDownload/);
  assert.match(pluginSrc, /patchRncWebViewManager/);
});

test('redgifsParser normalizes feed gifs, trending tags, headers, and compact counts', () => {
  const res = parseRgGifList({
    page: 2,
    pages: 10,
    total: 300,
    gifs: [
      {
        id: 'samplegif1',
        userName: 'creator_one',
        duration: 18.4,
        hasAudio: true,
        width: 1080,
        height: 1920,
        views: 12450,
        likes: 342,
        tags: ['Dance', 'Fitness'],
        urls: {
          hd: 'https://media.redgifs.com/SampleGif1.mp4',
          sd: 'https://media.redgifs.com/SampleGif1-mobile.mp4',
          poster: 'https://thumbs4.redgifs.com/SampleGif1-poster.jpg',
        },
      },
      { id: 'samplegif1', urls: { hd: 'https://media.redgifs.com/Dup.mp4' } },
      { id: 'nourls', urls: {} },
    ],
  });

  assert.equal(res.page, 2);
  assert.equal(res.pages, 10);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].hdUrl, 'https://media.redgifs.com/SampleGif1.mp4');
  assert.equal(res.items[0].hasAudio, true);
  assert.deepEqual(res.items[0].tags, ['Dance', 'Fitness']);

  const tags = parseRgTrendingTags({
    tags: [{ name: 'Dance', count: 500 }, { name: 'dance', count: 100 }, { name: 'Yoga', count: 300 }],
  });
  assert.equal(tags.length, 2);
  assert.equal(tags[0].name, 'Dance');

  assert.equal(formatCompactCount(950), '950');
  assert.equal(formatCompactCount(12400), '12.4K');
  assert.equal(formatCompactCount(2300000), '2.3M');

  const hdrs = getRgMediaHeaders();
  assert.equal(hdrs.Referer, 'https://www.redgifs.com/');
  assert.equal(hdrs.Origin, 'https://www.redgifs.com');
});

test('RG_TRANS_PRESETS, resolveRgSearchInput, parseRgNiches, and parseRgTagSuggestions focus on Trans discovery', () => {
  const presetById = new Map(RG_TRANS_PRESETS.map((p) => [p.id, p]));
  assert.deepEqual(presetById.get('all-trans')?.tags, ['Trans']);
  assert.equal(presetById.get('trans-on-female')?.nicheId, 'transbian');
  assert.deepEqual(presetById.get('trans-on-male')?.tags, ['Trans', 'Male']);
  assert.equal(presetById.get('trans-tops-him')?.nicheId, 'shemale-fucks-him');
  assert.deepEqual(presetById.get('trans-on-trans')?.tags, ['Trans', 'Trans Woman']);
  assert.equal(presetById.get('all-rg')?.isGlobal, true);

  assert.deepEqual(resolveRgSearchInput('trans on female', true), { nicheId: 'transbian' });
  assert.deepEqual(resolveRgSearchInput('Trans on Male', true), { tags: ['Trans', 'Male'] });
  assert.deepEqual(resolveRgSearchInput('trans on trans', true), {
    tags: ['Trans', 'Trans Woman'],
  });
  assert.deepEqual(resolveRgSearchInput('@dreamyworld', true), { creator: 'dreamyworld' });
  assert.deepEqual(resolveRgSearchInput('Anal, Blowjob', true), {
    tags: ['Trans', 'Anal', 'Blowjob'],
  });
  assert.deepEqual(resolveRgSearchInput('Femboy, Anal', true), {
    tags: ['Femboy', 'Anal'],
  });
  assert.deepEqual(resolveRgSearchInput('ariel demure', true), {
    tags: ['Trans'],
    query: 'ariel demure',
  });
  assert.deepEqual(resolveRgSearchInput('ariel demure', false), {
    query: 'ariel demure',
  });
  assert.deepEqual(resolveRgSearchInput('', true), { tags: ['Trans'] });
  assert.deepEqual(resolveRgSearchInput('', false), {});

  assert.equal(isTransScopedTag('Trans Woman'), true);
  assert.equal(isTransScopedTag('Femboy'), true);
  assert.equal(isTransScopedTag('Anal'), false);

  const gifFeed = parseRgGifList({
    tags: ['Trans', 'Trans Woman', 'trans', { name: 'Blowjob' }],
    gifs: [],
  });
  assert.deepEqual(gifFeed.relatedTags, ['Trans', 'Trans Woman', 'Blowjob']);

  const niches = parseRgNiches({
    niches: [
      { id: 'transbian', name: 'Transbian', gifs: 5737, subscribers: 12000, thumbnail: 'https://t/1.jpg' },
      { id: 'transbian', name: 'Dup' },
      { id: '', name: 'Invalid' },
    ],
  });
  assert.equal(niches.length, 1);
  assert.equal(niches[0].id, 'transbian');
  assert.equal(niches[0].gifs, 5737);

  const suggested = parseRgTagSuggestions(['Trans', 'Trans Woman', 'trans', { name: 'Femboy' }]);
  assert.deepEqual(suggested, ['Trans', 'Trans Woman', 'Femboy']);
});

test('parseSseChunks, parseTransferEventPayload, parseSpriteVtt, findSpriteCueAt, and native cookie bridge work', () => {
  const chunk1 = parseSseChunks(
    ': heartbeat\r\n\r\nevent: snapshot\r\ndata: {"transfers":[{"video_id":"v1","status":"DOWNLOADING"}]}\r\n\r\nevent: transfers\r\ndata: {"tran'
  );
  assert.equal(chunk1.events.length, 1);
  assert.equal(chunk1.events[0].event, 'snapshot');
  assert.equal(chunk1.remainder, 'event: transfers\ndata: {"tran');

  const chunk2 = parseSseChunks(chunk1.remainder + 'sfers":[{"video_id":"v1","status":"LOCAL_READY"}]}\n\n');
  assert.equal(chunk2.events.length, 1);
  assert.equal(chunk2.events[0].event, 'transfers');
  assert.equal(chunk2.remainder, '');

  const transfers = parseTransferEventPayload(chunk2.events[0].data);
  assert.ok(transfers);
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].video_id, 'v1');
  assert.equal(parseTransferEventPayload('not-json{'), null);

  const sampleVtt = `WEBVTT

00:00:00.000 --> 00:00:10.000
/api/media/vid123/sprites.jpg#xywh=0,0,160,90

00:10.000 --> 00:20.000
https://cdn.example.com/sprites.jpg#xywh=160,0,160,90
`;
  const cues = parseSpriteVtt(sampleVtt, 'https://app.driveconnector.site/');
  assert.equal(cues.length, 2);
  assert.equal(cues[0].imageUrl, 'https://app.driveconnector.site/api/media/vid123/sprites.jpg');
  assert.deepEqual({ x: cues[0].x, y: cues[0].y, w: cues[0].w, h: cues[0].h }, { x: 0, y: 0, w: 160, h: 90 });
  assert.equal(cues[1].imageUrl, 'https://cdn.example.com/sprites.jpg');
  assert.equal(cues[1].start, 10);
  assert.equal(cues[1].end, 20);

  assert.equal(findSpriteCueAt(cues, 4)?.x, 0);
  assert.equal(findSpriteCueAt(cues, 15)?.x, 160);
  assert.equal(findSpriteCueAt(cues, 999)?.x, 160);
  assert.equal(findSpriteCueAt([], 5), null);

  const here = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrc = fs.readFileSync(path.join(here, '..', 'plugins', 'withNativeAdblock.js'), 'utf8');
  assert.match(pluginSrc, /fun getCookiesForUrl/);
});

test('formatUptime and parseMagnetLink handle hex, base32, raw hash, and direct URLs', () => {
  assert.equal(formatUptime(null), '—');
  assert.equal(formatUptime(0), '—');
  assert.equal(formatUptime(42), '42s');
  assert.equal(formatUptime(125), '2m');
  assert.equal(formatUptime(3665), '1h 1m');
  assert.equal(formatUptime(90000), '1d 1h');

  const hexMagnet = parseMagnetLink(
    'magnet:?xt=urn:btih:0123456789ABCDEF0123456789ABCDEF01234567&dn=Big+Buck+Bunny&tr=udp%3A%2F%2Ftracker.example.com%3A6969'
  );
  assert.equal(hexMagnet.isTorrent, true);
  assert.equal(hexMagnet.infohash, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(hexMagnet.title, 'Big Buck Bunny');
  assert.deepEqual(hexMagnet.sources, ['udp://tracker.example.com:6969']);

  // Base32 encoded infohash (32 chars -> 40 hex chars)
  const b32Magnet = parseMagnetLink('magnet:?xt=urn:btih:AEBAGBAFAYDQQCIKBMGA2DQPCA======');
  assert.equal(b32Magnet.isTorrent, false); // padded with '=' fails regex, test valid unpadded 32-char base32:
  const validB32 = parseMagnetLink('magnet:?xt=urn:btih:AEBAGBAFAYDQQCIKBMGA2DQPCAJR2GI3');
  assert.equal(validB32.isTorrent, true);
  assert.equal(validB32.infohash.length, 40);

  const rawHash = parseMagnetLink('ABCDEF0123456789ABCDEF0123456789ABCDEF01');
  assert.equal(rawHash.isTorrent, true);
  assert.equal(rawHash.infohash, 'abcdef0123456789abcdef0123456789abcdef01');

  const httpUrl = parseMagnetLink('https://example.com/video.mp4');
  assert.equal(httpUrl.isTorrent, false);
  assert.equal(httpUrl.infohash, '');
});

test('embed HTML wrappers are rejected while real CDN streams, /get_video, and native sniffer bridge work', () => {
  const stEmbed =
    'https://streamtape.com/e/Rw7oOvMMG0iddbO/Transangels_2026.12.11_Cherry_Kiss_The_Squirty_Prisoner.mp4';
  const mxEmbed = 'https://mxdrop.sx/e/7kk76893fvevqm';
  const realCdn = 'https://a-1-2.mxcontent.net/v/7kk76893fvevqm.mp4?s=abc&e=123';
  const realStStream =
    'https://streamtape.com/get_video?id=Rw7oOvMMG0iddbO&expires=1797270747&ip=1.2.3.4&token=xyz';

  assert.equal(isEmbedPageUrl(stEmbed), true);
  assert.equal(isEmbedPageUrl(mxEmbed), true);
  assert.equal(isNoiseMediaUrl(stEmbed), true);
  assert.equal(classifySniffedMediaKind(stEmbed), null);
  assert.equal(classifySniffedMediaKind(mxEmbed), null);

  assert.equal(isEmbedPageUrl(realCdn), false);
  assert.equal(classifySniffedMediaKind(realCdn), 'mp4');
  assert.equal(isEmbedPageUrl(realStStream), false);
  assert.equal(classifySniffedMediaKind(realStStream), 'video');

  const nativeEvt = parseNativeWebViewMediaPayload(
    JSON.stringify({
      url: realCdn,
      kind: 'mp4',
      referer: 'https://mxdrop.sx/e/7kk76893fvevqm',
      origin: 'https://mxdrop.sx',
    })
  );
  assert.ok(nativeEvt);
  assert.equal(nativeEvt.url, realCdn);
  assert.equal(nativeEvt.kind, 'mp4');
  assert.equal(nativeEvt.referer, 'https://mxdrop.sx/e/7kk76893fvevqm');

  assert.equal(looksLikeHtmlOrPlaylistPayload('<!DOCTYPE html><html><head>'), true);
  assert.equal(looksLikeHtmlOrPlaylistPayload('  #EXTM3U\n#EXT-X-VERSION:3'), true);
  assert.equal(looksLikeHtmlOrPlaylistPayload('\x00\x00\x00 ftypisom'), false);

  const here = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrc = fs.readFileSync(path.join(here, '..', 'plugins', 'withNativeAdblock.js'), 'utf8');
  assert.match(pluginSrc, /inspectMediaRequest/);
  assert.match(pluginSrc, /setMediaListener/);
  assert.match(pluginSrc, /CCWebViewMedia/);
});

test('hasCatalogTrailer only shows trailers for items with IMDB or TMDB metadata', () => {
  assert.equal(hasCatalogTrailer(null), false);
  assert.equal(hasCatalogTrailer({ imdb_id: null, tmdb_id: null }), false);
  assert.equal(hasCatalogTrailer({ imdb_id: '   ', tmdb_id: '' }), false);
  assert.equal(hasCatalogTrailer({ imdb_id: 'tt1375666', tmdb_id: null }), true);
  assert.equal(hasCatalogTrailer({ imdb_id: null, tmdb_id: '27205' }), true);
});

test('browser comfort: search engines, strict redirect lock, auto-mute/gate script, and keep-screen-on', () => {
  assert.equal(buildSearchUrl('blonde solo', 'ddg'), 'https://duckduckgo.com/?kp=-2&q=blonde%20solo');
  assert.equal(buildSearchUrl('solo', 'yandex'), 'https://yandex.com/search/?family=no&text=solo');
  assert.equal(buildSearchUrl('solo', 'bing'), 'https://www.bing.com/search?adlt=off&q=solo');
  assert.equal(
    buildSearchUrl('cherry kiss', 'ddg', 'pornhub.com'),
    'https://duckduckgo.com/?kp=-2&q=site%3Apornhub.com%20cherry%20kiss'
  );
  assert.equal(buildSearchUrl('trannyteca.com', 'ddg'), 'https://trannyteca.com');

  // Strict popup lock blocks unknown cross-domain hijacks while allowing same-domain, embeds, search, & intentional nav
  assert.equal(
    shouldBlockStrictRedirect('https://shady-ad-redirect.xyz/offer', 'https://www.trannyteca.com/video/1', {
      strictMode: true,
      isIntentionalNav: false,
    }),
    true
  );
  assert.equal(
    shouldBlockStrictRedirect('https://www.trannyteca.com/video/2', 'https://www.trannyteca.com/video/1', {
      strictMode: true,
      isIntentionalNav: false,
    }),
    false
  );
  assert.equal(
    shouldBlockStrictRedirect('https://streamtape.com/e/abc123', 'https://www.trannyteca.com/video/1', {
      strictMode: true,
      isIntentionalNav: false,
    }),
    false
  );
  assert.equal(
    shouldBlockStrictRedirect('https://www.pornhub.com/', 'https://duckduckgo.com/?kp=-2&q=test', {
      strictMode: true,
      isIntentionalNav: false,
    }),
    false
  );
  assert.equal(
    shouldBlockStrictRedirect('https://external-site.com/', 'https://www.trannyteca.com/video/1', {
      strictMode: true,
      isIntentionalNav: true,
    }),
    false
  );

  const comfortScript = buildAdblockAndSnifferScript({
    adblockEnabled: true,
    autoMute: true,
    autoSkipGates: true,
    strictPopupLock: true,
  });
  assert.match(comfortScript, /AUTO_MUTE = true/);
  assert.match(comfortScript, /AUTO_SKIP_GATES = true/);
  assert.match(comfortScript, /STRICT_POPUP_LOCK = true/);
  assert.match(comfortScript, /VIDEO_STATE/);
  assert.match(comfortScript, /BLOCKED_REDIRECT/);
  assert.doesNotThrow(() => new Function(comfortScript));

  const here = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrc = fs.readFileSync(path.join(here, '..', 'plugins', 'withNativeAdblock.js'), 'utf8');
  assert.match(pluginSrc, /fun setKeepScreenOn/);
});

test('securityLock hashes/verifies PINs cleanly and checks Android BiometricPrompt/FLAG_SECURE', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(isValidPin('1234'), true);
  assert.equal(isValidPin('123456'), true);
  assert.equal(isValidPin('12'), false);
  assert.equal(isValidPin('abcd'), false);

  const hashed = hashPin('4920', 'testsalt');
  assert.equal(verifyPin('4920', hashed), true);
  assert.equal(verifyPin('0000', hashed), false);
  assert.equal(verifyPin('4920', 'bad-hash'), false);

  assert.equal(shouldRelockOnResume(null, 10000), false);
  assert.equal(shouldRelockOnResume(9000, 10500, 3000), false);
  assert.equal(shouldRelockOnResume(5000, 10000, 3000), true);

  const here = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrc = fs.readFileSync(path.join(here, '..', 'plugins', 'withNativeAdblock.js'), 'utf8');
  assert.match(pluginSrc, /fun setSecureWindow/);
  assert.match(pluginSrc, /fun canUseBiometrics/);
  assert.match(pluginSrc, /fun authenticateBiometric/);
});

test('travelPackUtils deduplicates server vault + RG candidates and maps offline clips cleanly', () => {
  const serverItems = [
    { id: 'fav1', source: 'rg', title: 'Fav 1', url: 'https://cdn/fav1.mp4', user_name: 'alice', tags: ['trans'] },
    { id: 'v1', source: 'vault', title: 'Vault Clip', url: '/api/media/v1/stream?download=1', needs_auth: true },
  ];
  const feedItems = [
    {
      id: 'fav1',
      hdUrl: 'https://cdn/fav1.mp4',
      sdUrl: 'https://cdn/fav1-sd.mp4',
      posterUrl: '',
      thumbnailUrl: '',
      duration: 10,
      views: 100,
      likes: 10,
      hasAudio: true,
      userName: 'alice',
      tags: ['trans'],
      niches: [],
      createdAt: 1,
    },
    {
      id: 'rg2',
      hdUrl: 'https://cdn/rg2.mp4',
      sdUrl: 'https://cdn/rg2-sd.mp4',
      posterUrl: '',
      thumbnailUrl: '',
      duration: 15,
      views: 200,
      likes: 20,
      hasAudio: false,
      userName: 'bob',
      tags: ['solo'],
      niches: [],
      createdAt: 2,
    },
  ];

  const picked = selectTravelPackCandidates(serverItems, feedItems, 40);
  assert.equal(picked.length, 3);
  assert.deepEqual(picked.map((x) => x.id), ['fav1', 'v1', 'rg2']);

  const mapped = travelPackEntryToRgItem({
    id: 'rg2',
    source: 'rg',
    title: 'Clip',
    userName: 'bob',
    tags: ['solo'],
    duration: 15,
    localUri: 'file:///data/user/0/com.cloudcinema.app/files/vault_pack/rg_rg2.mp4',
    localPosterUri: 'file:///data/user/0/com.cloudcinema.app/files/vault_pack/rg_rg2.jpg',
    sizeBytes: 1200000,
    cachedAt: 123456,
  });
  assert.equal(mapped.hdUrl, 'file:///data/user/0/com.cloudcinema.app/files/vault_pack/rg_rg2.mp4');
  assert.equal(mapped.sdUrl, mapped.hdUrl);
  assert.equal(mapped.userName, 'bob');
});

test('DEFAULT_SPEED_DIALS and buildFindFullSceneTargets search Google full video only with safe=off', () => {
  const labels = DEFAULT_SPEED_DIALS.map((d) => d.label);
  for (const expected of ['SpankBang', 'Eporner', 'ShemaleZ', 'TgirlTube', 'Erome']) {
    assert.equal(labels.includes(expected), true, `Missing speed dial: ${expected}`);
  }
  const targets = buildFindFullSceneTargets('@AliceTS', ['trans', 'solo', 'gif']);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].id, 'google');
  assert.equal(targets[0].label, 'Google');
  assert.equal(targets[0].url.startsWith('https://www.google.com/search?safe=off&q='), true);
  assert.equal(targets[0].url.toLowerCase().includes('alicets'), true);
  assert.equal(targets[0].url.toLowerCase().includes('full%20video'), true);
  assert.equal(targets[0].url.toLowerCase().includes('gif'), false, 'Noise tag "gif" should be filtered');
});

test('isPortraitVideoRequest detects vertical vs horizontal videos and USE_APP_PLAYER compiles cleanly', () => {
  assert.equal(isPortraitVideoRequest({ width: 720, height: 1280 }), true);
  assert.equal(isPortraitVideoRequest({ width: 1920, height: 1080 }), false);
  assert.equal(isPortraitVideoRequest({ isPortrait: true, width: 1920, height: 1080 }), true);
  assert.equal(isPortraitVideoRequest({}), false);
  assert.equal(isPortraitVideoRequest(null), false);

  const script = buildAdblockAndSnifferScript({ adblockEnabled: true, useAppPlayer: true });
  assert.match(script, /var USE_APP_PLAYER = true;/);
  assert.match(script, /type:\s*'USER_VIDEO_PLAY'/);
  assert.match(script, /type:\s*'LINK_LONG_PRESS'/);
  assert.match(script, /Promise\.reject\(new TypeError/);
  assert.match(script, /navigator\.sendBeacon/);
  assert.match(script, /type:\s*'PULL_REFRESH'/);
  assert.doesNotThrow(() => new Function(script));

  assert.equal(getFaviconUrl('https://www.spankbang.com/s/trans/'), 'https://www.google.com/s2/favicons?domain=spankbang.com&sz=64');
  assert.equal(getFaviconUrl('about:newtab'), '');

  assert.equal(isAppPlayerEnabledForUrl(DEFAULT_BROWSER_PREFS, 'https://www.pornhub.com/watch/1'), true);
  const excluded = toggleAppPlayerHostException(DEFAULT_BROWSER_PREFS, 'https://www.pornhub.com/watch/1', false);
  assert.deepEqual(excluded, ['pornhub.com']);
  assert.equal(
    isAppPlayerEnabledForUrl({ ...DEFAULT_BROWSER_PREFS, appPlayerExcludedHosts: excluded }, 'https://m.pornhub.com/view'),
    false
  );
  assert.equal(
    isAppPlayerEnabledForUrl({ ...DEFAULT_BROWSER_PREFS, appPlayerExcludedHosts: excluded }, 'https://spankbang.com/v'),
    true
  );
  const reEnabled = toggleAppPlayerHostException({ ...DEFAULT_BROWSER_PREFS, appPlayerExcludedHosts: excluded }, 'pornhub.com', true);
  assert.deepEqual(reEnabled, []);
});

test('rgPreloadQueue builds deterministic cache names, preload windows, stale filtering, and LRU eviction', () => {
  const f1 = buildRgPreloadCacheFilename('https://media.redgifs.com/ClipOne-mobile.mp4');
  const f2 = buildRgPreloadCacheFilename('https://media.redgifs.com/ClipOne-mobile.mp4');
  const f3 = buildRgPreloadCacheFilename('https://media.redgifs.com/ClipOne.mp4');
  assert.equal(f1, f2);
  assert.notEqual(f1, f3);
  assert.match(f1, /^rg_[0-9a-f]{16}\.mp4$/);

  const items = [
    { id: '0', sdUrl: 'https://cdn.example/0.mp4', hdUrl: 'https://cdn.example/0-hd.mp4' },
    { id: '1', sdUrl: 'https://cdn.example/1.mp4', hdUrl: 'https://cdn.example/1-hd.mp4' },
    { id: '2', sdUrl: 'https://cdn.example/2.mp4', hdUrl: 'https://cdn.example/2-hd.mp4' },
    { id: '3', sdUrl: 'https://cdn.example/3.mp4', hdUrl: 'https://cdn.example/3-hd.mp4' },
  ];
  assert.deepEqual(computePreloadTargets(items, 1, 'sd', 2), [
    'https://cdn.example/2.mp4',
    'https://cdn.example/3.mp4',
    'https://cdn.example/1.mp4',
  ]);
  assert.deepEqual(computePreloadTargets(items, 3, 'hd', 2), [
    'https://cdn.example/3-hd.mp4',
  ]);

  assert.deepEqual(
    selectStaleActiveUrls(
      ['https://cdn.example/0.mp4', 'https://cdn.example/2.mp4'],
      ['https://cdn.example/2.mp4', 'https://cdn.example/3.mp4']
    ),
    ['https://cdn.example/0.mp4']
  );

  // Evict oldest when exceeding maxFiles
  const lruCount = new RgLruIndex(2, 10_000_000);
  assert.deepEqual(lruCount.put('a', 'file:///a.mp4', 1000, 10), []);
  assert.deepEqual(lruCount.put('b', 'file:///b.mp4', 1000, 20), []);
  lruCount.touch('a', 30); // a is now newer than b
  const evictedCount = lruCount.put('c', 'file:///c.mp4', 1000, 40);
  assert.deepEqual(evictedCount, [{ url: 'b', fileUri: 'file:///b.mp4' }]);
  assert.equal(lruCount.has('a'), true);
  assert.equal(lruCount.has('b'), false);
  assert.equal(lruCount.has('c'), true);

  // Evict oldest when exceeding maxBytes
  const lruBytes = new RgLruIndex(10, 5000);
  assert.deepEqual(lruBytes.put('x', 'file:///x.mp4', 3000, 1), []);
  const evictedBytes = lruBytes.put('y', 'file:///y.mp4', 3000, 2);
  assert.deepEqual(evictedBytes, [{ url: 'x', fileUri: 'file:///x.mp4' }]);
  assert.equal(lruBytes.getStats().totalBytes, 3000);
});

test('summarizeActiveDownloadsForNotification aggregates count, progress, and speed cleanly', () => {
  assert.deepEqual(
    summarizeActiveDownloadsForNotification([{ status: 'completed', title: 'Done' }]),
    { activeCount: 0, title: '', progressPct: 0, detailText: '' }
  );

  const single = summarizeActiveDownloadsForNotification([
    {
      status: 'downloading',
      title: 'Clip Alpha.mp4',
      downloadedBytes: 5 * 1024 * 1024,
      totalBytes: 10 * 1024 * 1024,
      speedBps: 2.5 * 1024 * 1024,
    },
  ]);
  assert.equal(single.activeCount, 1);
  assert.equal(single.title, 'Clip Alpha.mp4');
  assert.equal(single.progressPct, 50);
  assert.match(single.detailText, /50%/);
  assert.match(single.detailText, /MB\/s/);

  const multi = summarizeActiveDownloadsForNotification([
    { status: 'downloading', title: 'A', downloadedBytes: 2, totalBytes: 10, speedBps: 1024 * 1024 },
    { status: 'downloading', title: 'B', downloadedBytes: 6, totalBytes: 10, speedBps: 3 * 1024 * 1024 },
    { status: 'paused', title: 'C', downloadedBytes: 100, totalBytes: 100, speedBps: 0 },
  ]);
  assert.equal(multi.activeCount, 2);
  assert.equal(multi.title, 'Downloading 2 files');
  assert.equal(multi.progressPct, 40);
  assert.match(multi.detailText, /2 active/);
});

test('withNativeAdblock plugin registers Android foreground download service with wake/wifi lock cleanup', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrc = fs.readFileSync(path.join(here, '..', 'plugins', 'withNativeAdblock.js'), 'utf8');
  assert.match(pluginSrc, /class CCDownloadService : Service\(\)/);
  assert.match(pluginSrc, /FOREGROUND_SERVICE_TYPE_DATA_SYNC/);
  assert.match(pluginSrc, /android:foregroundServiceType': 'dataSync'/);
  assert.match(pluginSrc, /fun updateDownloadService\(/);
  assert.match(pluginSrc, /releaseLocks\(\)/);
  assert.match(pluginSrc, /onTaskRemoved\(/);
  assert.match(pluginSrc, /startForegroundService\(intent\)/);
});

test('downloadQueue caps concurrent downloads, promotes oldest queued FIFO, and matches offline copies', () => {
  assert.equal(MAX_CONCURRENT_DOWNLOADS, 2);
  assert.equal(extractLibraryVideoIdFromUrl('https://app.driveconnector.site/api/media/abc-123/download?tok=x'), 'abc-123');
  assert.equal(extractLibraryVideoIdFromUrl('https://app.driveconnector.site/api/media/vid%2099/stream'), 'vid 99');
  assert.equal(extractLibraryVideoIdFromUrl('https://cdn.example.com/file.mp4'), null);

  assert.deepEqual(
    selectNextQueuedDownloadIds([
      { id: 'd1', status: 'downloading', createdAt: 1 },
      { id: 'q2', status: 'queued', createdAt: 30 },
      { id: 'q1', status: 'queued', createdAt: 10 },
      { id: 'q3', status: 'queued', createdAt: 20 },
      { id: 'p1', status: 'paused', createdAt: 5 },
    ]),
    ['q1']
  );
  assert.deepEqual(
    selectNextQueuedDownloadIds([
      { id: 'd1', status: 'downloading', createdAt: 1 },
      { id: 'd2', status: 'downloading', createdAt: 2 },
      { id: 'q1', status: 'queued', createdAt: 3 },
    ]),
    []
  );

  const items = [
    { id: 'a', videoId: 'vid-1', url: 'https://example.com/1.mp4', fileUri: 'file:///1.mp4', status: 'completed' },
    { id: 'b', url: 'https://app.driveconnector.site/api/media/vid-2/download', fileUri: 'file:///2.mp4', status: 'completed' },
    { id: 'c', videoId: 'vid-3', url: 'https://example.com/3.mp4', fileUri: 'file:///3.mp4', status: 'paused' },
  ];
  assert.equal(findCompletedDownloadForVideo(items, 'vid-1')?.fileUri, 'file:///1.mp4');
  assert.equal(findCompletedDownloadForVideo(items, 'vid-2')?.fileUri, 'file:///2.mp4');
  assert.equal(findCompletedDownloadForVideo(items, 'vid-3'), null);
  assert.equal(findCompletedDownloadForVideo(items, 'missing'), null);
});

test('custom adblock rules sanitize selectors, block custom domains live, merge JSON, and inject into WebView script', () => {
  let rules = EMPTY_CUSTOM_AD_RULES;
  rules = addCustomCosmeticRule(rules, 'https://www.example.com/watch', '#top-promo-banner');
  rules = addCustomCosmeticRule(rules, 'example.com', 'div { display: block }'); // rejected unsafe CSS
  rules = addCustomBlockedDomain(rules, 'https://ads.customtracker.xyz/banner.js');

  assert.deepEqual(rules.cosmetic['example.com'], ['#top-promo-banner']);
  assert.deepEqual(rules.domains, ['ads.customtracker.xyz']);
  assert.equal(countCustomAdRules(rules), 2);

  setCustomBlockedDomains(rules.domains);
  assert.equal(isDomainBlocked('ads.customtracker.xyz'), true);
  assert.equal(isDomainBlocked('sub.ads.customtracker.xyz'), true);
  assert.equal(isBlockedRequest('https://ads.customtracker.xyz/pop.js', 'example.com'), true);
  setCustomBlockedDomains([]);
  assert.equal(isDomainBlocked('ads.customtracker.xyz'), false);

  const imported = parseCustomAdRulesJson(JSON.stringify({
    domains: ['popup.evilads.net'],
    cosmetic: { 'example.com': ['.sticky-ad'] },
  }));
  assert.ok(imported);
  const merged = mergeCustomAdRules(rules, imported);
  assert.equal(countCustomAdRules(merged), 4);
  assert.equal(parseCustomAdRulesJson('not-json'), null);

  const script = buildAdblockAndSnifferScript({
    adblockEnabled: true,
    customBlockedDomains: merged.domains,
    customCosmeticRules: merged.cosmetic,
  });
  assert.match(script, /ads\.customtracker\.xyz/);
  assert.match(script, /#top-promo-banner/);
  assert.match(script, /LINK_LONG_PRESS/);

  const liveJs = buildLiveHideRuleJs('#top-promo-banner', 'ads.customtracker.xyz');
  assert.match(liveJs, /__cc_custom_adblock/);
  assert.match(liveJs, /__ccAddBlockedHost/);

  const cleaned = removeCustomBlockedDomain(removeCustomCosmeticRule(rules, 'example.com', '#top-promo-banner'), 'ads.customtracker.xyz');
  assert.equal(countCustomAdRules(cleaned), 0);
});

test('user role presets and custom feature permissions filter allowed mobile tabs accurately', () => {
  assert.deepEqual(getAllowedTabs({ role: 'admin' }), ['cinema', 'discover', 'drive', 'rg', 'browser', 'downloads']);
  assert.deepEqual(getAllowedTabs({ role: 'viewer' }), ['cinema']);
  assert.deepEqual(getAllowedTabs({ role: 'member' }), ['cinema', 'discover', 'drive', 'downloads']);

  const customMember = {
    role: 'member',
    permissions: { ...defaultPermissionsForRole('member'), rg: true, browser: true, discover: false },
  };
  assert.deepEqual(getAllowedTabs(customMember), ['cinema', 'drive', 'rg', 'browser', 'downloads']);
  assert.equal(canAccessFeature(customMember, 'rg'), true);
  assert.equal(canAccessFeature(customMember, 'vault'), false);
  assert.equal(resolveUserPermissions({ role: 'admin', permissions: { rg: false } }).rg, true);
});

test('computeCumulativeSkip stacks double-tap jumps and native adblock syncs custom domains', () => {
  let combo = { side: null, totalSec: 0, expiresAt: 0 };
  combo = computeCumulativeSkip(combo, 'right', 1000, 10, 750);
  assert.equal(combo.totalSec, 10);
  combo = computeCumulativeSkip(combo, 'right', 1400, 10, 750);
  assert.equal(combo.totalSec, 20);
  combo = computeCumulativeSkip(combo, 'right', 1900, 10, 750);
  assert.equal(combo.totalSec, 30);
  // Switching sides or exceeding window resets combo to 10
  combo = computeCumulativeSkip(combo, 'left', 2100, 10, 750);
  assert.equal(combo.totalSec, 10);
  combo = computeCumulativeSkip(combo, 'left', 3200, 10, 750);
  assert.equal(combo.totalSec, 10);

  const here = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrc = fs.readFileSync(path.join(here, '..', 'plugins', 'withNativeAdblock.js'), 'utf8');
  assert.match(pluginSrc, /customBlockedDomains/);
  assert.match(pluginSrc, /remoteBlockedDomains/);
  assert.match(pluginSrc, /fun setCustomBlockedDomains\(/);
  assert.match(pluginSrc, /fun setRemoteBlockedDomains\(/);
  assert.match(pluginSrc, /fun getVideoDimensions\(/);
  assert.match(pluginSrc, /fun generateVideoThumbnail\(/);
  assert.match(pluginSrc, /exdynsrv\.com/);
});

test('computeLiveTabIds keeps active + 2 recent tabs live and freezes older WebViews', async () => {
  const { computeLiveTabIds } = await import('../src/components/browser/browserTypes.ts');
  const tabs = [
    { id: 't1', url: 'https://a.example' },
    { id: 't2', url: 'https://b.example' },
    { id: 't3', url: 'https://c.example' },
    { id: 't4', url: 'https://d.example' },
    { id: 't5', url: 'about:newtab' },
  ];
  const live = computeLiveTabIds(tabs, 't4', ['t4', 't2', 't1', 't3'], 3);
  assert.equal(live.size, 3);
  assert.equal(live.has('t4'), true);
  assert.equal(live.has('t2'), true);
  assert.equal(live.has('t1'), true);
  assert.equal(live.has('t3'), false);
  assert.equal(live.has('t5'), false);
});
