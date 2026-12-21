/** Shared WebView helper snippet: messaging relay, URL classification, and HLS/media emitters. */
export function getInjectedCoreJs(): string {
  return `  var seenMedia = new Set();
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
        if (
          ev &&
          ev.data &&
          ev.data.__ccRelay &&
          ev.data.payload &&
          typeof ev.data.payload === 'object' &&
          ev.data.payload.type === 'MEDIA_FOUND'
        ) {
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
    if (/(\\/vast(?:[.?\\/]|$)|\\/vpaid(?:[.?\\/]|$)|\\/preroll(?:[._\\/?-]|$)|\\/midroll(?:[._\\/?-]|$)|\\/postroll(?:[._\\/?-]|$)|\\/creatives\\/|\\/ads\\/|\\/ad_video|\\/banners?(?:[._\\/?-]|$)|\\/trafficjunky|\\/adtng|\\/exoclick|\\/get_ads|\\/imasdk|\\/gpt\\/pubads)/i.test(s)) return true;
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
      width: (extra && extra.width) ? extra.width : undefined,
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
`;
}
