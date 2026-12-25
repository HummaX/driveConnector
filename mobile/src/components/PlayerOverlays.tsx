import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { VideoContentFit } from 'expo-video';
import {
  Captions,
  Check,
  CircleHelp,
  Download,
  EllipsisVertical,
  Maximize2,
  Play,
  RotateCw,
  X,
} from 'lucide-react-native';
import { AudioTrack, SubtitleTrack, SubtitleTrackInfo, VideoItem } from '../types';

export const ASPECT_OPTIONS: Array<{ key: VideoContentFit; label: string }> = [
  { key: 'contain', label: 'Fit' },
  { key: 'cover', label: 'Fill' },
  { key: 'fill', label: 'Stretch' },
];

interface MoreOptionsOverlayProps {
  aspectIdx: number;
  isLandscape: boolean;
  canDownloadOffline: boolean;
  onSelectAspect: (idx: number) => void;
  onRotateScreen: () => void;
  onDownloadOffline?: () => void;
  onUseWebsitePlayer?: () => void;
  onOpenHelp: () => void;
  onClose: () => void;
}

export const MoreOptionsOverlay: React.FC<MoreOptionsOverlayProps> = ({
  aspectIdx,
  isLandscape,
  canDownloadOffline,
  onSelectAspect,
  onRotateScreen,
  onDownloadOffline,
  onUseWebsitePlayer,
  onOpenHelp,
  onClose,
}) => (
  <View style={styles.overlayBackdrop}>
    <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
    <View style={styles.overlayCard}>
      <View style={styles.overlayHeader}>
        <View style={styles.overlayTitleRow}>
          <EllipsisVertical size={16} color="#fafafa" />
          <Text style={styles.overlayTitle}>Player Options</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={styles.overlayClose}>
          <X size={18} color="#a1a1aa" />
        </TouchableOpacity>
      </View>

      <View style={{ gap: 10 }}>
        <Text style={styles.sectionHeading}>ASPECT RATIO</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {ASPECT_OPTIONS.map((opt, idx) => {
            const active = aspectIdx === idx;
            return (
              <TouchableOpacity
                key={opt.key}
                onPress={() => onSelectAspect(idx)}
                style={[
                  styles.qualityRow,
                  { flex: 1, justifyContent: 'center', paddingVertical: 10 },
                  active && styles.qualityRowActive,
                ]}
              >
                <Maximize2 size={13} color={active ? '#e5e7eb' : '#94a3b8'} />
                <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity onPress={onRotateScreen} style={styles.qualityRow}>
          <RotateCw size={16} color="#fafafa" />
          <View style={{ flex: 1 }}>
            <Text style={styles.qualityLabel}>Rotate Screen</Text>
            <Text style={styles.qualityDesc}>
              Current: {isLandscape ? 'Landscape' : 'Portrait'}
            </Text>
          </View>
        </TouchableOpacity>

        {canDownloadOffline && onDownloadOffline && (
          <TouchableOpacity onPress={onDownloadOffline} style={styles.qualityRow}>
            <Download size={16} color="#34d399" />
            <View style={{ flex: 1 }}>
              <Text style={styles.qualityLabel}>Download Offline</Text>
              <Text style={styles.qualityDesc}>Save privately inside app Downloads</Text>
            </View>
          </TouchableOpacity>
        )}

        {onUseWebsitePlayer && (
          <TouchableOpacity onPress={onUseWebsitePlayer} style={styles.qualityRow}>
            <Play size={16} color="#f3f4f6" />
            <View style={{ flex: 1 }}>
              <Text style={styles.qualityLabel}>Use Website Player</Text>
              <Text style={styles.qualityDesc}>Switch back to this page&apos;s built-in player</Text>
            </View>
          </TouchableOpacity>
        )}

        <TouchableOpacity onPress={onOpenHelp} style={styles.qualityRow}>
          <CircleHelp size={16} color="#fafafa" />
          <View style={{ flex: 1 }}>
            <Text style={styles.qualityLabel}>Controls &amp; Gestures Guide</Text>
            <Text style={styles.qualityDesc}>Brightness, volume, seek, and 2x hold gestures</Text>
          </View>
        </TouchableOpacity>
      </View>
    </View>
  </View>
);

export const ControlsHelpOverlay: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <View style={styles.overlayBackdrop}>
    <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
    <View style={styles.overlayCard}>
      <View style={styles.overlayHeader}>
        <View style={styles.overlayTitleRow}>
          <CircleHelp size={16} color="#fafafa" />
          <Text style={styles.overlayTitle}>Player Controls</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={styles.overlayClose}>
          <X size={18} color="#a1a1aa" />
        </TouchableOpacity>
      </View>

      <View style={styles.helpList}>
        <Text style={styles.helpItem}>• Double-tap left or right side to skip -10s / +10s</Text>
        <Text style={styles.helpItem}>• Swipe left side up or down for Brightness</Text>
        <Text style={styles.helpItem}>• Swipe right side up or down for Volume</Text>
        <Text style={styles.helpItem}>• Drag across the screen to jump forward/back</Text>
        <Text style={styles.helpItem}>• Press and hold anywhere for 2x fast playback</Text>
      </View>
    </View>
  </View>
);

interface AudioSubtitlesOverlayProps {
  audioTracks: AudioTrack[];
  subtitleTracks: SubtitleTrack[];
  aiSubtitleTracks?: SubtitleTrackInfo[];
  selectedAudioTrack: number;
  selectedSubtitleTrack: number | null;
  selectedAiSubtitleId?: string | null;
  onSelectAudioTrack: (idx: number) => void;
  onSelectSubtitleTrack: (idx: number | null) => void;
  onSelectAiSubtitleTrack?: (track: SubtitleTrackInfo | null) => void;
  onClose: () => void;
}

export const AudioSubtitlesOverlay: React.FC<AudioSubtitlesOverlayProps> = ({
  audioTracks,
  subtitleTracks,
  aiSubtitleTracks = [],
  selectedAudioTrack,
  selectedSubtitleTrack,
  selectedAiSubtitleId = null,
  onSelectAudioTrack,
  onSelectSubtitleTrack,
  onSelectAiSubtitleTrack,
  onClose,
}) => {
  const subsOff = selectedSubtitleTrack === null && !selectedAiSubtitleId;
  return (
  <View style={styles.overlayBackdrop}>
    <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
    <View style={[styles.overlayCard, { maxHeight: '82%' }]}>
      <View style={styles.overlayHeader}>
        <View style={styles.overlayTitleRow}>
          <Captions size={17} color="#e5e7eb" />
          <Text style={styles.overlayTitle}>Audio &amp; Subtitles</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={styles.overlayClose}>
          <X size={18} color="#a1a1aa" />
        </TouchableOpacity>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14 }}>
        <View style={styles.qualityList}>
          <Text style={styles.sectionHeading}>AUDIO TRACK</Text>
          <TouchableOpacity
            onPress={() => onSelectAudioTrack(-1)}
            style={[styles.qualityRow, selectedAudioTrack === -1 && styles.qualityRowActive]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.qualityLabel, selectedAudioTrack === -1 && styles.qualityLabelActive]}>
                Original / Default
              </Text>
              <Text style={styles.qualityDesc}>Primary stream audio</Text>
            </View>
            {selectedAudioTrack === -1 ? <Check size={16} color="#e5e7eb" /> : null}
          </TouchableOpacity>
          {audioTracks.map((trk, i) => {
            const active = selectedAudioTrack === trk.index;
            const title = trk.title || trk.language?.toUpperCase() || `Audio Track ${i + 1}`;
            const desc = [
              trk.language?.toUpperCase(),
              trk.codec?.toUpperCase(),
              trk.channels ? `${trk.channels}ch` : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <TouchableOpacity
                key={`aud-${trk.index}`}
                onPress={() => onSelectAudioTrack(trk.index)}
                style={[styles.qualityRow, active && styles.qualityRowActive]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>{title}</Text>
                  {desc ? <Text style={styles.qualityDesc}>{desc}</Text> : null}
                </View>
                {active ? <Check size={16} color="#e5e7eb" /> : null}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.qualityList}>
          <Text style={styles.sectionHeading}>SUBTITLES (CC)</Text>
          <TouchableOpacity
            onPress={() => {
              onSelectAiSubtitleTrack?.(null);
              onSelectSubtitleTrack(null);
            }}
            style={[styles.qualityRow, subsOff && styles.qualityRowActive]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.qualityLabel, subsOff && styles.qualityLabelActive]}>
                Off
              </Text>
            </View>
            {subsOff ? <Check size={16} color="#e5e7eb" /> : null}
          </TouchableOpacity>
          {aiSubtitleTracks.map((tr) => {
            const active = selectedAiSubtitleId === tr.track_id;
            return (
              <TouchableOpacity
                key={`ai-sub-${tr.track_id}`}
                onPress={() => onSelectAiSubtitleTrack?.(tr)}
                style={[styles.qualityRow, active && styles.qualityRowActive]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>
                    {tr.label || tr.language?.toUpperCase() || 'Subtitles'}
                  </Text>
                  <Text style={styles.qualityDesc}>
                    {tr.cue_count ? `${tr.cue_count} lines` : 'Generated subtitles'}
                  </Text>
                </View>
                {active ? <Check size={16} color="#a78bfa" /> : null}
              </TouchableOpacity>
            );
          })}
          {subtitleTracks.length === 0 && aiSubtitleTracks.length === 0 ? (
            <Text style={styles.qualityDesc}>No subtitle tracks available yet. Tap Transcript to generate.</Text>
          ) : (
            subtitleTracks.map((sub, i) => {
              const active = selectedSubtitleTrack === sub.index && !selectedAiSubtitleId;
              const title = sub.title || sub.language?.toUpperCase() || `Subtitle ${i + 1}`;
              return (
                <TouchableOpacity
                  key={`sub-${sub.index}`}
                  onPress={() => {
                    onSelectAiSubtitleTrack?.(null);
                    onSelectSubtitleTrack(sub.index);
                  }}
                  style={[styles.qualityRow, active && styles.qualityRowActive]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.qualityLabel, active && styles.qualityLabelActive]}>{title}</Text>
                    {sub.language ? <Text style={styles.qualityDesc}>{sub.language.toUpperCase()}</Text> : null}
                  </View>
                  {active ? <Check size={16} color="#e5e7eb" /> : null}
                </TouchableOpacity>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  </View>
  );
};

interface NextEpisodeOverlayProps {
  nextEpisode: VideoItem;
  countdown: number;
  onPlayNow: () => void;
  onDismiss: () => void;
}

export const NextEpisodeOverlay: React.FC<NextEpisodeOverlayProps> = ({
  nextEpisode,
  countdown,
  onPlayNow,
  onDismiss,
}) => (
  <View style={styles.nextCard}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={styles.nextEyebrow}>Next Episode in {countdown}s</Text>
        <Text numberOfLines={1} style={styles.nextTitle}>
          {nextEpisode.title}
        </Text>
      </View>
      <TouchableOpacity onPress={onDismiss}>
        <X size={16} color="#a1a1aa" />
      </TouchableOpacity>
    </View>
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <TouchableOpacity onPress={onPlayNow} style={styles.nextPlayBtn}>
        <Play size={13} color="#040b18" />
        <Text style={styles.nextPlayText}>Play Now</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={onDismiss} style={styles.nextCancelBtn}>
        <Text style={styles.nextCancelText}>Cancel</Text>
      </TouchableOpacity>
    </View>
  </View>
);

const styles = StyleSheet.create({
  sectionHeading: {
    color: '#a1a1aa',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 2,
  },
  overlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 35,
    elevation: 16,
    backgroundColor: 'rgba(3,6,18,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  overlayCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#121416',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.24)',
    padding: 16,
    gap: 12,
  },
  overlayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  overlayTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overlayTitle: {
    color: '#fafafa',
    fontSize: 16,
    fontWeight: '800',
  },
  overlayClose: {
    padding: 4,
  },
  qualityList: {
    gap: 6,
  },
  qualityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(15,23,48,0.68)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  qualityRowActive: {
    backgroundColor: 'rgba(229,231,235,0.16)',
    borderColor: 'rgba(229,231,235,0.45)',
  },
  qualityLabel: {
    color: '#e4e4e7',
    fontSize: 13,
    fontWeight: '700',
  },
  qualityLabelActive: {
    color: '#fafafa',
  },
  qualityDesc: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 1,
  },
  helpList: {
    gap: 8,
  },
  helpItem: {
    color: '#d4d4d8',
    fontSize: 13,
    lineHeight: 19,
  },
  nextCard: {
    position: 'absolute',
    right: 16,
    bottom: 84,
    zIndex: 24,
    elevation: 12,
    width: 265,
    backgroundColor: 'rgba(11,17,36,0.95)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.32)',
    padding: 12,
    gap: 10,
  },
  nextEyebrow: {
    color: '#e5e7eb',
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  nextTitle: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
  },
  nextPlayBtn: {
    flex: 1,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#e5e7eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  nextPlayText: {
    color: '#040b18',
    fontSize: 12,
    fontWeight: '800',
  },
  nextCancelBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextCancelText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '600',
  },
});
