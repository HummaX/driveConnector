import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AD_TRACKER_DOMAINS,
  isDomainBlocked,
  isBlockedRequest,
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
