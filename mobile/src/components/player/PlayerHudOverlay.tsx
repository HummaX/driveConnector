import React from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Bookmark, Captions, ChevronDown, Cloud, EllipsisVertical, FileText, Lock, Pause, Play } from 'lucide-react-native';
import { PlayerLaunchRequest } from '../../types';
import { SpriteCue } from '../../utils/spriteParser';
import { formatCleanTitle, formatDuration } from '../../utils/format';
import { LinearFade } from '../ui/LinearFade';
import { PlayerSeekBar } from '../PlayerSeekBar';
import { hudStyles as styles } from './playerHudStyles';

const TOP_HUD_FADE_COLORS = ['rgba(4,8,20,0.92)', 'rgba(4,8,20,0.52)', 'rgba(4,8,20,0)'] as const;
const BOTTOM_HUD_FADE_COLORS = ['rgba(4,8,20,0)', 'rgba(4,8,20,0.56)', 'rgba(4,8,20,0.94)'] as const;

interface PlayerHudOverlayProps {
  request: PlayerLaunchRequest;
  hudOpacity: Animated.Value;
  locked: boolean;
  hudVisible: boolean;
  isLandscape?: boolean;
  compact?: boolean;
  isPlaying: boolean;
  displayTime: number;
  displayDuration: number;
  effectiveBufferedSec: number;
  loadedPct: number;
  drivePillText: string;
  spriteCues: SpriteCue[];
  spriteHeaders?: Record<string, string>;
  canOpenTrackMenu: boolean;
  loadingSubtitle: boolean;
  selectedSubtitleTrack: number | null;
  hasActiveSubtitle?: boolean;
  selectedAudioTrack: number;
  speed: number;
  bookmarkCount?: number;
  transcriptOpen?: boolean;
  canOpenTranscript?: boolean;
  activeSubtitleText: string | null;
  onClose: () => void;
  onMinimize?: (currentPositionSec: number) => void;
  onOpenBookmarks?: () => void;
  onToggleTranscript?: () => void;
  onLock: () => void;
  onOpenMore: () => void;
  onTogglePlayPause: () => void;
  onOpenAudioMenu: () => void;
  onCycleSpeed: () => void;
  onScrubStart: () => void;
  onScrubEnd: (targetSeconds: number) => void;
  onScrubCancel: () => void;
}

