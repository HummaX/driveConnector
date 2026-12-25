import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Check, Film, Play, X } from 'lucide-react-native';
import { VideoItem } from '../../types';
import { formatDisplayTitle, resolveAbsoluteUrl } from '../../utils/format';
import { isPlayableVideo, SeriesGroup } from '../../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from '../PlatformBadge';
import { cinemaStyles as styles } from './cinemaStyles';
import { cinemaModalStyles as mStyles } from './cinemaModalStyles';

interface CinemaSeriesModalProps {
  series: SeriesGroup | null;
  selectedSeason: number;
  serverBase: string;
  offlineVideoIds: Set<string>;
  onSelectSeason: (season: number) => void;
  onClose: () => void;
  onPlayEpisode: (ep: VideoItem, resumeSec: number) => void;
}

export const CinemaSeriesModal: React.FC<CinemaSeriesModalProps> = ({
  series,
  selectedSeason,
  serverBase,
  offlineVideoIds,
  onSelectSeason,
  onClose,
  onPlayEpisode,
}) => (
  <Modal visible={Boolean(series)} animationType="slide" transparent onRequestClose={onClose}>
    {series && (
      <View style={mStyles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={mStyles.sheet}>
          <View style={mStyles.detailHeader}>
            {series.posterUrl ? (
              <Image
                source={{ uri: resolveAbsoluteUrl(serverBase, series.posterUrl) || undefined }}
                style={mStyles.detailPoster}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            ) : (
              <View style={[mStyles.detailPoster, styles.posterFallback]}>
                <Film size={24} color="#52525b" />
              </View>
            )}
            <View style={{ flex: 1, gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.heroEyebrow}>
                  TV SERIES · {series.totalCount} EPS ({series.watchedCount} WATCHED)
                </Text>
                {series.network || inferNetworkFromTitle(series.episodes[0]?.title || series.name) ? (
                  <PlatformBadge network={series.network || inferNetworkFromTitle(series.episodes[0]?.title || series.name)} compact={false} />
                ) : null}
              </View>
              <Text numberOfLines={2} style={mStyles.sheetTitle}>{series.name}</Text>
              {series.overview ? <Text numberOfLines={2} style={mStyles.overview}>{series.overview}</Text> : null}
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={10} style={{ padding: 4 }}>
              <X size={20} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          <ScrollView horizontal style={{ flexGrow: 0, flexShrink: 0 }} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {series.seasons.map((s) => (
              <TouchableOpacity
                key={s}
                onPress={() => onSelectSeason(s)}
                style={[styles.chip, selectedSeason === s && styles.chipActive]}
              >
                <Text style={[styles.chipText, selectedSeason === s && styles.chipTextActive]}>Season {s}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 8 }}>
            {series.episodes
              .filter((e) => Math.max(1, Number(e.season_number || 1)) === selectedSeason)
              .map((ep, idx) => {
                const epNum = ep.episode_number || idx + 1;
                const pos = Number(ep.last_position_seconds || 0);
                const dur = Number(ep.duration_seconds || 0);
                const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
                const watched = Boolean(ep.watched || pct >= 90);
                const isOffline = offlineVideoIds.has(ep.video_id);
                const playable = isPlayableVideo(ep) || isOffline;
                const isFailed = ep.status === 'FAILED';
                return (
                  <TouchableOpacity
                    key={ep.video_id}
                    disabled={!playable}
                    onPress={() => {
                      if (!playable) return;
                      onClose();
                      onPlayEpisode(ep, pos > 5 && !watched ? pos : 0);
                    }}
                    style={[mStyles.epRow, !playable && { opacity: 0.72 }]}
                  >
                    <View style={{ flex: 1, gap: 4 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={[styles.cardTitle, { flex: 1 }]} numberOfLines={1}>
                          E{String(epNum).padStart(2, '0')} · {formatDisplayTitle(ep.title)}
                        </Text>
                        {isOffline && (
                          <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: 'rgba(16,185,129,0.2)', borderWidth: 1, borderColor: 'rgba(52,211,153,0.45)' }}>
                            <Text style={{ color: '#6ee7b7', fontSize: 9, fontWeight: '800' }}>OFFLINE</Text>
                          </View>
                        )}
                        {isFailed && !isOffline && (
                          <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: 'rgba(244,63,94,0.2)', borderWidth: 1, borderColor: 'rgba(244,63,94,0.45)' }}>
                            <Text style={{ color: '#fda4af', fontSize: 9, fontWeight: '700' }}>FAILED</Text>
                          </View>
                        )}
                        {watched && <Check size={14} color="#38bdf8" />}
                      </View>
                      {pct > 0 && (
                        <View style={mStyles.epProgressTrack}>
                          <View style={[styles.progressFill, { width: `${pct}%` }]} />
                        </View>
                      )}
                    </View>
                    {playable ? <Play size={16} color={isOffline ? '#34d399' : '#fafafa'} /> : null}
                  </TouchableOpacity>
                );
              })}
          </ScrollView>
        </View>
      </View>
    )}
  </Modal>
);
