import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyRound, LogOut, RefreshCw, X } from 'lucide-react-native';
import { UserSession, WebLoginCodeInfo } from '../types';
import { api } from '../services/api';

interface WebCodeModalProps {
  visible: boolean;
  user: UserSession | null;
  onClose: () => void;
  onLogout: () => void;
}

export const WebCodeModal: React.FC<WebCodeModalProps> = ({
  visible,
  user,
  onClose,
  onLogout,
}) => {
  const [info, setInfo] = useState<WebLoginCodeInfo | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchCode = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.generateWebCode();
      setInfo(res);
      setSecondsLeft(Math.max(1, Number(res.expires_in || 180)));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate code');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      fetchCode();
    } else {
      setInfo(null);
      setSecondsLeft(0);
      setErrorMsg(null);
    }
  }, [visible, fetchCode]);

  useEffect(() => {
    if (!visible || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((cur) => (cur > 0 ? cur - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [visible, secondsLeft]);

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const formattedCode = info?.code ? `${info.code.slice(0, 3)} ${info.code.slice(3)}` : '--- ---';
  const progressPct =
    info && info.expires_in > 0 ? Math.max(0, Math.min(100, (secondsLeft / info.expires_in) * 100)) : 0;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <KeyRound size={18} color="#fafafa" />
              <Text style={styles.title}>Website Login Code</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={18} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          {/* Signed-in Account Pill */}
          {user && (
            <View style={styles.accountRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.accountName}>{user.display_name || user.username}</Text>
                <Text style={styles.accountMeta}>
                  @{user.username} · Role: {user.role}
                </Text>
              </View>
              <TouchableOpacity onPress={onLogout} style={styles.logoutBtn}>
                <LogOut size={13} color="#fca5a5" />
                <Text style={styles.logoutText}>Sign Out</Text>
              </TouchableOpacity>
            </View>
          )}

          <Text style={styles.desc}>
            Enter this one-time 6-digit code on the Cloud Cinema website to sign in automatically as{' '}
            <Text style={{ color: '#fafafa', fontWeight: '700' }}>@{user?.username}</Text>.
          </Text>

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
                  {secondsLeft > 0 ? `Expires in ${mins}:${secs}` : 'Code expired — generate a new one'}
                </Text>
                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
                </View>
              </>
            )}
          </View>

          <View style={styles.actions}>
            <TouchableOpacity onPress={fetchCode} disabled={loading} style={styles.primaryBtn}>
              <RefreshCw size={15} color="#09090b" />
              <Text style={styles.primaryBtnText}>Generate New Code</Text>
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
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#111114',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    padding: 18,
    gap: 14,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: '#fafafa', fontSize: 17, fontWeight: '800' },
  closeBtn: { padding: 4 },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  accountName: { color: '#fafafa', fontSize: 13, fontWeight: '700' },
  accountMeta: { color: '#a1a1aa', fontSize: 11, marginTop: 1 },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
  },
  logoutText: { color: '#fca5a5', fontSize: 11, fontWeight: '700' },
  desc: { color: '#a1a1aa', fontSize: 12, lineHeight: 18 },
  codeBox: {
    backgroundColor: '#09090b',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 10,
  },
  codeDigits: {
    color: '#fafafa',
    fontSize: 38,
    fontWeight: '900',
    letterSpacing: 6,
    fontVariant: ['tabular-nums'],
  },
  timerText: { color: '#a1a1aa', fontSize: 12 },
  progressTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: '#22c55e' },
  errText: { color: '#fca5a5', fontSize: 12, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#fafafa',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnText: { color: '#09090b', fontSize: 13, fontWeight: '800' },
});