export const PlayerHudOverlay: React.FC<PlayerHudOverlayProps> = ({
  request,
  hudOpacity,
  locked,
  hudVisible,
  isLandscape = true,
  compact = false,
  isPlaying,
  displayTime,
  displayDuration,
  effectiveBufferedSec,
  loadedPct,
  drivePillText,
  spriteCues,
  spriteHeaders,
  canOpenTrackMenu,
  loadingSubtitle,
  selectedSubtitleTrack,
  hasActiveSubtitle = false,
  selectedAudioTrack,
  speed,
  bookmarkCount = 0,
  transcriptOpen = false,
  canOpenTranscript = false,
  activeSubtitleText,
  onClose,
  onMinimize,
  onOpenBookmarks,
  onToggleTranscript,
  onLock,
  onOpenMore,
  onTogglePlayPause,
  onOpenAudioMenu,
  onCycleSpeed,
  onScrubStart,
  onScrubEnd,
  onScrubCancel,
}) => {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const isNarrow = compact || !isLandscape || winW < 460;
  const topPad = compact ? 8 : isLandscape ? Math.max(insets.top + 4, 14) : Math.max(insets.top + 8, 16);
  const bottomPad = compact ? 8 : isLandscape ? Math.max(insets.bottom + 10, 16) : Math.max(12, 14);
  const horizPad = compact ? 10 : isLandscape ? Math.max(insets.left, insets.right, 16) : 12;
  const pillStyle = isNarrow ? styles.iconPillCompact : styles.iconPill;
  const iconSz = isNarrow ? 16 : 19;

  // Screen-scaled cinema subtitle typography (compact & crisp across small phones, tablets, portrait & landscape)
  const captionFontSize = compact
    ? 11.5
    : isLandscape
      ? Math.min(14.5, Math.max(12, Math.round(winH * 0.034)))
      : Math.min(13, Math.max(11.5, Math.round(winW * 0.031)));
  const captionLineHeight = Math.round(captionFontSize * 1.35);
  const captionBottom = compact
    ? hudVisible && !locked
      ? 72
      : 10
    : hudVisible && !locked
      ? isLandscape
        ? 92
        : 94
      : isLandscape
        ? 18
        : 20;

  return (
  <>
    <Animated.View pointerEvents={!locked && hudVisible ? 'box-none' : 'none'} style={[StyleSheet.absoluteFill, { opacity: hudOpacity }]}>
      <View
        style={[
          styles.topBar,
          compact && styles.topBarCompact,
          { paddingHorizontal: horizPad, paddingTop: topPad },
        ]}
      >
        <LinearFade colors={TOP_HUD_FADE_COLORS} />
        <TouchableOpacity onPress={onClose} style={pillStyle} accessibilityLabel="Close player">
          <ArrowLeft size={iconSz} color="#fafafa" />
        </TouchableOpacity>
        {onMinimize ? (
          <TouchableOpacity onPress={() => onMinimize(Math.floor(displayTime || 0))} style={pillStyle} accessibilityLabel="Minimize player">
            <ChevronDown size={iconSz} color="#fafafa" />
          </TouchableOpacity>
        ) : null}

        <View style={styles.titleWrap}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text numberOfLines={1} style={[styles.title, compact && styles.titleCompact, { flexShrink: 1 }]}>
              {formatCleanTitle(request.title)}
            </Text>
            {request.isCloudStream && !compact && (
              <View style={styles.driveHudPill}>
                <Cloud size={11} color="#e5e7eb" />
                <Text style={styles.driveHudPillText}>{drivePillText}</Text>
              </View>
            )}
          </View>
          {request.subtitle && !compact ? (
            <Text numberOfLines={1} style={styles.subtitle}>
              {request.subtitle}
            </Text>
          ) : null}
        </View>

        <View style={[styles.topActions, isNarrow && { gap: 6 }]}>
          {onOpenBookmarks ? (
            <TouchableOpacity onPress={onOpenBookmarks} style={pillStyle} accessibilityLabel="Video bookmarks">
              <Bookmark size={isNarrow ? 14 : 17} color={bookmarkCount > 0 ? '#e5e7eb' : '#f8fafc'} fill={bookmarkCount > 0 ? 'rgba(229,231,235,0.35)' : 'none'} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={onLock} style={pillStyle} accessibilityLabel="Lock screen">
            <Lock size={isNarrow ? 14 : 17} color="#fafafa" />
          </TouchableOpacity>
          <TouchableOpacity onPress={onOpenMore} style={pillStyle} accessibilityLabel="More player options">
            <EllipsisVertical size={isNarrow ? 15 : 18} color="#fafafa" />
          </TouchableOpacity>
        </View>
      </View>

      <View
        style={[
          styles.bottomBar,
          compact && styles.bottomBarCompact,
          { paddingHorizontal: horizPad, paddingBottom: bottomPad },
        ]}
      >
        <LinearFade colors={BOTTOM_HUD_FADE_COLORS} />
        <PlayerSeekBar
          currentTime={displayTime}
          bufferedTime={effectiveBufferedSec}
          duration={displayDuration}
          disabled={locked}
          spriteCues={spriteCues}
          spriteHeaders={spriteHeaders}
          onScrubStart={onScrubStart}
          onScrubEnd={onScrubEnd}
          onScrubCancel={onScrubCancel}
        />

        <View style={[styles.bottomControls, isNarrow && { gap: 6 }]}>
          <View style={styles.bottomLeft}>
            <TouchableOpacity onPress={onTogglePlayPause} style={pillStyle} accessibilityLabel={isPlaying ? 'Pause' : 'Play'}>
              {isPlaying ? <Pause size={isNarrow ? 15 : 18} color="#fafafa" /> : <Play size={isNarrow ? 15 : 18} color="#fafafa" />}
            </TouchableOpacity>

            <Text numberOfLines={1} style={[styles.timeText, isNarrow && styles.timeTextCompact]}>
              {formatDuration(displayTime) || '0:00'} / {formatDuration(displayDuration) || '0:00'}
              {!isNarrow && displayDuration > 0 ? ` · ${loadedPct}%` : ''}
            </Text>
          </View>

          <View style={[styles.bottomRight, isNarrow && { gap: 5 }]}>
            {canOpenTranscript && onToggleTranscript ? (
              <TouchableOpacity
                onPress={onToggleTranscript}
                style={[
                  styles.chipBtn,
                  isNarrow && styles.chipBtnCompact,
                  transcriptOpen && styles.chipBtnAccent,
                ]}
                accessibilityLabel="Toggle interactive transcript"
              >
                <FileText size={13.5} color={transcriptOpen ? '#a78bfa' : '#fafafa'} />
                {!isNarrow && <Text style={styles.chipText}>Transcript</Text>}
              </TouchableOpacity>
            ) : null}

            {canOpenTrackMenu && (
              <TouchableOpacity
                onPress={onOpenAudioMenu}
                style={[
                  styles.chipBtn,
                  isNarrow && styles.chipBtnCompact,
                  (selectedSubtitleTrack !== null || hasActiveSubtitle || selectedAudioTrack >= 0) && styles.chipBtnAccent,
                ]}
                accessibilityLabel="Audio and subtitles"
              >
                <Captions size={14} color={selectedSubtitleTrack !== null || hasActiveSubtitle ? '#a78bfa' : '#fafafa'} />
                <Text style={[styles.chipText, isNarrow && styles.chipTextCompact]}>
                  {loadingSubtitle
                    ? '...'
                    : isNarrow
                      ? selectedSubtitleTrack !== null || hasActiveSubtitle
                        ? 'CC'
                        : 'CC'
                      : selectedSubtitleTrack !== null || hasActiveSubtitle
                        ? 'CC On'
                        : 'Audio & CC'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity onPress={onCycleSpeed} style={[styles.chipBtn, isNarrow && styles.chipBtnCompact]}>
              <Text style={[styles.chipText, isNarrow && styles.chipTextCompact]}>{speed}x</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Animated.View>

    {activeSubtitleText ? (
      <View
        style={[
          styles.captionWrap,
          {
            bottom: captionBottom,
            left: isLandscape ? Math.max(horizPad + 36, Math.round(winW * 0.14)) : 18,
            right: isLandscape ? Math.max(horizPad + 36, Math.round(winW * 0.14)) : 18,
          },
        ]}
        pointerEvents="none"
      >
        <Text
          style={[
            styles.captionText,
            {
              fontSize: captionFontSize,
              lineHeight: captionLineHeight,
              paddingHorizontal: isLandscape ? 12 : 10,
              paddingVertical: isLandscape ? 4.5 : 3.5,
            },
          ]}
        >
          {activeSubtitleText}
        </Text>
      </View>
    ) : null}
  </>
  );
};
