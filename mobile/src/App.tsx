import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ArrowDownToLine, Compass, Globe, House } from 'lucide-react-native';
import { AppTab, PlayerLaunchRequest, UserSession } from './types';
import { api, setApiUnauthorizedHandler } from './services/api';
import { loadAuthSession } from './services/authStorage';
import { loadServerUrl } from './services/serverConfig';
import { downloadManager, useDownloads } from './services/downloadManager';
import { LoginScreen } from './components/LoginScreen';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { CinemaVideoPlayer } from './components/CinemaVideoPlayer';
import { CinemaScreen } from './screens/CinemaScreen';
import { DiscoverScreen } from './screens/DiscoverScreen';
import { BrowserScreen } from './screens/BrowserScreen';
import { DownloadsScreen } from './screens/DownloadsScreen';

export default function App() {
  const [booted, setBooted] = useState(false);
  const [user, setUser] = useState<UserSession | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('cinema');
  const [accountOpen, setAccountOpen] = useState(false);
  const [playerRequest, setPlayerRequest] = useState<PlayerLaunchRequest | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const { items: localDownloads, startDownload } = useDownloads();
  const activeDownloadsCount = localDownloads.filter((d) => d.status === 'downloading').length;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  useEffect(() => {
    setApiUnauthorizedHandler(() => {
      setUser(null);
      setAccountOpen(false);
    });
    return () => setApiUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    (async () => {
      await downloadManager.init();
      await loadServerUrl();
      const savedAuth = await loadAuthSession();
      if (savedAuth.token && savedAuth.user) {
        setUser(savedAuth.user);
      }
      setBooted(true);
      if (savedAuth.token) {
        try {
          const freshUser = await api.getMe();
          setUser(freshUser);
        } catch {
          // Leave cached session intact if temporarily offline; 401 handler clears invalid sessions
        }
      }
    })();
  }, []);

  const handleLogout = useCallback(async () => {
    setAccountOpen(false);
    await api.logout();
    setUser(null);
    notify('Signed out');
  }, [notify]);

  const handleStartPhoneDownload = useCallback(
    async (url: string, title: string) => {
      await startDownload(url, title);
      notify(`Downloading "${title}"`);
      setActiveTab('downloads');
    },
    [startDownload, notify]
  );

  if (!booted) {
    return <View style={styles.root} />;
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {!user ? (
          <LoginScreen
            onSuccess={(signedIn) => {
              setUser(signedIn);
              notify(`Welcome back, ${signedIn.display_name || signedIn.username}`);
            }}
          />
        ) : (
          <>
            <View style={styles.content}>
              {activeTab === 'cinema' && (
                <CinemaScreen
                  onOpenAccount={() => setAccountOpen(true)}
                  onOpenDiscover={() => setActiveTab('discover')}
                  onLaunchPlayer={setPlayerRequest}
                  onStartDownload={handleStartPhoneDownload}
                  onNotify={notify}
                />
              )}
              {activeTab === 'discover' && (
                <DiscoverScreen
                  onQueued={(title) => {
                    notify(`Queued "${title}"`);
                    setActiveTab('downloads');
                  }}
                  onNotify={notify}
                />
              )}
              {activeTab === 'browser' && (
                <BrowserScreen
                  onLaunchPlayer={setPlayerRequest}
                  onStartDownload={handleStartPhoneDownload}
                  onNotify={notify}
                />
              )}
              {activeTab === 'downloads' && (
                <DownloadsScreen onLaunchPlayer={setPlayerRequest} onNotify={notify} />
              )}
            </View>

            {/* Monochrome 4-Tab Bottom Navigation */}
            <View style={styles.tabBar}>
              <TouchableOpacity onPress={() => setActiveTab('cinema')} style={styles.tabBtn}>
                <View style={[styles.tabIconWrap, activeTab === 'cinema' && styles.tabIconWrapActive]}>
                  <House size={19} color={activeTab === 'cinema' ? '#fafafa' : '#71717a'} />
                </View>
                <Text style={[styles.tabLabel, activeTab === 'cinema' && styles.tabLabelActive]}>Home</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setActiveTab('discover')} style={styles.tabBtn}>
                <View style={[styles.tabIconWrap, activeTab === 'discover' && styles.tabIconWrapActive]}>
                  <Compass size={19} color={activeTab === 'discover' ? '#fafafa' : '#71717a'} />
                </View>
                <Text style={[styles.tabLabel, activeTab === 'discover' && styles.tabLabelActive]}>Discover</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setActiveTab('browser')} style={styles.tabBtn}>
                <View style={[styles.tabIconWrap, activeTab === 'browser' && styles.tabIconWrapActive]}>
                  <Globe size={19} color={activeTab === 'browser' ? '#fafafa' : '#71717a'} />
                </View>
                <Text style={[styles.tabLabel, activeTab === 'browser' && styles.tabLabelActive]}>Browser</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setActiveTab('downloads')} style={styles.tabBtn}>
                <View style={[styles.tabIconWrap, activeTab === 'downloads' && styles.tabIconWrapActive]}>
                  <ArrowDownToLine size={19} color={activeTab === 'downloads' ? '#fafafa' : '#71717a'} />
                  {activeDownloadsCount > 0 && (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{activeDownloadsCount}</Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.tabLabel, activeTab === 'downloads' && styles.tabLabelActive]}>Downloads</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* Subtle Floating Toast */}
        {toast && (
          <View style={styles.toast} pointerEvents="none">
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        )}

        {/* Account & Settings Modal (Login on Browser + Sign Out) */}
        <AccountSettingsModal
          visible={accountOpen}
          user={user}
          onClose={() => setAccountOpen(false)}
          onLogout={handleLogout}
        />

        {/* Video Player Modal */}
        <CinemaVideoPlayer
          request={playerRequest}
          onClose={() => setPlayerRequest(null)}
          onStartDownload={handleStartPhoneDownload}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090b' },
  content: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#111114',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 8,
  },
  tabBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 2 },
  tabIconWrap: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
  },
  tabIconWrapActive: {
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  tabLabel: { fontSize: 11, color: '#71717a', fontWeight: '600' },
  tabLabelActive: { color: '#fafafa' },
  badge: {
    position: 'absolute',
    top: 1,
    right: 6,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: '#09090b', fontSize: 10, fontWeight: '800' },
  toast: {
    position: 'absolute',
    bottom: 76,
    alignSelf: 'center',
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    maxWidth: '90%',
  },
  toastText: { color: '#fafafa', fontSize: 12, fontWeight: '600' },
});
