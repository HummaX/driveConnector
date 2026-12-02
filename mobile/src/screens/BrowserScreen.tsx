import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  SafeAreaView,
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
  X,
} from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import { buildAdblockAndSnifferScript, isBlockedRequest } from '../services/adblock';
import { api } from '../services/api';

interface BrowserScreenProps {
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

const HOME_URL = 'https://www.google.com';

function normalizeInputToUrl(raw: string): string {
  const clean = raw.trim();
  if (!clean) return HOME_URL;
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.includes('.') && !clean.includes(' ')) return `https://${clean}`;
  return `https://www.google.com/search?q=${encodeURIComponent(clean)}`;
}

export const BrowserScreen: React.FC<BrowserScreenProps> = ({
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const webViewRef = useRef<WebView>(null);
  const [tabs, setTabs] = useState<BrowserTab[]>([
    { id: 'tab_1', url: HOME_URL, title: 'Google', blockedCount: 0, adblockEnabled: true },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab_1');
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) || tabs[0], [tabs, activeTabId]);

  const [urlInput, setUrlInput] = useState(HOME_URL);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [loading, setLoading] = useState(false);

  const [sniffedByTab, setSniffedByTab] = useState<Record<string, SniffedMediaItem[]>>({});
  const [snifferModalOpen, setSnifferModalOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false);

  useEffect(() => {
    setUrlInput(activeTab.url === 'about:blank' ? HOME_URL : activeTab.url);
  }, [activeTab.id, activeTab.url]);

  const currentSniffed = sniffedByTab[activeTab.id] || [];

  const updateTab = useCallback((id: string, patch: Partial<BrowserTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const incrementBlocked = useCallback((id: string) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, blockedCount: t.blockedCount + 1 } : t)));
  }, []);

  const navigateTo = (raw: string) => {
    const nextUrl = normalizeInputToUrl(raw);
    setSniffedByTab((prev) => ({ ...prev, [activeTab.id]: [] }));
    updateTab(activeTab.id, { url: nextUrl });
  };

  const openNewTab = (initialUrl = HOME_URL) => {
    const id = `tab_${Date.now()}`;
    setTabs((prev) => [
      ...prev,
      { id, url: initialUrl, title: initialUrl === HOME_URL ? 'Google' : initialUrl, blockedCount: 0, adblockEnabled: true },
    ]);
    setActiveTabId(id);
    setTabsModalOpen(false);
  };

  const closeTab = (id: string) => {
    if (tabs.length <= 1) {
      updateTab(id, { url: HOME_URL, title: 'Google', blockedCount: 0 });
      setSniffedByTab((prev) => ({ ...prev, [id]: [] }));
      return;
    }
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeTabId === id) setActiveTabId(next[0].id);
  };

  const handleShouldStartLoad = (req: { url: string }): boolean => {
    if (!activeTab.adblockEnabled) return true;
    const pageHost = (() => {
      try {
        return activeTab.url.split('/')[2] || '';
      } catch {
        return '';
      }
    })();
    if (isBlockedRequest(req.url, pageHost)) {
      incrementBlocked(activeTab.id);
      return false;
    }
    return true;
  };

  const handleMessage = (ev: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(ev.nativeEvent.data || '{}');
      if (msg.type === 'BLOCKED') {
        incrementBlocked(activeTab.id);
      } else if (msg.type === 'MEDIA_FOUND' && msg.url) {
        const item: SniffedMediaItem = {
          url: String(msg.url),
          kind: msg.kind || 'video',
          title: String(msg.title || activeTab.title || 'Video'),
          pageUrl: activeTab.url,
          detectedAt: Date.now(),
        };
        setSniffedByTab((prev) => {
          const list = prev[activeTab.id] || [];
          if (list.some((x) => x.url === item.url)) return prev;
          return { ...prev, [activeTab.id]: [item, ...list].slice(0, 20) };
        });
      }
    } catch {
      // ignore non-json postMessage
    }
  };

  const injectedScript = useMemo(
    () => buildAdblockAndSnifferScript(activeTab.adblockEnabled),
    [activeTab.adblockEnabled]
  );

  return (
    <SafeAreaView style={styles.root}>
      {/* Clean Address Bar (ad blocker + video detector active silently) */}
      <View style={styles.addressBar}>
        <TouchableOpacity
          disabled={!canGoBack}
          onPress={() => webViewRef.current?.goBack()}
          style={[styles.navIconBtn, !canGoBack && styles.disabledBtn]}
        >
          <ArrowLeft size={17} color="#e4e4e7" />
        </TouchableOpacity>
        <TouchableOpacity
          disabled={!canGoForward}
          onPress={() => webViewRef.current?.goForward()}
          style={[styles.navIconBtn, !canGoForward && styles.disabledBtn]}
        >
          <ArrowRight size={17} color="#e4e4e7" />
        </TouchableOpacity>

        <TextInput
          value={urlInput}
          onChangeText={setUrlInput}
          onSubmitEditing={() => navigateTo(urlInput)}
          placeholder="Search Google or enter URL..."
          placeholderTextColor="#71717a"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          selectTextOnFocus
          style={styles.urlInput}
        />

        <TouchableOpacity
          onPress={() => webViewRef.current?.reload()}
          style={styles.navIconBtn}
        >
          {loading ? <ActivityIndicator size="small" color="#fafafa" /> : <RotateCw size={15} color="#e4e4e7" />}
        </TouchableOpacity>

        {/* Multi-Tab Switcher Button */}
        <TouchableOpacity onPress={() => setTabsModalOpen(true)} style={styles.tabCountBtn} accessibilityLabel="Tabs">
          <Layers size={14} color="#fafafa" />
          <Text style={styles.tabCountText}>{tabs.length}</Text>
        </TouchableOpacity>
      </View>

      <WebView
        ref={webViewRef}
        source={{ uri: activeTab.url }}
        style={styles.webview}
        injectedJavaScriptBeforeContentLoaded={injectedScript}
        onMessage={handleMessage}
        onShouldStartLoadWithRequest={handleShouldStartLoad}
        setSupportMultipleWindows={false}
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
        onLoadStart={() => setLoading(true)}
        onLoadEnd={() => setLoading(false)}
        onNavigationStateChange={(nav: WebViewNavigation) => {
          setCanGoBack(nav.canGoBack);
          setCanGoForward(nav.canGoForward);
          updateTab(activeTab.id, {
            url: nav.url || activeTab.url,
            title: nav.title || nav.url || 'Tab',
          });
        }}
      />

      {/* Floating Detected Video Pill */}
      {currentSniffed.length > 0 && (
        <TouchableOpacity onPress={() => setSnifferModalOpen(true)} style={styles.snifferFab}>
          <Film size={16} color="#09090b" />
          <Text style={styles.snifferFabText}>
            {currentSniffed.length} {currentSniffed.length === 1 ? 'Video Ready' : 'Videos Ready'} · Play / Save
          </Text>
        </TouchableOpacity>
      )}

      {/* Detected Videos Sheet */}
      <Modal visible={snifferModalOpen} animationType="slide" transparent onRequestClose={() => setSnifferModalOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Detected Media ({currentSniffed.length})</Text>
              <TouchableOpacity onPress={() => setSnifferModalOpen(false)}>
                <X size={20} color="#a1a1aa" />
              </TouchableOpacity>
            </View>
            <FlatList
              data={currentSniffed}
              keyExtractor={(item) => item.url}
              contentContainerStyle={{ gap: 10 }}
              renderItem={({ item }) => (
                <View style={styles.mediaCard}>
                  <Text numberOfLines={1} style={styles.mediaTitle}>
                    {item.title}
                  </Text>
                  <Text numberOfLines={1} style={styles.mediaUrl}>
                    [{item.kind.toUpperCase()}] {item.url}
                  </Text>
                  <View style={styles.mediaActions}>
                    <TouchableOpacity
                      onPress={() => {
                        setSnifferModalOpen(false);
                        onLaunchPlayer({ uri: item.url, title: item.title, downloadUrl: item.url });
                      }}
                      style={styles.primaryPill}
                    >
                      <Play size={13} color="#09090b" />
                      <Text style={styles.primaryPillText}>Play</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setSnifferModalOpen(false);
                        onStartDownload(item.url, item.title);
                      }}
                      style={styles.secondaryPill}
                    >
                      <Download size={13} color="#fafafa" />
                      <Text style={styles.secondaryPillText}>Download</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={async () => {
                        try {
                          await api.ingestUrl(item.url, item.title);
                          setSnifferModalOpen(false);
                          onNotify('Saved to your library');
                        } catch (err: unknown) {
                          onNotify(err instanceof Error ? err.message : 'Unable to connect');
                        }
                      }}
                      style={styles.secondaryPill}
                    >
                      <Cloud size={13} color="#fafafa" />
                      <Text style={styles.secondaryPillText}>Save to Library</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            />
          </View>
        </View>
      </Modal>

      {/* Multi-Tab Switcher Modal */}
      <Modal visible={tabsModalOpen} animationType="slide" transparent onRequestClose={() => setTabsModalOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Tabs ({tabs.length})</Text>
              <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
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
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090b' },
  addressBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#111114',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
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
  urlInput: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 10,
    color: '#fafafa',
    fontSize: 13,
  },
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
  webview: { flex: 1, backgroundColor: '#09090b' },
  snifferFab: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fafafa',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 6,
  },
  snifferFabText: { color: '#09090b', fontSize: 12, fontWeight: '800' },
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
  mediaCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 6,
  },
  mediaTitle: { color: '#fafafa', fontSize: 13, fontWeight: '700' },
  mediaUrl: { color: '#a1a1aa', fontSize: 11 },
  mediaActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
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
