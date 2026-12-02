import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CheckCircle2, Globe, RefreshCw, Server, X, XCircle } from 'lucide-react-native';
import {
  DEFAULT_SERVER_URL,
  checkServerHealth,
  getServerUrl,
  normalizeServerUrl,
  setServerUrl,
} from '../services/serverConfig';
import { BrandLogo } from './BrandLogo';

interface ServerSetupModalProps {
  visible: boolean;
  canDismiss?: boolean;
  onClose: () => void;
  onConnected: (serverUrl: string) => void;
}

export const ServerSetupModal: React.FC<ServerSetupModalProps> = ({
  visible,
  canDismiss = true,
  onClose,
  onConnected,
}) => {
  const [inputUrl, setInputUrl] = useState(getServerUrl());
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusOk, setStatusOk] = useState<boolean | null>(null);

  useEffect(() => {
    if (visible) {
      setInputUrl(getServerUrl());
      setStatusMsg(null);
      setStatusOk(null);
    }
  }, [visible]);

  const handleConnect = async () => {
    const clean = normalizeServerUrl(inputUrl);
    setInputUrl(clean);
    setTesting(true);
    setStatusMsg('Pinging server health...');
    setStatusOk(null);

    const res = await checkServerHealth(clean, 5000);
    setTesting(false);
    if (res.ok) {
      setStatusOk(true);
      setStatusMsg(
        `Connected (${res.latencyMs}ms · ${(res.health?.db_backend || 'db').toUpperCase()} · ${res.health?.media_count ?? 0} videos)`
      );
      await setServerUrl(clean);
      onConnected(clean);
      setTimeout(onClose, 450);
    } else {
      setStatusOk(false);
      setStatusMsg(`Unreachable (${res.error || 'timeout'}). Check domain/IP or use offline.`);
    }
  };

  const handleSaveWithoutWait = async () => {
    const clean = normalizeServerUrl(inputUrl);
    await setServerUrl(clean);
    onConnected(clean);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={canDismiss ? onClose : undefined}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.brandRow}>
              <View style={styles.logoBox}>
                <BrandLogo size={22} />
              </View>
              <View>
                <Text style={styles.title}>Connect Cloud Server</Text>
                <Text style={styles.subtitle}>Point to your domain or monthly VM IP</Text>
              </View>
            </View>
            {canDismiss && (
              <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close server setup">
                <X size={18} color="#a1a1aa" />
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Server Domain or IP Address</Text>
            <View style={styles.inputRow}>
              <Globe size={16} color="#71717a" />
              <TextInput
                value={inputUrl}
                onChangeText={setInputUrl}
                placeholder="https://cinema.yourdomain.com"
                placeholderTextColor="#52525b"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={styles.input}
              />
            </View>
            <TouchableOpacity onPress={() => setInputUrl(DEFAULT_SERVER_URL)}>
              <Text style={styles.hintLink}>Reset to default ({DEFAULT_SERVER_URL})</Text>
            </TouchableOpacity>
          </View>

          {statusMsg && (
            <View style={styles.statusBox}>
              {testing ? (
                <ActivityIndicator size="small" color="#fafafa" />
              ) : statusOk ? (
                <CheckCircle2 size={16} color="#22c55e" />
              ) : (
                <XCircle size={16} color="#ef4444" />
              )}
              <Text style={[styles.statusText, statusOk === true && styles.okText, statusOk === false && styles.errText]}>
                {statusMsg}
              </Text>
            </View>
          )}

          <TouchableOpacity onPress={handleConnect} disabled={testing} style={styles.primaryBtn}>
            <Server size={16} color="#09090b" />
            <Text style={styles.primaryBtnText}>{testing ? 'Checking /api/health...' : 'Test & Connect'}</Text>
          </TouchableOpacity>

          <View style={styles.secondaryRow}>
            <TouchableOpacity onPress={handleSaveWithoutWait} style={styles.secondaryBtn}>
              <RefreshCw size={14} color="#e4e4e7" />
              <Text style={styles.secondaryBtnText}>Save &amp; Continue</Text>
            </TouchableOpacity>
            {canDismiss && (
              <TouchableOpacity onPress={onClose} style={styles.secondaryBtn}>
                <Text style={styles.secondaryBtnText}>Use Browser / Offline</Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={styles.tip}>
            Tip: Link a Cloudflare DNS-Only domain (60s TTL) to swap VMs monthly without reinstalling this app.
          </Text>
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
    padding: 18,
  },
  card: {
    backgroundColor: '#111114',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    padding: 20,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  logoBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: '#fafafa',
    fontSize: 16,
    fontWeight: '700',
  },
  subtitle: {
    color: '#a1a1aa',
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  fieldGroup: {
    gap: 8,
  },
  label: {
    color: '#d4d4d8',
    fontSize: 12,
    fontWeight: '600',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 46,
  },
  input: {
    flex: 1,
    color: '#fafafa',
    fontSize: 14,
  },
  hintLink: {
    color: '#a1a1aa',
    fontSize: 11,
    textDecorationLine: 'underline',
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  statusText: {
    flex: 1,
    color: '#d4d4d8',
    fontSize: 12,
  },
  okText: {
    color: '#4ade80',
  },
  errText: {
    color: '#f87171',
  },
  primaryBtn: {
    height: 46,
    borderRadius: 14,
    backgroundColor: '#fafafa',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: '#09090b',
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '600',
  },
  tip: {
    color: '#71717a',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
});
