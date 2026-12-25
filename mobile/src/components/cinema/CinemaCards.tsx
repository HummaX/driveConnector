import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Film, Info, Play, Sparkles } from 'lucide-react-native';
import { VideoItem } from '../../types';
import { formatBytes, formatDisplayTitle, resolveAbsoluteUrl } from '../../utils/format';
import { SeriesGroup } from '../../utils/libraryGrouping';
import { LinearFade } from '../ui/LinearFade';
import { cinemaStyles as styles } from './cinemaStyles';
import { cinemaModalStyles as mStyles } from './cinemaModalStyles';

const CARD_FADE_COLORS = ['rgba(9,10,11,0)', 'rgba(9,10,11,0.78)'] as const;
const HERO_MAG_FADE = ['rgba(9,10,11,0.08)', 'rgba(9,10,11,0.58)', 'rgba(9,10,11,0.97)'] as const;
const CARD_FADE_STYLE = { top: '55%' } as const;

export const ShelfSpacer = React.memo(() => <View style={{ width: 12 }} />);

export const SeriesCardItem = React.memo(
  ({ sg, serverBase, onPress }: { sg: SeriesGroup; serverBase: string; onPress: (sg: SeriesGroup) => void }) => {
    const posterUri = resolveAbsoluteUrl(serverBase, sg.posterUrl);
    return (
      <TouchableOpacity onPress={() => onPress(sg)} style={styles.shelfCard} activeOpacity={0.85}>
        <View style={styles.posterBox}>
          {posterUri ? (
            <Image source={{ uri: posterUri }} style={styles.posterImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          ) : (
            <View style={styles.posterFallback}>
              <Film size={24} color="#64748b" />
            </View>
          )}
          <LinearFade colors={CARD_FADE_COLORS} style={CARD_FADE_STYLE} />
          <View style={[styles.typeBadge, styles.typeBadgeSeries]}>
            <Text style={styles.typeBadgeText}>{sg.totalCount} EPS</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
          <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: '#818cf8' }} />
          <Text numberOfLines={1} style={[styles.cardTitle, { flex: 1 }]}>{sg.name}</Text>
        </View>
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
    const isCloud = item.status === 'REMOTE_ONLY';
    const dotColor = isOffline ? '#34d399' : isCloud ? '#e5e7eb' : '#38bdf8';
    const topTag = isOffline ? 'OFFLINE' : item.resolution_tag || null;
    return (
      <TouchableOpacity
        onPress={() => onPress(item)}
        onLongPress={() => onLongPress?.(item)}
        delayLongPress={320}
        activeOpacity={0.85}
        style={isGrid ? styles.card : styles.shelfCard}
      >
        <View style={styles.posterBox}>
          {posterUri ? (
            <Image source={{ uri: posterUri }} style={styles.posterImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          ) : (
            <View style={styles.posterFallback}>
              <Film size={isGrid ? 28 : 24} color="#64748b" />
            </View>
          )}
          <LinearFade colors={CARD_FADE_COLORS} style={CARD_FADE_STYLE} />
          {topTag ? (
            <View style={isOffline ? styles.offlineCornerBadge : styles.cloudBadge}>
              <Text style={isOffline ? styles.offlineCornerText : styles.typeBadgeText}>{topTag}</Text>
            </View>
          ) : null}
          {pct > 0 && (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
          <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: dotColor }} />
          <Text numberOfLines={1} style={[styles.cardTitle, { flex: 1 }]}>{formatDisplayTitle(item.title)}</Text>
        </View>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {[
            item.release_year ? String(item.release_year) : '',
            item.imdb_rating ? `★ ${item.imdb_rating}` : '',
            isCloud ? 'Cloud' : formatBytes(item.file_size_bytes),
          ]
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
      <TouchableOpacity activeOpacity={0.94} onPress={() => onDetail(video)} style={mStyles.heroCard}>
        {heroPoster ? (
          <Image source={{ uri: heroPoster }} style={mStyles.heroBgImg} contentFit="cover" cachePolicy="memory-disk" transition={200} />
        ) : null}
        <LinearFade colors={HERO_MAG_FADE} />

        {/* Top-Left Minimal Spotlight Tag */}
        <View style={mStyles.heroTopRow}>
          <View style={mStyles.heroPill}>
            <Sparkles size={10} color="#e5e7eb" />
            <Text style={styles.heroEyebrow}>NOW FEATURING</Text>
          </View>
          <Text style={mStyles.heroMetaPill}>
            {heroIsSeries ? 'SERIES' : 'MOVIE'}
            {video.resolution_tag ? ` · ${video.resolution_tag}` : ''}
            {isOffline ? ' · OFFLINE' : ''}
          </Text>
        </View>

        {/* Bottom Editorial Title + Split Action Dock */}
        <View style={mStyles.heroBody}>
          <Text numberOfLines={2} style={mStyles.heroTitle}>{formatDisplayTitle(video.title)}</Text>
          <Text numberOfLines={2} style={mStyles.heroSub}>
            {video.overview || `${video.resolution_tag || 'HD'} · ${formatBytes(video.file_size_bytes)}`}
          </Text>
          <View style={mStyles.heroBtnRow}>
            <TouchableOpacity onPress={() => onPlay(video)} style={mStyles.heroPlayBtn} activeOpacity={0.85}>
              <Play size={15} color="#090a0b" fill="#090a0b" />
              <Text style={mStyles.heroPlayText}>{isOffline ? 'Play Offline' : heroPos > 10 ? 'Resume Watching' : 'Watch Now'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => onDetail(video)} style={mStyles.heroDetailBtn} accessibilityLabel="Inspect details">
              <Info size={18} color="#f8fafc" />
            </TouchableOpacity>
          </View>
        </View>
      </TouchableOpacity>
    );
  }
);
