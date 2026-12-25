import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowDown,
  ArrowUp,
  Captions,
  ChevronDown,
  Clock,
  Copy,
  EllipsisVertical,
  FileText,
  Search,
  Sparkles,
  X,
} from 'lucide-react-native';
import { SubtitleSourceRef, SubtitleTrackInfo, TranscriptCue } from '../../types';
import { api } from '../../services/api';
import { useServerTransfers } from '../../services/transferStream';
import { loadCachedTranscript, saveCachedTranscript } from '../../services/transcriptCache';
import { formatDuration } from '../../utils/format';

interface PlayerTranscriptPanelProps {
  visible: boolean;
  isLandscape: boolean;
  title: string;
  source: SubtitleSourceRef | null;
  currentTimeSec: number;
  captionsEnabled: boolean;
  onToggleCaptions: (enabled: boolean) => void;
  onTracksLoaded?: (tracks: SubtitleTrackInfo[]) => void;
  onSyncCuesToPlayer: (cues: TranscriptCue[], enabled: boolean) => void;
  onSeekToMs: (ms: number) => void;
  onClose: () => void;
  onFlashBanner?: (msg: string) => void;
}

function formatCueTimestamp(ms: number): string {
  return formatDuration(Math.floor(Math.max(0, ms) / 1000)) || '0:00';
}

function renderHighlightedText(text: string, query: string, isActive: boolean) {
  const cleanQ = query.trim();
  if (!cleanQ) {
    return (
      <Text style={[s.cueText, isActive && s.cueTextActive]}>{text}</Text>
    );
  }
  const escaped = cleanQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return (
    <Text style={[s.cueText, isActive && s.cueTextActive]}>
      {parts.map((part, idx) =>
        part.toLowerCase() === cleanQ.toLowerCase() ? (
          <Text key={idx} style={s.matchHighlight}>
            {part}
          </Text>
        ) : (
          part
        )
      )}
    </Text>
  );
}

