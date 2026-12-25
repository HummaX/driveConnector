import React from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { CloudUpload, Download, ExternalLink, Film, Heart, Play, Trash2, X } from 'lucide-react-native';
import { VideoItem } from '../../types';
import { api } from '../../services/api';
import { formatBytes, formatDisplayTitle, hasCatalogTrailer, resolveAbsoluteUrl } from '../../utils/format';
import { findSimilarVideos, isPlayableVideo } from '../../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from '../PlatformBadge';
import { cinemaStyles as styles } from './cinemaStyles';
import { cinemaModalStyles as mStyles } from './cinemaModalStyles';

interface CinemaDetailModalProps {
  video: VideoItem | null;
  allVideos: VideoItem[];
  serverBase: string;
  offlineVideoIds: Set<string>;
  onClose: () => void;
  onSelectVideo: (v: VideoItem | null) => void;
  onPlay: (v: VideoItem) => void;
  onStartDownload: (url: string, title: string) => void;
  onRefreshLibrary: () => void;
  onNotify?: (msg: string) => void;
}

export const CinemaDetailModal: React.FC<CinemaDetailModalProps> = ({
  video,
  allVideos,
  serverBase,
  offlineVideoIds,
  onClose,
  onSelectVideo,
  onPlay,
  onStartDownload,
  onRefreshLibrary,
  onNotify,
}) => {
  const isOffline = Boolean(video && offlineVideoIds.has(video.video_id));
  return (
    <Modal visible={Boolean(video)} animationType="slide" transparent onRequestClose={onClose}>
      {video && (
        <View style={mStyles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          <View style={mStyles.sheet}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14 }}>
              <View style={mStyles.detailHeader}>
                {video.poster_url ? (
                  <Image
                    source={{ uri: resolveAbsoluteUrl(serverBase, video.poster_url) || undefined }}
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
                    <Text numberOfLines={2} style={[mStyles.sheetTitle, { flexShrink: 1 }]}>
                      {formatDisplayTitle(video.title)}
                    </Text>
                    {video.network || inferNetworkFromTitle(video.title) ? (
                      <PlatformBadge network={video.network || inferNetworkFromTitle(video.title)} compact={false} />
                    ) : null}
                  </View>
                  <Text style={styles.cardMeta}>
                    {[
                      video.release_year ? String(video.release_year) : '',
                      video.imdb_rating ? `★ ${video.imdb_rating}` : '',
                      video.resolution_tag || '',
                      formatBytes(video.file_size_bytes),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <Text numberOfLines={3} style={mStyles.overview}>
                    {video.overview || (isOffline ? 'Saved offline on this device.' : 'Stream now or save offline to your phone.')}
                  </Text>
                </View>
                <TouchableOpacity onPress={onClose} hitSlop={10} style={{ padding: 4 }}>
                  <X size={20} color="#a1a1aa" />
                </TouchableOpacity>
              </View>

              <View style={mStyles.detailActions}>
                {isPlayableVideo(video) || isOffline ? (
                  <>
                    <TouchableOpacity
                      onPress={() => {
                        const target = video;
                        onClose();
                        onPlay(target);
                      }}
                      style={[styles.primaryBtn, { flex: 1 }]}
                    >
                      <Play size={14} color="#09090b" />
                      <Text style={styles.primaryBtnText}>{isOffline ? 'Play Offline' : 'Play Now'}</Text>
                    </TouchableOpacity>
                    {!isOffline && (
                      <TouchableOpacity
                        onPress={() => {
                          const dl = api.getDeviceDownloadUrl(video.video_id);
                          const name = formatDisplayTitle(video.title);
                          onClose();
                          onStartDownload(dl, name);
                        }}
                        style={styles.secondaryBtn}
                      >
                        <Download size={14} color="#fafafa" />
                        <Text style={styles.secondaryBtnText}>Save Offline</Text>
                      </TouchableOpacity>
                    )}
                  </>
                ) : video.status === 'DOWNLOADING' && (video.source === 'GDRIVE' || Boolean(video.drive_file_id)) ? (
                  <TouchableOpacity
                    onPress={() => {
                      const target = video;
                      onClose();
                      onPlay(target);
                    }}
                    style={[styles.primaryBtn, { flex: 1 }]}
                  >
                    <Play size={14} color="#09090b" />
                    <Text style={styles.primaryBtnText}>Fetching to Server — Watch</Text>
                  </TouchableOpacity>
                ) : (
                  <View
                    style={[
                      styles.secondaryBtn,
                      {
                        flex: 1,
                        borderColor: video.status === 'FAILED' ? 'rgba(244,63,94,0.45)' : 'rgba(245,158,11,0.45)',
                        backgroundColor: video.status === 'FAILED' ? 'rgba(244,63,94,0.12)' : 'rgba(245,158,11,0.12)',
                      },
                    ]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: video.status === 'FAILED' ? '#fda4af' : '#f3f4f6' }]}>
                      {video.status === 'FAILED'
                        ? 'Download Failed — Unavailable'
                        : video.status === 'PROCESSING'
                        ? 'Processing Video...'
                        : 'Downloading...'}
                    </Text>
                  </View>
                )}
              </View>

              <View style={mStyles.detailSubActions}>
                <TouchableOpacity
                  onPress={async () => {
                    const nextVal = !video.is_favorite;
                    try {
                      const up = await api.setMediaFlags(video.video_id, { is_favorite: nextVal });
                      onSelectVideo(up);
                      onRefreshLibrary();
                    } catch {}
                  }}
                  style={mStyles.smallBtn}
                >
                  <Heart size={13} color="#fafafa" fill={video.is_favorite ? '#fafafa' : 'none'} />
                  <Text style={mStyles.smallBtnText}>{video.is_favorite ? 'Favorited' : 'Favorite'}</Text>
                </TouchableOpacity>

                {hasCatalogTrailer(video) && (
                  <TouchableOpacity
                    onPress={() =>
                      Linking.openURL(
                        `https://www.youtube.com/results?search_query=${encodeURIComponent(
                          `${formatDisplayTitle(video.title)} ${video.release_year || ''} official trailer`.trim()
                        )}`
                      ).catch(() => onNotify?.('Could not open trailer link'))
                    }
                    style={mStyles.smallBtn}
                  >
                    <ExternalLink size={13} color="#fafafa" />
                    <Text style={mStyles.smallBtnText}>Watch Trailer</Text>
                  </TouchableOpacity>
                )}

                {video.source !== 'GDRIVE' && (video.status === 'LOCAL_READY' || video.status === 'READY') && (
                  <TouchableOpacity
                    onPress={async () => {
                      try {
                        await api.uploadToDrive(video.video_id);
                        onNotify?.(`Uploading "${formatDisplayTitle(video.title)}" to Google Drive`);
                      } catch (err: unknown) {
                        onNotify?.(err instanceof Error ? err.message : 'Drive upload failed');
                      }
                    }}
                    style={mStyles.smallBtn}
                  >
                    <CloudUpload size={13} color="#e5e7eb" />
                    <Text style={[mStyles.smallBtnText, { color: '#f3f4f6' }]}>To Drive</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={() => {
                    Alert.alert('Delete Video', `Remove "${formatDisplayTitle(video.title)}" from your library?`, [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: async () => {
                          try {
                            await api.deleteMedia(video.video_id);
                            onClose();
                            onRefreshLibrary();
                          } catch (err: unknown) {
                            onNotify?.(err instanceof Error ? err.message : 'Could not delete video');
                          }
                        },
                      },
                    ]);
                  }}
                  style={mStyles.smallBtn}
                >
                  <Trash2 size={13} color="#ef4444" />
                  <Text style={[mStyles.smallBtnText, { color: '#f87171' }]}>Delete</Text>
                </TouchableOpacity>
              </View>

              {(() => {
                const similar = findSimilarVideos(video, allVideos, 6);
                if (similar.length === 0) return null;
                return (
                  <View style={{ gap: 8, paddingTop: 4 }}>
                    <Text style={styles.heroEyebrow}>SIMILAR TITLES</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                      {similar.map((sim) => {
                        const simPoster = resolveAbsoluteUrl(serverBase, sim.poster_url);
                        return (
                          <TouchableOpacity key={sim.video_id} onPress={() => onSelectVideo(sim)} style={{ width: 84, gap: 4 }}>
                            <View style={[styles.posterBox, { borderRadius: 10 }]}>
                              {simPoster ? (
                                <Image source={{ uri: simPoster }} style={styles.posterImg} contentFit="cover" cachePolicy="memory-disk" transition={120} />
                              ) : (
                                <View style={styles.posterFallback}>
                                  <Film size={18} color="#52525b" />
                                </View>
                              )}
                            </View>
                            <Text numberOfLines={1} style={styles.cardMeta}>{formatDisplayTitle(sim.title)}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                );
              })()}
            </ScrollView>
          </View>
        </View>
      )}
    </Modal>
  );
};
