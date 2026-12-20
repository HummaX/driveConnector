import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Eye, Flame, Heart, Volume2 } from 'lucide-react-native';
import { formatDuration } from '../../utils/format';
import { formatCompactCount, getRgMediaHeaders, RgGifItem } from '../../utils/redgifsParser';
import { rgScreenStyles as styles } from './rgScreenStyles';

interface RgGridCardProps {
  item: RgGifItem;
  index: number;
  isFavorited: boolean;
  cardWidth: number;
  posterHeight: number;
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
    onOpen,
    onToggleFavorite,
    onSelectCreator,
  }) => {
    const poster = item.posterUrl || item.thumbnailUrl;
    return (
      <TouchableOpacity
        activeOpacity={0.86}
        onPress={() => onOpen(index, item.id)}
        style={[styles.card, { width: cardWidth }]}
      >
        <View style={[styles.posterBox, { height: posterHeight }]}>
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
              <Flame size={24} color="#52525b" />
            </View>
          )}

          <View style={styles.topLeftBadges}>
            {item.hdUrl ? (
              <View style={styles.hdBadge}>
                <Text style={styles.hdBadgeText}>HD</Text>
              </View>
            ) : null}
            {item.hasAudio ? (
              <View style={styles.audioBadge}>
                <Volume2 size={10} color="#fafafa" />
              </View>
            ) : null}
          </View>

          <TouchableOpacity
            onPress={() => onToggleFavorite(item)}
            hitSlop={8}
            style={[styles.favCornerBtn, isFavorited && styles.favCornerBtnActive]}
          >
            <Heart
              size={13}
              color={isFavorited ? '#fb7185' : '#ffffff'}
              fill={isFavorited ? '#fb7185' : 'none'}
            />
          </TouchableOpacity>

          <View style={styles.bottomBadges}>
            <View style={styles.viewsBadge}>
              <Eye size={10} color="#e4e4e7" />
              <Text style={styles.bottomBadgeText}>{formatCompactCount(item.views)}</Text>
            </View>
            <View style={styles.durBadge}>
              <Text style={styles.bottomBadgeText}>
                {formatDuration(item.duration) || '0:05'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.cardFooter}>
          <TouchableOpacity onPress={() => onSelectCreator(item.userName)}>
            <Text numberOfLines={1} style={styles.cardCreator}>
              @{item.userName}
            </Text>
          </TouchableOpacity>
          {item.tags[0] ? (
            <Text numberOfLines={1} style={styles.cardTag}>
              #{item.tags[0]}
            </Text>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  }
);
