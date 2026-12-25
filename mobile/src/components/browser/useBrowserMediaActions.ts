import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as Haptics from 'expo-haptics';
import WebView, { WebViewMessageEvent } from 'react-native-webview';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../../types';
import {
  classifySniffedMediaKind,
  DESKTOP_CHROME_UA,
  isBlockedRequest,
  isEmbedPageUrl,
  isNoiseMediaUrl,
  MOBILE_CHROME_UA,
  rankAndDedupeSniffedMedia,
} from '../../services/adblock';
import { nativeBrowserBridge } from '../../services/nativeBrowserBridge';
import { BrowserPrefs, isAppPlayerEnabledForUrl, shouldBlockStrictRedirect } from '../../utils/browserConfig';
import { getHostLabel, isNewTabUrl, LongPressTarget } from './browserTypes';

interface UseBrowserMediaActionsParams {
  isActive: boolean;
  activeTab: BrowserTab | undefined;
  tabs: BrowserTab[];
  sniffedByTab: Record<string, SniffedMediaItem[]>;
  activeTabRef: React.MutableRefObject<BrowserTab | undefined>;
  browserPrefsRef: React.MutableRefObject<BrowserPrefs>;
  webViewRefs: React.MutableRefObject<Record<string, WebView | null>>;
  playingByTabRef: React.MutableRefObject<Record<string, boolean>>;
  onStartDownloadRef: React.MutableRefObject<(url: string, title: string, headers?: Record<string, string>) => void>;
  onNotifyRef: React.MutableRefObject<(msg: string) => void>;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  setSniffedByTab: React.Dispatch<React.SetStateAction<Record<string, SniffedMediaItem[]>>>;
  setBottomBarHidden: (v: boolean) => void;
  incrementBlocked: (tabId: string, delta?: number) => void;
  showBlockedRedirectBanner: (url: string) => void;
  syncScreenAwake: () => void;
  openNewTab: (url?: string, isPrivate?: boolean) => void;
  onLinkLongPress?: (info: LongPressTarget) => void;
}

const MULTI_PART_TLDS = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'co.jp', 'co.kr', 'com.br', 'com.mx', 'co.in']);

function registrableDomain(urlStr: string): string {
  try {
    const host = new URL(urlStr).hostname.toLowerCase().replace(/\.$/, '');
    if (!host || /^[\d.]+$/.test(host) || host.includes(':')) return host;
    const parts = host.split('.');
    if (parts.length <= 2) return host;
    const lastTwo = parts.slice(-2).join('.');
    if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  } catch {
    return '';
  }
}

function isSameSiteUrl(targetUrl: string, refUrl: string): boolean {
  const a = registrableDomain(targetUrl);
  const b = registrableDomain(refUrl);
  return Boolean(a && b && a === b);
}

