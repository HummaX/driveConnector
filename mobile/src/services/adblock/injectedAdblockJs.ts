/** Injected WebView popup blocker, cosmetic ad CSS, and DOM mutation cleaner. */
export function getInjectedAdblockJs(): string {
  return `  if (ADBLOCK_ENABLED || STRICT_POPUP_LOCK) {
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
      if (CUSTOM_COSMETIC && typeof CUSTOM_COSMETIC === 'object') {
        var curH = (location.hostname || '').toLowerCase().replace(/^www\\./, '');
        var rootH = curH.split('.').slice(-2).join('.');
        var customList = [];
        if (curH && Array.isArray(CUSTOM_COSMETIC[curH])) customList = customList.concat(CUSTOM_COSMETIC[curH]);
        if (rootH && rootH !== curH && Array.isArray(CUSTOM_COSMETIC[rootH])) customList = customList.concat(CUSTOM_COSMETIC[rootH]);
        if (customList.length > 0) {
          var cStyle = document.createElement('style');
          cStyle.id = '__cc_custom_adblock';
          cStyle.textContent = customList.map(function(s) {
            return s + ' { display: none !important; visibility: hidden !important; width: 0 !important; height: 0 !important; pointer-events: none !important; }';
          }).join('\\n');
          (document.head || document.documentElement).appendChild(cStyle);
        }
      }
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
`;
}
