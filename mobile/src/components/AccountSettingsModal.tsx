import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ArrowDownToLine,
  ChevronRight,
  CircleUserRound,
  Eye,
  EyeOff,
  Fingerprint,
  GitBranch,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react-native';
import { APP_BUILD_DATE, APP_GIT_COMMIT, APP_VERSION } from '../buildInfo';
import { DeviceSessionItem, UserSession, WebLoginCodeInfo } from '../types';
import { api } from '../services/api';
import { AppStorageUsage, clearAppCache, getAppStorageUsage } from '../services/appStorage';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { checkServerHealth, getServerUrl } from '../services/serverConfig';
import { AppUpdateStatus, checkForAppUpdate } from '../services/updateChecker';
import { PrivacyLockPrefs } from '../utils/securityLock';
import { formatBytes } from '../utils/format';

interface AccountSettingsModalProps {
  visible: boolean;
  user: UserSession | null;
  initialUpdateInfo?: AppUpdateStatus | null;
  privacyPrefs: PrivacyLockPrefs;
  onUpdatePrivacyPrefs: (patch: Partial<PrivacyLockPrefs>) => void;
  onOpenPinSetup: () => void;
  onUpdateFound?: (status: AppUpdateStatus) => void;
  onTriggerUpdate?: () => void;
  onClose: () => void;
  onLogout: () => void;
}

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({
  visible,
  user,
  initialUpdateInfo = null,
  privacyPrefs,
  onUpdatePrivacyPrefs,
  onOpenPinSetup,
  onUpdateFound,
  onTriggerUpdate,
  onClose,
  onLogout,
}) => {
  const [browserLoginOpen, setBrowserLoginOpen] = useState(false);
  const [info, setInfo] = useState<WebLoginCodeInfo | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serverCommit, setServerCommit] = useState<string | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateStatus | null>(initialUpdateInfo);
  const [storageUsage, setStorageUsage] = useState<AppStorageUsage | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [vaultPath, setVaultPath] = useState<string | null>(null);
  const [vaultRevealed, setVaultRevealed] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false);

  useEffect(() => {
    if (initialUpdateInfo) setUpdateInfo(initialUpdateInfo);
  }, [initialUpdateInfo]);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    try {
      setDevices(await api.getDeviceSessions());
    } catch {
      setDevices([]);
    } finally {
      setDevicesLoading(false);
    }
  }, []);

  const runUpdateCheck = useCallback(async () => {
    setUpdateChecking(true);
    try {
      const res = await checkForAppUpdate();
      setUpdateInfo(res);
      if (res.updateAvailable) {
        onUpdateFound?.(res);
      }
    } catch {
      // Keep prior updateInfo on transient network failure
    } finally {
      setUpdateChecking(false);
    }
  }, [onUpdateFound]);

  const fetchCode = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.generateWebCode();
      setInfo(res);
      setSecondsLeft(Math.max(1, Number(res.expires_in || 180)));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate code');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      setBrowserLoginOpen(false);
      setDevicesOpen(false);
      setVaultRevealed(false);
      setInfo(null);
      setSecondsLeft(0);
      setErrorMsg(null);
      return;
    }
    let active = true;
    runUpdateCheck();
    getAppStorageUsage()
      .then((usage) => {
        if (active) setStorageUsage(usage);
      })
      .catch(() => {});
    checkServerHealth(getServerUrl(), 4000)
      .then((res) => {
        if (!active) return;
        const commit = res.health?.build?.git_commit;
        setServerCommit(commit ? String(commit).slice(0, 8) : null);
      })
      .catch(() => {});
    api.getVaultInfo()
      .then((res) => {
        if (active && res?.vault_path) setVaultPath(res.vault_path);
      })
      .catch(() => {});
    nativeBrowserBridge.canUseBiometrics()
      .then((ok) => {
        if (active) setBioAvailable(ok);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [visible, runUpdateCheck]);

  const hasActiveCode = Boolean(info?.code) && secondsLeft > 0;
  useEffect(() => {
    if (!visible || !browserLoginOpen || !hasActiveCode) return;
    const timer = setInterval(() => {
      setSecondsLeft((cur) => (cur > 0 ? cur - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [visible, browserLoginOpen, hasActiveCode]);

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const formattedCode = info?.code ? `${info.code.slice(0, 3)} ${info.code.slice(3)}` : '--- ---';
  const progressPct =
    info && info.expires_in > 0 ? Math.max(0, Math.min(100, (secondsLeft / info.expires_in) * 100)) : 0;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Settings size={17} color="#fafafa" />
              <Text style={styles.title}>Account &amp; Settings</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close settings">
              <X size={18} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
            {user && (
              <View style={styles.profileRow}>
                <View style={styles.avatarCircle}>
                  <CircleUserRound size={22} color="#fafafa" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.profileName}>{user.display_name || user.username}</Text>
                  <Text style={styles.profileMeta}>
                    @{user.username} · {user.role === 'admin' ? 'Admin' : 'Member'}
                  </Text>
                </View>
              </View>
            )}

            {/* Settings Option: Login on Browser */}
            <TouchableOpacity
              onPress={() => {
                const next = !browserLoginOpen;
                setBrowserLoginOpen(next);
                if (next && !info) {
                  fetchCode();
                }
              }}
              style={styles.settingItem}
            >
              <View style={styles.settingIcon}>
                <Globe size={16} color="#fafafa" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingTitle}>Login on Browser</Text>
                <Text style={styles.settingSub}>Sign in on your computer using a quick 6-digit code</Text>
              </View>
              <ChevronRight
                size={16}
                color="#a1a1aa"
                style={browserLoginOpen ? { transform: [{ rotate: '90deg' }] } : undefined}
              />
            </TouchableOpacity>

            {browserLoginOpen && (
              <View style={styles.codeSection}>
                <View style={styles.stepList}>
                  <View style={styles.codeHeader}>
                    <KeyRound size={13} color="#d4d4d8" />
                    <Text style={styles.codeStepTitle}>How to sign in on browser:</Text>
                  </View>
                  <Text style={styles.codeStep}>1. Open {getServerUrl().replace(/^https?:\/\//i, '')} in any web browser</Text>
                  <Text style={styles.codeStep}>2. Type this 6-digit code on the login page</Text>
                </View>

                <View style={styles.codeBox}>
                  {loading ? (
                    <ActivityIndicator size="large" color="#fafafa" />
                  ) : errorMsg ? (
                    <Text style={styles.errText}>{errorMsg}</Text>
                  ) : (
                    <>
                      <Text style={[styles.codeDigits, secondsLeft === 0 && { opacity: 0.35 }]}>
                        {formattedCode}
                      </Text>
                      <Text style={styles.timerText}>
                        {secondsLeft > 0 ? `Expires in ${mins}:${secs}` : 'Code expired — tap New Code below'}
                      </Text>
                      <View style={styles.progressTrack}>
                        <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
                      </View>
                    </>
                  )}
                </View>

                <TouchableOpacity onPress={fetchCode} disabled={loading} style={styles.refreshBtn}>
                  <RefreshCw size={14} color="#09090b" />
                  <Text style={styles.refreshText}>New Code</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* On-Device App Storage Breakdown */}
            <View style={styles.buildCard}>
              <View style={styles.buildRow}>
                <View style={styles.buildLabelRow}>
                  <HardDrive size={13} color="#a78bfa" />
                  <Text style={styles.storageHeading}>App Storage (This Phone)</Text>
                </View>
                <Text style={styles.buildVal}>
                  {storageUsage ? formatBytes(storageUsage.totalBytes) : 'Checking...'}
                </Text>
              </View>
              {storageUsage && (
                <>
                  <View style={styles.buildRow}>
                    <Text style={styles.buildLabel}>Offline Downloads</Text>
                    <Text style={styles.buildVal}>
                      {formatBytes(storageUsage.downloadsBytes)} ({storageUsage.downloadsCount}{' '}
                      {storageUsage.downloadsCount === 1 ? 'file' : 'files'})
                    </Text>
                  </View>
                  {storageUsage.travelPackBytes > 0 && (
                    <View style={styles.buildRow}>
                      <Text style={styles.buildLabel}>Hidden Travel Pack</Text>
                      <Text style={styles.buildVal}>
                        {formatBytes(storageUsage.travelPackBytes)} ({storageUsage.travelPackCount}{' '}
                        {storageUsage.travelPackCount === 1 ? 'clip' : 'clips'})
                      </Text>
                    </View>
                  )}
                  <View style={styles.buildRow}>
                    <Text style={styles.buildLabel}>App Cache</Text>
                    <Text style={styles.buildVal}>{formatBytes(storageUsage.cacheBytes)}</Text>
                  </View>
                  {storageUsage.deviceFreeBytes !== null && (
                    <View style={styles.buildRow}>
                      <Text style={styles.buildLabel}>Phone Free Space</Text>
                      <Text style={styles.buildVal}>{formatBytes(storageUsage.deviceFreeBytes)}</Text>
                    </View>
                  )}
                  <TouchableOpacity
                    disabled={clearingCache || storageUsage.cacheBytes === 0}
                    onPress={async () => {
                      setClearingCache(true);
                      try {
                        await clearAppCache();
                        setStorageUsage(await getAppStorageUsage());
                      } finally {
                        setClearingCache(false);
                      }
                    }}
                    style={[
                      styles.clearCacheBtn,
                      (clearingCache || storageUsage.cacheBytes === 0) && { opacity: 0.45 },
                    ]}
                  >
                    <Trash2 size={13} color="#e4e4e7" />
                    <Text style={styles.clearCacheText}>
                      {clearingCache
                        ? 'Clearing Cache...'
                        : storageUsage.cacheBytes === 0
                        ? 'Cache Empty'
                        : 'Clear App Cache'}
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </View>

            {/* Active Devices & Per-Device Sign Out */}
            <TouchableOpacity
              onPress={() => {
                const next = !devicesOpen;
                setDevicesOpen(next);
                if (next) loadDevices();
              }}
              style={styles.settingItem}
            >
              <View style={styles.settingIcon}>
                <Smartphone size={16} color="#fafafa" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingTitle}>Active Devices</Text>
                <Text style={styles.settingSub}>View signed-in phones &amp; browsers or sign out remotely</Text>
              </View>
              <ChevronRight
                size={16}
                color="#a1a1aa"
                style={devicesOpen ? { transform: [{ rotate: '90deg' }] } : undefined}
              />
            </TouchableOpacity>

            {devicesOpen && (
              <View style={styles.codeSection}>
                {devicesLoading ? (
                  <ActivityIndicator size="small" color="#fafafa" />
                ) : devices.length === 0 ? (
                  <Text style={styles.codeStep}>No active device sessions reported yet.</Text>
                ) : (
                  devices.map((d) => (
                    <View key={d.session_id} style={styles.deviceRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.deviceTitle}>
                          {d.device_label} {d.is_current ? '(This device)' : ''}
                        </Text>
                        <Text style={styles.deviceMeta}>
                          {d.platform.toUpperCase()} {d.ip ? `· ${d.ip}` : ''}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={async () => {
                          await api.revokeDeviceSession(d.session_id).catch(() => {});
                          if (d.is_current) {
                            onLogout();
                          } else {
                            loadDevices();
                          }
                        }}
                        style={styles.deviceSignOutBtn}
                      >
                        <Text style={styles.deviceSignOutText}>Sign Out</Text>
                      </TouchableOpacity>
                    </View>
                  ))
                )}
              </View>
            )}

            {/* Privacy & Discretion (Synced to Server Account) */}
            <View style={styles.buildCard}>
              <View style={[styles.buildRow, { marginBottom: 4 }]}>
                <View style={styles.buildLabelRow}>
                  <ShieldCheck size={13} color="#34d399" />
                  <Text style={styles.storageHeading}>Privacy &amp; Discretion</Text>
                </View>
              </View>

              <View style={styles.privacySwitchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.privacySwitchTitle}>Recents Blackout</Text>
                  <Text style={styles.privacySwitchSub}>
                    Hide app screen in Android Recents &amp; block screenshots
                  </Text>
                </View>
                <Switch
                  value={privacyPrefs.recentsBlackout}
                  onValueChange={(v) => onUpdatePrivacyPrefs({ recentsBlackout: v })}
                  trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                  thumbColor="#ffffff"
                />
              </View>

              <View style={styles.privacySwitchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.privacySwitchTitle}>App Lock (PIN / Biometric)</Text>
                  <Text style={styles.privacySwitchSub}>
                    Require unlock on app open or after 3s in background
                  </Text>
                </View>
                <Switch
                  value={privacyPrefs.lockEnabled}
                  onValueChange={(v) => {
                    if (v && !privacyPrefs.pinHash) {
                      onClose();
                      onOpenPinSetup();
                    } else {
                      onUpdatePrivacyPrefs({ lockEnabled: v });
                    }
                  }}
                  trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                  thumbColor="#ffffff"
                />
              </View>

              {privacyPrefs.lockEnabled && (
                <>
                  {bioAvailable && (
                    <View style={styles.privacySwitchRow}>
                      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Fingerprint size={14} color="#c4b5fd" />
                        <Text style={styles.privacySwitchTitle}>Biometric Unlock</Text>
                      </View>
                      <Switch
                        value={privacyPrefs.biometricEnabled}
                        onValueChange={(v) => onUpdatePrivacyPrefs({ biometricEnabled: v })}
                        trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                        thumbColor="#ffffff"
                      />
                    </View>
                  )}
                  <TouchableOpacity
                    onPress={() => {
                      onClose();
                      onOpenPinSetup();
                    }}
                    style={styles.clearCacheBtn}
                  >
                    <Lock size={12} color="#e4e4e7" />
                    <Text style={styles.clearCacheText}>Change 4-Digit PIN</Text>
                  </TouchableOpacity>
                </>
              )}

              <View style={styles.privacySwitchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.privacySwitchTitle}>Quick Panic Button &amp; Gesture</Text>
                  <Text style={styles.privacySwitchSub}>
                    Double-tap Home tab or tap Panic icon to mute &amp; jump to Home
                  </Text>
                </View>
                <Switch
                  value={privacyPrefs.panicEnabled}
                  onValueChange={(v) => onUpdatePrivacyPrefs({ panicEnabled: v })}
                  trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                  thumbColor="#ffffff"
                />
              </View>
            </View>

            {/* Secret Web Vault URL (Hidden on main Server Web UI) */}
            {vaultPath ? (
              <View style={styles.buildCard}>
                <View style={styles.buildRow}>
                  <View style={styles.buildLabelRow}>
                    <Lock size={13} color="#c084fc" />
                    <Text style={styles.storageHeading}>Secret Web Vault</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setVaultRevealed((v) => !v)}
                    hitSlop={8}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                  >
                    {vaultRevealed ? (
                      <EyeOff size={13} color="#a1a1aa" />
                    ) : (
                      <Eye size={13} color="#a1a1aa" />
                    )}
                    <Text style={styles.checkAgainText}>{vaultRevealed ? 'Hide' : 'Reveal'}</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.buildLabel} numberOfLines={1}>
                  {vaultRevealed
                    ? `${getServerUrl().replace(/\/+$/, '')}${vaultPath}`
                    : '••••••••••••••••••••••••••••••'}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    const fullUrl = `${getServerUrl().replace(/\/+$/, '')}${vaultPath}`;
                    Share.share({ message: fullUrl }).catch(() => {});
                  }}
                  style={styles.clearCacheBtn}
                >
                  <Share2 size={13} color="#e4e4e7" />
                  <Text style={styles.clearCacheText}>Copy / Share Secret URL</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* Version, Git Build Info & App Update Checker */}
            <View style={styles.buildCard}>
              <View style={styles.buildRow}>
                <View style={styles.buildLabelRow}>
                  <GitBranch size={13} color="#a1a1aa" />
                  <Text style={styles.buildLabel}>App Version</Text>
                </View>
                <Text style={styles.buildVal}>
                  v{APP_VERSION} · git {APP_GIT_COMMIT}
                </Text>
              </View>
              <View style={styles.buildRow}>
                <Text style={styles.buildLabel}>Built</Text>
                <Text style={styles.buildVal}>{APP_BUILD_DATE}</Text>
              </View>
              {serverCommit ? (
                <View style={styles.buildRow}>
                  <Text style={styles.buildLabel}>Cloud Build</Text>
                  <Text style={styles.buildVal}>git {serverCommit}</Text>
                </View>
              ) : null}

              <View style={styles.updateBar}>
                {updateChecking ? (
                  <Text style={styles.buildLabel}>Checking for app updates...</Text>
                ) : updateInfo?.updateAvailable && updateInfo.downloadUrl ? (
                  <TouchableOpacity
                    onPress={() => {
                      if (onTriggerUpdate) {
                        onTriggerUpdate();
                      } else {
                        Linking.openURL(updateInfo.downloadUrl!);
                      }
                    }}
                    style={styles.updateAvailBtn}
                  >
                    <ArrowDownToLine size={14} color="#09090b" />
                    <Text numberOfLines={1} style={styles.updateAvailText}>
                      Update Now ({updateInfo.latestLabel})
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.buildRow}>
                    <Text style={styles.buildLabel}>
                      {updateInfo ? 'Up to date' : 'Update check unavailable offline'}
                    </Text>
                    <TouchableOpacity onPress={runUpdateCheck}>
                      <Text style={styles.checkAgainText}>Check for Updates</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </View>

            <TouchableOpacity onPress={onLogout} style={styles.logoutBtn}>
              <LogOut size={15} color="#fca5a5" />
              <Text style={styles.logoutText}>Sign Out</Text>
            </TouchableOpacity>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    maxHeight: '88%',
    backgroundColor: '#111114',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    padding: 18,
    gap: 14,
  },
  scrollBody: {
    gap: 12,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: '#fafafa', fontSize: 17, fontWeight: '800' },
  closeBtn: { padding: 4 },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 12,
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileName: { color: '#fafafa', fontSize: 14, fontWeight: '700' },
  profileMeta: { color: '#a1a1aa', fontSize: 12, marginTop: 1 },
  settingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 12,
  },
  settingIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingTitle: { color: '#fafafa', fontSize: 13, fontWeight: '700' },
  settingSub: { color: '#a1a1aa', fontSize: 11, marginTop: 1 },
  codeSection: {
    backgroundColor: '#09090b',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 14,
    gap: 12,
  },
  stepList: { gap: 4 },
  codeHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  codeStepTitle: { color: '#fafafa', fontSize: 12, fontWeight: '700' },
  codeStep: { color: '#a1a1aa', fontSize: 11, lineHeight: 16 },
  codeBox: { alignItems: 'center', gap: 8, paddingVertical: 6 },
  codeDigits: {
    color: '#fafafa',
    fontSize: 34,
    fontWeight: '900',
    letterSpacing: 6,
    fontVariant: ['tabular-nums'],
  },
  timerText: { color: '#a1a1aa', fontSize: 11 },
  progressTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: '#22c55e' },
  errText: { color: '#fca5a5', fontSize: 12, textAlign: 'center' },
  refreshBtn: {
    height: 40,
    borderRadius: 11,
    backgroundColor: '#fafafa',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  refreshText: { color: '#09090b', fontSize: 13, fontWeight: '800' },
  buildCard: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  buildRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  buildLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  storageHeading: { color: '#fafafa', fontSize: 12, fontWeight: '700' },
  clearCacheBtn: {
    marginTop: 4,
    height: 32,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  clearCacheText: { color: '#e4e4e7', fontSize: 11, fontWeight: '700' },
  buildLabel: { color: '#71717a', fontSize: 11, fontWeight: '600' },
  buildVal: {
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  logoutBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  logoutText: { color: '#fca5a5', fontSize: 13, fontWeight: '700' },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  deviceTitle: { color: '#fafafa', fontSize: 12, fontWeight: '700' },
  deviceMeta: { color: '#a1a1aa', fontSize: 10, marginTop: 1 },
  deviceSignOutBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  deviceSignOutText: { color: '#fafafa', fontSize: 11, fontWeight: '700' },
  updateBar: {
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  updateAvailBtn: {
    height: 36,
    borderRadius: 10,
    backgroundColor: '#fafafa',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  updateAvailText: { color: '#09090b', fontSize: 12, fontWeight: '800', flexShrink: 1 },
  checkAgainText: { color: '#fafafa', fontSize: 11, fontWeight: '700' },
  privacySwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 4,
  },
  privacySwitchTitle: { color: '#e4e4e7', fontSize: 12.5, fontWeight: '700' },
  privacySwitchSub: { color: '#71717a', fontSize: 10.5, marginTop: 1 },
});
