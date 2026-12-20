import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import {
  ArrowLeft,
  Check,
  Cloud,
  Download,
  Heart,
  Maximize2,
  Search,
  Shuffle,
  UserCheck,
  UserPlus,
  Volume2,
  VolumeX,
} from 'lucide-react-native';
import { formatCompactCount, RgGifItem } from '../../utils/redgifsParser';
import { RgActiveVideo } from './RgActiveVideo';
import { headersForRgMediaUrl } from './useRgActivePlayer';
import { rgFeedStyles as styles } from './rgFeedStyles';
import { rgFeedSheetStyles as sheetStyles } from './rgFeedSheetStyles';

export interface RgSlideProps {
  item: RgGifItem;
  index: number;
  totalCount: number;
  slideHeight: number;
  topInset: number;
  bottomSafe: number;
  isActive: boolean;
  shouldMountVideo: boolean;
  muted: boolean;
  quality: 'hd' | 'sd';
  isFavorited: boolean;
  isFollowed: boolean;
  loungeMode: boolean;
  savingCloud: boolean;
  savedCloud: boolean;
  onToggleMute: () => void;
  onToggleQuality: () => void;
  onToggleLounge: () => void;
  onClose: () => void;
  onToggleFavoriteItem: (item: RgGifItem) => void;
  onDoubleTapLikeItem: (item: RgGifItem) => void;
  onToggleFollowCreatorName: (userName: string) => void;
  onOpenFindFullItem: (item: RgGifItem) => void;
  onSelectCreatorName: (userName: string) => void;
  onSelectTag: (tag: string) => void;
  onDownloadItem: (item: RgGifItem) => void;
  onSaveCloudItem: (item: RgGifItem) => void;
  onOpenFullItem: (item: RgGifItem) => void;
}

