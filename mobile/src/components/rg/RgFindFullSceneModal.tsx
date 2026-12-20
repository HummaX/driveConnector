import React from 'react';
import { Pressable, Text, TouchableOpacity, View } from 'react-native';
import { ExternalLink, X } from 'lucide-react-native';
import { buildFindFullSceneTargets } from '../../utils/browserConfig';
import { RgGifItem } from '../../utils/redgifsParser';
import { rgFeedSheetStyles as styles } from './rgFeedSheetStyles';

interface RgFindFullSceneModalProps {
  item: RgGifItem | null;
  onDismiss: () => void;
  onSelectTarget: (url: string, label: string) => void;
}

export const RgFindFullSceneModal: React.FC<RgFindFullSceneModalProps> = ({
  item,
  onDismiss,
  onSelectTarget,
}) => {
  if (!item) return null;

  return (
    <Pressable style={styles.findSheetBackdrop} onPress={onDismiss}>
      <Pressable style={styles.findSheetCard} onPress={(e) => e.stopPropagation()}>
        <View style={styles.findSheetHeader}>
          <View>
            <Text style={styles.findSheetTitle}>Find Full Scene</Text>
            <Text style={styles.findSheetSub} numberOfLines={1}>
              @{item.userName} {item.tags.slice(0, 2).map((t) => `#${t}`).join(' ')}
            </Text>
          </View>
          <TouchableOpacity onPress={onDismiss} hitSlop={8}>
            <X size={18} color="#a1a1aa" />
          </TouchableOpacity>
        </View>
        <View style={styles.findTargetsGrid}>
          {buildFindFullSceneTargets(item.userName, item.tags).map((tgt) => (
            <TouchableOpacity
              key={tgt.id}
              onPress={() => onSelectTarget(tgt.url, tgt.label)}
              style={[styles.findTargetBtn, { borderColor: `${tgt.color}55` }]}
            >
              <ExternalLink size={14} color={tgt.color} />
              <Text style={styles.findTargetText}>{tgt.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </Pressable>
    </Pressable>
  );
};
