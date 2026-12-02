import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Compass, Download, Film, Globe } from 'lucide-react-native';
import { AppTab, PlayerLaunchRequest, UserSession } from './types';
import { api, setApiUnauthorizedHandler } from './services/api';
import { loadAuthSession } from './services/authStorage';
import { checkServerHealth, loadServerUrl } from './services/serverConfig';
import { downloadManager, useDownloads } from './services/downloadManager';
import { ServerSetupModal } from './components/ServerSetupModal';
import { LoginScreen } from './components/LoginScreen';
import { WebCodeModal } from './components/WebCodeModal';
import { UCVideoPlayer } from './components/UCVideoPlayer';
import { CinemaScreen } from './screens/CinemaScreen';
import { DiscoverScreen } from './screens/DiscoverScreen';
import { BrowserScreen } from './screens/BrowserScreen';
import { DownloadsScreen } from './screens/DownloadsScreen';

export default function App() {
  const [booted, setBooted] = useState(false);
  const [user, setUser] = useState<UserSession | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('cinema');
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);
  const [serverSetupOpen, setServerSetupOpen] = useState(false);
  const [webCodeOpen, setWebCodeOpen] = useState(false);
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

  const verifyServer = useCallback(async (url: string) => {
    const res = await checkServerHealth(url, 4000);
    setServerOnline(res.ok);
    if (!res.ok) {
      setServerSetupOpen(true);
    }
    return res.ok;
  }, []);

  useEffect(() => {
    setApiUnauthorizedHandler(() => {
      setUser(null);
      setWebCodeOpen(false);
    });
    return () => setApiUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    (async () => {
      await downloadManager.init();
      const savedUrl = await loadServerUrl();
      const savedAuth = await loadAuthSession();
      if (savedAuth.token && savedAuth.user) {
        setUser(savedAuth.user);
      }
      setBooted(true);
      const online = await verifyServer(savedUrl);
      if (online && savedAuth.token) {
        try {
          const freshUser = await api.getMe();
          setUser(freshUser);
        } catch {
          setUser(null);
        }
      }
    })();
  }, [verifyServer]);

  const handleLogout = useCallback(async () => {
    setWebCodeOpen(false);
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
            serverOnline={serverOnline}
            onOpenServerSetup={() => setServerSetupOpen(true)}
            onSuccess={(signedIn) => {
              setUser(signedIn);
              setServerOnline(true);
              notify(`Welcome back, ${signedIn.display_name || signedIn.username}`);
            }}
          />
        ) : (
          <>
            <View style={styles.content}>
              {activeTab === 'cinema' && (
                <CinemaScreen
                  serverOnline={serverOnline}
                  onOpenServerSetup={() => setServerSetupOpen(true)}
                  onOpenWebCode={() => setWebCodeOpen(true)}
                  onLaunchPlayer={setPlayerRequest}
                  onStartDownload={handleStartPhoneDownload}
                  onNotify={notify}
                />
              )}
              {activeTab === 'discover' && (
                <DiscoverScreen
                  onQueued={(title) => {
                    notify(`Queued "${title}" on server`);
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
                <Film size={20} color={activeTab === 'cinema' ? '#fafafa' : '#71717a'} />
                <Text style={[styles.tabLabel, activeTab === 'cinema' && styles.tabLabelActive]}>Cinema</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setActiveTab('discover')} style={styles.tabBtn}>
                <Compass size={20} color={activeTab === 'discover' ? '#fafafa' : '#71717a'} />
                <Text style={[styles.tabLabel, activeTab === 'discover' && styles.tabLabelActive]}>Discover</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setActiveTab('browser')} style={styles.tabBtn}>
                <Globe size={20} color={activeTab === 'browser' ? '#fafafa' : '#71717a'} />
                <Text style={[styles.tabLabel, activeTab === 'browser' && styles.tabLabelActive]}>Browser</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setActiveTab('downloads')} style={styles.tabBtn}>
                <View>
                  <Download size={20} color={activeTab === 'downloads' ? '#fafafa' : '#71717a'} />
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

        {/* Rotating VM Domain / Server URL Setup Modal */}
        <ServerSetupModal
          visible={serverSetupOpen}
          onClose={() => setServerSetupOpen(false)}
          onConnected={() => setServerOnline(true)}
        />

        {/* Single-Use 6-Digit Web Code Modal */}
        <WebCodeModal
          visible={webCodeOpen}
          user={user}
          onClose={() => setWebCodeOpen(false)}
          onLogout={handleLogout}
        />

        {/* UC-Style Gesture Video Player Modal */}
        <UCVideoPlayer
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
  },
  tabBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
  tabLabel: { color: '#71717a', fontSize: 11, fontWeight: '600' },
  tabLabelActive: { color: '#fafafa', fontWeight: '700' },
  badge: {
    position: 'absolute',
    top: -5,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: '#09090b', fontSize: 9, fontWeight: '800' },
  toast: {
    position: 'absolute',
    top: 14,
    alignSelf: 'center',
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  toastText: { color: '#fafafa', fontSize: 12, fontWeight: '600' },
});
