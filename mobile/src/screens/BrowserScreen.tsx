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
  Bookmark,
  Cloud,
  Download,
  Film,
  Layers,
  Play,
  Plus,
  RotateCw,
  Shield,
  ShieldAlert,
  X,
} from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import { buildShieldsAndSnifferScript, isBlockedRequest } from '../services/adblock';
import { api } from '../services/api';

interface BrowserScreenProps {
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

const SPEED_DIAL = [
  { label: 'Google', url: 'https://www.google.com' },
  { label: 'DuckDuckGo', url: 'https://duckduckgo.com' },
  { label: 'Internet Archive', url: 'https://archive.org/details/movies' },
  { label: 'YTS / Public Catalog', url: 'https://yts.mx' },
  { label: 'Wikipedia', url: 'https://en.wikipedia.org' },
];

function normalizeInputToUrl(raw: string): string {
  const clean = raw.trim();
  if (!clean) return 'about:blank';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.includes('.') && !clean.includes(' ')) return `https://${clean}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(clean)}`;
}

export const BrowserScreen: React.FC<BrowserScreenProps> = ({
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const webViewRef = useRef<WebView>(null);
  const [tabs, setTabs] = useState<BrowserTab[]>([
    { id: 'tab_1', url: 'about:blank', title: 'New Tab', blockedCount: 0, shieldsEnabled: true },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab_1');
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) || tabs[0], [tabs, activeTabId]);

  const [urlInput, setUrlInput] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [loading, setLoading] = useState(false);

  const [sniffedByTab, setSniffedByTab] = useState<Record<string, SniffedMediaItem[]>>({});
  const [snifferModalOpen, setSnifferModalOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false);
  const [shieldsModalOpen, setShieldsModalOpen] = useState(false);

  useEffect(() => {
    setUrlInput(activeTab.url === 'about:blank' ? '' : activeTab.url);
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

  const openNewTab = (initialUrl = 'about:blank') => {
    const id = `tab_${Date.now()}`;
    setTabs((prev) => [
      ...prev,
      { id, url: initialUrl, title: initialUrl === 'about:blank' ? 'New Tab' : initialUrl, blockedCount: 0, shieldsEnabled: true },
    ]);
    setActiveTabId(id);
    setTabsModalOpen(false);
  };

  const closeTab = (id: string) => {
    if (tabs.length <= 1) {
      updateTab(id, { url: 'about:blank', title: 'New Tab', blockedCount: 0 });
      setSniffedByTab((prev) => ({ ...prev, [id]: [] }));
      return;
    }
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeTabId === id) setActiveTabId(next[0].id);
  };

  const handleShouldStartLoad = (req: { url: string }): boolean => {
    if (!activeTab.shieldsEnabled) return true;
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
          title: String(msg.title || activeTab.title || 'Web Video'),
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
    () => buildShieldsAndSnifferScript(activeTab.shieldsEnabled),
    [activeTab.shieldsEnabled]
  );

  return (
    <SafeAreaView style={styles.root}>
      {/* Brave-Style Address Bar */}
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
          placeholder="Search or enter website URL..."
          placeholderTextColor="#71717a"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          selectTextOnFocus
          style={styles.urlInput}
        />

        <TouchableOpacity
          onPress={() => {
            if (activeTab.url === 'about:blank') navigateTo(urlInput);
            else webViewRef.current?.reload();
          }}
          style={styles.navIconBtn}
        >
          {loading ? <ActivityIndicator size="small" color="#fafafa" /> : <RotateCw size={15} color="#e4e4e7" />}
        </TouchableOpacity>

        {/* Brave Shields Counter Pill */}
        <TouchableOpacity
          onPress={() => setShieldsModalOpen(true)}
          style={[styles.shieldBtn, !activeTab.shieldsEnabled && styles.shieldOff]}
          accessibilityLabel="Brave Shields"
        >
          {activeTab.shieldsEnabled ? (
            <Shield size={15} color="#22c55e" />
          ) : (
            <ShieldAlert size={15} color="#ef4444" />
          )}
          <Text style={styles.shieldCount}>{activeTab.blockedCount}</Text>
        </TouchableOpacity>

        {/* Multi-Tab Switcher Button */}
        <TouchableOpacity onPress={() => setTabsModalOpen(true)} style={styles.tabCountBtn} accessibilityLabel="Tabs">
          <Layers size={14} color="#fafafa" />
          <Text style={styles.tabCountText}>{tabs.length}</Text>
        </TouchableOpacity>
      </View>

      {/* Speed Dial Home OR Live WebView */}
      {activeTab.url === 'about:blank' ? (
        <View style={styles.homeWrap}>
          <View style={styles.homeShieldHero}>
            <Shield size={34} color="#22c55e" />
            <Text style={styles.homeTitle}>Brave Shields + UC Video Sniffer</Text>
            <Text style={styles.homeSubtitle}>
              Blocks popups, ad networks, and crypto-miners while auto-detecting videos for UC Player &amp; fast downloads.
            </Text>
          </View>

          <Text style={styles.sectionLabel}>QUICK BOOKMARKS</Text>
          <View style={styles.speedDialGrid}>
            {SPEED_DIAL.map((item) => (
              <TouchableOpacity
                key={item.url}
                onPress={() => navigateTo(item.url)}
                style={styles.speedDialCard}
              >
                <Bookmark size={16} color="#fafafa" />
                <Text numberOfLines={1} style={styles.speedDialLabel}>
                  {item.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ) : (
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
      )}

      {/* Floating UC-Style Detected Video Pill */}
      {currentSniffed.length > 0 && (
        <TouchableOpacity onPress={() => setSnifferModalOpen(true)} style={styles.snifferFab}>
          <Film size={16} color="#09090b" />
          <Text style={styles.snifferFabText}>
            {currentSniffed.length} {currentSniffed.length === 1 ? 'Video Detected' : 'Videos Detected'} · Play / Save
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
                      <Text style={styles.primaryPillText}>UC Player</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setSnifferModalOpen(false);
                        onStartDownload(item.url, item.title);
                      }}
                      style={styles.secondaryPill}
                    >
                      <Download size={13} color="#fafafa" />
                      <Text style={styles.secondaryPillText}>Phone</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={async () => {
                        try {
                          await api.ingestUrl(item.url, item.title);
                          setSnifferModalOpen(false);
                          onNotify('Sent video to Cloud Cinema server');
                        } catch (err: unknown) {
                          onNotify(err instanceof Error ? err.message : 'Server unreachable');
                        }
                      }}
                      style={styles.secondaryPill}
                    >
                      <Cloud size={13} color="#fafafa" />
                      <Text style={styles.secondaryPillText}>Server</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            />
          </View>
        </View>
      </Modal>

      {/* Brave Shields Toggle Modal */}
      <Modal visible={shieldsModalOpen} animationType="fade" transparent onRequestClose={() => setShieldsModalOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.shieldSheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Brave Shields</Text>
              <TouchableOpacity onPress={() => setShieldsModalOpen(false)}>
                <X size={20} color="#a1a1aa" />
              </TouchableOpacity>
            </View>
            <Text style={styles.shieldStat}>
              {activeTab.blockedCount} ads, popups &amp; trackers blocked on this tab
            </Text>
            <TouchableOpacity
              onPress={() => updateTab(activeTab.id, { shieldsEnabled: !activeTab.shieldsEnabled })}
              style={[styles.primaryPill, { alignSelf: 'stretch', justifyContent: 'center', height: 42 }]}
            >
              <Text style={styles.primaryPillText}>
                {activeTab.shieldsEnabled ? 'Shields UP (Tap to Pause)' : 'Shields DOWN (Tap to Enable)'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Multi-Tab Switcher Modal */}
      <Modal visible={tabsModalOpen} animationType="slide" transparent onRequestClose={() => setTabsModalOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Browser Tabs ({tabs.length})</Text>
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
                      {item.url} · {item.blockedCount} blocked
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
  shieldBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(34,197,94,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(34,197,94,0.3)',
  },
  shieldOff: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.35)',
  },
  shieldCount: { color: '#fafafa', fontSize: 11, fontWeight: '700' },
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
  homeWrap: { flex: 1, padding: 18, gap: 16 },
  homeShieldHero: {
    padding: 18,
    borderRadius: 20,
    backgroundColor: '#111114',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    gap: 8,
  },
  homeTitle: { color: '#fafafa', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  homeSubtitle: { color: '#a1a1aa', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  sectionLabel: { color: '#71717a', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  speedDialGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  speedDialCard: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#111114',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  speedDialLabel: { color: '#fafafa', fontSize: 13, fontWeight: '600', flex: 1 },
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
  shieldSheet: {
    backgroundColor: '#111114',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 14,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { color: '#fafafa', fontSize: 16, fontWeight: '700' },
  shieldStat: { color: '#4ade80', fontSize: 13, fontWeight: '600' },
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
