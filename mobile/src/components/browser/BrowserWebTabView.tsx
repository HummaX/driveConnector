import React, { useRef } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import WebView, { WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import { BrowserTab, SniffedMediaItem } from '../../types';
import { DESKTOP_CHROME_UA, isBlockedRequest, MOBILE_CHROME_UA } from '../../services/adblock';
import { BrowserPrefs, shouldBlockStrictRedirect } from '../../utils/browserConfig';
import { getHostLabel, isNewTabUrl } from './browserTypes';
import { browserStyles as styles } from './browserScreenStyles';

interface BrowserWebTabViewProps {
  tab: BrowserTab;
  isCurrent: boolean;
  injectedScriptOn: string;
  injectedScriptOff: string;
  webViewRefs: React.MutableRefObject<Record<string, WebView | null>>;
  pageBaseByTabRef: React.MutableRefObject<Record<string, string>>;
  allowOnceUrlRef: React.MutableRefObject<string | null>;
  lastIntentionalNavRef: React.MutableRefObject<number>;
  browserPrefsRef: React.MutableRefObject<BrowserPrefs>;
  updateTab: (id: string, patch: Partial<BrowserTab>) => void;
  setSniffedByTab: React.Dispatch<React.SetStateAction<Record<string, SniffedMediaItem[]>>>;
  syncNativeBlockedDelta: (tabId: string) => void;
  pushHistory: (url: string, title: string, isPrivate?: boolean) => void;
  incrementBlocked: (tabId: string, delta?: number) => void;
  showBlockedRedirectBanner: (url: string) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
  onWebViewMessage: (tabId: string, desktopMode: boolean | undefined, tabUrl: string, ev: WebViewMessageEvent) => void;
}

export const BrowserWebTabView: React.FC<BrowserWebTabViewProps> = React.memo(({
  tab,
  isCurrent,
  injectedScriptOn,
  injectedScriptOff,
  webViewRefs,
  pageBaseByTabRef,
  allowOnceUrlRef,
  lastIntentionalNavRef,
  browserPrefsRef,
  updateTab,
  setSniffedByTab,
  syncNativeBlockedDelta,
  pushHistory,
  incrementBlocked,
  showBlockedRedirectBanner,
  onStartDownload,
  onNotify,
  onWebViewMessage,
}) => {
  // Capture latest URL on mount so waking a hibernated tab restores its last page without reloading live tabs
  const mountUriRef = useRef(tab.url && !isNewTabUrl(tab.url) ? tab.url : tab.initialUrl);
  return (
  <View style={[styles.webWrap, !isCurrent && styles.hiddenWebView]} pointerEvents={isCurrent ? 'auto' : 'none'}>
    <WebView
      ref={(el) => {
        webViewRefs.current[tab.id] = el;
      }}
      source={{ uri: mountUriRef.current }}
      userAgent={tab.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA}
      incognito={Boolean(tab.isPrivate)}
      javaScriptEnabled
      domStorageEnabled
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      pullToRefreshEnabled
      mediaPlaybackRequiresUserAction={false}
      mixedContentMode="compatibility"
      setSupportMultipleWindows={false}
      injectedJavaScriptBeforeContentLoaded={tab.adblockEnabled ? injectedScriptOn : injectedScriptOff}
      injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
      injectedJavaScriptForMainFrameOnly={false}
      onLoadStart={() => updateTab(tab.id, { loading: true, error: null, progress: 0.15 })}
      onLoadProgress={(ev) => updateTab(tab.id, { progress: ev.nativeEvent.progress || 0.3 })}
      onLoadEnd={() => {
        updateTab(tab.id, { loading: false, progress: 1 });
        syncNativeBlockedDelta(tab.id);
      }}
      onError={(ev) => updateTab(tab.id, { loading: false, error: ev.nativeEvent.description || 'Failed to load page' })}
      renderError={(_domain, code, desc) => (
        <View style={styles.errorPage}>
          <Text style={styles.errorPageTitle}>Page couldn’t be loaded</Text>
          <Text style={styles.errorPageDetail}>{desc || `Network error (${code})`}</Text>
          <TouchableOpacity onPress={() => webViewRefs.current[tab.id]?.reload()} style={styles.errorPageBtn}>
            <Text style={styles.errorPageBtnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      )}
      onNavigationStateChange={(nav: WebViewNavigation) => {
        const nextBase = (nav.url || '').split('#')[0];
        const prevBase = pageBaseByTabRef.current[tab.id];
        if (nextBase && prevBase && nextBase !== prevBase) {
          setSniffedByTab((prev) => (prev[tab.id]?.length ? { ...prev, [tab.id]: [] } : prev));
        }
        if (nextBase) pageBaseByTabRef.current[tab.id] = nextBase;

        const cleanTitle = nav.title || getHostLabel(nav.url);
        updateTab(tab.id, {
          url: nav.url,
          title: cleanTitle,
          canGoBack: nav.canGoBack,
          canGoForward: nav.canGoForward,
          loading: nav.loading,
        });
        if (!nav.loading && nav.url && !isNewTabUrl(nav.url)) {
          pushHistory(nav.url, cleanTitle, tab.isPrivate);
        }
      }}
      onShouldStartLoadWithRequest={(req) => {
        const u = req.url || '';
        if (allowOnceUrlRef.current) {
          const allowed = allowOnceUrlRef.current;
          const sameExact = allowed === u;
          const sameHost = Boolean(getHostLabel(allowed) && getHostLabel(allowed) === getHostLabel(u));
          if (sameExact || sameHost) {
            allowOnceUrlRef.current = null;
            return true;
          }
        }
        if (!u || u.startsWith('http://') || u.startsWith('https://')) {
          if (tab.adblockEnabled && isBlockedRequest(u, getHostLabel(tab.url))) {
            incrementBlocked(tab.id);
            return false;
          }
          const isIntentional = Date.now() - lastIntentionalNavRef.current < 4000;
          const isTopFrame = req.isTopFrame !== false;
          if (
            isTopFrame &&
            shouldBlockStrictRedirect(u, tab.url, {
              strictMode: browserPrefsRef.current.strictPopupLock,
              isIntentionalNav: isIntentional,
            })
          ) {
            incrementBlocked(tab.id);
            showBlockedRedirectBanner(u);
            return false;
          }
          return true;
        }
        if (u.startsWith('about:') || u.startsWith('blob:') || u.startsWith('data:')) {
          return true;
        }
        return false;
      }}
      onFileDownload={({ nativeEvent }) => {
        const dlUrl = nativeEvent?.downloadUrl;
        if (!dlUrl) return;
        const ua = tab.desktopMode ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;
        let origin = '';
        try {
          origin = new URL(tab.url).origin;
        } catch {
          origin = '';
        }
        const dlHeaders: Record<string, string> = { Referer: tab.url, 'User-Agent': ua, Accept: '*/*' };
        if (origin) dlHeaders.Origin = origin;
        onStartDownload(dlUrl, tab.title || 'Download', dlHeaders);
        onNotify('Download queued');
      }}
      onMessage={(ev) => onWebViewMessage(tab.id, tab.desktopMode, tab.url, ev)}
    />

    {tab.error && (
      <View style={styles.errorBanner}>
        <Text style={styles.errorText} numberOfLines={2}>{tab.error}</Text>
        <TouchableOpacity onPress={() => webViewRefs.current[tab.id]?.reload()} style={styles.retryBtn}>
          <Text style={styles.retryBtnText}>Reload</Text>
        </TouchableOpacity>
      </View>
    )}
  </View>
  );
});
