import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Cloud, Film, Info, Play } from 'lucide-react-native';
import { VideoItem } from '../../types';
import { formatBytes, formatDisplayTitle, resolveAbsoluteUrl } from '../../utils/format';
import { SeriesGroup } from '../../utils/libraryGrouping';
import { LinearFade } from '../ui/LinearFade';
import { cinemaStyles as styles } from './cinemaStyles';
import { cinemaModalStyles as mStyles } from './cinemaModalStyles';

const SERIES_FADE_COLORS = ['rgba(5,8,20,0)', 'rgba(5,8,20,0.68)'] as const;
const VIDEO_FADE_COLORS = ['rgba(5,8,20,0)', 'rgba(5,8,20,0.72)'] as const;
const HERO_FADE_COLORS = ['rgba(34,211,238,0.22)', 'rgba(9,16,38,0.82)', 'rgba(5,8,20,0.96)'] as const;
const CARD_FADE_STYLE = { top: '56%' } as const;

export const ShelfSpacer = React.memo(() => <View style={{ width: 12 }} />);

export const SeriesCardItem = React.memo(
  ({ sg, serverBase, onPress }: { sg: SeriesGroup; serverBase: string; onPress: (sg: SeriesGroup) => void }) => {
    const posterUri = resolveAbsoluteUrl(serverBase, sg.posterUrl);
    return (
      <TouchableOpacity onPress={() => onPress(sg)} style={styles.shelfCard}>
        <View style={styles.posterBox}>
          {posterUri ? (
            <Image source={{ uri: posterUri }} style={styles.posterImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          ) : (
            <View style={styles.posterFallback}>
              <Film size={24} color="#52525b" />
            </View>
          )}
          <LinearFade colors={SERIES_FADE_COLORS} style={CARD_FADE_STYLE} />
          <View style={[styles.typeBadge, styles.typeBadgeSeries]}>
            <Text style={styles.typeBadgeText}>Series · {sg.totalCount}</Text>
          </View>
        </View>
        <Text numberOfLines={1} style={styles.cardTitle}>{sg.name}</Text>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {sg.seasons.length} {sg.seasons.length === 1 ? 'Season' : 'Seasons'}
          {sg.watchedCount > 0 ? ` · ${sg.watchedCount}/${sg.totalCount}` : ''}
        </Text>
      </TouchableOpacity>
    );
  }
);

export const VideoCardItem = React.memo(
  ({
    item,
    serverBase,
    isGrid,
    isOffline = false,
    onPress,
    onLongPress,
  }: {
    item: VideoItem;
    serverBase: string;
    isGrid: boolean;
    isOffline?: boolean;
    onPress: (item: VideoItem) => void;
    onLongPress?: (item: VideoItem) => void;
  }) => {
    const posterUri = resolveAbsoluteUrl(serverBase, item.poster_url);
    const pos = Number(item.last_position_seconds || 0);
    const dur = Number(item.duration_seconds || 0);
    const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
    const isSeries = Boolean(item.media_type === 'series' || item.series_name);
    return (
      <TouchableOpacity
        onPress={() => onPress(item)}
        onLongPress={() => onLongPress?.(item)}
        delayLongPress={320}
        style={isGrid ? styles.card : styles.shelfCard}
      >
        <View style={styles.posterBox}>
          {posterUri ? (
            <Image source={{ uri: posterUri }} style={styles.posterImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          ) : (
            <View style={styles.posterFallback}>
              <Film size={isGrid ? 28 : 24} color="#52525b" />
            </View>
          )}
          <LinearFade colors={VIDEO_FADE_COLORS} style={CARD_FADE_STYLE} />
          {isSeries && (
            <View style={[styles.typeBadge, styles.typeBadgeSeries]}>
              <Text style={styles.typeBadgeText}>Series</Text>
            </View>
          )}
          {isOffline ? (
            <View style={styles.offlineCornerBadge}>
              <Text style={styles.offlineCornerText}>Offline</Text>
            </View>
          ) : item.status === 'REMOTE_ONLY' ? (
            <View style={styles.cloudBadge}>
              <Cloud size={11} color="#fafafa" />
            </View>
          ) : null}
          {pct > 0 && (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
          )}
        </View>
        <Text numberOfLines={1} style={styles.cardTitle}>{formatDisplayTitle(item.title)}</Text>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {[item.release_year ? String(item.release_year) : '', item.imdb_rating ? `★ ${item.imdb_rating}` : '', item.resolution_tag || formatBytes(item.file_size_bytes)]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </TouchableOpacity>
    );
  }
);

export const CinemaHeroCard = React.memo(
  ({
    video,
    serverBase,
    isOffline,
    onPlay,
    onDetail,
  }: {
    video: VideoItem;
    serverBase: string;
    isOffline: boolean;
    onPlay: (v: VideoItem) => void;
    onDetail: (v: VideoItem) => void;
  }) => {
    const heroPoster = resolveAbsoluteUrl(serverBase, video.poster_url);
    const heroIsSeries = Boolean(video.media_type === 'series' || video.series_name);
    const heroPos = Number(video.last_position_seconds || 0);
    return (
      <TouchableOpacity activeOpacity={0.92} onPress={() => onDetail(video)} style={mStyles.heroCard}>
        {heroPoster ? (
          <Image source={{ uri: heroPoster }} blurRadius={24} style={mStyles.heroBgImg} contentFit="cover" cachePolicy="memory-disk" />
        ) : null}
        <View style={mStyles.heroAmbientGlow} />
        <LinearFade
          direction="diagonal"
          colors={HERO_FADE_COLORS}
        />
        <View style={mStyles.heroBody}>
          <View style={mStyles.heroInfo}>
            <View style={mStyles.heroBadgeRow}>
              <View style={mStyles.heroPill}>
                <Text style={styles.heroEyebrow}>FEATURED PICK</Text>
              </View>
              <Text style={mStyles.heroMetaPill}>
                {heroIsSeries ? 'SERIES' : 'MOVIE'}
                {video.resolution_tag ? ` · ${video.resolution_tag}` : ''}
                {isOffline ? ' · OFFLINE' : ''}
              </Text>
            </View>
            <Text numberOfLines={2} style={mStyles.heroTitle}>{formatDisplayTitle(video.title)}</Text>
            <Text numberOfLines={2} style={mStyles.heroSub}>
              {video.overview || `${video.resolution_tag || 'HD'} · ${formatBytes(video.file_size_bytes)}`}
            </Text>
            <View style={mStyles.heroBtnRow}>
              <TouchableOpacity onPress={() => onPlay(video)} style={mStyles.heroPlayBtn}>
                <Play size={13} color="#09090b" fill="#09090b" />
                <Text style={mStyles.heroPlayText}>{isOffline ? 'Play Offline' : heroPos > 10 ? 'Resume' : 'Play Now'}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => onDetail(video)} style={mStyles.heroDetailBtn}>
                <Info size={13} color="#e4e4e7" />
                <Text style={mStyles.heroDetailText}>Details</Text>
              </TouchableOpacity>
            </View>
          </View>
          {heroPoster ? (
            <Image source={{ uri: heroPoster }} style={mStyles.heroThumb} contentFit="cover" cachePolicy="memory-disk" transition={180} />
          ) : null}
        </View>
      </TouchableOpacity>
    );
  }
);
