import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Activity,
  HardDrive,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import { HealthInfo, StorageBreakdownInfo, VpnStatusInfo } from '../types';
import { TransferConnectionState } from '../services/transferStream';
import { formatBytes, formatSpeed, formatUptime } from '../utils/format';
import { FONTS, TABULAR_NUMS } from '../theme/typography';

interface ServerStatusModalProps {
  visible: boolean;
  onClose: () => void;
  vpn: VpnStatusInfo | null;
  health: HealthInfo | null;
  breakdown: StorageBreakdownInfo | null;
  activeTransferCount: number;
  sseState: TransferConnectionState;
  refreshing: boolean;
  onRefresh: () => void;
}

export const ServerStatusModal: React.FC<ServerStatusModalProps> = ({
  visible,
  onClose,
  vpn,
  health,
  breakdown,
  activeTransferCount,
  sseState,
  refreshing,
  onRefresh,
}) => {
  const vpnConnected = Boolean(vpn?.connected);
  const totalBytes = Number(breakdown?.total_bytes ?? health?.storage?.total_bytes ?? 0);
  const freeBytes = Number(breakdown?.free_bytes ?? health?.storage?.free_bytes ?? 0);
  const usedBytes = Number(
    breakdown?.used_bytes ?? health?.storage?.used_bytes ?? Math.max(0, totalBytes - freeBytes)
  );
  const usedPct =
    totalBytes > 0 ? Math.min(100, Math.max(0, Math.round((usedBytes / totalBytes) * 100))) : 0;
  const percentFree =
    breakdown?.percent_free ??
    health?.storage?.percent_free ??
    (totalBytes > 0 ? Math.max(0, 100 - usedPct) : 0);

  const locationLabel = [vpn?.city, vpn?.country].filter(Boolean).join(', ') || 'Unknown';
  const sseLabel =
    sseState === 'live'
      ? 'LIVE SSE'
      : sseState === 'polling'
      ? 'POLLING'
      : sseState === 'connecting'
      ? 'CONNECTING'
      : 'IDLE';

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close status backdrop" />
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.headerIcon}>
                <Server size={16} color="#86efac" />
              </View>
              <View>
                <Text style={styles.title}>Server &amp; VPN Status</Text>
                <Text style={styles.sub}>
                  {health?.status === 'healthy' ? 'Server Online' : 'Status Snapshot'}
                  {health?.build?.git_commit ? ` · ${health.build.git_commit}` : ''}
                </Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close">
              <X size={18} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.body}
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
            overScrollMode="always"
            keyboardShouldPersistTaps="handled"
          >
            {/* NordVPN / Gluetun Section */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionTop}>
                <View style={styles.sectionTitleRow}>
                  {vpnConnected ? (
                    <ShieldCheck size={16} color="#34d399" />
                  ) : (
                    <ShieldAlert size={16} color="#f87171" />
                  )}
                  <Text style={styles.sectionTitle}>NordVPN / Gluetun</Text>
                </View>
                <View
                  style={[
                    styles.statusPill,
                    vpnConnected ? styles.statusPillOk : styles.statusPillOff,
                  ]}
                >
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: vpnConnected ? '#34d399' : '#f87171' },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: vpnConnected ? '#6ee7b7' : '#fca5a5' },
                    ]}
                  >
                    {vpnConnected ? 'Connected' : vpn?.status || 'Disconnected'}
                  </Text>
                </View>
              </View>

              <View style={styles.kvGrid}>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Public IP</Text>
                  <Text style={styles.kvVal}>{vpn?.public_ip || vpn?.ip || '—'}</Text>
                </View>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Location</Text>
                  <Text numberOfLines={1} style={styles.kvVal}>
                    {locationLabel}
                  </Text>
                </View>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Provider &amp; Uptime</Text>
                  <Text numberOfLines={1} style={styles.kvVal}>
                    {vpn?.provider || vpn?.vpn_name || 'WireGuard'} · {formatUptime(vpn?.connected_seconds)}
                  </Text>
                </View>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Torrent Engine</Text>
                  <Text style={styles.kvVal}>
                    {vpn?.engines?.torrent_engine ? 'Ready via VPN' : 'Stopped'}
                  </Text>
                </View>
              </View>

              <View style={styles.trafficBox}>
                <View style={styles.trafficHeader}>
                  <Text style={styles.kvLabel}>VPN Data Used</Text>
                  <Text style={styles.trafficMeta}>
                    {vpn?.traffic?.interface ? `${vpn.traffic.interface} · ` : ''}
                    {vpn?.traffic?.session_total_bytes &&
                    vpn.traffic.session_total_bytes !== vpn.traffic.total_bytes
                      ? `Session ${formatBytes(vpn.traffic.session_total_bytes)}`
                      : 'Lifetime'}
                  </Text>
                </View>
                <View style={styles.trafficRow}>
                  <View style={styles.trafficCell}>
                    <Text style={styles.kvLabel}>Total</Text>
                    <Text numberOfLines={1} style={styles.trafficVal}>
                      {formatBytes(vpn?.traffic?.total_bytes)}
                    </Text>
                  </View>
                  <View style={[styles.trafficCell, styles.trafficIn]}>
                    <Text style={[styles.kvLabel, { color: '#6ee7b7' }]}>↓ In</Text>
                    <Text numberOfLines={1} style={[styles.trafficVal, { color: '#a7f3d0' }]}>
                      {formatBytes(vpn?.traffic?.rx_bytes)}
                    </Text>
                    {Number(vpn?.traffic?.rx_rate_bps || 0) > 0 && (
                      <Text numberOfLines={1} style={styles.trafficRate}>
                        {formatSpeed(vpn?.traffic?.rx_rate_bps)}
                      </Text>
                    )}
                  </View>
                  <View style={[styles.trafficCell, styles.trafficOut]}>
                    <Text style={[styles.kvLabel, { color: '#bbf7d0' }]}>↑ Out</Text>
                    <Text numberOfLines={1} style={[styles.trafficVal, { color: '#dcfce7' }]}>
                      {formatBytes(vpn?.traffic?.tx_bytes)}
                    </Text>
                    {Number(vpn?.traffic?.tx_rate_bps || 0) > 0 && (
                      <Text numberOfLines={1} style={styles.trafficRate}>
                        {formatSpeed(vpn?.traffic?.tx_rate_bps)}
                      </Text>
                    )}
                  </View>
                </View>
              </View>
            </View>

            {/* Server Disk Space */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionTop}>
                <View style={styles.sectionTitleRow}>
                  <HardDrive size={16} color="#86efac" />
                  <Text style={styles.sectionTitle}>Server Disk Space</Text>
                </View>
                <Text style={styles.freeHeadline}>
                  {totalBytes > 0 ? `${formatBytes(freeBytes)} free` : '—'}
                </Text>
              </View>

              <View style={styles.diskTrack}>
                <View
                  style={[
                    styles.diskFill,
                    {
                      width: totalBytes > 0 ? `${Math.max(2, usedPct)}%` : '0%',
                      backgroundColor: usedPct >= 90 ? '#ef4444' : '#4ade80',
                    },
                  ]}
                />
              </View>

              <View style={styles.diskMetaRow}>
                <Text style={styles.diskMetaText}>
                  {totalBytes > 0
                    ? `${formatBytes(usedBytes)} / ${formatBytes(totalBytes)} (${Math.round(percentFree)}% free)`
                    : 'Storage metrics unavailable'}
                </Text>
              </View>

              <View style={styles.kvGrid}>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Library Titles</Text>
                  <Text style={styles.kvVal}>{health?.media_count ?? 0}</Text>
                </View>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Local Videos</Text>
                  <Text style={styles.kvVal}>
                    {breakdown?.videos_count != null
                      ? `${breakdown.videos_count} (${formatBytes(breakdown.videos_bytes)})`
                      : '—'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Telemetry Row */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionTop}>
                <View style={styles.sectionTitleRow}>
                  <Activity size={16} color="#bbf7d0" />
                  <Text style={styles.sectionTitle}>Server Telemetry</Text>
                </View>
                <View style={styles.ssePill}>
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor:
                          sseState === 'live'
                            ? '#34d399'
                            : sseState === 'polling'
                            ? '#fbbf24'
                            : '#a1a1aa',
                      },
                    ]}
                  />
                  <Text style={styles.ssePillText}>{sseLabel}</Text>
                </View>
              </View>

              <View style={styles.kvGrid}>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>CPU</Text>
                  <Text style={styles.kvVal}>
                    {typeof health?.system?.cpu_percent === 'number' && Number.isFinite(health.system.cpu_percent)
                      ? `${health.system.cpu_percent.toFixed(0)}%`
                      : '—'}
                  </Text>
                </View>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>RAM</Text>
                  <Text style={styles.kvVal}>
                    {typeof health?.system?.ram_used_gb === 'number' &&
                    typeof health?.system?.ram_total_gb === 'number' &&
                    Number.isFinite(health.system.ram_used_gb) &&
                    Number.isFinite(health.system.ram_total_gb) &&
                    health.system.ram_total_gb > 0
                      ? `${health.system.ram_used_gb.toFixed(1)} / ${health.system.ram_total_gb.toFixed(0)} GB`
                      : '—'}
                  </Text>
                </View>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Live Transfers</Text>
                  <Text style={styles.kvVal}>{activeTransferCount}</Text>
                </View>
                <View style={styles.kvCell}>
                  <Text style={styles.kvLabel}>Server Uptime</Text>
                  <Text style={styles.kvVal}>{formatUptime(health?.uptime_seconds)}</Text>
                </View>
              </View>
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity
              onPress={onRefresh}
              disabled={refreshing}
              style={[styles.refreshBtn, refreshing && { opacity: 0.65 }]}
            >
              {refreshing ? (
                <ActivityIndicator size="small" color="#09090b" />
              ) : (
                <RefreshCw size={14} color="#09090b" />
              )}
              <Text style={styles.refreshText}>{refreshing ? 'Checking...' : 'Refresh Now'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onClose} style={styles.closeFooterBtn}>
              <Text style={styles.closeFooterText}>Close</Text>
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
    backgroundColor: 'rgba(2,6,23,0.8)',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    borderRadius: 24,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.25)',
    maxHeight: '86%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(134,239,172,0.14)',
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(134,239,172,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: '#f8fafc', fontSize: 15.5, fontFamily: FONTS.extrabold, letterSpacing: -0.2 },
  sub: { color: '#94a3b8', fontSize: 11, fontFamily: FONTS.medium, marginTop: 1, ...TABULAR_NUMS },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexShrink: 1 },
  body: { padding: 14, gap: 12, paddingBottom: 18 },
  sectionCard: {
    borderRadius: 17,
    backgroundColor: '#1a1d20',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    padding: 13,
    gap: 10,
  },
  sectionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  sectionTitle: { color: '#f4f4f5', fontSize: 13.5, fontWeight: '800' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusPillOk: {
    backgroundColor: 'rgba(16,185,129,0.16)',
    borderColor: 'rgba(52,211,153,0.4)',
  },
  statusPillOff: {
    backgroundColor: 'rgba(239,68,68,0.16)',
    borderColor: 'rgba(248,113,113,0.4)',
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusPillText: { fontSize: 11, fontWeight: '800' },
  freeHeadline: { color: '#bbf7d0', fontSize: 12.5, fontFamily: FONTS.extrabold, ...TABULAR_NUMS },
  diskTrack: {
    height: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  diskFill: { height: '100%', borderRadius: 999 },
  diskMetaRow: { flexDirection: 'row', justifyContent: 'space-between' },
  diskMetaText: { color: '#a1a1aa', fontSize: 11.5, fontFamily: FONTS.semibold, ...TABULAR_NUMS },
  kvGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  kvCell: {
    width: '48%',
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.03)',
    gap: 2,
  },
  kvLabel: { color: '#71717a', fontSize: 10, fontFamily: FONTS.bold, textTransform: 'uppercase' },
  kvVal: { color: '#e4e4e7', fontSize: 12, fontFamily: FONTS.bold, ...TABULAR_NUMS },
  trafficBox: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    paddingTop: 10,
    gap: 7,
  },
  trafficHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  trafficMeta: { color: '#a1a1aa', fontSize: 10.5, fontWeight: '600' },
  trafficRow: { flexDirection: 'row', gap: 7 },
  trafficCell: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    gap: 2,
  },
  trafficIn: {
    backgroundColor: 'rgba(16,185,129,0.09)',
    borderColor: 'rgba(52,211,153,0.22)',
  },
  trafficOut: {
    backgroundColor: 'rgba(14,165,233,0.09)',
    borderColor: 'rgba(134,239,172,0.22)',
  },
  trafficVal: { color: '#f4f4f5', fontSize: 12, fontWeight: '800' },
  trafficRate: { color: '#a1a1aa', fontSize: 10, fontWeight: '600' },
  ssePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  ssePillText: { color: '#d4d4d8', fontSize: 10, fontWeight: '800' },
  footer: {
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  refreshBtn: {
    flex: 1,
    height: 42,
    borderRadius: 13,
    backgroundColor: '#86efac',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  refreshText: { color: '#090a0b', fontSize: 13, fontWeight: '800' },
  closeFooterBtn: {
    height: 42,
    paddingHorizontal: 18,
    borderRadius: 13,
    backgroundColor: '#1a1d20',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeFooterText: { color: '#e4e4e7', fontSize: 13, fontWeight: '700' },
});
