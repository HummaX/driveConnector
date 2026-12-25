import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight, Folder, FolderPlus, X } from 'lucide-react-native';
import { DriveBrowserItem } from '../../types';
import { api } from '../../services/api';
import { driveStyles as styles } from './driveStyles';

interface DriveMoveSheetProps {
  visible: boolean;
  accountId: string;
  item: DriveBrowserItem | null;
  items?: DriveBrowserItem[];
  currentFolderId: string;
  onClose: () => void;
  onMoved: (targetName: string) => void;
  onNotify: (msg: string) => void;
}

export const DriveMoveSheet: React.FC<DriveMoveSheetProps> = ({
  visible,
  accountId,
  item,
  items,
  currentFolderId,
  onClose,
  onMoved,
  onNotify,
}) => {
  const insets = useSafeAreaInsets();
  const targets = useMemo(() => (items && items.length > 0 ? items : item ? [item] : []), [items, item]);
  const targetKey = useMemo(() => targets.map((t) => t.id).sort().join(','), [targets]);
  const targetIds = useMemo(() => new Set(targets.map((t) => t.id)), [targets]);
  const seqRef = useRef(0);
  const [crumbs, setCrumbs] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [folders, setFolders] = useState<DriveBrowserItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [moving, setMoving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const activeFolder = crumbs[crumbs.length - 1] || { id: 'root', name: 'My Drive' };

  const loadFolders = useCallback(
    async (folderId: string) => {
      if (!accountId) return;
      const seq = ++seqRef.current;
      setLoading(true);
      try {
        const res = await api.browseDriveAccount(accountId, folderId, '', {
          view: 'my_drive',
          fileType: 'folders',
          fetchAll: true,
        });
        if (seq !== seqRef.current) return;
        setFolders((res.items || []).filter((f) => f.is_folder && !targetIds.has(f.id)));
      } catch (err) {
        if (seq !== seqRef.current) return;
        onNotify(err instanceof Error ? err.message : 'Failed to load folders');
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [accountId, targetIds, onNotify]
  );

  useEffect(() => {
    if (!visible || !targetKey) return;
    setCrumbs([{ id: 'root', name: 'My Drive' }]);
    setCreating(false);
    setNewName('');
    loadFolders('root');
  }, [visible, targetKey, loadFolders]);

  if (!visible || targets.length === 0) return null;

  const handleCreate = async () => {
    const clean = newName.trim();
    if (!clean) return;
    try {
      const created = await api.createDriveFolder(accountId, clean, activeFolder.id);
      setNewName('');
      setCreating(false);
      setCrumbs((prev) => [...prev, { id: created.id, name: created.name }]);
      loadFolders(created.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Create folder failed');
    }
  };

  const handleMove = async () => {
    setMoving(true);
    try {
      if (targets.length === 1) {
        await api.moveDriveFile(accountId, targets[0].id, activeFolder.id, currentFolderId);
      } else {
        await api.batchDriveAction(accountId, {
          action: 'move',
          fileIds: targets.map((t) => t.id),
          targetFolderId: activeFolder.id,
          sourceFolderId: currentFolderId,
        });
      }
      onMoved(activeFolder.name);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Move failed');
    } finally {
      setMoving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent={false} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheetCard, { maxHeight: '78%', paddingBottom: Math.max(insets.bottom + 14, 24) }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={styles.sheetTitle}>
                {targets.length === 1 ? `Move "${targets[0].name}"` : `Move ${targets.length} Items`}
              </Text>
              <Text style={styles.sheetSub}>Select destination folder</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.iconBtn}>
              <X size={16} color="#cbd5e1" />
            </TouchableOpacity>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
            {crumbs.map((c, idx) => (
              <React.Fragment key={c.id}>
                {idx > 0 && <ChevronRight size={13} color="#64748b" />}
                <TouchableOpacity
                  onPress={() => {
                    const next = crumbs.slice(0, idx + 1);
                    setCrumbs(next);
                    loadFolders(next[next.length - 1].id);
                  }}
                  style={[styles.crumbChip, idx === crumbs.length - 1 && styles.crumbChipActive]}
                >
                  <Text style={[styles.crumbText, idx === crumbs.length - 1 && styles.crumbTextActive]}>
                    {c.name}
                  </Text>
                </TouchableOpacity>
              </React.Fragment>
            ))}
          </ScrollView>

          <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 7, paddingVertical: 4 }}>
            {loading ? (
              <ActivityIndicator color="#60a5fa" style={{ paddingVertical: 28 }} />
            ) : folders.length === 0 ? (
              <Text style={[styles.emptySub, { paddingVertical: 22 }]}>
                No subfolders inside {activeFolder.name}
              </Text>
            ) : (
              folders.map((f) => (
                <TouchableOpacity
                  key={f.id}
                  onPress={() => {
                    setCrumbs((prev) => [...prev, { id: f.id, name: f.name }]);
                    loadFolders(f.id);
                  }}
                  style={styles.sheetBtn}
                >
                  <Folder size={16} color="#fbbf24" />
                  <Text numberOfLines={1} style={[styles.sheetBtnText, { flex: 1 }]}>
                    {f.name}
                  </Text>
                  <ChevronRight size={15} color="#64748b" />
                </TouchableOpacity>
              ))
            )}
          </ScrollView>

          {creating && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={newName}
                onChangeText={setNewName}
                placeholder="New folder name..."
                placeholderTextColor="#64748b"
                style={[styles.inputField, { flex: 1, paddingVertical: 8 }]}
                autoFocus
              />
              <TouchableOpacity onPress={handleCreate} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Add</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.headerRow}>
            <TouchableOpacity onPress={() => setCreating((v) => !v)} style={styles.cancelBtn}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <FolderPlus size={14} color="#fbbf24" />
                <Text style={styles.cancelBtnText}>New Folder</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={moving || activeFolder.id === currentFolderId}
              onPress={handleMove}
              style={[
                styles.primaryBtn,
                (moving || activeFolder.id === currentFolderId) && { opacity: 0.45 },
              ]}
            >
              <Text style={styles.primaryBtnText}>
                {moving ? 'Moving...' : `Move to ${activeFolder.name}`}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};
