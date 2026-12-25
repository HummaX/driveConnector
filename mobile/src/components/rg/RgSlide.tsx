import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import {
  ArrowLeft,
  Check,
  Cloud,
  Download,
  Eye,
  EyeOff,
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
import { LinearFade } from '../ui/LinearFade';
import { RgActiveVideo } from './RgActiveVideo';
import { headersForRgMediaUrl } from './useRgActivePlayer';
import { rgFeedStyles as styles } from './rgFeedStyles';
import { rgFeedSheetStyles as sheetStyles } from './rgFeedSheetStyles';

const TOP_FEED_SCRIM = ['rgba(2, 6, 23, 0.72)', 'rgba(2, 6, 23, 0)'] as const;
const TOP_FEED_SCRIM_STYLE = { bottom: '74%' } as const;
const BOTTOM_FEED_SCRIM = ['rgba(2, 6, 23, 0)', 'rgba(2, 6, 23, 0.56)', 'rgba(2, 6, 23, 0.92)'] as const;
const BOTTOM_FEED_SCRIM_STYLE = { top: '52%' } as const;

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
  cleanMode: boolean;
  savingCloud: boolean;
  savedCloud: boolean;
  onToggleMute: () => void;
  onToggleQuality: () => void;
  onToggleLounge: () => void;
  onToggleCleanMode: () => void;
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
    cleanMode,
    savingCloud,
    savedCloud,
    onToggleMute,
    onToggleQuality,
    onToggleLounge,
    onToggleCleanMode,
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
    const initialChar = (item.userName || 'R').charAt(0).toUpperCase();

    return (
      <View style={[styles.slide, { height: slideHeight }]}>
        {shouldMountVideo ? (
          <RgActiveVideo
            key={item.id}
            gifId={item.id}
            streamUrl={streamUrl}
            fallbackUrl={fallbackUrl}
            posterUrl={poster}
            isActive={isActive}
            muted={muted}
            loungeMode={loungeMode}
            cleanMode={cleanMode}
            fallbackDuration={item.duration}
            bottomSafe={bottomSafe}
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

        {!cleanMode && (
          <>
            <LinearFade colors={TOP_FEED_SCRIM} style={TOP_FEED_SCRIM_STYLE} />
            <LinearFade colors={BOTTOM_FEED_SCRIM} style={BOTTOM_FEED_SCRIM_STYLE} />
          </>
        )}

        {/* Top Cinematic Glass HUD */}
        <View style={[styles.topOverlay, { top: topInset }]} pointerEvents="box-none">
          <TouchableOpacity
            onPress={onClose}
            style={[styles.topIconBtn, cleanMode && { opacity: 0.55 }]}
            accessibilityLabel="Close feed"
          >
            <ArrowLeft size={19} color="#f8fafc" />
          </TouchableOpacity>

          <View style={styles.topRightPills}>
            {!cleanMode && (
              <>
                <TouchableOpacity
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    onToggleLounge();
                  }}
                  style={[styles.hudPill, loungeMode && sheetStyles.loungePillActive]}
                  activeOpacity={0.82}
                >
                  <Shuffle size={11.5} color={loungeMode ? '#fde68a' : '#cbd5e1'} />
                  <Text style={[styles.hudPillText, loungeMode && { color: '#fde68a' }]}>
                    {loungeMode ? 'Lounge' : 'Auto'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    onToggleQuality();
                  }}
                  style={[styles.hudPill, quality === 'hd' && styles.qualityPillHd]}
                  activeOpacity={0.82}
                >
                  <Text style={[styles.hudPillText, quality === 'hd' && styles.qualityPillHdText]}>
                    {quality.toUpperCase()}
                  </Text>
                </TouchableOpacity>

                <View style={styles.countPill}>
                  <Text style={styles.countPillText}>
                    {index + 1} / {totalCount}
                  </Text>
                </View>
              </>
            )}

            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                onToggleCleanMode();
              }}
              style={[
                styles.topIconBtn,
                cleanMode && [styles.topIconBtnActive, { opacity: 0.65 }],
              ]}
              accessibilityLabel={cleanMode ? 'Show feed controls' : 'Hide feed controls'}
            >
              {cleanMode ? (
                <Eye size={17} color="#fde68a" />
              ) : (
                <EyeOff size={16} color="#cbd5e1" />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {!cleanMode && (
          <>
            {/* Right Frosted Glass Action Rail */}
            <View style={[styles.rightRail, { bottom: bottomSafe + 70 }]}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onToggleFavoriteItem(item);
                }}
                style={styles.railBtn}
                activeOpacity={0.82}
              >
                <View style={[styles.railCircle, isFavorited && styles.railCircleFav]}>
                  <Heart
                    size={20}
                    color={isFavorited ? '#fb7185' : '#f8fafc'}
                    fill={isFavorited ? '#fb7185' : 'none'}
                  />
                </View>
                <Text style={styles.railLabel}>
                  {formatCompactCount(item.likes + (isFavorited ? 1 : 0))}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onToggleMute();
                }}
                style={styles.railBtn}
                activeOpacity={0.82}
              >
                <View style={[styles.railCircle, !muted && styles.railCircleActive]}>
                  {muted ? (
                    <VolumeX size={19} color="#fda4af" />
                  ) : (
                    <Volume2 size={19} color="#fde68a" />
                  )}
                </View>
                <Text style={styles.railLabel}>
                  {!item.hasAudio ? 'Silent' : muted ? 'Muted' : 'Sound'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onDownloadItem(item);
                }}
                style={styles.railBtn}
                activeOpacity={0.82}
              >
                <View style={styles.railCircle}>
                  <Download size={19} color="#f8fafc" />
                </View>
                <Text style={styles.railLabel}>Save</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onSaveCloudItem(item);
                }}
                disabled={savingCloud || savedCloud}
                style={styles.railBtn}
                activeOpacity={0.82}
              >
                <View style={[styles.railCircle, savedCloud && styles.railCircleCloud]}>
                  {savingCloud ? (
                    <ActivityIndicator size="small" color="#34d399" />
                  ) : savedCloud ? (
                    <Check size={19} color="#34d399" />
                  ) : (
                    <Cloud size={19} color="#f8fafc" />
                  )}
                </View>
                <Text style={styles.railLabel}>{savedCloud ? 'Vaulted' : 'Vault'}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => onOpenFindFullItem(item)}
                style={styles.railBtn}
                activeOpacity={0.82}
              >
                <View style={styles.railCircle}>
                  <Search size={18} color="#fcd34d" />
                </View>
                <Text style={styles.railLabel}>Full Vid</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => onOpenFullItem(item)}
                style={styles.railBtn}
                activeOpacity={0.82}
              >
                <View style={styles.railCircle}>
                  <Maximize2 size={17.5} color="#f8fafc" />
                </View>
                <Text style={styles.railLabel}>Player</Text>
              </TouchableOpacity>
            </View>

            {/* Bottom Creator Identity & Horizontal Tags Dock */}
            <View style={[styles.bottomInfo, { bottom: bottomSafe + 62 }]} pointerEvents="box-none">
              <View style={styles.creatorRow}>
                <TouchableOpacity
                  onPress={() => onSelectCreatorName(item.userName)}
                  style={styles.creatorPill}
                  activeOpacity={0.84}
                >
                  <View style={styles.creatorMonogram}>
                    <Text style={styles.creatorMonogramText}>{initialChar}</Text>
                  </View>
                  <Text numberOfLines={1} style={styles.creatorText}>
                    @{item.userName}
                  </Text>
                </TouchableOpacity>

                {item.userName && item.userName !== 'vault' && item.userName !== 'reddit' && (
                  <TouchableOpacity
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      onToggleFollowCreatorName(item.userName);
                    }}
                    style={[sheetStyles.followBtn, isFollowed && sheetStyles.followBtnActive]}
                    activeOpacity={0.84}
                  >
                    {isFollowed ? (
                      <UserCheck size={11.5} color="#042f2e" />
                    ) : (
                      <UserPlus size={11.5} color="#fff1f2" />
                    )}
                    <Text style={[sheetStyles.followBtnText, isFollowed && { color: '#042f2e' }]}>
                      {isFollowed ? 'Following' : 'Follow'}
                    </Text>
                  </TouchableOpacity>
                )}

                <View style={styles.viewsPill}>
                  <Eye size={11} color="#cbd5e1" />
                  <Text style={styles.viewsText}>{formatCompactCount(item.views)}</Text>
                </View>
              </View>

              {item.tags.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.tagsScrollRow}
                >
                  {item.tags.slice(0, 6).map((tag) => (
                    <TouchableOpacity
                      key={tag}
                      onPress={() => onSelectTag(tag)}
                      style={styles.tagChip}
                      activeOpacity={0.82}
                    >
                      <Text style={styles.tagText}>#{tag}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}
            </View>
          </>
        )}
      </View>
    );
  }
);
