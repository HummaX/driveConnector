import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ArrowDownToLine,
  ExternalLink,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react-native';
import { APP_GIT_COMMIT, APP_VERSION } from '../buildInfo';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { AppUpdateStatus } from '../services/updateChecker';
import { formatBytes } from '../utils/format';

interface UpdatePromptModalProps {
  visible: boolean;
  updateInfo: AppUpdateStatus | null;
  onDismiss: () => void;
  onNotify?: (msg: string) => void;
}

type UpdatePhase = 'idle' | 'downloading' | 'ready' | 'permission_required' | 'error';

export const UpdatePromptModal: React.FC<UpdatePromptModalProps> = ({
  visible,
  updateInfo,
  onDismiss,
  onNotify,
}) => {
  const [phase, setPhase] = useState<UpdatePhase>('idle');
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [downloadedUri, setDownloadedUri] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeDownloadIdRef = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const mountedRef = useRef(true);
  const pollInFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  useEffect(() => {
    if (!visible) {
      stopPolling();
      if (phase === 'downloading') {
        activeDownloadIdRef.current = null;
        setPhase('idle');
      }
      return;
    }
    if (phase !== 'downloading' && phase !== 'ready' && phase !== 'permission_required') {
      setErrorMsg(null);
    }
  }, [visible, phase, stopPolling]);

  const launchInstaller = useCallback(
    async (fileUri: string) => {
      try {
        const res = await nativeBrowserBridge.installDownloadedApk(fileUri);
        if (res === 'permission_required') {
          setPhase('permission_required');
          onNotify?.('Allow app installs from this source, then tap Install Now');
          return;
        }
        if (res === 'launched') {
          setPhase('ready');
          return;
        }
        if (updateInfo?.downloadUrl) {
          await Linking.openURL(updateInfo.downloadUrl);
        }
      } catch (err: unknown) {
        setPhase('error');
        setErrorMsg(err instanceof Error ? err.message : 'Unable to open Android installer');
      }
    },
    [onNotify, updateInfo?.downloadUrl]
  );

  const handlePrimaryPress = async () => {
    if (!updateInfo) return;
    if (downloadedUri && (phase === 'ready' || phase === 'permission_required')) {
      await launchInstaller(downloadedUri);
      return;
    }
    const dlUrl = updateInfo.downloadUrl;
    if (!dlUrl) return;

    const isApkUrl = /\.apk(?:[?#]|$)/i.test(dlUrl) || dlUrl.includes('releases/download');
    if (!nativeBrowserBridge.isAvailable() || !isApkUrl) {
      Linking.openURL(dlUrl).catch(() => {});
      return;
    }

    stopPolling();
    setPhase('downloading');
    setErrorMsg(null);
    setDownloadedBytes(0);
    setTotalBytes(updateInfo.assetSizeBytes || 0);

    try {
      const tag = updateInfo.checkedCommit || 'latest';
      const filename = `Lumio-Update-${tag}.apk`;
      const nativeId = await nativeBrowserBridge.enqueueNativeDownload(
        dlUrl,
        `Lumio ${updateInfo.latestLabel}`,
        filename,
        { Accept: '*/*' }
      );
      activeDownloadIdRef.current = nativeId;

      let missingPolls = 0;
      pollTimerRef.current = setInterval(async () => {
        if (pollInFlightRef.current || !mountedRef.current) return;
        const id = activeDownloadIdRef.current;
        if (!id) return;
        pollInFlightRef.current = true;
        try {
          const map = await nativeBrowserBridge.queryNativeDownloads([id]);
          if (!map || !mountedRef.current) return;
          const snap = map[id];
          if (!snap) {
            missingPolls += 1;
            if (missingPolls >= 3) {
              stopPolling();
              activeDownloadIdRef.current = null;
              setPhase('error');
              setErrorMsg('Download was cancelled. Tap Try Again or Open in Browser.');
            }
            return;
          }
          missingPolls = 0;

          setDownloadedBytes(snap.downloadedBytes || 0);
          setTotalBytes(Math.max(snap.totalBytes || 0, updateInfo.assetSizeBytes || 0));

          if (snap.status === 'successful' && snap.localUri) {
            stopPolling();
            activeDownloadIdRef.current = null;
            setDownloadedUri(snap.localUri);
            setPhase('ready');
            await launchInstaller(snap.localUri);
          } else if (snap.status === 'failed') {
            stopPolling();
            activeDownloadIdRef.current = null;
            setPhase('error');
            setErrorMsg('Download failed. Tap Open in Browser to install manually.');
          }
        } finally {
          pollInFlightRef.current = false;
        }
      }, 500);
    } catch (err: unknown) {
      stopPolling();
      setPhase('error');
      setErrorMsg(err instanceof Error ? err.message : 'Could not start APK download');
    }
  };

  if (!updateInfo) return null;

  const pct =
    totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (phase !== 'downloading') onDismiss();
      }}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            if (phase !== 'downloading') onDismiss();
          }}
        />
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <View style={styles.iconCircle}>
                <Sparkles size={17} color="#e5e7eb" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Update Available</Text>
                <Text style={styles.subTitle} numberOfLines={1}>
                  New Lumio build ready
                </Text>
              </View>
            </View>
            {phase !== 'downloading' && (
              <TouchableOpacity
                onPress={onDismiss}
                style={styles.closeBtn}
                accessibilityLabel="Close update prompt"
              >
                <X size={18} color="#a1a1aa" />
              </TouchableOpacity>
            )}
          </View>

          {/* Build comparison pills */}
          <View style={styles.versionBox}>
            <View style={styles.verCol}>
              <Text style={styles.verEyebrow}>INSTALLED</Text>
              <Text style={styles.verValue} numberOfLines={1}>
                v{APP_VERSION} · {APP_GIT_COMMIT}
              </Text>
            </View>
            <Text style={styles.verArrow}>→</Text>
            <View style={styles.verCol}>
              <Text style={[styles.verEyebrow, { color: '#e5e7eb' }]}>LATEST</Text>
              <Text style={[styles.verValue, { color: '#e0f2fe' }]} numberOfLines={1}>
                {updateInfo.latestLabel}
              </Text>
            </View>
          </View>

          {updateInfo.releaseNotes ? (
            <Text style={styles.notes} numberOfLines={3}>
              {updateInfo.releaseNotes}
            </Text>
          ) : null}

          {phase === 'downloading' && (
            <View style={styles.progressWrap}>
              <View style={styles.progressHeader}>
                <Text style={styles.progressLabel}>Downloading update...</Text>
                <Text style={styles.progressPct}>{pct}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>
              <Text style={styles.progressMeta}>
                {totalBytes > 0
                  ? `${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}`
                  : formatBytes(downloadedBytes)}
              </Text>
            </View>
          )}

          {phase === 'permission_required' && (
            <View style={styles.noticeBox}>
              <ShieldAlert size={16} color="#fbbf24" />
              <Text style={styles.noticeText}>
                Enable &ldquo;Allow from this source&rdquo; in Android Settings, then tap Install Now.
              </Text>
            </View>
          )}

          {errorMsg ? (
            <View style={[styles.noticeBox, styles.errorBox]}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <TouchableOpacity
            onPress={handlePrimaryPress}
            disabled={phase === 'downloading'}
            style={[styles.primaryBtn, phase === 'downloading' && { opacity: 0.7 }]}
          >
            {phase === 'downloading' ? (
              <>
                <ActivityIndicator size="small" color="#040b18" />
                <Text style={styles.primaryBtnText}>Downloading ({pct}%)</Text>
              </>
            ) : (
              <>
                <ArrowDownToLine size={16} color="#040b18" />
                <Text style={styles.primaryBtnText}>
                  {downloadedUri
                    ? 'Install Now'
                    : updateInfo.assetSizeBytes
                    ? `Update Now (${formatBytes(updateInfo.assetSizeBytes)})`
                    : 'Update Now'}
                </Text>
              </>
            )}
          </TouchableOpacity>

          <View style={styles.secondaryRow}>
            {updateInfo.downloadUrl ? (
              <TouchableOpacity
                onPress={() => Linking.openURL(updateInfo.downloadUrl!)}
                style={styles.secondaryBtn}
              >
                <ExternalLink size={13} color="#e4e4e7" />
                <Text style={styles.secondaryBtnText}>Open in Browser</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              onPress={onDismiss}
              disabled={phase === 'downloading'}
              style={[styles.laterBtn, phase === 'downloading' && { opacity: 0.45 }]}
            >
              <Text style={styles.laterBtnText}>Later</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,6,18,0.84)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#121416',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.32)',
    padding: 18,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(229,231,235,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.36)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: '#f8fafc', fontSize: 17, fontWeight: '800' },
  subTitle: { color: '#94a3b8', fontSize: 12, marginTop: 1 },
  closeBtn: { padding: 4 },
  versionBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(15,23,48,0.72)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    padding: 12,
  },
  verCol: { flex: 1, gap: 2 },
  verEyebrow: { color: '#71717a', fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  verValue: {
    color: '#d4d4d8',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  verArrow: { color: '#52525b', fontSize: 16, fontWeight: '700' },
  notes: { color: '#a1a1aa', fontSize: 12, lineHeight: 17 },
  progressWrap: {
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressLabel: { color: '#e4e4e7', fontSize: 12, fontWeight: '600' },
  progressPct: { color: '#e5e7eb', fontSize: 12, fontWeight: '800' },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.18)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: '#e5e7eb' },
  progressMeta: { color: '#a1a1aa', fontSize: 11 },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(251,191,36,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.35)',
  },
  noticeText: { flex: 1, color: '#f9fafb', fontSize: 11, lineHeight: 16 },
  errorBox: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.35)',
  },
  errorText: { flex: 1, color: '#fca5a5', fontSize: 11, lineHeight: 16 },
  primaryBtn: {
    height: 44,
    borderRadius: 13,
    backgroundColor: '#e5e7eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnText: { color: '#040b18', fontSize: 13, fontWeight: '800' },
  secondaryRow: { flexDirection: 'row', gap: 10 },
  secondaryBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: { color: '#e4e4e7', fontSize: 12, fontWeight: '600' },
  laterBtn: {
    paddingHorizontal: 16,
    height: 38,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.04)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  laterBtnText: { color: '#a1a1aa', fontSize: 12, fontWeight: '600' },
});