export const PlayerTranscriptPanel: React.FC<PlayerTranscriptPanelProps> = ({
  visible,
  isLandscape,
  title,
  source,
  currentTimeSec,
  captionsEnabled,
  onToggleCaptions,
  onTracksLoaded,
  onSyncCuesToPlayer,
  onSeekToMs,
  onClose,
  onFlashBanner,
}) => {
  const insets = useSafeAreaInsets();
  const [tracks, setTracks] = useState<SubtitleTrackInfo[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState<string>('');
  const [cues, setCues] = useState<TranscriptCue[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeJob, setActiveJob] = useState<any | null>(null);
  const [generating, setGenerating] = useState(false);

  // Interactive controls
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [matchCursor, setMatchCursor] = useState(0);
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [trackPickerOpen, setTrackPickerOpen] = useState(false);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);

  const listRef = useRef<FlatList<TranscriptCue> | null>(null);
  const lastAutoIndexRef = useRef<number>(-1);
  const cuesCacheRef = useRef<Record<string, TranscriptCue[]>>({});

  const loadTrackCues = useCallback(
    async (trackId: string, curTracks: SubtitleTrackInfo[]) => {
      if (!trackId) {
        setCues([]);
        onSyncCuesToPlayer([], false);
        return;
      }
      if (cuesCacheRef.current[trackId]) {
        const cached = cuesCacheRef.current[trackId];
        setCues(cached);
        onSyncCuesToPlayer(cached, captionsEnabled);
        return;
      }
      setLoading(true);
      try {
        const res = await api.getSubtitleCuesJson(trackId);
        const list = res.cues || [];
        cuesCacheRef.current[trackId] = list;
        setCues(list);
        onSyncCuesToPlayer(list, captionsEnabled);
        if (source && source.sourceType !== 'vault') {
          saveCachedTranscript(source.sourceType, source.sourceId, curTracks, { [trackId]: list });
        }
      } catch {
        setCues([]);
      } finally {
        setLoading(false);
      }
    },
    [captionsEnabled, onSyncCuesToPlayer, source]
  );

  const fetchTracks = useCallback(async () => {
    if (!source) return;
    setLoading(true);
    try {
      // Try offline cache first for instant display on offline Drive/Library videos (skipped for Vault)
      const cached = await loadCachedTranscript(source.sourceType, source.sourceId);
      if (cached && cached.tracks.length > 0 && tracks.length === 0) {
        cuesCacheRef.current = { ...cached.cuesByTrack, ...cuesCacheRef.current };
        setTracks(cached.tracks);
        const firstId = cached.tracks[0].track_id;
        setSelectedTrackId((prev) => prev || firstId);
        if (cached.cuesByTrack[firstId]) {
          setCues(cached.cuesByTrack[firstId]);
          onSyncCuesToPlayer(cached.cuesByTrack[firstId], captionsEnabled);
        }
      }

      const res = await api.listSubtitles(source.sourceType, source.sourceId);
      const list = res.tracks || [];
      setTracks(list);
      setActiveJob(res.active_job || null);
      if (list.length > 0) {
        const targetId = list.some((t) => t.track_id === selectedTrackId)
          ? selectedTrackId
          : list[0].track_id;
        setSelectedTrackId(targetId);
        await loadTrackCues(targetId, list);
      } else {
        setCues([]);
      }
    } catch {
      // Offline fallback already loaded if cached
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.sourceType, source?.sourceId]);

  // Reset all transcript state & in-memory cue cache whenever the playing video source changes
  useEffect(() => {
    setTracks([]);
    setSelectedTrackId('');
    setCues([]);
    setActiveJob(null);
    setSearchQuery('');
    setSearchOpen(false);
    setAutoScrollPaused(false);
    cuesCacheRef.current = {};
    lastAutoIndexRef.current = -1;
  }, [source?.sourceType, source?.sourceId]);

  useEffect(() => {
    if (visible && source) {
      fetchTracks();
    }
  }, [visible, source, fetchTracks]);

  // Live SSE progress subscription while a GPU subtitle job is active for this video
  const { transfers: liveSseTransfers } = useServerTransfers(visible && Boolean(activeJob));
  const liveJobSnapshot = useMemo(() => {
    if (!activeJob) return null;
    const match = liveSseTransfers.find(
      (t) => t.video_id === activeJob.job_id || t.id === activeJob.job_id
    );
    if (!match) return activeJob;
    return {
      ...activeJob,
      status: match.status || activeJob.status,
      stage: match.stage || activeJob.stage,
      percentage: match.percentage ?? activeJob.percentage,
    };
  }, [activeJob, liveSseTransfers]);

  // Auto-load finished transcript immediately when SSE reports completion (with gentle fallback check)
  useEffect(() => {
    if (!visible || !activeJob || !source) return;
    if (liveJobSnapshot?.status === 'LOCAL_READY' || liveJobSnapshot?.status === 'READY') {
      fetchTracks();
      return;
    }
    if (liveJobSnapshot?.status === 'FAILED' || liveJobSnapshot?.status === 'CANCELLED') {
      setActiveJob(null);
      onFlashBanner?.(liveJobSnapshot.stage || 'Subtitle job ended');
      return;
    }
    const id = setInterval(() => {
      api
        .listSubtitles(source.sourceType, source.sourceId)
        .then((res) => {
          setActiveJob(res.active_job || null);
          if ((res.tracks || []).length > tracks.length) {
            setTracks(res.tracks);
            onTracksLoaded?.(res.tracks);
            const newest = res.tracks[0];
            setSelectedTrackId(newest.track_id);
            loadTrackCues(newest.track_id, res.tracks);
          }
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(id);
  }, [visible, activeJob, liveJobSnapshot?.status, liveJobSnapshot?.stage, source, tracks.length, loadTrackCues, fetchTracks, onFlashBanner]);

  // Sync active captions toggle to video overlay
  useEffect(() => {
    if (cues.length > 0) {
      onSyncCuesToPlayer(cues, captionsEnabled);
    }
  }, [captionsEnabled, cues, onSyncCuesToPlayer]);

  // Compute active spoken cue index from current playback position (binary scan for 60fps speed)
  const currentMs = Math.floor(Math.max(0, currentTimeSec) * 1000);
  const activeCueIndex = useMemo(() => {
    if (cues.length === 0) return -1;
    let lo = 0;
    let hi = cues.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start_ms <= currentMs) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (ans >= 0 && currentMs <= cues[ans].end_ms + 800) return ans;
    return ans;
  }, [cues, currentMs]);

  // Auto-scroll to active spoken cue unless user is manually browsing or searching
  useEffect(() => {
    if (!visible || autoScrollPaused || searchQuery.trim().length > 0) return;
    if (activeCueIndex < 0 || activeCueIndex === lastAutoIndexRef.current) return;
    lastAutoIndexRef.current = activeCueIndex;
    try {
      listRef.current?.scrollToIndex({
        index: activeCueIndex,
        animated: true,
        viewPosition: 0.35,
      });
    } catch {}
  }, [visible, activeCueIndex, autoScrollPaused, searchQuery]);

  // Search matches across all cues
  const matchedIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as number[];
    const out: number[] = [];
    for (let i = 0; i < cues.length; i++) {
      if (cues[i].text.toLowerCase().includes(q)) out.push(i);
    }
    return out;
  }, [cues, searchQuery]);

  useEffect(() => {
    setMatchCursor(0);
    if (matchedIndices.length > 0) {
      setAutoScrollPaused(true);
      try {
        listRef.current?.scrollToIndex({ index: matchedIndices[0], animated: true, viewPosition: 0.35 });
      } catch {}
    }
  }, [matchedIndices]);

  const jumpSearchMatch = (delta: number) => {
    if (matchedIndices.length === 0) return;
    const next = (matchCursor + delta + matchedIndices.length) % matchedIndices.length;
    setMatchCursor(next);
    setAutoScrollPaused(true);
    try {
      listRef.current?.scrollToIndex({ index: matchedIndices[next], animated: true, viewPosition: 0.35 });
    } catch {}
  };

  const snapBackToVideo = () => {
    setAutoScrollPaused(false);
    setSearchQuery('');
    setSearchOpen(false);
    if (activeCueIndex >= 0) {
      lastAutoIndexRef.current = activeCueIndex;
      try {
        listRef.current?.scrollToIndex({ index: activeCueIndex, animated: true, viewPosition: 0.35 });
      } catch {}
    }
  };

  const handleQuickGenerate = async () => {
    if (!source) return;
    setGenerating(true);
    try {
      const res = await api.generateSubtitles({
        source_type: source.sourceType,
        source_id: source.sourceId,
        account_id: source.accountId,
        title,
        language: 'en',
        task: 'transcribe',
        engine: 'auto',
      });
      if (res.already_exists) {
        onFlashBanner?.('Subtitles already ready — loading transcript');
        await fetchTracks();
        return;
      }
      setActiveJob(res.job);
      onFlashBanner?.('Queued transcript on Colab GPU');
    } catch (err) {
      onFlashBanner?.(err instanceof Error ? err.message : 'Unable to start transcript');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyFullTranscript = () => {
    setMenuOpen(false);
    if (cues.length === 0) return;
    const formatted = cues
      .map((c) => (showTimestamps ? `[${formatCueTimestamp(c.start_ms)}] ${c.text}` : c.text))
      .join('\n');
    Share.share({ message: formatted, title: `${title} — Transcript` }).catch(() => {});
  };

  const handleLongPressCue = (cue: TranscriptCue) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const quote = `[${formatCueTimestamp(cue.start_ms)}] ${cue.text}`;
    Share.share({ message: quote }).catch(() => {});
  };

  if (!visible) return null;

  const activeTrack = tracks.find((t) => t.track_id === selectedTrackId) || tracks[0];

  return (
    <View style={[isLandscape ? s.landscapeDrawer : s.portraitPanel, isLandscape && { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {/* Header Bar */}
      <View style={s.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 }}>
          <FileText size={15} color="#a78bfa" />
          <View style={{ flex: 1 }}>
            <Text style={s.headerTitle}>Transcript</Text>
            {activeTrack ? (
              <TouchableOpacity
                onPress={() => tracks.length > 1 && setTrackPickerOpen((v) => !v)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}
              >
                <Text numberOfLines={1} style={s.headerSub}>
                  {activeTrack.label} · {activeTrack.gpu_tier}
                </Text>
                {tracks.length > 1 && <ChevronDown size={11} color="#a78bfa" />}
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        <View style={s.headerActions}>
          {cues.length > 0 && (
            <>
              <TouchableOpacity
                onPress={() => onToggleCaptions(!captionsEnabled)}
                style={[s.iconBtn, captionsEnabled && s.iconBtnActive]}
                accessibilityLabel="Toggle video captions"
              >
                <Captions size={15} color={captionsEnabled ? '#a78bfa' : '#cbd5e1'} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  const next = !searchOpen;
                  setSearchOpen(next);
                  if (!next) setSearchQuery('');
                }}
                style={[s.iconBtn, searchOpen && s.iconBtnActive]}
                accessibilityLabel="Search transcript"
              >
                <Search size={15} color={searchOpen ? '#a78bfa' : '#cbd5e1'} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setMenuOpen((v) => !v)}
                style={s.iconBtn}
                accessibilityLabel="Transcript options"
              >
                <EllipsisVertical size={15} color="#cbd5e1" />
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity onPress={onClose} style={s.iconBtn} accessibilityLabel="Close transcript">
            <X size={15} color="#cbd5e1" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Track Switcher Dropdown */}
      {trackPickerOpen && tracks.length > 1 && (
        <View style={s.dropdown}>
          {tracks.map((tr) => {
            const cur = tr.track_id === selectedTrackId;
            return (
              <TouchableOpacity
                key={tr.track_id}
                onPress={() => {
                  setSelectedTrackId(tr.track_id);
                  setTrackPickerOpen(false);
                  loadTrackCues(tr.track_id, tracks);
                }}
                style={[s.dropdownRow, cur && s.dropdownRowActive]}
              >
                <Text style={[s.dropdownText, cur && { color: '#a78bfa', fontWeight: '800' }]}>
                  {tr.label} ({tr.gpu_tier})
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Overflow Options Menu */}
      {menuOpen && (
        <View style={s.dropdown}>
          <TouchableOpacity
            onPress={() => {
              setShowTimestamps((v) => !v);
              setMenuOpen(false);
            }}
            style={s.dropdownRow}
          >
            <Clock size={14} color="#a78bfa" />
            <Text style={s.dropdownText}>{showTimestamps ? 'Hide Timestamps' : 'Show Timestamps'}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleCopyFullTranscript} style={s.dropdownRow}>
            <Copy size={14} color="#a78bfa" />
            <Text style={s.dropdownText}>Copy / Share Full Transcript</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* In-Transcript Search Bar with Match Count & Prev/Next Arrows */}
      {searchOpen && cues.length > 0 && (
        <View style={s.searchBar}>
          <Search size={13} color="#a78bfa" />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Find in transcript..."
            placeholderTextColor="#64748b"
            autoFocus
            style={s.searchInput}
          />
          {searchQuery.trim().length > 0 && (
            <Text style={s.matchCount}>
              {matchedIndices.length > 0 ? `${matchCursor + 1} / ${matchedIndices.length}` : '0 / 0'}
            </Text>
          )}
          {matchedIndices.length > 0 && (
            <>
              <TouchableOpacity onPress={() => jumpSearchMatch(-1)} style={s.jumpBtn}>
                <ArrowUp size={13} color="#e4e4e7" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => jumpSearchMatch(1)} style={s.jumpBtn}>
                <ArrowDown size={13} color="#e4e4e7" />
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      {/* Body: Loading / Empty + 1-Tap Generate / Virtualized 60fps Cue List */}
      {loading && cues.length === 0 ? (
        <View style={s.centerBox}>
          <ActivityIndicator size="small" color="#a78bfa" />
          <Text style={s.emptySub}>Loading transcript...</Text>
        </View>
      ) : cues.length === 0 ? (
        <View style={s.centerBox}>
          {liveJobSnapshot ? (
            <>
              <ActivityIndicator size="small" color="#a78bfa" />
              <Text style={s.emptyTitle}>
                {liveJobSnapshot.stage || 'Transcribing on Colab GPU...'}
              </Text>
              <Text style={s.emptySub}>
                {Math.round(Number(liveJobSnapshot.percentage || 0))}%
                {liveJobSnapshot.gpu_tier ? ` · ${liveJobSnapshot.gpu_tier}` : ''}
                {liveJobSnapshot.engine ? ` · ${liveJobSnapshot.engine}` : ''}
              </Text>
            </>
          ) : (
            <>
              <Sparkles size={24} color="#a78bfa" />
              <Text style={s.emptyTitle}>No transcript yet</Text>
              <Text style={s.emptySub}>
                Generate a synced transcript privately on your Google Colab GPU.
              </Text>
              {source && (
                <TouchableOpacity
                  disabled={generating}
                  onPress={handleQuickGenerate}
                  style={s.genBtn}
                >
                  {generating ? (
                    <ActivityIndicator size="small" color="#090a0b" />
                  ) : (
                    <Sparkles size={14} color="#090a0b" />
                  )}
                  <Text style={s.genBtnText}>
                    {generating ? 'Queueing...' : 'Generate Transcript'}
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <FlatList
            ref={listRef}
            data={cues}
            keyExtractor={(_, idx) => String(idx)}
            initialNumToRender={18}
            maxToRenderPerBatch={18}
            windowSize={7}
            removeClippedSubviews
            onScrollBeginDrag={() => setAutoScrollPaused(true)}
            onScrollToIndexFailed={({ index }) => {
              listRef.current?.scrollToOffset({ offset: Math.max(0, index * 54), animated: true });
            }}
            contentContainerStyle={{ padding: 10, paddingBottom: 72, gap: 4 }}
            renderItem={({ item, index }) => {
              const isActive = index === activeCueIndex;
              const isSearchTarget =
                matchedIndices.length > 0 && matchedIndices[matchCursor] === index;
              return (
                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    onSeekToMs(item.start_ms);
                    setAutoScrollPaused(false);
                  }}
                  onLongPress={() => handleLongPressCue(item)}
                  style={[
                    s.cueRow,
                    isActive && s.cueRowActive,
                    isSearchTarget && s.cueRowMatch,
                  ]}
                >
                  {showTimestamps && (
                    <View style={[s.tsPill, isActive && s.tsPillActive]}>
                      <Text style={[s.tsText, isActive && s.tsTextActive]}>
                        {formatCueTimestamp(item.start_ms)}
                      </Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    {renderHighlightedText(item.text, searchQuery, isActive)}
                  </View>
                </TouchableOpacity>
              );
            }}
          />

          {/* Floating "Sync to video" pill when user manually scrolled away */}
          {autoScrollPaused && activeCueIndex >= 0 && (
            <TouchableOpacity
              onPress={snapBackToVideo}
              activeOpacity={0.9}
              style={[s.syncPill, { bottom: 16 }]}
            >
              <Text style={s.syncPillText}>Sync to video</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
};

const s = StyleSheet.create({
  portraitPanel: {
    flex: 1,
    backgroundColor: '#0e1012',
    borderTopWidth: 1,
    borderTopColor: 'rgba(167,139,250,0.28)',
  },
  landscapeDrawer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 325,
    backgroundColor: 'rgba(12,14,16,0.93)',
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(167,139,250,0.32)',
    zIndex: 40,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
    gap: 8,
  },
  headerTitle: { color: '#f8fafc', fontSize: 13.5, fontWeight: '800' },
  headerSub: { color: '#a78bfa', fontSize: 10.5, fontWeight: '600' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnActive: {
    backgroundColor: 'rgba(167,139,250,0.2)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.45)',
  },
  dropdown: {
    backgroundColor: '#16191d',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 4,
  },
  dropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
  },
  dropdownRowActive: { backgroundColor: 'rgba(167,139,250,0.12)' },
  dropdownText: { color: '#e4e4e7', fontSize: 12.5, fontWeight: '600' },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 10,
    marginTop: 8,
    paddingHorizontal: 10,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#171a1e',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.32)',
  },
  searchInput: { flex: 1, color: '#ffffff', fontSize: 12.5, paddingVertical: 0 },
  matchCount: { color: '#a78bfa', fontSize: 10.5, fontWeight: '700' },
  jumpBtn: { padding: 4, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.08)' },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 8 },
  emptyTitle: { color: '#f8fafc', fontSize: 14, fontWeight: '800', textAlign: 'center' },
  emptySub: { color: '#94a3b8', fontSize: 12, textAlign: 'center', lineHeight: 17 },
  genBtn: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#a78bfa',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
  },
  genBtnText: { color: '#090a0b', fontSize: 12.5, fontWeight: '800' },
  cueRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
  },
  cueRowActive: {
    backgroundColor: 'rgba(167,139,250,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.35)',
  },
  cueRowMatch: {
    backgroundColor: 'rgba(251,191,36,0.14)',
  },
  tsPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: 'rgba(255,255,255,0.07)',
    minWidth: 46,
    alignItems: 'center',
  },
  tsPillActive: { backgroundColor: '#a78bfa' },
  tsText: { color: '#a78bfa', fontSize: 10.5, fontWeight: '700' },
  tsTextActive: { color: '#090a0b', fontWeight: '800' },
  cueText: { color: '#d4d4d8', fontSize: 13, lineHeight: 19 },
  cueTextActive: { color: '#ffffff', fontWeight: '700' },
  matchHighlight: { backgroundColor: 'rgba(251,191,36,0.38)', color: '#fef08a', fontWeight: '800' },
  syncPill: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#a78bfa',
    elevation: 6,
  },
  syncPillText: { color: '#090a0b', fontSize: 11.5, fontWeight: '800' },
});
