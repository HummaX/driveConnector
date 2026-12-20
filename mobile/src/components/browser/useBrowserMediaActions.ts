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
import { BrowserPrefs, isAppPlayerEnabledForUrl } from '../../utils/browserConfig';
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

  useEffect(() => {
    return nativeBrowserBridge.addWebViewDownloadListener((ev) => {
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
    const pageUrl = String(msg.pageUrl || tabUrl || '');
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
    const cookieStr = await nativeBrowserBridge.getCookiesForUrl(pageUrl).catch(() => '');
    if (!isActiveRef.current || tabId !== activeTabRef.current?.id) return;
    const ua = desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;
    let origin = typeof msg.pageOrigin === 'string' ? msg.pageOrigin : '';
    if (!origin) {
      try { origin = new URL(pageUrl).origin; } catch { origin = ''; }
    }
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
        if (msg.type === 'ELEMENT_LONG_PRESS' || (msg.type === 'LINK_LONG_PRESS' && typeof msg.url === 'string')) {
          if (!isActiveRef.current || tabId !== activeTabRef.current?.id) return;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          onLinkLongPress?.({
            url: typeof msg.url === 'string' ? msg.url : undefined,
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
          return openNewTab(msg.url, Boolean(tabsRef.current.find((t) => t.id === tabId)?.isPrivate));
        }
        if (msg.type === 'MEDIA_FOUND' && typeof msg.url === 'string') {
          const kind = msg.kind || classifySniffedMediaKind(msg.url);
          if (!kind) return;
          const ua = desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;
          const resolvedPageUrl = String(msg.pageUrl || tabUrl);
          let resolvedOrigin = typeof msg.pageOrigin === 'string' ? msg.pageOrigin : '';
          if (!resolvedOrigin) {
            try { resolvedOrigin = new URL(resolvedPageUrl).origin; } catch { resolvedOrigin = ''; }
          }
          const headers: Record<string, string> = { Referer: resolvedPageUrl, 'User-Agent': ua, Accept: '*/*' };
          if (resolvedOrigin) headers.Origin = resolvedOrigin;
          const item: SniffedMediaItem = {
            url: msg.url, kind, title: String(msg.title || getHostLabel(tabUrl) || 'Web Video'),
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
