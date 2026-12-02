import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AD_TRACKER_DOMAINS,
  isDomainBlocked,
  isBlockedRequest,
  isNoiseMediaUrl,
  parseQualityFromUrl,
  parseHlsMasterVariants,
  rankAndDedupeSniffedMedia,
  classifySniffedMediaKind,
  buildAdblockAndSnifferScript,
} from '../src/services/adblock.ts';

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
