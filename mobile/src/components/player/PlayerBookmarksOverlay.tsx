import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Bookmark, Plus, Trash2, X } from 'lucide-react-native';
import { PlayerLaunchRequest } from '../../types';
import { api } from '../../services/api';
import { formatDuration } from '../../utils/format';

export interface VideoTimestampBookmark {
  id: string;
  timeSec: number;
  label: string;
  createdAt: number;
}

export function buildBookmarkVideoKey(req: PlayerLaunchRequest | null): string {
  if (!req) return '';
  if (req.videoId && req.videoId.trim()) return req.videoId.trim().slice(0, 140);
  const title = (req.title || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return title ? `title:${title.slice(0, 120)}` : '';
}

export function useVideoBookmarks(request: PlayerLaunchRequest | null) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<VideoTimestampBookmark[]>([]);
  const itemsRef = useRef<VideoTimestampBookmark[]>([]);
  const dirtyRef = useRef(false);
  const videoKey = buildBookmarkVideoKey(request);

  itemsRef.current = items;

  useEffect(() => {
    setOpen(false);
    setItems([]);
    itemsRef.current = [];
    dirtyRef.current = false;
    if (!videoKey) return;
    let active = true;
    api
      .getVideoBookmarks(videoKey)
      .then((res) => {
        if (active && !dirtyRef.current && Array.isArray(res?.bookmarks)) {
          itemsRef.current = res.bookmarks;
          setItems(res.bookmarks);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [videoKey]);

  const addBookmark = useCallback(
    (timeSec: number, rawLabel = '') => {
      if (!videoKey) return;
      dirtyRef.current = true;
      const cleanSec = Math.max(0, Math.round(timeSec));
      const nextItem: VideoTimestampBookmark = {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timeSec: cleanSec,
        label: rawLabel.trim().slice(0, 80) || `Scene ${formatDuration(cleanSec) || '0:00'}`,
        createdAt: Date.now(),
      };
      const next = [...itemsRef.current.filter((b) => Math.abs(b.timeSec - cleanSec) > 1), nextItem]
        .sort((a, b) => a.timeSec - b.timeSec)
        .slice(0, 50);
      itemsRef.current = next;
      setItems(next);
      api.saveVideoBookmarks(videoKey, next).catch(() => {});
    },
    [videoKey]
  );

  const removeBookmark = useCallback(
    (id: string) => {
      if (!videoKey) return;
      dirtyRef.current = true;
      const next = itemsRef.current.filter((b) => b.id !== id);
      itemsRef.current = next;
      setItems(next);
      api.saveVideoBookmarks(videoKey, next).catch(() => {});
    },
    [videoKey]
  );

  return { open, setOpen, items, addBookmark, removeBookmark };
}

interface PlayerBookmarksOverlayProps {
  currentTime: number;
  items: VideoTimestampBookmark[];
  onAdd: (timeSec: number, label: string) => void;
  onRemove: (id: string) => void;
  onJump: (timeSec: number) => void;
  onClose: () => void;
}

export const PlayerBookmarksOverlay: React.FC<PlayerBookmarksOverlayProps> = ({
  currentTime,
  items,
  onAdd,
  onRemove,
  onJump,
  onClose,
}) => {
  const [label, setLabel] = useState('');
  const curLabel = formatDuration(currentTime) || '0:00';

  const handleSave = () => {
    onAdd(currentTime, label);
    setLabel('');
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.backdrop}
    >
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={styles.card}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Bookmark size={16} color="#c4b5fd" />
            <Text style={styles.title}>Bookmarks ({items.length})</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close bookmarks">
            <X size={16} color="#a1a1aa" />
          </TouchableOpacity>
        </View>

        <View style={styles.addRow}>
          <TextInput
            value={label}
            onChangeText={setLabel}
            placeholder={`Optional note at ${curLabel}...`}
            placeholderTextColor="#71717a"
            style={styles.input}
            returnKeyType="done"
            onSubmitEditing={handleSave}
          />
          <TouchableOpacity onPress={handleSave} style={styles.saveBtn} activeOpacity={0.85}>
            <Plus size={14} color="#09090b" />
            <Text style={styles.saveBtnText}>Save {curLabel}</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          overScrollMode="always"
          keyboardShouldPersistTaps="handled"
        >
          {items.length === 0 ? (
            <Text style={styles.empty}>No bookmarks yet — tap Save {curLabel} to mark this moment.</Text>
          ) : (
            items.map((bm) => (
              <View key={bm.id} style={styles.row}>
                <TouchableOpacity style={styles.rowMain} onPress={() => onJump(bm.timeSec)} activeOpacity={0.8}>
                  <View style={styles.timeBadge}>
                    <Text style={styles.timeBadgeText}>{formatDuration(bm.timeSec) || '0:00'}</Text>
                  </View>
                  <Text style={styles.rowLabel} numberOfLines={1}>{bm.label}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => onRemove(bm.id)} style={styles.delBtn} hitSlop={8}>
                  <Trash2 size={14} color="#f87171" />
                </TouchableOpacity>
              </View>
            ))
          )}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'center', alignItems: 'center', padding: 14, zIndex: 32 },
  card: { width: '100%', maxWidth: 420, maxHeight: '88%', backgroundColor: '#11111a', borderRadius: 20, borderWidth: 1, borderColor: 'rgba(167,139,250,0.28)', padding: 14, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: '#fafafa', fontSize: 15, fontWeight: '800' },
  closeBtn: { width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, height: 38, borderRadius: 10, paddingHorizontal: 11, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', color: '#fafafa', fontSize: 12.5 },
  saveBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 38, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#e4e4e7' },
  saveBtnText: { color: '#09090b', fontSize: 12, fontWeight: '800' },
  scroll: { flexShrink: 1 },
  list: { gap: 7, paddingBottom: 4 },
  empty: { color: '#a1a1aa', fontSize: 12, textAlign: 'center', paddingVertical: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  timeBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, backgroundColor: 'rgba(139,92,246,0.24)', borderWidth: 1, borderColor: 'rgba(167,139,250,0.45)' },
  timeBadgeText: { color: '#ddd6fe', fontSize: 11.5, fontWeight: '800' },
  rowLabel: { flex: 1, color: '#f4f4f5', fontSize: 13, fontWeight: '600' },
  delBtn: { padding: 6 },
});
