import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { Globe, HardDriveDownload, Link2, Lock, Share2, Shield, X } from 'lucide-react-native';
import { DriveBrowserItem, DriveSharingInfo } from '../../types';
import { api } from '../../services/api';
import { formatBytes, formatDuration } from '../../utils/format';
import { formatDriveDate, isDriveVideo } from './driveUtils';
import { driveStyles as styles } from './driveStyles';

interface DriveDetailsSheetProps {
  visible: boolean;
  accountId: string;
  item: DriveBrowserItem | null;
  canVault?: boolean;
  onClose: () => void;
  onImportToServer: (item: DriveBrowserItem, isHidden?: boolean) => void;
  onNotify: (msg: string) => void;
}

export const DriveDetailsSheet: React.FC<DriveDetailsSheetProps> = ({
  visible,
  accountId,
  item,
  canVault = false,
  onClose,
  onImportToServer,
  onNotify,
}) => {
  const insets = useSafeAreaInsets();
  const [details, setDetails] = useState<DriveBrowserItem | null>(null);
  const [sharing, setSharing] = useState<DriveSharingInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || !item || !accountId) return;
    let alive = true;
    setLoading(true);
    setDetails(item);
    setSharing(null);
    Promise.all([
      api.getDriveFileDetails(accountId, item.id).catch(() => item),
      api.getDriveFileSharing(accountId, item.id).catch(() => null),
    ]).then(([det, shr]) => {
      if (!alive) return;
      setDetails({ ...item, ...det });
      setSharing(shr);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [visible, accountId, item]);

  if (!visible || !item) return null;
  const active = details || item;

  const toggleAnyoneLink = async (enabled: boolean, role: 'reader' | 'commenter' | 'writer' = 'reader') => {
    setSaving(true);
    try {
      const updated = await api.updateDriveFileSharing(accountId, active.id, enabled, role);
      setSharing(updated);
      onNotify(enabled ? 'Anyone with link can view' : 'Link set to private');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update sharing');
    } finally {
      setSaving(false);
    }
  };

  const handleShareLink = () => {
    const url = sharing?.web_view_link || active.web_view_link;
    if (!url) {
      onNotify('Link unavailable');
      return;
    }
    Share.share({ message: url, title: active.name }).catch(() => {});
  };

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent={false} onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheetCard, { maxHeight: '84%', paddingBottom: Math.max(insets.bottom + 14, 24) }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={styles.sheetTitle}>
                {active.name}
              </Text>
              <Text style={styles.sheetSub}>
                {active.is_folder ? 'Folder' : formatBytes(active.size)} · {active.mime_type}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.iconBtn}>
              <X size={16} color="#cbd5e1" />
            </TouchableOpacity>
          </View>

          <ScrollView nestedScrollEnabled showsVerticalScrollIndicator contentContainerStyle={{ gap: 12, paddingBottom: 16 }}>
            {/* Link Sharing Card */}
            <View style={local.box}>
              <View style={local.rowBetween}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Link2 size={15} color="#60a5fa" />
                  <Text style={local.sectionHead}>LINK SHARING</Text>
                </View>
                {loading && <ActivityIndicator size="small" color="#60a5fa" />}
              </View>

              {sharing ? (
                <>
                  <View style={local.toggleRow}>
                    {sharing.anyone_access ? (
                      <Globe size={16} color="#38bdf8" />
                    ) : (
                      <Shield size={16} color="#94a3b8" />
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={local.rowTitle}>
                        {sharing.anyone_access ? 'Anyone with the link' : 'Restricted (Private)'}
                      </Text>
                      <Text style={local.rowSub}>
                        {sharing.anyone_access
                          ? `Access: ${sharing.anyone_role || 'reader'}`
                          : 'Only explicit people can access'}
                      </Text>
                    </View>
                    <Switch
                      disabled={saving}
                      value={sharing.anyone_access}
                      onValueChange={(v) => toggleAnyoneLink(v, sharing.anyone_role || 'reader')}
                      trackColor={{ false: '#27272a', true: '#22c55e' }}
                      thumbColor="#ffffff"
                    />
                  </View>

                  {sharing.anyone_access && (
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {(['reader', 'commenter', 'writer'] as const).map((r) => {
                        const isCur = sharing.anyone_role === r;
                        return (
                          <TouchableOpacity
                            key={r}
                            disabled={saving}
                            onPress={() => toggleAnyoneLink(true, r)}
                            style={[local.roleChip, isCur && local.roleChipActive]}
                          >
                            <Text style={[local.roleChipText, isCur && { color: '#090a0b' }]}>
                              {r === 'reader' ? 'Viewer' : r === 'writer' ? 'Editor' : 'Comment'}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}

                  <TouchableOpacity onPress={handleShareLink} style={styles.primaryBtn}>
                    <Share2 size={14} color="#090a0b" />
                    <Text style={styles.primaryBtnText}>Share Google Drive Link</Text>
                  </TouchableOpacity>
                </>
              ) : !loading ? (
                <Text style={local.rowSub}>Sharing details unavailable for this item.</Text>
              ) : null}
            </View>

            {/* Quick Server & Vault Import */}
            {!active.is_folder && (
              <View style={{ gap: 8 }}>
                <TouchableOpacity
                  onPress={() => {
                    onClose();
                    onImportToServer(active, false);
                  }}
                  style={styles.sheetBtn}
                >
                  <HardDriveDownload size={16} color="#60a5fa" />
                  <Text style={styles.sheetBtnText}>Save to Server Library</Text>
                </TouchableOpacity>
                {canVault && isDriveVideo(active) && (
                  <TouchableOpacity
                    onPress={() => {
                      onClose();
                      onImportToServer(active, true);
                    }}
                    style={[styles.sheetBtn, { borderColor: 'rgba(192,132,252,0.4)', backgroundColor: 'rgba(139,92,246,0.14)' }]}
                  >
                    <Lock size={16} color="#d8b4fe" />
                    <Text style={[styles.sheetBtnText, { color: '#e9d5ff' }]}>Save to Private Vault</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Metadata Details */}
            <View style={local.box}>
              <Text style={local.sectionHead}>DETAILS</Text>
              {active.width && active.height ? (
                <View style={local.metaRow}>
                  <Text style={local.metaKey}>Resolution</Text>
                  <Text style={local.metaVal}>{active.width} × {active.height}</Text>
                </View>
              ) : null}
              {active.duration_ms ? (
                <View style={local.metaRow}>
                  <Text style={local.metaKey}>Duration</Text>
                  <Text style={local.metaVal}>{formatDuration(active.duration_ms / 1000)}</Text>
                </View>
              ) : null}
              <View style={local.metaRow}>
                <Text style={local.metaKey}>Modified</Text>
                <Text style={local.metaVal}>{formatDriveDate(active.modified_time) || '—'}</Text>
              </View>
              {active.owner_email || active.owner_name ? (
                <View style={local.metaRow}>
                  <Text style={local.metaKey}>Owner</Text>
                  <Text numberOfLines={1} style={local.metaVal}>{active.owner_name || active.owner_email}</Text>
                </View>
              ) : null}
              {active.account_email ? (
                <View style={local.metaRow}>
                  <Text style={local.metaKey}>Account</Text>
                  <Text numberOfLines={1} style={[local.metaVal, { color: '#60a5fa' }]}>{active.account_email}</Text>
                </View>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const local = StyleSheet.create({
  box: {
    padding: 13,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionHead: { color: '#60a5fa', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowTitle: { color: '#f8fafc', fontSize: 13, fontWeight: '700' },
  rowSub: { color: '#94a3b8', fontSize: 11 },
  roleChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  roleChipActive: { backgroundColor: '#60a5fa', borderColor: '#60a5fa' },
  roleChipText: { color: '#d4d4d8', fontSize: 11.5, fontWeight: '700' },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  metaKey: { color: '#94a3b8', fontSize: 12 },
  metaVal: { color: '#f4f4f5', fontSize: 12, fontWeight: '600', maxWidth: '68%' },
});
