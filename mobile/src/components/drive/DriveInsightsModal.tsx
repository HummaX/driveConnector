import React, { useCallback, useEffect, useState } from 'react';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CopyCheck, Film, HardDrive, Play, RefreshCw, Trash2, X } from 'lucide-react-native';
import { DriveBrowserItem, DriveStorageInsightsData } from '../../types';
import { api } from '../../services/api';
import { formatBytes } from '../../utils/format';
import { formatDriveDate, isDriveVideo } from './driveUtils';
import { driveStyles as styles } from './driveStyles';

interface DriveInsightsModalProps {
  visible: boolean;
  accountScope: string;
  onClose: () => void;
  onPlayItem: (item: DriveBrowserItem) => void;
  onTrashItem: (item: DriveBrowserItem) => Promise<void>;
  onNotify: (msg: string) => void;
}

const CAT_COLORS: Record<string, string> = {
  videos: '#60a5fa',
  images: '#34d399',
  audio: '#a78bfa',
  documents: '#38bdf8',
  other: '#71717a',
};

export const DriveInsightsModal: React.FC<DriveInsightsModalProps> = ({
  visible,
  accountScope,
  onClose,
  onPlayItem,
  onTrashItem,
  onNotify,
}) => {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<DriveStorageInsightsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'largest' | 'duplicates'>('largest');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getDriveStorageInsights(accountScope || 'all');
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to analyze Drive storage');
    } finally {
      setLoading(false);
    }
  }, [accountScope, onNotify]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  if (!visible) return null;

  const cq = data?.combined_quota;
  const totalCatBytes = Math.max(
    1,
    (data?.categories || []).reduce((s, c) => s + Number(c.bytes || 0), 0)
  );

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent={false} onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheetCard, { maxHeight: '88%', paddingBottom: Math.max(insets.bottom + 14, 24) }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sheetTitle}>Storage Insights</Text>
              <Text style={styles.sheetSub}>Large files, quotas &amp; exact duplicate finder</Text>
            </View>
            <TouchableOpacity onPress={load} style={styles.iconBtn}>
              <RefreshCw size={15} color="#60a5fa" />
            </TouchableOpacity>
            <TouchableOpacity onPress={onClose} style={styles.iconBtn}>
              <X size={16} color="#cbd5e1" />
            </TouchableOpacity>
          </View>

          {loading && !data ? (
            <View style={{ paddingVertical: 40, alignItems: 'center', gap: 10 }}>
              <ActivityIndicator size="large" color="#60a5fa" />
              <Text style={styles.sheetSub}>Scanning connected Drives...</Text>
            </View>
          ) : data && cq ? (
            <ScrollView nestedScrollEnabled showsVerticalScrollIndicator contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
              {/* Combined Quota Summary */}
              <View style={local.kpiGrid}>
                <View style={local.kpiCard}>
                  <View style={local.kpiTop}>
                    <HardDrive size={14} color="#60a5fa" />
                    <Text style={local.kpiLabel}>USED</Text>
                  </View>
                  <Text style={local.kpiVal}>{formatBytes(cq.usage_bytes)}</Text>
                  <Text style={local.kpiSub}>
                    of {formatBytes(cq.limit_bytes)} ({cq.percent_used}%)
                  </Text>
                </View>
                <View style={local.kpiCard}>
                  <View style={local.kpiTop}>
                    <CopyCheck size={14} color="#fbbf24" />
                    <Text style={local.kpiLabel}>DUPLICATES</Text>
                  </View>
                  <Text style={[local.kpiVal, { color: '#fde68a' }]}>
                    {formatBytes(data.duplicate_reclaimable_bytes)}
                  </Text>
                  <Text style={local.kpiSub}>{data.duplicate_groups.length} groups found</Text>
                </View>
              </View>

              {/* Category Bar */}
              <View style={local.box}>
                <Text style={local.sectionHead}>BY CATEGORY</Text>
                <View style={local.barTrack}>
                  {data.categories
                    .filter((c) => c.bytes > 0)
                    .map((c) => (
                      <View
                        key={c.category}
                        style={{
                          width: `${Math.max(3, (c.bytes / totalCatBytes) * 100)}%`,
                          height: '100%',
                          backgroundColor: CAT_COLORS[c.category] || '#71717a',
                        }}
                      />
                    ))}
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {data.categories.map((c) => (
                    <View key={c.category} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <View style={[local.dot, { backgroundColor: CAT_COLORS[c.category] || '#71717a' }]} />
                      <Text style={local.legendText}>
                        {c.category}: {formatBytes(c.bytes)}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>

              {/* Tab Switcher */}
              <View style={local.tabRow}>
                <TouchableOpacity
                  onPress={() => setTab('largest')}
                  style={[local.tabBtn, tab === 'largest' && local.tabBtnActive]}
                >
                  <Text style={[local.tabText, tab === 'largest' && local.tabTextActive]}>
                    Largest ({data.largest_files.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setTab('duplicates')}
                  style={[local.tabBtn, tab === 'duplicates' && local.tabBtnActive]}
                >
                  <Text style={[local.tabText, tab === 'duplicates' && local.tabTextActive]}>
                    Duplicates ({data.duplicate_groups.length})
                  </Text>
                </TouchableOpacity>
              </View>

              {tab === 'largest' ? (
                <View style={{ gap: 8 }}>
                  {data.largest_files.slice(0, 20).map((f) => (
                    <View key={`${f.account_id}-${f.id}`} style={local.itemRow}>
                      <Film size={16} color="#60a5fa" />
                      <View style={{ flex: 1 }}>
                        <Text numberOfLines={1} style={local.itemName}>{f.name}</Text>
                        <Text numberOfLines={1} style={local.itemMeta}>
                          {formatBytes(f.size)} · {formatDriveDate(f.modified_time)}
                          {f.account_email ? ` · ${f.account_email.split('@')[0]}` : ''}
                        </Text>
                      </View>
                      {isDriveVideo(f) && (
                        <TouchableOpacity
                          onPress={() => {
                            onClose();
                            onPlayItem(f);
                          }}
                          style={local.smallBtn}
                        >
                          <Play size={13} color="#60a5fa" />
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        onPress={async () => {
                          await onTrashItem(f);
                          load();
                        }}
                        style={[local.smallBtn, { borderColor: 'rgba(248,113,113,0.3)' }]}
                      >
                        <Trash2 size={13} color="#f87171" />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              ) : data.duplicate_groups.length === 0 ? (
                <View style={[local.box, { alignItems: 'center', paddingVertical: 20 }]}>
                  <Text style={local.itemName}>No exact duplicates found</Text>
                  <Text style={local.itemMeta}>Your connected Google Drives look clean.</Text>
                </View>
              ) : (
                <View style={{ gap: 10 }}>
                  {data.duplicate_groups.slice(0, 20).map((grp) => (
                    <View key={grp.signature} style={local.box}>
                      <Text numberOfLines={1} style={local.itemName}>{grp.name}</Text>
                      <Text style={[local.itemMeta, { color: '#fde68a' }]}>
                        {grp.count} copies · Reclaim {formatBytes(grp.reclaimable_bytes)}
                      </Text>
                      {grp.items.map((copy, idx) => (
                        <View key={`${copy.account_id}-${copy.id}`} style={local.dupRow}>
                          <View style={{ flex: 1 }}>
                            <Text numberOfLines={1} style={local.itemMeta}>
                              {idx === 0 ? '★ Keep Latest' : `Copy #${idx + 1}`} · {copy.account_email || copy.account_id}
                            </Text>
                          </View>
                          <TouchableOpacity
                            onPress={async () => {
                              await onTrashItem(copy);
                              load();
                            }}
                            style={[local.smallBtn, { borderColor: 'rgba(248,113,113,0.35)' }]}
                          >
                            <Trash2 size={12} color="#f87171" />
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

const local = StyleSheet.create({
  kpiGrid: { flexDirection: 'row', gap: 10 },
  kpiCard: {
    flex: 1,
    padding: 12,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 3,
  },
  kpiTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kpiLabel: { color: '#94a3b8', fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  kpiVal: { color: '#f8fafc', fontSize: 18, fontWeight: '800' },
  kpiSub: { color: '#94a3b8', fontSize: 10.5 },
  box: {
    padding: 12,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 8,
  },
  sectionHead: { color: '#60a5fa', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  barTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
    flexDirection: 'row',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: '#d4d4d8', fontSize: 11, textTransform: 'capitalize' },
  tabRow: { flexDirection: 'row', gap: 8 },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  tabBtnActive: { backgroundColor: '#60a5fa', borderColor: '#60a5fa' },
  tabText: { color: '#cbd5e1', fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: '#090a0b', fontWeight: '800' },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  itemName: { color: '#f8fafc', fontSize: 12.5, fontWeight: '700' },
  itemMeta: { color: '#94a3b8', fontSize: 11 },
  dupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  smallBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
});
