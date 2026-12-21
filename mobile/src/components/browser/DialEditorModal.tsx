import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { X } from 'lucide-react-native';
import { normalizeSpeedDialUrl, SpeedDialItem } from '../../utils/browserConfig';
import { DIAL_COLORS, getHostLabel } from './browserTypes';
import { modalStyles as styles } from './browserModalStyles';

interface DialEditorModalProps {
  visible: boolean;
  onClose: () => void;
  onAddSpeedDial: (dial: Omit<SpeedDialItem, 'id' | 'short'>) => void;
  onNotify: (msg: string) => void;
}

export const DialEditorModal: React.FC<DialEditorModalProps> = ({
  visible,
  onClose,
  onAddSpeedDial,
  onNotify,
}) => {
  const [dialLabel, setDialLabel] = useState('');
  const [dialUrl, setDialUrl] = useState('');
  const [dialFolder, setDialFolder] = useState('Videos');
  const [dialColor, setDialColor] = useState('#a855f7');

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ width: '100%' }}>
          <View style={styles.sheetCard}>
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 12 }}
            >
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>Add Speed Dial Site</Text>
                <TouchableOpacity onPress={onClose} hitSlop={10} style={styles.closeIconBtn}>
                  <X size={18} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={styles.dialFormField}>
                <Text style={styles.dialFormLabel}>Site Name</Text>
                <TextInput
                  value={dialLabel}
                  onChangeText={setDialLabel}
                  placeholder="e.g. XHamster"
                  placeholderTextColor="#71717a"
                  style={styles.dialInput}
                />
              </View>

              <View style={styles.dialFormField}>
                <Text style={styles.dialFormLabel}>Website URL</Text>
                <TextInput
                  value={dialUrl}
                  onChangeText={setDialUrl}
                  placeholder="https://example.com"
                  placeholderTextColor="#71717a"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={styles.dialInput}
                />
              </View>

              <View style={styles.dialFormField}>
                <Text style={styles.dialFormLabel}>Folder</Text>
                <TextInput
                  value={dialFolder}
                  onChangeText={setDialFolder}
                  placeholder="Videos or General"
                  placeholderTextColor="#71717a"
                  style={styles.dialInput}
                />
              </View>

              <View style={styles.colorRow}>
                {DIAL_COLORS.map((c) => (
                  <TouchableOpacity
                    key={c}
                    onPress={() => setDialColor(c)}
                    style={[styles.colorSwatch, { backgroundColor: c }, dialColor === c && styles.colorSwatchActive]}
                  />
                ))}
              </View>

              <TouchableOpacity
                onPress={() => {
                  const normUrl = normalizeSpeedDialUrl(dialUrl);
                  if (!normUrl || !dialUrl.trim().includes('.')) {
                    onNotify('Enter a valid website URL');
                    return;
                  }
                  const label = dialLabel.trim() || getHostLabel(normUrl);
                  onAddSpeedDial({ label, url: normUrl, color: dialColor, folder: dialFolder.trim() || 'Videos' });
                  setDialLabel('');
                  setDialUrl('');
                  onClose();
                }}
                style={[styles.dialSaveBtn, { marginTop: 10 }]}
              >
                <Text style={styles.dialSaveBtnText}>Save Speed Dial</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};
