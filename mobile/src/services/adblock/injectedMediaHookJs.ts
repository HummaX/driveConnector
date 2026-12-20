/** Injected WebView fetch/XHR hooks, auto-mute, video state tracking, age-gate skip, and strict click lock. */
export function getInjectedMediaHookJs(): string {
  return `  // 3. Wrap fetch & XHR for both ad blocking and video stream sniffing
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      var u = typeof input === 'string' ? input : (input && (input.url || input.href)) ? String(input.url || input.href) : '';
      if (isAdUrl(u)) {
        post({ type: 'BLOCKED', url: u });
        return Promise.reject(new TypeError('Failed to fetch'));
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
  var origXhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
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
  XMLHttpRequest.prototype.setRequestHeader = function() {
    if (this.__ccBlocked) return;
    return origXhrSetHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    if (this.__ccBlocked) {
      var self = this;
      setTimeout(function() {
        try {
          self.dispatchEvent(new Event('error'));
          self.dispatchEvent(new Event('loadend'));
        } catch (e) {}
      }, 0);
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

  if (navigator && typeof navigator.sendBeacon === 'function') {
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function(url, data) {
      if (isAdUrl(String(url || ''))) {
        post({ type: 'BLOCKED', url: String(url || '') });
        return false;
      }
      return origBeacon(url, data);
    };
  }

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

  if (USE_APP_PLAYER) {
    try {
      var isHostExcludedFromAppPlayer = function() {
        var h = (location.hostname || '').toLowerCase().replace(/^www\\./, '');
        if (!h || !APP_PLAYER_EXCLUDED) return false;
        var root = h.split('.').slice(-2).join('.');
        return APP_PLAYER_EXCLUDED.has(h) || APP_PLAYER_EXCLUDED.has(root);
      };
      var pickVideoForFullscreen = function(el) {
        if (el && el.tagName === 'VIDEO') return el;
        if (el && el.querySelector) {
          var inside = el.querySelector('video');
          if (inside) return inside;
        }
        var vids = document.querySelectorAll('video');
        var best = null;
        var bestArea = 0;
        for (var i = 0; i < vids.length; i++) {
          var v = vids[i];
          if (!v.paused && !v.ended) return v;
          var area = (v.clientWidth || 0) * (v.clientHeight || 0);
          if (area > bestArea) { bestArea = area; best = v; }
        }
        return best;
      };
      var emitFullscreenVideo = function(el, origFn) {
        try {
          if (window.__ccSitePlayerBypass || isHostExcludedFromAppPlayer()) return false;
          var v = pickVideoForFullscreen(el);
          if (!v) return false;
          window.__ccTriggerNativeFs = function() {
            try { if (origFn && el) origFn.call(el); } catch (e) {}
          };
          var rawSrc = v.currentSrc || v.src || '';
          var validSrc = /^https?:/i.test(rawSrc) && !isAdUrl(rawSrc) && !isNoiseUrl(rawSrc) ? rawSrc : '';
          post({
            type: 'USER_VIDEO_PLAY',
            trigger: 'fullscreen',
            src: validSrc,
            title: document.title || 'Web Video',
            pageUrl: location.href,
            pageOrigin: location.origin || '',
            width: v.videoWidth || 0,
            height: v.videoHeight || 0,
            currentTime: v.currentTime || 0
          });
          return true;
        } catch (e) { return false; }
      };
      var wrapFs = function(proto, prop) {
        if (!proto || typeof proto[prop] !== 'function') return;
        var orig = proto[prop];
        proto[prop] = function() {
          if (!window.__ccSitePlayerBypass && !isHostExcludedFromAppPlayer() && emitFullscreenVideo(this, orig)) {
            return Promise.resolve();
          }
          return orig.apply(this, arguments);
        };
      };
      wrapFs(Element.prototype, 'requestFullscreen');
      wrapFs(Element.prototype, 'webkitRequestFullscreen');
      wrapFs(Element.prototype, 'webkitRequestFullScreen');
      wrapFs(HTMLVideoElement.prototype, 'webkitEnterFullscreen');
      wrapFs(HTMLVideoElement.prototype, 'webkitEnterFullScreen');
      var onFsChange = function() {
        var fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (fsEl && !window.__ccSitePlayerBypass && !isHostExcludedFromAppPlayer() && emitFullscreenVideo(fsEl)) {
          try {
            if (document.exitFullscreen) document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          } catch (e) {}
        }
      };
      document.addEventListener('fullscreenchange', onFsChange, true);
      document.addEventListener('webkitfullscreenchange', onFsChange, true);
    } catch (e) {}
  }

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
`;
}
