import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Download, Globe, ShieldAlert, Trash2, Upload, X } from 'lucide-react-native';
import { CustomAdRules, countCustomAdRules, parseCustomAdRulesJson } from '../../services/adblock';
import { modalStyles as styles } from './browserModalStyles';

interface CustomAdRulesModalProps {
  visible: boolean;
  onClose: () => void;
  rules: CustomAdRules;
  onRemoveDomain: (domain: string) => void;
  onRemoveCosmetic: (host: string, selector: string) => void;
  onImportRules: (incoming: CustomAdRules) => void;
  onNotify: (msg: string) => void;
}

export const CustomAdRulesModal: React.FC<CustomAdRulesModalProps> = ({
  visible,
  onClose,
  rules,
  onRemoveDomain,
  onRemoveCosmetic,
  onImportRules,
  onNotify,
}) => {
  const insets = useSafeAreaInsets();
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const totalCount = countCustomAdRules(rules);
  const cosmeticEntries = Object.entries(rules.cosmetic || {});

  const handleExport = async () => {
    const payload = JSON.stringify(rules, null, 2);
    try {
      await Share.share({ message: payload, title: 'Cloud Cinema Adblock Rules' });
    } catch {
      onNotify('Export cancelled');
    }
  };

  const handleImport = () => {
    const parsed = parseCustomAdRulesJson(importText);
    if (!parsed) {
      onNotify('Invalid JSON blocklist format');
      return;
    }
    onImportRules(parsed);
    setImportText('');
    setImportOpen(false);
    onNotify(`Imported ${countCustomAdRules(parsed)} rules to MongoDB`);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheetCard, local.card, { paddingBottom: Math.max(insets.bottom + 12, 18) }]}>
          <View style={styles.sheetHeader}>
            <View style={styles.shieldsTitleRow}>
              <ShieldAlert size={19} color="#f87171" />
              <View>
                <Text style={styles.sheetTitle}>Custom Blocked Ads ({totalCount})</Text>
                <Text style={local.subTitle}>Synced to MongoDB · survives app &amp; VPS reset</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeIconBtn}>
              <X size={18} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          <View style={local.actionRow}>
            <TouchableOpacity style={local.actionBtn} onPress={handleExport}>
              <Upload size={14} color="#a78bfa" />
              <Text style={local.actionBtnText}>Export JSON</Text>
            </TouchableOpacity>
            <TouchableOpacity style={local.actionBtn} onPress={() => setImportOpen((v) => !v)}>
              <Download size={14} color="#34d399" />
              <Text style={local.actionBtnText}>{importOpen ? 'Cancel Import' : 'Import JSON'}</Text>
            </TouchableOpacity>
          </View>

          {importOpen && (
            <View style={local.importBox}>
              <TextInput
                value={importText}
                onChangeText={setImportText}
                placeholder='Paste JSON: {"domains":[...],"cosmetic":{...}}'
                placeholderTextColor="#71717a"
                multiline
                style={local.importInput}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity style={local.importApplyBtn} onPress={handleImport}>
                <Text style={local.importApplyText}>Merge &amp; Save to MongoDB</Text>
              </TouchableOpacity>
            </View>
          )}

          <ScrollView style={local.scroll} showsVerticalScrollIndicator={false} nestedScrollEnabled overScrollMode="always" keyboardShouldPersistTaps="handled">
            {totalCount === 0 && (
              <View style={local.emptyBox}>
                <Text style={local.emptyTitle}>No custom ad rules yet</Text>
                <Text style={local.emptySub}>
                  When an ad popup is blocked, tap "Block" on the banner to permanently block that domain in MongoDB.
                </Text>
              </View>
            )}

            {rules.domains.length > 0 && (
              <View style={local.section}>
                <Text style={local.sectionLabel}>BLOCKED AD DOMAINS ({rules.domains.length})</Text>
                {rules.domains.map((dom) => (
                  <View key={dom} style={local.ruleRow}>
                    <Globe size={14} color="#f87171" />
                    <Text style={local.ruleText} numberOfLines={1}>{dom}</Text>
                    <TouchableOpacity onPress={() => onRemoveDomain(dom)} style={local.delBtn}>
                      <Trash2 size={14} color="#f87171" />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {cosmeticEntries.map(([host, sels]) => (
              <View key={host} style={local.section}>
                <Text style={local.sectionLabel}>HIDDEN ON {host.toUpperCase()} ({sels.length})</Text>
                {sels.map((sel) => (
                  <View key={`${host}-${sel}`} style={local.ruleRow}>
                    <Text style={local.selectorText} numberOfLines={1}>{sel}</Text>
                    <TouchableOpacity onPress={() => onRemoveCosmetic(host, sel)} style={local.delBtn}>
                      <Trash2 size={14} color="#f87171" />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const local = StyleSheet.create({
  card: { maxHeight: '80%' },
  subTitle: { color: '#71717a', fontSize: 11, marginTop: 1 },
  actionRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  actionBtnText: { color: '#e4e4e7', fontSize: 12, fontWeight: '700' },
  importBox: { marginBottom: 10, gap: 8 },
  importInput: {
    backgroundColor: '#111116',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 10,
    color: '#fafafa',
    fontSize: 12,
    padding: 10,
    minHeight: 74,
    textAlignVertical: 'top',
  },
  importApplyBtn: {
    backgroundColor: '#7c3aed',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  importApplyText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  scroll: { maxHeight: 360 },
  emptyBox: { paddingVertical: 26, alignItems: 'center', gap: 6 },
  emptyTitle: { color: '#e4e4e7', fontSize: 14, fontWeight: '700' },
  emptySub: { color: '#71717a', fontSize: 12, textAlign: 'center', paddingHorizontal: 14 },
  section: { marginBottom: 12 },
  sectionLabel: { color: '#a1a1aa', fontSize: 10, fontWeight: '800', letterSpacing: 0.6, marginBottom: 6 },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.04)',
    marginBottom: 5,
  },
  ruleText: { flex: 1, color: '#fca5a5', fontSize: 12.5, fontWeight: '700' },
  selectorText: { flex: 1, color: '#d4d4d8', fontSize: 11.5, fontFamily: 'monospace' },
  delBtn: { padding: 4 },
});
