import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import WebView, { WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import {
  ArrowLeft,
  ArrowRight,
  Cloud,
  Download,
  Film,
  Layers,
  Play,
  Plus,
  RotateCw,
  Shield,
  ShieldOff,
  X,
} from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import {
  buildAdblockAndSnifferScript,
  isBlockedRequest,
  MOBILE_CHROME_UA,
  rankAndDedupeSniffedMedia,
} from '../services/adblock';
import { api } from '../services/api';
import { formatBytes } from '../utils/format';

interface BrowserScreenProps {
  isActive?: boolean;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

const HOME_URL = 'https://www.google.com';

const QUICK_LINKS = [
  { label: 'Google', url: 'https://www.google.com' },
  { label: 'YouTube', url: 'https://m.youtube.com' },
  { label: 'Vimeo', url: 'https://vimeo.com' },
  { label: 'Dailymotion', url: 'https://www.dailymotion.com' },
];

function normalizeInputToUrl(raw: string): string {
  const clean = raw.trim();
  if (!clean) return HOME_URL;
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.includes('.') && !clean.includes(' ')) return `https://${clean}`;
  return `https://www.google.com/search?q=${encodeURIComponent(clean)}`;
}

function pageIdentity(rawUrl: string): string {
  const m = String(rawUrl || '').match(/^https?:\/\/([^/?#]+)(\/[^?#]*)?/i);
  if (!m) return rawUrl;
  return `${m[1].toLowerCase()}${m[2] || '/'}`;
}

function summarizeMediaSource(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '');
    const file = u.pathname.split('/').filter(Boolean).pop() || '';
    return file ? `${host} · ${file}` : host;
  } catch {
    return rawUrl.split('?')[0].slice(0, 64);
  }
}

export const BrowserScreen: React.FC<BrowserScreenProps> = ({
  isActive = true,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const webViewRefs = useRef<Record<string, WebView | null>>({});
  const lastPageByTabRef = useRef<Record<string, string>>({});

  const [tabs, setTabs] = useState<BrowserTab[]>([
    {
      id: 'tab_1',
      initialUrl: HOME_URL,
      url: HOME_URL,
      title: 'Google',
      blockedCount: 0,
      adblockEnabled: true,
      canGoBack: false,
      canGoForward: false,
      loading: false,
      error: null,
      reloadNonce: 0,
    },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab_1');
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) || tabs[0], [tabs, activeTabId]);

  const [urlInput, setUrlInput] = useState(HOME_URL);
  const [urlFocused, setUrlFocused] = useState(false);

  const [sniffedByTab, setSniffedByTab] = useState<Record<string, SniffedMediaItem[]>>({});
  const [snifferModalOpen, setSnifferModalOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false);

  useEffect(() => {
    if (urlFocused) return;
    setUrlInput(activeTab.url === 'about:blank' ? HOME_URL : activeTab.url);
  }, [activeTab.id, activeTab.url, urlFocused]);

  // Android hardware / gesture Back button navigates back inside WebView before leaving app
  useEffect(() => {
    if (!isActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (snifferModalOpen) {
        setSnifferModalOpen(false);
        return true;
      }
      if (tabsModalOpen) {
        setTabsModalOpen(false);
        return true;
      }
      if (activeTab.canGoBack) {
        webViewRefs.current[activeTab.id]?.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [isActive, activeTab.id, activeTab.canGoBack, snifferModalOpen, tabsModalOpen]);

  const currentSniffed = sniffedByTab[activeTab.id] || [];
  const rankedSniffed = useMemo(() => rankAndDedupeSniffedMedia(currentSniffed), [currentSniffed]);

  const updateTab = useCallback((id: string, patch: Partial<BrowserTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const incrementBlocked = useCallback((id: string) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, blockedCount: t.blockedCount + 1 } : t)));
  }, []);

  const navigateTo = (raw: string) => {
    const nextUrl = normalizeInputToUrl(raw);
    lastPageByTabRef.current[activeTab.id] = pageIdentity(nextUrl);
    setSniffedByTab((prev) => ({ ...prev, [activeTab.id]: [] }));
    updateTab(activeTab.id, {
      initialUrl: nextUrl,
      url: nextUrl,
      error: null,
      loading: true,
      reloadNonce: (activeTab.reloadNonce || 0) + 1,
    });
  };

  const openNewTab = useCallback((initialUrl = HOME_URL) => {
    const safeUrl = /^https?:\/\//i.test(initialUrl) ? initialUrl : HOME_URL;
    const id = `tab_${Date.now()}_${Math.random().toString(16).slice(2, 5)}`;
    lastPageByTabRef.current[id] = pageIdentity(safeUrl);
    setTabs((prev) => [
      ...prev,
      {
        id,
        initialUrl: safeUrl,
        url: safeUrl,
        title: safeUrl === HOME_URL ? 'Google' : safeUrl,
        blockedCount: 0,
        adblockEnabled: true,
        canGoBack: false,
        canGoForward: false,
        loading: false,
        error: null,
        reloadNonce: 0,
      },
    ]);
    setActiveTabId(id);
    setTabsModalOpen(false);
  }, []);

  const closeTab = (id: string) => {
    if (tabs.length <= 1) {
      lastPageByTabRef.current[id] = pageIdentity(HOME_URL);
      setSniffedByTab((prev) => ({ ...prev, [id]: [] }));
      updateTab(id, {
        initialUrl: HOME_URL,
        url: HOME_URL,
        title: 'Google',
        blockedCount: 0,
        canGoBack: false,
        canGoForward: false,
        error: null,
        reloadNonce: (tabs[0].reloadNonce || 0) + 1,
      });
      return;
    }
    delete webViewRefs.current[id];
    delete lastPageByTabRef.current[id];
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeTabId === id) setActiveTabId(next[0].id);
  };

  const retryTab = (tab: BrowserTab) => {
    const target = /^https?:\/\//i.test(tab.url) ? tab.url : tab.initialUrl;
    updateTab(tab.id, {
      initialUrl: target,
      error: null,
      loading: true,
      reloadNonce: (tab.reloadNonce || 0) + 1,
    });
  };

  const toggleAdblockForTab = (tab: BrowserTab) => {
    const nextAdblock = !tab.adblockEnabled;
    const target = /^https?:\/\//i.test(tab.url) ? tab.url : tab.initialUrl;
    updateTab(tab.id, {
      adblockEnabled: nextAdblock,
      initialUrl: target,
      error: null,
      reloadNonce: (tab.reloadNonce || 0) + 1,
    });
    onNotify(nextAdblock ? 'Ad blocker enabled for this tab' : 'Ad blocker paused for this tab');
  };

  const handleShouldStartLoad = (tab: BrowserTab, req: { url: string }): boolean => {
    const raw = String(req.url || '');
    const pageHost = (() => {
      try {
        return tab.url.split('/')[2] || '';
      } catch {
        return '';
      }
    })();
    if (tab.adblockEnabled) {
      if (isBlockedRequest(raw, pageHost)) {
        incrementBlocked(tab.id);
        return false;
      }
    } else if (raw && raw !== 'about:blank' && !/^https?:\/\//i.test(raw)) {
      // Even with ad-block off, never allow non-HTTP(S) schemes like intent:// or javascript:
      incrementBlocked(tab.id);
      return false;
    }
    return true;
  };

  const handleMessage = (tab: BrowserTab, ev: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(ev.nativeEvent.data || '{}');
      const pageHost = (() => {
        try {
          return tab.url.split('/')[2] || '';
        } catch {
          return '';
        }
      })();

      if (msg.type === 'BLOCKED') {
        incrementBlocked(tab.id);
      } else if (msg.type === 'OPEN_TAB' && typeof msg.url === 'string') {
        const cleanUrl = msg.url.trim();
        if (!/^https?:\/\//i.test(cleanUrl)) return;
        if (tab.adblockEnabled && isBlockedRequest(cleanUrl, pageHost)) {
          incrementBlocked(tab.id);
          return;
        }
        openNewTab(cleanUrl);
      } else if (msg.type === 'MEDIA_FOUND' && typeof msg.url === 'string') {
        const mediaUrl = msg.url.trim();
        if (!/^https?:\/\//i.test(mediaUrl) || isBlockedRequest(mediaUrl, pageHost)) {
          return;
        }
        const pageRef =
          typeof msg.pageUrl === 'string' && /^https?:\/\//i.test(msg.pageUrl) ? msg.pageUrl : tab.url;
        const item: SniffedMediaItem = {
          url: mediaUrl,
          kind: msg.kind || 'video',
          title: String(msg.title || tab.title || 'Video'),
          pageUrl: pageRef,
          detectedAt: Date.now(),
          qualityLabel: typeof msg.qualityLabel === 'string' && msg.qualityLabel ? msg.qualityLabel : undefined,
          height: typeof msg.height === 'number' && msg.height > 0 ? msg.height : undefined,
          bitrateKbps: typeof msg.bitrateKbps === 'number' && msg.bitrateKbps > 0 ? msg.bitrateKbps : undefined,
          sizeBytes: typeof msg.sizeBytes === 'number' && msg.sizeBytes > 0 ? msg.sizeBytes : undefined,
          isMaster: typeof msg.isMaster === 'boolean' ? msg.isMaster : undefined,
          headers: {
            Referer: pageRef,
            'User-Agent': MOBILE_CHROME_UA,
          },
        };
        setSniffedByTab((prev) => {
          const list = prev[tab.id] || [];
          if (list.some((x) => x.url === item.url)) return prev;
          return { ...prev, [tab.id]: [item, ...list].slice(0, 20) };
        });
      }
    } catch {
      // ignore non-json postMessage
    }
  };

  const handleNavigationStateChange = (tabId: string, nav: WebViewNavigation) => {
    const nextUrl = nav.url || '';
    if (nextUrl && /^https?:\/\//i.test(nextUrl)) {
      const prevIdentity = lastPageByTabRef.current[tabId];
      const nextIdentity = pageIdentity(nextUrl);
      if (prevIdentity && nextIdentity !== prevIdentity) {
        setSniffedByTab((prev) => ({ ...prev, [tabId]: [] }));
      }
      lastPageByTabRef.current[tabId] = nextIdentity;
    }
    updateTab(tabId, {
      ...(nextUrl ? { url: nextUrl } : {}),
      ...(nav.title || nextUrl ? { title: nav.title || nextUrl } : {}),
      canGoBack: Boolean(nav.canGoBack),
      canGoForward: Boolean(nav.canGoForward),
      loading: Boolean(nav.loading),
    });
  };

  const adblockOnScript = useMemo(() => buildAdblockAndSnifferScript(true), []);
  const adblockOffScript = useMemo(() => buildAdblockAndSnifferScript(false), []);

  return (
    <View style={styles.root}>
      {/* Upgraded Pill Address Bar + Ad-Block Shield + Tabs */}
      <View style={styles.headerShell}>
        <View style={styles.addressBar}>
          <TouchableOpacity
            disabled={!activeTab.canGoBack}
            onPress={() => webViewRefs.current[activeTab.id]?.goBack()}
            style={[styles.navIconBtn, !activeTab.canGoBack && styles.disabledBtn]}
          >
            <ArrowLeft size={16} color="#e4e4e7" />
          </TouchableOpacity>
          <TouchableOpacity
            disabled={!activeTab.canGoForward}
            onPress={() => webViewRefs.current[activeTab.id]?.goForward()}
            style={[styles.navIconBtn, !activeTab.canGoForward && styles.disabledBtn]}
          >
            <ArrowRight size={16} color="#e4e4e7" />
          </TouchableOpacity>

          <View style={[styles.urlPill, urlFocused && styles.urlPillFocused]}>
            <TextInput
              value={urlInput}
              onChangeText={setUrlInput}
              onFocus={() => setUrlFocused(true)}
              onBlur={() => setUrlFocused(false)}
              onSubmitEditing={() => navigateTo(urlInput)}
              placeholder="Search or enter website URL..."
              placeholderTextColor="#71717a"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              selectTextOnFocus
              style={styles.urlInput}
            />
            {urlFocused && urlInput.length > 0 && (
              <TouchableOpacity onPress={() => setUrlInput('')} style={styles.urlClearBtn} accessibilityLabel="Clear URL">
                <X size={13} color="#a1a1aa" />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            onPress={() => {
              if (activeTab.loading) {
                webViewRefs.current[activeTab.id]?.stopLoading();
                updateTab(activeTab.id, { loading: false });
              } else {
                retryTab(activeTab);
              }
            }}
            accessibilityLabel={activeTab.loading ? 'Stop loading' : 'Reload page'}
            style={styles.navIconBtn}
          >
            {activeTab.loading ? <X size={15} color="#fafafa" /> : <RotateCw size={15} color="#e4e4e7" />}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => toggleAdblockForTab(activeTab)}
            accessibilityLabel="Toggle Ad Blocker"
            style={[styles.shieldBtn, activeTab.adblockEnabled ? styles.shieldOn : styles.shieldOff]}
          >
            {activeTab.adblockEnabled ? (
              <Shield size={14} color="#34d399" />
            ) : (
              <ShieldOff size={14} color="#f87171" />
            )}
            {activeTab.adblockEnabled && activeTab.blockedCount > 0 ? (
              <Text style={styles.shieldCount}>{activeTab.blockedCount}</Text>
            ) : null}
          </TouchableOpacity>

          <TouchableOpacity onPress={() => setTabsModalOpen(true)} style={styles.tabCountBtn} accessibilityLabel="Tabs">
            <Layers size={14} color="#fafafa" />
            <Text style={styles.tabCountText}>{tabs.length}</Text>
          </TouchableOpacity>
        </View>

        {(urlFocused || activeTab.url.startsWith(HOME_URL)) && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickRow}>
            {QUICK_LINKS.map((q) => (
              <TouchableOpacity
                key={q.url}
                onPress={() => navigateTo(q.url)}
                style={styles.quickChip}
              >
                <Text style={styles.quickChipText}>{q.label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {activeTab.loading && <View style={styles.loadingStrip} />}
      </View>

      {/* Per-Tab WebViews preserved cleanly while switching tabs */}
      <View style={styles.webviewContainer}>
        {tabs.map((tab) => {
          const visible = tab.id === activeTab.id;
          return (
            <View key={`${tab.id}-${tab.reloadNonce || 0}`} style={visible ? styles.webviewWrap : styles.hiddenWebviewWrap}>
              <WebView
                ref={(el) => {
                  webViewRefs.current[tab.id] = el;
                }}
                source={{ uri: tab.initialUrl }}
                style={styles.webview}
                userAgent={MOBILE_CHROME_UA}
                originWhitelist={['http://*', 'https://*', 'about:blank']}
                injectedJavaScriptBeforeContentLoaded={tab.adblockEnabled ? adblockOnScript : adblockOffScript}
                injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
                onMessage={(ev) => handleMessage(tab, ev)}
                onShouldStartLoadWithRequest={(req) => handleShouldStartLoad(tab, req)}
                setSupportMultipleWindows={false}
                thirdPartyCookiesEnabled
                sharedCookiesEnabled
                allowsBackForwardNavigationGestures
                allowsFullscreenVideo
                mediaPlaybackRequiresUserAction={false}
                javaScriptEnabled
                domStorageEnabled
                onFileDownload={({ nativeEvent }) => {
                  const dlUrl = nativeEvent?.downloadUrl;
                  if (dlUrl && /^https?:\/\//i.test(dlUrl)) {
                    const name = dlUrl.split('/').pop()?.split('?')[0] || 'Download';
                    onStartDownload(dlUrl, name, {
                      Referer: tab.url,
                      'User-Agent': MOBILE_CHROME_UA,
                    });
                  }
                }}
                onLoadStart={() => updateTab(tab.id, { loading: true, error: null })}
                onLoadEnd={() => updateTab(tab.id, { loading: false })}
                onError={(syntheticEvent) => {
                  const desc = syntheticEvent.nativeEvent?.description || 'Page failed to load';
                  updateTab(tab.id, { loading: false, error: desc });
                }}
                onRenderProcessGone={() => {
                  updateTab(tab.id, { loading: false, error: 'Browser page stopped responding' });
                }}
                onNavigationStateChange={(nav) => handleNavigationStateChange(tab.id, nav)}
              />

              {tab.error && visible && (
                <View style={styles.errorOverlay}>
                  <Text style={styles.errorTitle}>Unable to load page</Text>
                  <Text numberOfLines={3} style={styles.errorDesc}>
                    {tab.error}
                  </Text>
                  <TouchableOpacity onPress={() => retryTab(tab)} style={styles.retryBtn}>
                    <RotateCw size={14} color="#09090b" />
                    <Text style={styles.primaryPillText}>Try Again</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })}
      </View>

      {/* Floating Detected Video Pill */}
      {rankedSniffed.length > 0 && (
        <TouchableOpacity onPress={() => setSnifferModalOpen(true)} style={styles.snifferFab}>
          <Film size={16} color="#ffffff" />
          <Text style={styles.snifferFabText}>
            {rankedSniffed[0].qualityLabel ? `${rankedSniffed[0].qualityLabel} Ready` : 'Video Ready'} ·{' '}
            {rankedSniffed.length} {rankedSniffed.length === 1 ? 'Option' : 'Options'}
          </Text>
        </TouchableOpacity>
      )}

      {/* Detected Videos Sheet */}
      <Modal visible={snifferModalOpen} animationType="slide" transparent onRequestClose={() => setSnifferModalOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Detected Media ({rankedSniffed.length})</Text>
              <TouchableOpacity onPress={() => setSnifferModalOpen(false)}>
                <X size={20} color="#a1a1aa" />
              </TouchableOpacity>
            </View>
            {rankedSniffed.some((it) => it.kind === 'hls' || it.kind === 'dash') && (
              <Text style={styles.sheetHint}>
                MP4 downloads directly to phone · HLS plays live or saves as MP4 in your Library
              </Text>
            )}
            <FlatList
              data={rankedSniffed}
              keyExtractor={(item) => item.url}
              contentContainerStyle={{ gap: 10 }}
              renderItem={({ item }) => {
                const isDirect = item.kind === 'mp4' || item.kind === 'video';
                const qText = item.qualityLabel || (isDirect ? 'Original' : 'Auto');
                const metaParts: string[] = [];
                if (item.sizeBytes && item.sizeBytes > 0) metaParts.push(formatBytes(item.sizeBytes));
                else if (item.bitrateKbps && item.bitrateKbps > 0) {
                  metaParts.push(
                    item.bitrateKbps >= 1000
                      ? `~${(item.bitrateKbps / 1000).toFixed(1)} Mbps`
                      : `~${item.bitrateKbps} kbps`
                  );
                }
                const cleanTitle =
                  item.qualityLabel && !item.title.includes(item.qualityLabel)
                    ? `${item.title} (${item.qualityLabel})`
                    : item.title;
                return (
                  <View style={[styles.mediaCard, item.isRecommended && styles.mediaCardRecommended]}>
                    <View style={styles.badgeRow}>
                      {item.isRecommended && (
                        <View style={styles.bestBadge}>
                          <Text style={styles.bestBadgeText}>★ Best</Text>
                        </View>
                      )}
                      <View style={styles.qualityBadge}>
                        <Text style={styles.qualityBadgeText}>{qText}</Text>
                      </View>
                      <View style={[styles.formatBadge, isDirect ? styles.formatDirect : styles.formatStream]}>
                        <Text style={[styles.formatBadgeText, isDirect ? styles.formatDirectText : styles.formatStreamText]}>
                          {isDirect ? 'MP4 · Direct' : item.kind === 'dash' ? 'DASH Stream' : 'HLS Stream'}
                        </Text>
                      </View>
                      {metaParts.length > 0 && (
                        <Text style={styles.mediaStatText}>{metaParts.join(' · ')}</Text>
                      )}
                    </View>
                    <Text numberOfLines={1} style={styles.mediaTitle}>
                      {item.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.mediaUrl}>
                      {summarizeMediaSource(item.url)}
                    </Text>
                    <View style={styles.mediaActions}>
                      <TouchableOpacity
                        onPress={() => {
                          setSnifferModalOpen(false);
                          onLaunchPlayer({
                            uri: item.url,
                            title: cleanTitle,
                            subtitle: `${qText} · ${isDirect ? 'Direct MP4' : 'Stream'}`,
                            downloadUrl: isDirect ? item.url : undefined,
                            headers: item.headers,
                          });
                        }}
                        style={styles.primaryPill}
                      >
                        <Play size={13} color="#09090b" />
                        <Text style={styles.primaryPillText}>Play</Text>
                      </TouchableOpacity>
                      {isDirect && (
                        <TouchableOpacity
                          onPress={() => {
                            setSnifferModalOpen(false);
                            onStartDownload(item.url, cleanTitle, item.headers);
                          }}
                          style={styles.secondaryPill}
                        >
                          <Download size={13} color="#fafafa" />
                          <Text style={styles.secondaryPillText}>Download</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        onPress={async () => {
                          try {
                            await api.ingestUrl(item.url, cleanTitle, item.headers);
                            setSnifferModalOpen(false);
                            onNotify(isDirect ? 'Saved to your library' : 'Converting stream to MP4 in your library');
                          } catch (err: unknown) {
                            onNotify(err instanceof Error ? err.message : 'Unable to connect');
                          }
                        }}
                        style={styles.secondaryPill}
                      >
                        <Cloud size={13} color="#fafafa" />
                        <Text style={styles.secondaryPillText}>
                          {isDirect ? 'Save to Library' : 'Save MP4 to Library'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }}
            />
          </View>
        </View>
      </Modal>

      {/* Multi-Tab Switcher Modal + Per-Tab Ad Blocker Toggle */}
      <Modal visible={tabsModalOpen} animationType="slide" transparent onRequestClose={() => setTabsModalOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Tabs ({tabs.length})</Text>
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <TouchableOpacity onPress={() => toggleAdblockForTab(activeTab)} style={styles.secondaryPill}>
                  {activeTab.adblockEnabled ? (
                    <Shield size={13} color="#4ade80" />
                  ) : (
                    <ShieldOff size={13} color="#a1a1aa" />
                  )}
                  <Text style={styles.secondaryPillText}>
                    {activeTab.adblockEnabled ? `Shield On (${activeTab.blockedCount})` : 'Shield Off'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => openNewTab()} style={styles.newTabBtn}>
                  <Plus size={14} color="#09090b" />
                  <Text style={styles.primaryPillText}>New Tab</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setTabsModalOpen(false)}>
                  <X size={20} color="#a1a1aa" />
                </TouchableOpacity>
              </View>
            </View>
            <FlatList
              data={tabs}
              keyExtractor={(t) => t.id}
              contentContainerStyle={{ gap: 8 }}
              renderItem={({ item }) => (
                <TouchableOpacity
                  onPress={() => {
                    setActiveTabId(item.id);
                    setTabsModalOpen(false);
                  }}
                  style={[styles.tabRow, item.id === activeTabId && styles.tabRowActive]}
                >
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={styles.mediaTitle}>
                      {item.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.mediaUrl}>
                      {item.url}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => closeTab(item.id)} style={{ padding: 6 }}>
                    <X size={16} color="#a1a1aa" />
                  </TouchableOpacity>
                </TouchableOpacity>
              )}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090b' },
  headerShell: {
    backgroundColor: '#0e0e14',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  addressBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  navIconBtn: {
    width: 32,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  disabledBtn: { opacity: 0.35 },
  urlPill: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  urlPillFocused: {
    borderColor: 'rgba(167,139,250,0.6)',
    backgroundColor: 'rgba(167,139,250,0.08)',
  },
  urlInput: {
    flex: 1,
    color: '#fafafa',
    fontSize: 13,
    paddingVertical: 0,
  },
  urlClearBtn: { padding: 4 },
  shieldBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 36,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  shieldOn: { backgroundColor: 'rgba(52,211,153,0.12)', borderColor: 'rgba(52,211,153,0.35)' },
  shieldOff: { backgroundColor: 'rgba(248,113,113,0.12)', borderColor: 'rgba(248,113,113,0.35)' },
  shieldCount: { color: '#6ee7b7', fontSize: 10, fontWeight: '800' },
  tabCountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 9,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  tabCountText: { color: '#fafafa', fontSize: 11, fontWeight: '700' },
  quickRow: {
    paddingHorizontal: 10,
    paddingBottom: 8,
    gap: 7,
  },
  quickChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  quickChipText: { color: '#d4d4d8', fontSize: 11, fontWeight: '600' },
  loadingStrip: {
    height: 2.5,
    backgroundColor: '#6366f1',
    width: '65%',
  },
  webviewContainer: { flex: 1, position: 'relative' },
  webviewWrap: { flex: 1 },
  hiddenWebviewWrap: { display: 'none', width: 0, height: 0 },
  webview: { flex: 1, backgroundColor: '#09090b' },
  errorOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#09090b',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  errorTitle: { color: '#fafafa', fontSize: 16, fontWeight: '800' },
  errorDesc: { color: '#a1a1aa', fontSize: 12, textAlign: 'center' },
  retryBtn: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#fafafa',
  },
  snifferFab: {
    position: 'absolute',
    bottom: 16,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#6366f1',
    borderWidth: 1,
    borderColor: 'rgba(196,181,253,0.45)',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 999,
    shadowColor: '#6366f1',
    shadowOpacity: 0.55,
    shadowRadius: 12,
    elevation: 8,
  },
  snifferFabText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#111114',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    padding: 18,
    maxHeight: '72%',
    gap: 12,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { color: '#fafafa', fontSize: 16, fontWeight: '700' },
  sheetHint: { color: '#a1a1aa', fontSize: 11, marginTop: -4 },
  mediaCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 6,
  },
  mediaCardRecommended: {
    borderColor: 'rgba(250,250,250,0.35)',
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  bestBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: '#fafafa',
  },
  bestBadgeText: { color: '#09090b', fontSize: 10, fontWeight: '800' },
  qualityBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  qualityBadgeText: { color: '#fafafa', fontSize: 10, fontWeight: '700' },
  formatBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  formatDirect: { backgroundColor: 'rgba(34,197,94,0.14)', borderColor: 'rgba(34,197,94,0.35)' },
  formatStream: { backgroundColor: 'rgba(56,189,248,0.14)', borderColor: 'rgba(56,189,248,0.35)' },
  formatBadgeText: { fontSize: 10, fontWeight: '700' },
  formatDirectText: { color: '#86efac' },
  formatStreamText: { color: '#7dd3fc' },
  mediaStatText: { color: '#a1a1aa', fontSize: 10, fontWeight: '600' },
  mediaTitle: { color: '#fafafa', fontSize: 13, fontWeight: '700' },
  mediaUrl: { color: '#a1a1aa', fontSize: 11 },
  mediaActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  primaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#fafafa',
  },
  primaryPillText: { color: '#09090b', fontSize: 12, fontWeight: '700' },
  secondaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  secondaryPillText: { color: '#fafafa', fontSize: 12, fontWeight: '600' },
  newTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#fafafa',
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  tabRowActive: {
    borderColor: '#fafafa',
    backgroundColor: 'rgba(255,255,255,0.09)',
  },
});
