import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowDownToLine,
  ChevronRight,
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
  canVault?: boolean;
  initialUpdateInfo?: AppUpdateStatus | null;
  privacyPrefs: PrivacyLockPrefs;
  onUpdatePrivacyPrefs: (patch: Partial<PrivacyLockPrefs>) => void;
  onOpenPinSetup: () => void;
  onOpenVault?: () => void;
  onUpdateFound?: (status: AppUpdateStatus) => void;
  onTriggerUpdate?: () => void;
  onClose: () => void;
  onLogout: () => void;
}

function getUserInitials(name?: string | null): string {
  const clean = String(name || 'U').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({
  visible,
  user,
  canVault = false,
  initialUpdateInfo = null,
  privacyPrefs,
  onUpdatePrivacyPrefs,
  onOpenPinSetup,
  onOpenVault,
  onUpdateFound,
  onTriggerUpdate,
  onClose,
  onLogout,
}) => {
  const insets = useSafeAreaInsets();
  const [browserLoginOpen, setBrowserLoginOpen] = useState(false);
  const [info, setInfo] = useState<WebLoginCodeInfo | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serverCommit, setServerCommit] = useState<string | null>(null);
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateStatus | null>(initialUpdateInfo);
  const [storageUsage, setStorageUsage] = useState<AppStorageUsage | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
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
      setVaultOpen(false);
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
        setServerOnline(res.ok);
        const commit = res.health?.build?.git_commit;
        setServerCommit(commit ? String(commit).slice(0, 8) : null);
      })
      .catch(() => {
        if (active) setServerOnline(false);
      });
    if (canVault) {
      api.getVaultInfo()
        .then((res) => {
          if (active && res?.vault_path) setVaultPath(res.vault_path);
        })
        .catch(() => {});
    } else {
      setVaultPath(null);
    }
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

  const cleanServerHost = getServerUrl().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const totalStorage = storageUsage?.totalBytes || 0;
  const dlBytes = storageUsage?.downloadsBytes || 0;
  const cacheBytes = storageUsage?.cacheBytes || 0;
  let dlPct = totalStorage > 0 && dlBytes > 0 ? Math.max(4, Math.round((dlBytes / totalStorage) * 100)) : 0;
  let cachePct = totalStorage > 0 && cacheBytes > 0 ? Math.max(4, Math.round((cacheBytes / totalStorage) * 100)) : 0;
  if (dlPct + cachePct > 100) {
    cachePct = Math.max(0, 100 - dlPct);
  }

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent={false} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom + 14, 24) }]}>
          <View style={styles.grabHandle} />

          <View style={styles.header}>
            <Text style={styles.headerTitle}>Settings</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close settings">
              <X size={18} color="#d4d4d8" />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scrollView}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
            overScrollMode="always"
            scrollEventThrottle={16}
            contentContainerStyle={styles.scrollBody}
          >
            {/* Profile Hero Card */}
            {user && (
              <View style={styles.heroCard}>
                <View style={styles.avatarCircle}>
                  <Text style={styles.avatarInitials}>
                    {getUserInitials(user.display_name || user.username)}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={styles.heroNameRow}>
                    <Text style={styles.heroName} numberOfLines={1}>
                      {user.display_name || user.username}
                    </Text>
                    <View style={styles.roleBadge}>
                      <Text style={styles.roleBadgeText}>
                        {user.role === 'admin' ? 'Admin' : 'Member'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.heroMetaRow}>
                    <View
                      style={[
                        styles.connDot,
                        serverOnline === true
                          ? { backgroundColor: '#34d399' }
                          : serverOnline === false
                          ? { backgroundColor: '#f87171' }
                          : { backgroundColor: '#a1a1aa' },
                      ]}
                    />
                    <Text style={styles.heroMeta} numberOfLines={1}>
                      @{user.username} · {cleanServerHost || 'Server configured'}
                    </Text>
                  </View>
                </View>
              </View>
            )}

            {/* Section 1: Privacy & Vault */}
            <Text style={styles.sectionLabel}>PRIVACY &amp; VAULT</Text>
            <View style={styles.groupCard}>
              <View style={styles.rowItem}>
                <View style={[styles.iconBox, { backgroundColor: 'rgba(139,92,246,0.16)' }]}>
                  <Lock size={15} color="#c4b5fd" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>App Lock (PIN / Biometric)</Text>
                  <Text style={styles.rowSub}>Require unlock on launch or after 3s away</Text>
                </View>
                <Switch
                  value={privacyPrefs.lockEnabled}
                  onValueChange={async (v) => {
                    if (v && !privacyPrefs.pinHash) {
                      onClose();
                      onOpenPinSetup();
                      return;
                    }
                    if (!v && privacyPrefs.lockEnabled) {
                      if (bioAvailable) {
                        const ok = await nativeBrowserBridge.authenticateBiometric(
                          'Disable App Lock',
                          'Verify identity to disable App Lock'
                        );
                        if (!ok) return;
                        onUpdatePrivacyPrefs({ lockEnabled: false });
                      } else {
                        Alert.alert(
                          'Disable App Lock?',
                          'Your 4-digit PIN lock will be turned off on this device.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Disable', style: 'destructive', onPress: () => onUpdatePrivacyPrefs({ lockEnabled: false }) },
                          ]
                        );
                      }
                      return;
                    }
                    onUpdatePrivacyPrefs({ lockEnabled: v });
                  }}
                  trackColor={{ false: '#27272a', true: '#22c55e' }}
                  thumbColor="#ffffff"
                />
              </View>

              {privacyPrefs.lockEnabled && (
                <>
                  {bioAvailable && (
                    <>
                      <View style={styles.rowDivider} />
                      <View style={styles.rowItem}>
                        <View style={[styles.iconBox, { backgroundColor: 'rgba(139,92,246,0.12)' }]}>
                          <Fingerprint size={15} color="#a78bfa" />
                        </View>
                        <Text style={[styles.rowTitle, { flex: 1 }]}>Biometric Unlock</Text>
                        <Switch
                          value={privacyPrefs.biometricEnabled}
                          onValueChange={(v) => onUpdatePrivacyPrefs({ biometricEnabled: v })}
                          trackColor={{ false: '#27272a', true: '#22c55e' }}
                          thumbColor="#ffffff"
                        />
                      </View>
                    </>
                  )}
                  <View style={styles.rowDivider} />
                  <TouchableOpacity
                    onPress={async () => {
                      if (bioAvailable) {
                        const ok = await nativeBrowserBridge.authenticateBiometric(
                          'Change 4-Digit PIN',
                          'Verify identity before changing your PIN'
                        );
                        if (!ok) return;
                      }
                      onClose();
                      onOpenPinSetup();
                    }}
                    style={styles.rowItem}
                  >
                    <View style={[styles.iconBox, { backgroundColor: 'rgba(255,255,255,0.06)' }]}>
                      <KeyRound size={15} color="#d4d4d8" />
                    </View>
                    <Text style={[styles.rowTitle, { flex: 1 }]}>Change 4-Digit PIN</Text>
                    <ChevronRight size={16} color="#71717a" />
                  </TouchableOpacity>
                </>
              )}

              <View style={styles.rowDivider} />
              <View style={styles.rowItem}>
                <View style={[styles.iconBox, { backgroundColor: 'rgba(52,211,153,0.14)' }]}>
                  <ShieldCheck size={15} color="#34d399" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>Recents Blackout</Text>
                  <Text style={styles.rowSub}>Hide screen preview in Android switcher</Text>
                </View>
                <Switch
                  value={privacyPrefs.recentsBlackout}
                  onValueChange={(v) => onUpdatePrivacyPrefs({ recentsBlackout: v })}
                  trackColor={{ false: '#27272a', true: '#22c55e' }}
                  thumbColor="#ffffff"
                />
              </View>

              <View style={styles.rowDivider} />
              <View style={styles.rowItem}>
                <View style={[styles.iconBox, { backgroundColor: 'rgba(251,113,133,0.14)' }]}>
                  <EyeOff size={15} color="#fda4af" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>Quick Panic Gesture</Text>
                  <Text style={styles.rowSub}>Double-tap Home tab to mute &amp; hide</Text>
                </View>
                <Switch
                  value={privacyPrefs.panicEnabled}
                  onValueChange={(v) => onUpdatePrivacyPrefs({ panicEnabled: v })}
                  trackColor={{ false: '#27272a', true: '#22c55e' }}
                  thumbColor="#ffffff"
                />
              </View>

              {canVault && onOpenVault ? (
                <>
                  <View style={styles.rowDivider} />
                  <TouchableOpacity
                    onPress={() => {
                      onClose();
                      onOpenVault();
                    }}
                    style={styles.rowItem}
                  >
                    <View style={[styles.iconBox, { backgroundColor: 'rgba(139,92,246,0.2)' }]}>
                      <Lock size={15} color="#c4b5fd" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>Open Private Vault</Text>
                      <Text style={styles.rowSub}>Load &amp; watch your Vault videos on phone</Text>
                    </View>
                    <View style={[styles.inlinePillBtn, { borderColor: 'rgba(192,132,252,0.45)', backgroundColor: 'rgba(139,92,246,0.2)' }]}>
                      <Text style={[styles.inlinePillText, { color: '#e9d5ff' }]}>Open</Text>
                    </View>
                  </TouchableOpacity>
                </>
              ) : null}

              {canVault && vaultPath ? (
                <>
                  <View style={styles.rowDivider} />
                  <TouchableOpacity onPress={() => setVaultOpen((v) => !v)} style={styles.rowItem}>
                    <View style={[styles.iconBox, { backgroundColor: 'rgba(192,132,252,0.14)' }]}>
                      <Lock size={15} color="#c084fc" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>Secret Web Vault</Text>
                      <Text style={styles.rowSub}>Hidden desktop vault URL</Text>
                    </View>
                    <ChevronRight
                      size={16}
                      color="#71717a"
                      style={vaultOpen ? { transform: [{ rotate: '90deg' }] } : undefined}
                    />
                  </TouchableOpacity>
                  {vaultOpen && (
                    <View style={styles.expandPanel}>
                      <View style={styles.vaultUrlRow}>
                        <Text style={styles.vaultUrlText} numberOfLines={1}>
                          {vaultRevealed
                            ? `${getServerUrl().replace(/\/+$/, '')}${vaultPath}`
                            : '••••••••••••••••••••••••••••••'}
                        </Text>
                        <TouchableOpacity
                          onPress={() => setVaultRevealed((v) => !v)}
                          style={styles.inlinePillBtn}
                        >
                          {vaultRevealed ? (
                            <EyeOff size={12} color="#e4e4e7" />
                          ) : (
                            <Eye size={12} color="#e4e4e7" />
                          )}
                          <Text style={styles.inlinePillText}>{vaultRevealed ? 'Hide' : 'Reveal'}</Text>
                        </TouchableOpacity>
                      </View>
                      <TouchableOpacity
                        onPress={() => {
                          const fullUrl = `${getServerUrl().replace(/\/+$/, '')}${vaultPath}`;
                          Share.share({ message: fullUrl }).catch(() => {});
                        }}
                        style={styles.panelActionBtn}
                      >
                        <Share2 size={13} color="#e4e4e7" />
                        <Text style={styles.panelActionText}>Share Secret URL</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              ) : null}
            </View>

            {/* Section 2: Storage & Cache */}
            <Text style={styles.sectionLabel}>STORAGE &amp; CACHE</Text>
            <View style={styles.groupCard}>
              <View style={styles.storageTop}>
                <View style={styles.storageTitleRow}>
                  <View style={[styles.iconBox, { backgroundColor: 'rgba(229,231,235,0.15)' }]}>
                    <HardDrive size={15} color="#e5e7eb" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      {storageUsage ? formatBytes(storageUsage.totalBytes) : 'Calculating...'} used
                    </Text>
                    {storageUsage?.deviceFreeBytes !== null && storageUsage?.deviceFreeBytes !== undefined && (
                      <Text style={styles.rowSub}>
                        {formatBytes(storageUsage.deviceFreeBytes)} free on phone
                      </Text>
                    )}
                  </View>
                  {storageUsage && (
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
                        styles.inlinePillBtn,
                        (clearingCache || storageUsage.cacheBytes === 0) && { opacity: 0.45 },
                      ]}
                    >
                      <Trash2 size={12} color="#e4e4e7" />
                      <Text style={styles.inlinePillText}>
                        {clearingCache
                          ? 'Clearing...'
                          : storageUsage.cacheBytes === 0
                          ? 'Clean'
                          : 'Clear Cache'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {storageUsage && totalStorage > 0 && (
                  <View style={styles.segmentTrack}>
                    {dlPct > 0 && (
                      <View style={[styles.segmentFill, { width: `${dlPct}%`, backgroundColor: '#38bdf8' }]} />
                    )}
                    {cachePct > 0 && (
                      <View style={[styles.segmentFill, { width: `${cachePct}%`, backgroundColor: '#f59e0b' }]} />
                    )}
                  </View>
                )}

                {storageUsage && (
                  <View style={styles.legendCol}>
                    <View style={styles.legendRow}>
                      <View style={[styles.legendDot, { backgroundColor: '#38bdf8' }]} />
                      <Text style={styles.legendLabel}>
                        Offline Downloads ({storageUsage.downloadsCount})
                      </Text>
                      <Text style={styles.legendVal}>{formatBytes(storageUsage.downloadsBytes)}</Text>
                    </View>
                    <View style={styles.legendRow}>
                      <View style={[styles.legendDot, { backgroundColor: '#f59e0b' }]} />
                      <Text style={styles.legendLabel}>App Cache</Text>
                      <Text style={styles.legendVal}>{formatBytes(storageUsage.cacheBytes)}</Text>
                    </View>
                  </View>
                )}
              </View>
            </View>

            {/* Section 3: Devices & Web Login */}
            <Text style={styles.sectionLabel}>DEVICES &amp; WEB LOGIN</Text>
            <View style={styles.groupCard}>
              <TouchableOpacity
                onPress={() => {
                  const next = !browserLoginOpen;
                  setBrowserLoginOpen(next);
                  if (next && !info) fetchCode();
                }}
                style={styles.rowItem}
              >
                <View style={[styles.iconBox, { backgroundColor: 'rgba(229,231,235,0.14)' }]}>
                  <Globe size={15} color="#f3f4f6" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>Login on Computer</Text>
                  <Text style={styles.rowSub}>6-digit pairing code for web browsers</Text>
                </View>
                <ChevronRight
                  size={16}
                  color="#71717a"
                  style={browserLoginOpen ? { transform: [{ rotate: '90deg' }] } : undefined}
                />
              </TouchableOpacity>

              {browserLoginOpen && (
                <View style={styles.expandPanel}>
                  <Text style={styles.codeHint}>
                    Open {cleanServerHost || 'your server'} on a browser and enter:
                  </Text>
                  <View style={styles.codeCenter}>
                    {loading ? (
                      <ActivityIndicator size="large" color="#e5e7eb" />
                    ) : errorMsg ? (
                      <Text style={styles.errText}>{errorMsg}</Text>
                    ) : (
                      <>
                        <Text style={[styles.codeDigits, secondsLeft === 0 && { opacity: 0.35 }]}>
                          {formattedCode}
                        </Text>
                        <Text style={styles.timerText}>
                          {secondsLeft > 0 ? `Expires in ${mins}:${secs}` : 'Expired — generate a new code'}
                        </Text>
                        <View style={styles.progressTrack}>
                          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
                        </View>
                      </>
                    )}
                  </View>
                  <TouchableOpacity onPress={fetchCode} disabled={loading} style={styles.whiteBtn}>
                    <RefreshCw size={13} color="#09090b" />
                    <Text style={styles.whiteBtnText}>New Code</Text>
                  </TouchableOpacity>
                </View>
              )}

              <View style={styles.rowDivider} />

              <TouchableOpacity
                onPress={() => {
                  const next = !devicesOpen;
                  setDevicesOpen(next);
                  if (next) loadDevices();
                }}
                style={styles.rowItem}
              >
                <View style={[styles.iconBox, { backgroundColor: 'rgba(255,255,255,0.07)' }]}>
                  <Smartphone size={15} color="#e4e4e7" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>Active Devices</Text>
                  <Text style={styles.rowSub}>Manage signed-in sessions remotely</Text>
                </View>
                <ChevronRight
                  size={16}
                  color="#71717a"
                  style={devicesOpen ? { transform: [{ rotate: '90deg' }] } : undefined}
                />
              </TouchableOpacity>

              {devicesOpen && (
                <View style={styles.expandPanel}>
                  {devicesLoading ? (
                    <ActivityIndicator size="small" color="#e5e7eb" />
                  ) : devices.length === 0 ? (
                    <Text style={styles.codeHint}>No active device sessions reported yet.</Text>
                  ) : (
                    devices.map((d) => (
                      <View key={d.session_id} style={styles.deviceRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.deviceTitle}>
                            {d.device_label} {d.is_current ? '(This device)' : ''}
                          </Text>
                          <Text style={styles.deviceMeta}>
                            {d.platform.toUpperCase()}
                            {d.ip ? ` · ${d.ip}` : ''}
                            {(d.login_count || 1) > 1 ? ` · ${d.login_count} logins` : ''}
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
                          style={styles.inlinePillBtn}
                        >
                          <Text style={styles.inlinePillText}>Sign Out</Text>
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                  {!devicesLoading && devices.length > 1 && (
                    <TouchableOpacity
                      onPress={async () => {
                        await api.revokeOtherDeviceSessions().catch(() => {});
                        loadDevices();
                      }}
                      style={[styles.inlinePillBtn, { alignSelf: 'flex-end', marginTop: 4 }]}
                    >
                      <Text style={styles.inlinePillText}>Sign Out Others</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>

            {/* Section 4: App & Updates */}
            <Text style={styles.sectionLabel}>APP &amp; UPDATES</Text>
            <View style={styles.groupCard}>
              <View style={styles.infoRow}>
                <View style={styles.infoLeft}>
                  <GitBranch size={13} color="#e5e7eb" />
                  <View>
                    <Text style={styles.infoLabel}>Version</Text>
                    <Text style={styles.rowSub}>
                      Built {APP_BUILD_DATE}{serverCommit ? ` · Cloud ${serverCommit}` : ''}
                    </Text>
                  </View>
                </View>
                <Text style={styles.infoVal}>
                  v{APP_VERSION} · {APP_GIT_COMMIT}
                </Text>
              </View>
              <View style={styles.rowDivider} />
              <View style={styles.updateSection}>
                {updateChecking ? (
                  <Text style={styles.infoLabel}>Checking for updates...</Text>
                ) : updateInfo?.updateAvailable && updateInfo.downloadUrl ? (
                  <TouchableOpacity
                    onPress={() => {
                      if (onTriggerUpdate) {
                        onTriggerUpdate();
                      } else {
                        Linking.openURL(updateInfo.downloadUrl!);
                      }
                    }}
                    style={styles.whiteBtn}
                  >
                    <ArrowDownToLine size={14} color="#09090b" />
                    <Text numberOfLines={1} style={styles.whiteBtnText}>
                      Update Now ({updateInfo.latestLabel})
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.updateIdleRow}>
                    <Text style={styles.infoLabel}>
                      {updateInfo ? 'App is up to date' : 'Update check unavailable offline'}
                    </Text>
                    <TouchableOpacity onPress={runUpdateCheck} style={styles.inlinePillBtn}>
                      <RefreshCw size={11} color="#e4e4e7" />
                      <Text style={styles.inlinePillText}>Check</Text>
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
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2,6,23,0.78)',
    justifyContent: 'flex-end',
  },
  sheet: {
    width: '100%',
    maxHeight: '88%',
    overflow: 'hidden',
    backgroundColor: '#121416',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderColor: 'rgba(229,231,235,0.26)',
    paddingTop: 10,
  },
  grabHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.32)',
    alignSelf: 'center',
    marginBottom: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    color: '#f8fafc',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollView: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollBody: {
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 36,
  },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#1a1d20',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.32)',
    padding: 14,
  },
  avatarCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(229,231,235,0.2)',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.48)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    color: '#e0f2fe',
    fontSize: 16,
    fontWeight: '800',
  },
  heroNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroName: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '800',
    flexShrink: 1,
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(229,231,235,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.4)',
  },
  roleBadgeText: {
    color: '#f9fafb',
    fontSize: 10,
    fontWeight: '800',
  },
  heroMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  connDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  heroMeta: {
    color: '#a1a1aa',
    fontSize: 12,
    flex: 1,
  },
  sectionLabel: {
    color: '#71717a',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginTop: 6,
    marginLeft: 4,
  },
  groupCard: {
    backgroundColor: '#1a1d20',
    borderRadius: 17,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
  },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  rowDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.06)',
    marginLeft: 14,
  },
  iconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    color: '#fafafa',
    fontSize: 13.5,
    fontWeight: '700',
  },
  rowSub: {
    color: '#71717a',
    fontSize: 11,
    marginTop: 1,
  },
  expandPanel: {
    backgroundColor: '#0d0f11',
    padding: 14,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(229,231,235,0.12)',
  },
  vaultUrlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  vaultUrlText: {
    flex: 1,
    color: '#d4d4d8',
    fontSize: 12,
    fontWeight: '600',
  },
  inlinePillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.09)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  inlinePillText: {
    color: '#e4e4e7',
    fontSize: 11,
    fontWeight: '700',
  },
  panelActionBtn: {
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  panelActionText: {
    color: '#fafafa',
    fontSize: 12,
    fontWeight: '700',
  },
  storageTop: {
    padding: 14,
    gap: 12,
  },
  storageTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  segmentTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.08)',
    flexDirection: 'row',
    overflow: 'hidden',
    gap: 2,
  },
  segmentFill: {
    height: '100%',
    borderRadius: 3,
  },
  legendCol: {
    gap: 6,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    flex: 1,
    color: '#a1a1aa',
    fontSize: 12,
    fontWeight: '600',
  },
  legendVal: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  codeHint: {
    color: '#a1a1aa',
    fontSize: 11.5,
  },
  codeCenter: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  codeDigits: {
    color: '#fafafa',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: 6,
    fontVariant: ['tabular-nums'],
  },
  timerText: {
    color: '#a1a1aa',
    fontSize: 11,
  },
  progressTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#22c55e',
  },
  errText: {
    color: '#fca5a5',
    fontSize: 12,
    textAlign: 'center',
  },
  whiteBtn: {
    height: 39,
    borderRadius: 12,
    backgroundColor: '#e5e7eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  whiteBtnText: {
    color: '#090a0b',
    fontSize: 12.5,
    fontWeight: '800',
    flexShrink: 1,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  deviceTitle: {
    color: '#fafafa',
    fontSize: 12.5,
    fontWeight: '700',
  },
  deviceMeta: {
    color: '#71717a',
    fontSize: 10.5,
    marginTop: 1,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 8,
  },
  infoLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  infoLabel: {
    color: '#a1a1aa',
    fontSize: 12,
    fontWeight: '600',
  },
  infoVal: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  updateSection: {
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  updateIdleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  logoutBtn: {
    marginTop: 6,
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.32)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  logoutText: {
    color: '#fca5a5',
    fontSize: 13.5,
    fontWeight: '800',
  },
});
