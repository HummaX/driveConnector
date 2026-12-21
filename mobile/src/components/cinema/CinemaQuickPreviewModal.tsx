import React from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Film, Info, Play } from 'lucide-react-native';
import { VideoItem } from '../../types';
import { formatBytes, formatDisplayTitle, resolveAbsoluteUrl } from '../../utils/format';
import { isPlayableVideo } from '../../utils/libraryGrouping';
import { cinemaStyles as styles } from './cinemaStyles';
import { cinemaModalStyles as mStyles } from './cinemaModalStyles';

interface CinemaQuickPreviewModalProps {
  video: VideoItem | null;
  serverBase: string;
  isOffline: boolean;
  onClose: () => void;
  onPlay: (v: VideoItem) => void;
  onDetail: (v: VideoItem) => void;
}

export const CinemaQuickPreviewModal: React.FC<CinemaQuickPreviewModalProps> = ({
  video,
  serverBase,
  isOffline,
  onClose,
  onPlay,
  onDetail,
}) => (
  <Modal visible={Boolean(video)} transparent animationType="fade" onRequestClose={onClose}>
    {video && (
      <View style={mStyles.quickBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={mStyles.quickCard}>
          {video.poster_url ? (
            <Image
              source={{ uri: resolveAbsoluteUrl(serverBase, video.poster_url) || undefined }}
              style={mStyles.quickPoster}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
            />
          ) : (
            <View style={[mStyles.quickPoster, styles.posterFallback]}>
              <Film size={28} color="#52525b" />
            </View>
          )}
          <View style={mStyles.quickBody}>
            <Text numberOfLines={2} style={mStyles.quickTitle}>{formatDisplayTitle(video.title)}</Text>
            <Text style={styles.cardMeta}>
              {[
                video.resolution_tag || 'HD',
                formatBytes(video.file_size_bytes),
                video.release_year ? String(video.release_year) : '',
                isOffline ? 'Saved Offline' : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {video.overview ? <Text numberOfLines={3} style={mStyles.overview}>{video.overview}</Text> : null}
            <View style={mStyles.quickActions}>
              {(isPlayableVideo(video) || isOffline) && (
                <TouchableOpacity
                  onPress={() => {
                    onClose();
                    onPlay(video);
                  }}
                  style={[styles.primaryBtn, { flex: 1 }]}
                >
                  <Play size={14} color="#09090b" fill="#09090b" />
                  <Text style={styles.primaryBtnText}>{isOffline ? 'Play Offline' : 'Play Now'}</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => {
                  onClose();
                  onDetail(video);
                }}
                style={styles.secondaryBtn}
              >
                <Info size={14} color="#fafafa" />
                <Text style={styles.secondaryBtnText}>Details</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    )}
  </Modal>
);
