import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Eye, Flame, Heart, Volume2 } from 'lucide-react-native';
import { formatDuration } from '../../utils/format';
import { formatCompactCount, getRgMediaHeaders, RgGifItem } from '../../utils/redgifsParser';
import { LinearFade } from '../ui/LinearFade';
import { RG_ACCENT, rgScreenStyles as styles } from './rgScreenStyles';

const TOP_SCRIM_COLORS = ['rgba(9, 10, 11, 0.56)', 'rgba(9, 10, 11, 0)'] as const;
const TOP_SCRIM_STYLE = { bottom: '68%' } as const;
const BOTTOM_SCRIM_COLORS = ['rgba(9, 10, 11, 0)', 'rgba(9, 10, 11, 0.62)', 'rgba(9, 10, 11, 0.94)'] as const;
const BOTTOM_SCRIM_STYLE = { top: '42%' } as const;
const COMPACT_BOTTOM_SCRIM = ['rgba(9, 10, 11, 0)', 'rgba(9, 10, 11, 0.86)'] as const;
const COMPACT_BOTTOM_STYLE = { top: '56%' } as const;

interface RgGridCardProps {
  item: RgGifItem;
  index: number;
  isFavorited: boolean;
  cardWidth: number;
  posterHeight: number;
  compact?: boolean;
  onOpen: (index: number, itemId: string) => void;
  onToggleFavorite: (item: RgGifItem) => void;
  onSelectCreator: (userName: string) => void;
}

export const RgGridCard = React.memo<RgGridCardProps>(
  ({
    item,
    index,
    isFavorited,
    cardWidth,
    posterHeight,
    compact = false,
    onOpen,
    onToggleFavorite,
    onSelectCreator,
  }) => {
    const poster = item.posterUrl || item.thumbnailUrl;
    const durationText = formatDuration(item.duration) || '0:05';
    const initialChar = (item.userName || 'R').charAt(0).toUpperCase();

    return (
      <TouchableOpacity
        activeOpacity={0.88}
        onPress={() => onOpen(index, item.id)}
        style={[
          styles.card,
          compact && styles.cardCompact,
          isFavorited && styles.cardFavorited,
          { width: cardWidth, height: posterHeight },
        ]}
      >
        {poster ? (
          <Image
            source={{ uri: poster, headers: getRgMediaHeaders() }}
            style={styles.posterImg}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={150}
          />
        ) : (
          <View style={styles.posterFallback}>
            <Flame size={compact ? 20 : 26} color="#475569" />
          </View>
        )}

        {!compact && <LinearFade colors={TOP_SCRIM_COLORS} style={TOP_SCRIM_STYLE} />}
        <LinearFade
          colors={compact ? COMPACT_BOTTOM_SCRIM : BOTTOM_SCRIM_COLORS}
          style={compact ? COMPACT_BOTTOM_STYLE : BOTTOM_SCRIM_STYLE}
        />

        {compact ? (
          <View style={styles.cardBottomCompact}>
            <View style={styles.durBadge}>
              <Text style={styles.durBadgeText}>{durationText}</Text>
            </View>
            {isFavorited ? (
              <View style={styles.compactHeartDot}>
                <Heart size={10} color={RG_ACCENT.primary} fill={RG_ACCENT.primary} />
              </View>
            ) : item.hasAudio ? (
              <View style={styles.audioBadge}>
                <Volume2 size={9.5} color="#f8fafc" />
              </View>
            ) : null}
          </View>
        ) : (
          <>
            <View style={styles.cardTopRow}>
              <View style={styles.topLeftBadges}>
                {item.hdUrl ? (
                  <View style={styles.hdBadge}>
                    <Text style={styles.hdBadgeText}>HD</Text>
                  </View>
                ) : null}
                {item.hasAudio ? (
                  <View style={styles.audioBadge}>
                    <Volume2 size={10.5} color="#f8fafc" />
                  </View>
                ) : null}
              </View>

              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onToggleFavorite(item);
                }}
                hitSlop={8}
                style={[styles.favCornerBtn, isFavorited && styles.favCornerBtnActive]}
                accessibilityLabel={isFavorited ? 'Remove from saved' : 'Save clip'}
              >
                <Heart
                  size={13.5}
                  color={isFavorited ? RG_ACCENT.primary : '#f8fafc'}
                  fill={isFavorited ? RG_ACCENT.primary : 'none'}
                />
              </TouchableOpacity>
            </View>

            <View style={styles.cardBottomOverlay}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onSelectCreator(item.userName);
                }}
                style={styles.cardCreatorHit}
                hitSlop={4}
              >
                <View style={styles.cardCreatorDot}>
                  <Text style={styles.cardCreatorDotText}>{initialChar}</Text>
                </View>
                <Text numberOfLines={1} style={styles.cardCreator}>
                  @{item.userName}
                </Text>
              </TouchableOpacity>

              <View style={styles.cardMetaRow}>
                {item.tags[0] ? (
                  <Text numberOfLines={1} style={styles.cardTagText}>
                    #{item.tags[0]}
                  </Text>
                ) : (
                  <View />
                )}

                <View style={styles.cardStatsGroup}>
                  <View style={styles.viewsInline}>
                    <Eye size={10} color="#cbd5e1" />
                    <Text style={styles.viewsInlineText}>{formatCompactCount(item.views)}</Text>
                  </View>
                  <View style={styles.durBadge}>
                    <Text style={styles.durBadgeText}>{durationText}</Text>
                  </View>
                </View>
              </View>
            </View>
          </>
        )}
      </TouchableOpacity>
    );
  }
);