export const RgSlide: React.FC<RgSlideProps> = React.memo(
  ({
    item,
    index,
    totalCount,
    slideHeight,
    topInset,
    bottomSafe,
    isActive,
    shouldMountVideo,
    muted,
    quality,
    isFavorited,
    isFollowed,
    loungeMode,
    savingCloud,
    savedCloud,
    onToggleMute,
    onToggleQuality,
    onToggleLounge,
    onClose,
    onToggleFavoriteItem,
    onDoubleTapLikeItem,
    onToggleFollowCreatorName,
    onOpenFindFullItem,
    onSelectCreatorName,
    onSelectTag,
    onDownloadItem,
    onSaveCloudItem,
    onOpenFullItem,
  }) => {
    const streamUrl = quality === 'hd' ? item.hdUrl || item.sdUrl : item.sdUrl || item.hdUrl;
    const altUrl = quality === 'hd' ? item.sdUrl : item.hdUrl;
    const fallbackUrl = altUrl && altUrl !== streamUrl ? altUrl : '';
    const poster = item.posterUrl || item.thumbnailUrl;
    const posterHeaders = poster ? headersForRgMediaUrl(poster) : undefined;

    return (
      <View style={[styles.slide, { height: slideHeight }]}>
        {shouldMountVideo ? (
          <RgActiveVideo
            key={item.id}
            streamUrl={streamUrl}
            fallbackUrl={fallbackUrl}
            posterUrl={poster}
            isActive={isActive}
            muted={muted}
            hasAudio={item.hasAudio}
            fallbackDuration={item.duration}
            bottomSafe={bottomSafe}
            onToggleMute={onToggleMute}
            onDoubleTapLike={() => onDoubleTapLikeItem(item)}
          />
        ) : poster ? (
          <Image
            source={posterHeaders ? { uri: poster, headers: posterHeaders } : { uri: poster }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        ) : null}

        <View style={[styles.topOverlay, { top: topInset }]}>
          <TouchableOpacity onPress={onClose} style={styles.topIconBtn} accessibilityLabel="Close feed">
            <ArrowLeft size={20} color="#ffffff" />
          </TouchableOpacity>
          <View style={styles.topRightPills}>
            <TouchableOpacity
              onPress={onToggleLounge}
              style={[styles.qualityPill, loungeMode && sheetStyles.loungePillActive]}
            >
              <Shuffle size={11} color={loungeMode ? '#e9d5ff' : '#d4d4d8'} />
              <Text style={[styles.qualityPillText, loungeMode && { color: '#e9d5ff' }]}>
                {loungeMode ? 'Lounge' : 'Auto'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onToggleQuality} style={styles.qualityPill}>
              <Text style={styles.qualityPillText}>{quality.toUpperCase()}</Text>
            </TouchableOpacity>
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>
                {index + 1} / {totalCount}
              </Text>
            </View>
          </View>
        </View>

        <View style={[styles.rightRail, { bottom: bottomSafe + 72 }]}>
          <TouchableOpacity onPress={() => onToggleFavoriteItem(item)} style={styles.railBtn}>
            <View style={[styles.railCircle, isFavorited && styles.railCircleFav]}>
              <Heart
                size={21}
                color={isFavorited ? '#fb7185' : '#ffffff'}
                fill={isFavorited ? '#fb7185' : 'none'}
              />
            </View>
            <Text style={styles.railLabel}>{formatCompactCount(item.likes + (isFavorited ? 1 : 0))}</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={onToggleMute} style={styles.railBtn}>
            <View style={[styles.railCircle, !muted && styles.railCircleActive]}>
              {muted ? <VolumeX size={20} color="#fda4af" /> : <Volume2 size={20} color="#ffffff" />}
            </View>
            <Text style={styles.railLabel}>{!item.hasAudio ? 'Silent' : muted ? 'Muted' : 'Sound'}</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={() => onDownloadItem(item)} style={styles.railBtn}>
            <View style={styles.railCircle}>
              <Download size={20} color="#ffffff" />
            </View>
            <Text style={styles.railLabel}>Save</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => onSaveCloudItem(item)}
            disabled={savingCloud || savedCloud}
            style={styles.railBtn}
          >
            <View style={[styles.railCircle, savedCloud && styles.railCircleCloud]}>
              {savingCloud ? (
                <ActivityIndicator size="small" color="#34d399" />
              ) : savedCloud ? (
                <Check size={20} color="#34d399" />
              ) : (
                <Cloud size={20} color="#ffffff" />
              )}
            </View>
            <Text style={styles.railLabel}>{savedCloud ? 'In Cloud' : 'Cloud'}</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={() => onOpenFindFullItem(item)} style={styles.railBtn}>
            <View style={styles.railCircle}>
              <Search size={18} color="#7dd3fc" />
            </View>
            <Text style={styles.railLabel}>Full Vid</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={() => onOpenFullItem(item)} style={styles.railBtn}>
            <View style={styles.railCircle}>
              <Maximize2 size={18} color="#ffffff" />
            </View>
            <Text style={styles.railLabel}>Player</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.bottomInfo, { bottom: bottomSafe + 64 }]} pointerEvents="box-none">
          <View style={styles.creatorRow}>
            <TouchableOpacity onPress={() => onSelectCreatorName(item.userName)} style={styles.creatorPill}>
              <Text style={styles.creatorText}>@{item.userName}</Text>
            </TouchableOpacity>
            {item.userName && item.userName !== 'vault' && item.userName !== 'reddit' && (
              <TouchableOpacity
                onPress={() => onToggleFollowCreatorName(item.userName)}
                style={[sheetStyles.followBtn, isFollowed && sheetStyles.followBtnActive]}
              >
                {isFollowed ? (
                  <UserCheck size={11} color="#052e16" />
                ) : (
                  <UserPlus size={11} color="#f4f4f5" />
                )}
                <Text style={[sheetStyles.followBtnText, isFollowed && { color: '#052e16' }]}>
                  {isFollowed ? 'Following' : 'Follow'}
                </Text>
              </TouchableOpacity>
            )}
            <Text style={styles.viewsText}>{formatCompactCount(item.views)} views</Text>
          </View>
          {item.tags.length > 0 && (
            <View style={styles.tagsRow}>
              {item.tags.slice(0, 4).map((tag) => (
                <TouchableOpacity key={tag} onPress={() => onSelectTag(tag)} style={styles.tagChip}>
                  <Text style={styles.tagText}>#{tag}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      </View>
    );
  }
);