/** Handles native WebView download/media intercepts, WebView JS bridge messages, and App Player auto-launch. */
export function useBrowserMediaActions({
  isActive,
  activeTab,
  tabs,
  sniffedByTab,
  activeTabRef,
  browserPrefsRef,
  webViewRefs,
  playingByTabRef,
  onStartDownloadRef,
  onNotifyRef,
  onLaunchPlayer,
  setSniffedByTab,
  setBottomBarHidden,
  incrementBlocked,
  showBlockedRedirectBanner,
  syncScreenAwake,
  openNewTab,
  onLinkLongPress,
}: UseBrowserMediaActionsParams) {
  const lastInterceptedRef = useRef<{ url: string; at: number }>({ url: '', at: 0 });
  const lastAutoLaunchRef = useRef<{ url: string; at: number }>({ url: '', at: 0 });
  const sitePlayerBypassRef = useRef<Set<string>>(new Set());
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const sniffedByTabRef = useRef(sniffedByTab);
  sniffedByTabRef.current = sniffedByTab;
  const incrementBlockedRef = useRef(incrementBlocked);
  incrementBlockedRef.current = incrementBlocked;
  const onLaunchPlayerRef = useRef(onLaunchPlayer);
  onLaunchPlayerRef.current = onLaunchPlayer;

  const lastOpenTabAtRef = useRef(0);

  useEffect(() => {
    return nativeBrowserBridge.addWebViewDownloadListener((ev) => {
      if (!isActiveRef.current) return;
      const url = (ev.url || '').trim();
      if (!url) return;
      if (!/^https?:\/\//i.test(url)) {
        onNotifyRef.current('Direct blob download unsupported — use the video download button');
        return;
      }
      const now = Date.now();
      if (lastInterceptedRef.current.url === url && now - lastInterceptedRef.current.at < 1500) return;
      lastInterceptedRef.current = { url, at: now };

      const curTab = activeTabRef.current;
      const pageUrl = (ev.pageUrl || curTab?.url || '').trim();
      if ((curTab?.adblockEnabled ?? true) && isBlockedRequest(url, getHostLabel(pageUrl))) {
        if (curTab?.id) incrementBlockedRef.current(curTab.id);
        return;
      }

      const ua = (ev.userAgent || '').trim() || (curTab?.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA);
      const dlHeaders: Record<string, string> = { 'User-Agent': ua, Accept: '*/*' };
      if (pageUrl && /^https?:\/\//i.test(pageUrl)) {
        dlHeaders.Referer = pageUrl;
        try { dlHeaders.Origin = new URL(pageUrl).origin; } catch {}
      }

      const rawName = (ev.fileName || '').trim();
      const genericName = /^(?:download(?:file)?(?:\.\w+)?|index\.html?|videoplayback(?:\.\w+)?|file(?:\.\w+)?)$/i.test(rawName);
      const extMatch = rawName.match(/\.(mp4|mkv|webm|mov|m4v|ts|zip|pdf|apk)$/i);
      const pageTitle = (ev.pageTitle || curTab?.title || '').trim();
      let cleanTitle = rawName && !genericName ? rawName : pageTitle || rawName || 'Download';
      if (genericName && pageTitle && extMatch && !cleanTitle.toLowerCase().endsWith(extMatch[0].toLowerCase())) {
        cleanTitle = `${cleanTitle}${extMatch[0]}`;
      }
      onStartDownloadRef.current(url, cleanTitle, dlHeaders);
    });
  }, []);

  useEffect(() => {
    return nativeBrowserBridge.addWebViewMediaListener((ev) => {
      if (!isActiveRef.current) return;
      const url = (ev.url || '').trim();
      if (!url || isNoiseMediaUrl(url) || isEmbedPageUrl(url)) return;
      const curTab = activeTabRef.current;
      if (!curTab || isNewTabUrl(curTab.url)) return;
      const refUrl = (ev.referer || curTab.url || '').trim();
      if ((curTab.adblockEnabled ?? true) && isBlockedRequest(url, getHostLabel(refUrl))) return;

      let origin = (ev.origin || '').trim();
      if (!origin && refUrl) {
        try { origin = new URL(refUrl).origin; } catch { origin = ''; }
      }
      const headers: Record<string, string> = {
        'User-Agent': (ev.userAgent || '').trim() || (curTab.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA),
        Accept: '*/*',
      };
      if (refUrl && /^https?:\/\//i.test(refUrl)) headers.Referer = refUrl;
      if (origin) headers.Origin = origin;

      const item: SniffedMediaItem = {
        url, kind: ev.kind, title: (curTab.title || getHostLabel(curTab.url) || 'Web Video').trim(),
        pageUrl: refUrl || curTab.url, detectedAt: Date.now(), headers, isPrimaryPlayer: true,
      };
      setSniffedByTab((prev) => {
        const existing = prev[curTab.id] || [];
        if (existing.some((x) => x.url === item.url)) return prev;
        return { ...prev, [curTab.id]: [...existing, item] };
      });
    });
  }, []);

  const rankedSniffed = useMemo(() => {
    if (!activeTab || isNewTabUrl(activeTab.url)) return [];
    return rankAndDedupeSniffedMedia(sniffedByTab[activeTab.id] || []);
  }, [activeTab, sniffedByTab]);

  const tryAutoLaunchAppPlayer = useCallback(async (tabId: string, desktopMode: boolean | undefined, tabUrl: string, msg: Record<string, unknown>) => {
    if (!isActiveRef.current || tabId !== activeTabRef.current?.id) return;
    // Always bind page context to the WebView's verified tabUrl — never trust JS-supplied pageUrl/pageOrigin.
    const pageUrl = String(tabUrl || '').trim();
    const pageBase = pageUrl.split('#')[0];
    const fallbackToSiteFs = () => {
      try {
        webViewRefs.current[tabId]?.injectJavaScript('window.__ccSitePlayerBypass=true;try{if(window.__ccTriggerNativeFs)window.__ccTriggerNativeFs();}catch(e){};true;');
      } catch {}
    };
    if (!isAppPlayerEnabledForUrl(browserPrefsRef.current, pageUrl) || !pageBase || sitePlayerBypassRef.current.has(pageBase)) {
      return fallbackToSiteFs();
    }

    const topSniffed = rankAndDedupeSniffedMedia(sniffedByTabRef.current[tabId] || [])[0];
    const directSrc = typeof msg.src === 'string' && /^https?:\/\//i.test(msg.src) && !isNoiseMediaUrl(msg.src) ? msg.src : '';
    const streamUrl = topSniffed?.url || directSrc;
    if (!streamUrl) return fallbackToSiteFs();

    const now = Date.now();
    if (lastAutoLaunchRef.current.url === streamUrl && now - lastAutoLaunchRef.current.at < 3500) return;
    lastAutoLaunchRef.current = { url: streamUrl, at: now };

    try {
      webViewRefs.current[tabId]?.injectJavaScript('try{if(document.exitFullscreen)document.exitFullscreen();document.querySelectorAll("video").forEach(function(v){v.pause();});}catch(e){};true;');
    } catch {}
    // Only attach cookies for the stream host itself, and only when same-site with the active tab.
    const cookieStr = isSameSiteUrl(streamUrl, pageUrl)
      ? await nativeBrowserBridge.getCookiesForUrl(streamUrl).catch(() => '')
      : '';
    if (!isActiveRef.current || tabId !== activeTabRef.current?.id) return;
    const ua = desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;
    let origin = '';
    try { origin = new URL(pageUrl).origin; } catch { origin = ''; }
    const headers: Record<string, string> = { ...(topSniffed?.headers || {}), Referer: pageUrl, 'User-Agent': ua, Accept: '*/*' };
    if (origin) headers.Origin = origin;
    if (cookieStr) headers.Cookie = cookieStr;

    const width = Number(msg.width || topSniffed?.width || 0) || undefined;
    const height = Number(msg.height || topSniffed?.height || 0) || undefined;
    const resumeSec = Number(msg.currentTime || 0) > 2 ? Math.floor(Number(msg.currentTime)) : undefined;

    onLaunchPlayerRef.current({
      uri: streamUrl,
      title: String(msg.title || topSniffed?.title || getHostLabel(tabUrl) || 'Web Video'),
      subtitle: topSniffed?.qualityLabel || (topSniffed?.kind ? topSniffed.kind.toUpperCase() : 'WEB'),
      downloadUrl: streamUrl,
      headers,
      width,
      height,
      resumeSeconds: resumeSec,
      onFallbackToWebPlayer: () => {
        sitePlayerBypassRef.current.add(pageBase);
        try {
          webViewRefs.current[tabId]?.injectJavaScript('window.__ccSitePlayerBypass=true;try{var v=document.querySelector("video");if(v)v.play();}catch(e){};true;');
        } catch {}
        onNotifyRef.current('Switched to website player');
      },
    });
  }, []);

  const handleWebViewMessage = useCallback(
    (tabId: string, desktopMode: boolean | undefined, tabUrl: string, ev: WebViewMessageEvent) => {
      try {
        const msg = JSON.parse(ev.nativeEvent.data);
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'BLOCKED') return incrementBlocked(tabId);
        if (msg.type === 'BLOCKED_REDIRECT' && typeof msg.url === 'string') {
          incrementBlocked(tabId);
          if (isActiveRef.current && tabId === activeTabRef.current?.id) showBlockedRedirectBanner(msg.url);
          return;
        }
        if (msg.type === 'SCROLL_DIR') {
          if (isActiveRef.current && tabId === activeTabRef.current?.id) setBottomBarHidden(Boolean(msg.hidden));
          return;
        }
        if (msg.type === 'VIDEO_STATE') {
          if (!isActiveRef.current || tabId !== activeTabRef.current?.id) {
            playingByTabRef.current[tabId] = false;
            if (msg.playing) {
              try { webViewRefs.current[tabId]?.injectJavaScript('try{document.querySelectorAll("video,audio").forEach(function(e){e.pause();});}catch(e){};true;'); } catch {}
            }
            return;
          }
          playingByTabRef.current[tabId] = Boolean(msg.playing);
          return syncScreenAwake();
        }
        if (msg.type === 'USER_VIDEO_PLAY') {
          tryAutoLaunchAppPlayer(tabId, desktopMode, tabUrl, msg as Record<string, unknown>);
          return;
        }
        if ((msg.type === 'ELEMENT_LONG_PRESS' || msg.type === 'LINK_LONG_PRESS') && typeof msg.url === 'string' && msg.url.trim().length > 0) {
          if (!isActiveRef.current || tabId !== activeTabRef.current?.id) return;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          onLinkLongPress?.({
            url: msg.url.trim(),
            text: typeof msg.text === 'string' ? msg.text : undefined,
            selector: typeof msg.selector === 'string' ? msg.selector : undefined,
            adDomain: typeof msg.adDomain === 'string' ? msg.adDomain : undefined,
            tag: typeof msg.tag === 'string' ? msg.tag : undefined,
            label: typeof msg.label === 'string' ? msg.label : undefined,
            pageHost: typeof msg.pageHost === 'string' ? msg.pageHost : getHostLabel(tabUrl),
          });
          return;
        }
        if (msg.type === 'PULL_REFRESH') {
          if (!isActiveRef.current || tabId !== activeTabRef.current?.id) return;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          webViewRefs.current[tabId]?.reload();
          return;
        }
        if (msg.type === 'OPEN_TAB' && typeof msg.url === 'string') {
          if (!isActiveRef.current || tabId !== activeTabRef.current?.id) return;
          const targetUrl = msg.url.trim();
          if (!/^https?:\/\//i.test(targetUrl)) return;
          const curTab = tabsRef.current.find((t) => t.id === tabId);
          if ((curTab?.adblockEnabled ?? true) && isBlockedRequest(targetUrl, getHostLabel(tabUrl))) {
            incrementBlocked(tabId);
            return;
          }
          if (
            shouldBlockStrictRedirect(targetUrl, tabUrl, {
              strictMode: browserPrefsRef.current.strictPopupLock,
              isIntentionalNav: false,
            })
          ) {
            incrementBlocked(tabId);
            showBlockedRedirectBanner(targetUrl);
            return;
          }
          const now = Date.now();
          if (now - lastOpenTabAtRef.current < 1200) return;
          lastOpenTabAtRef.current = now;
          return openNewTab(targetUrl, Boolean(curTab?.isPrivate));
        }
        if (msg.type === 'MEDIA_FOUND' && typeof msg.url === 'string') {
          const mediaUrl = msg.url.trim();
          if (!/^https?:\/\//i.test(mediaUrl)) return;
          if (isNoiseMediaUrl(mediaUrl) || isEmbedPageUrl(mediaUrl)) return;
          const curTab = tabsRef.current.find((t) => t.id === tabId);
          if ((curTab?.adblockEnabled ?? true) && isBlockedRequest(mediaUrl, getHostLabel(tabUrl))) return;
          const kind = msg.kind || classifySniffedMediaKind(mediaUrl);
          if (!kind) return;
          const ua = desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;
          const resolvedPageUrl = String(tabUrl || '').trim();
          let resolvedOrigin = '';
          try { resolvedOrigin = new URL(resolvedPageUrl).origin; } catch { resolvedOrigin = ''; }
          const headers: Record<string, string> = { 'User-Agent': ua, Accept: '*/*' };
          if (resolvedPageUrl && /^https?:\/\//i.test(resolvedPageUrl)) headers.Referer = resolvedPageUrl;
          if (resolvedOrigin) headers.Origin = resolvedOrigin;
          const item: SniffedMediaItem = {
            url: mediaUrl, kind, title: String(msg.title || getHostLabel(tabUrl) || 'Web Video'),
            pageUrl: resolvedPageUrl, detectedAt: Date.now(), headers,
            width: typeof msg.width === 'number' ? msg.width : undefined,
            height: typeof msg.height === 'number' ? msg.height : undefined,
            qualityLabel: typeof msg.qualityLabel === 'string' ? msg.qualityLabel : undefined,
            bitrateKbps: typeof msg.bitrateKbps === 'number' ? msg.bitrateKbps : undefined,
            sizeBytes: typeof msg.sizeBytes === 'number' ? msg.sizeBytes : undefined,
            isMaster: typeof msg.isMaster === 'boolean' ? msg.isMaster : undefined,
            isPrimaryPlayer: Boolean(msg.isPrimaryPlayer),
          };
          setSniffedByTab((prev) => {
            const existing = prev[tabId] || [];
            if (existing.some((x) => x.url === item.url)) return prev;
            return { ...prev, [tabId]: [...existing, item] };
          });
        }
      } catch {}
    },
    [incrementBlocked, onLinkLongPress, openNewTab, showBlockedRedirectBanner, syncScreenAwake, tryAutoLaunchAppPlayer]
  );

  return { rankedSniffed, handleWebViewMessage };
}
