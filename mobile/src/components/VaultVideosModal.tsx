import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  ArrowUpDown,
  Captions,
  Check,
  CheckSquare,
  CloudUpload,
  Download,
  Film,
  Globe,
  Heart,
  Lock,
  MoreVertical,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react-native';
import { PlayerLaunchRequest, VideoItem } from '../types';
import { api } from '../services/api';
import { getAuthToken } from '../services/authStorage';
import { downloadManager, useCompletedDownloadVideoIds } from '../services/downloadManager';
import { getServerUrl } from '../services/serverConfig';
import { formatBytes, formatDisplayTitle, formatDuration, resolveAbsoluteUrl } from '../utils/format';
import { LinearFade } from './ui/LinearFade';
import { PosterSkeletonGrid } from './ui/PosterSkeletonGrid';
import { GenerateSubtitlesSheet } from './GenerateSubtitlesSheet';
import { MIDNIGHT } from '../theme/palette';
import { FONTS, TABULAR_NUMS } from '../theme/typography';

const CARD_TOP_SCRIM = ['rgba(9, 10, 11, 0.52)', 'rgba(9, 10, 11, 0)'] as const;
const CARD_TOP_SCRIM_STYLE = { bottom: '68%' } as const;
const CARD_BOTTOM_SCRIM = ['rgba(9, 10, 11, 0)', 'rgba(9, 10, 11, 0.65)', 'rgba(9, 10, 11, 0.95)'] as const;
const CARD_BOTTOM_SCRIM_STYLE = { top: '42%' } as const;

type VaultFilter = 'all' | 'ready' | 'offline' | 'favorites';
type VaultSort = 'newest' | 'oldest' | 'title' | 'title_desc' | 'largest' | 'smallest';

const VAULT_SORT_OPTIONS: Array<{ id: VaultSort; label: string }> = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'title', label: 'Name A–Z' },
  { id: 'title_desc', label: 'Name Z–A' },
  { id: 'largest', label: 'Largest' },
  { id: 'smallest', label: 'Smallest' },
];

interface VaultVideosModalProps {
  visible: boolean;
  panicNonce?: number;
  onClose: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

export const VaultVideosModal: React.FC<VaultVideosModalProps> = ({
  visible,
  panicNonce = 0,
  onClose,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<VaultFilter>('all');
  const [sortBy, setSortBy] = useState<VaultSort>('newest');
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [actionItem, setActionItem] = useState<VideoItem | null>(null);
  const [subtitleItem, setSubtitleItem] = useState<VideoItem | null>(null);
  const [uploadingDriveId, setUploadingDriveId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const searchInputRef = useRef<TextInput | null>(null);

  const toggleSelectId = useCallback((videoId: string) => {
    Haptics.selectionAsync().catch(() => {});
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  }, []);
  const seqRef = useRef(0);

  const serverBase = getServerUrl();
  const authToken = getAuthToken();
  const offlineVideoIds = useCompletedDownloadVideoIds();

  useEffect(() => {
    if (panicNonce > 0) {
      setActionItem(null);
      setSubtitleItem(null);
      setSelectMode(false);
      setSelectedIds(new Set());
      onClose();
    }
  }, [panicNonce, onClose]);

  const loadVaultVideos = useCallback(async (isRefresh = false) => {
    const seq = ++seqRef.current;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listMedia({
        page: 1,
        limit: 100,
        onlyHidden: true,
        search: search.trim() || undefined,
      });
      if (seq !== seqRef.current) return;
      setVideos(res.items || []);
    } catch (err: unknown) {
      if (seq === seqRef.current) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load Vault videos');
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [search]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      loadVaultVideos(false);
    }, search.trim() ? 220 : 0);
    return () => clearTimeout(timer);
  }, [visible, search, loadVaultVideos]);

  const displayedVideos = useMemo(() => {
    let list = videos;
    if (filter === 'ready') {
      list = videos.filter((v) => v.status === 'LOCAL_READY' || v.status === 'READY' || v.status === 'REMOTE_ONLY');
    } else if (filter === 'offline') {
      list = videos.filter((v) => offlineVideoIds.has(v.video_id));
    } else if (filter === 'favorites') {
      list = videos.filter((v) => Boolean(v.is_favorite));
    }
    const sorted = [...list];
    if (sortBy === 'title') {
      sorted.sort((a, b) => formatDisplayTitle(a.title).localeCompare(formatDisplayTitle(b.title)));
    } else if (sortBy === 'title_desc') {
      sorted.sort((a, b) => formatDisplayTitle(b.title).localeCompare(formatDisplayTitle(a.title)));
    } else if (sortBy === 'largest') {
      sorted.sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0));
    } else if (sortBy === 'smallest') {
      sorted.sort((a, b) => Number(a.file_size_bytes || 0) - Number(b.file_size_bytes || 0));
    } else if (sortBy === 'oldest') {
      sorted.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    } else {
      sorted.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    }
    return sorted;
  }, [videos, filter, sortBy, offlineVideoIds]);

  const playVaultVideo = useCallback(
    async (v: VideoItem) => {
      setActionItem(null);
      const offline = await downloadManager.findOfflineCopy(v.video_id).catch(() => null);
      onClose();
      if (offline) {
        onNotify('Playing offline vault copy');
        onLaunchPlayer({
          uri: offline.fileUri,
          title: formatDisplayTitle(v.title),
          subtitle: 'Private Vault · Offline Copy',
          videoId: v.video_id,
          subtitleSource: { sourceType: 'vault', sourceId: v.video_id },
          resumeSeconds: Number(v.last_position_seconds || 0),
          durationSeconds: Number(v.duration_seconds || 0) || undefined,
          posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
          isLocalFile: true,
          isCloudStream: false,
          fileSizeBytes: Number(offline.totalBytes || offline.downloadedBytes || v.file_size_bytes || 0),
        });
        return;
      }

      const uri = api.getStreamUrl(v.video_id);
      const dlUrl = api.getDeviceDownloadUrl(v.video_id);
      const isCloudStream = v.status === 'REMOTE_ONLY' || (v.source === 'GDRIVE' && v.status !== 'LOCAL_READY');
      onLaunchPlayer({
        uri,
        title: formatDisplayTitle(v.title),
        subtitle: `Private Vault · ${v.resolution_tag || 'HD'} · ${formatBytes(v.file_size_bytes)}`,
        videoId: v.video_id,
        subtitleSource: { sourceType: 'vault', sourceId: v.video_id },
        resumeSeconds: Number(v.last_position_seconds || 0),
        durationSeconds: Number(v.duration_seconds || 0) || undefined,
        posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
        width: v.width || null,
        height: v.height || null,
        isCloudStream,
        fileSizeBytes: Number(v.file_size_bytes || 0),
        downloadUrl: dlUrl,
        audioTracks: v.audio_tracks || [],
        subtitleTracks: v.subtitle_tracks || [],
      });
    },
    [serverBase, onClose, onLaunchPlayer, onNotify]
  );

  const handleToggleFavorite = useCallback(
    async (v: VideoItem) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const nextFav = !v.is_favorite;
      setVideos((prev) =>
        prev.map((x) => (x.video_id === v.video_id ? { ...x, is_favorite: nextFav } : x))
      );
      if (actionItem?.video_id === v.video_id) {
        setActionItem((prev) => (prev ? { ...prev, is_favorite: nextFav } : null));
      }
      try {
        await api.setMediaFlags(v.video_id, { is_favorite: nextFav });
      } catch {
        setVideos((prev) =>
          prev.map((x) => (x.video_id === v.video_id ? { ...x, is_favorite: !nextFav } : x))
        );
        onNotify('Could not update favorite');
      }
    },
    [actionItem, onNotify]
  );

  const handleDeleteVideo = useCallback(
    (v: VideoItem) => {
      Alert.alert(
        'Delete from Vault?',
        `Remove "${formatDisplayTitle(v.title)}" from your Private Vault server storage?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: async () => {
              setActionItem(null);
              try {
                await api.deleteMedia(v.video_id);
                setVideos((prev) => prev.filter((x) => x.video_id !== v.video_id));
                onNotify('Deleted from Private Vault');
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Delete failed');
              }
            },
          },
        ]
      );
    },
    [onNotify]
  );

  const handleDownloadToPhone = useCallback(
    (v: VideoItem) => {
      setActionItem(null);
      const url = api.getDeviceDownloadUrl(v.video_id);
      const title = `${formatDisplayTitle(v.title)}.mp4`;
      onStartDownload(url, title);
    },
    [onStartDownload]
  );

  const handleUploadToDrive = useCallback(
    async (v: VideoItem) => {
      setActionItem(null);
      setUploadingDriveId(v.video_id);
      try {
        await api.uploadToDrive(v.video_id);
        onNotify(`Uploading "${formatDisplayTitle(v.title)}" to Google Drive`);
      } catch (err: unknown) {
        onNotify(err instanceof Error ? err.message : 'Google Drive upload failed');
      } finally {
        setUploadingDriveId(null);
      }
    },
    [onNotify]
  );

  if (!visible) return null;

  const showSearchBar = searchOpen || search.length > 0;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent={false}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* Top Midnight Glass Vault Header */}
        <View style={styles.topChrome}>
          <View style={styles.headerRow}>
            <TouchableOpacity onPress={onClose} style={styles.iconCircle} accessibilityLabel="Close Private Vault">
              <ArrowLeft size={18} color="#f8fafc" />
            </TouchableOpacity>

            <View style={styles.brandCenter}>
              <View style={styles.lockEmblem}>
                <Lock size={15} color="#c4b5fd" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.eyebrow}>VELVET VAULT</Text>
                <View style={styles.titleRow}>
                  <Text numberOfLines={1} style={styles.title}>
                    Private Clips
                  </Text>
                  <View style={styles.countPill}>
                    <Text style={styles.countPillText}>{videos.length}</Text>
                  </View>
                </View>
              </View>
            </View>

            <View style={styles.headerActions}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  if (selectMode) {
                    setSelectMode(false);
                    setSelectedIds(new Set());
                  } else {
                    setSelectMode(true);
                  }
                }}
                style={[styles.iconCircle, selectMode && styles.iconCircleActive]}
                accessibilityLabel="Select multiple Vault videos"
              >
                <CheckSquare size={15} color={selectMode ? '#e9d5ff' : '#cbd5e1'} />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setSortSheetOpen(true)}
                style={[styles.iconCircle, sortBy !== 'newest' && styles.iconCircleActive]}
                accessibilityLabel="Sort Vault videos"
              >
                <ArrowUpDown size={15} color={sortBy !== 'newest' ? '#e9d5ff' : '#cbd5e1'} />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  if (showSearchBar && !search) {
                    setSearchOpen(false);
                  } else if (showSearchBar && search) {
                    setSearch('');
                    setSearchOpen(false);
                  } else {
                    setSearchOpen(true);
                    setTimeout(() => searchInputRef.current?.focus(), 60);
                  }
                }}
                style={[styles.iconCircle, showSearchBar && styles.iconCircleActive]}
                accessibilityLabel="Search Vault videos"
              >
                {showSearchBar ? <X size={16} color="#e9d5ff" /> : <Search size={16} color="#cbd5e1" />}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => loadVaultVideos(true)}
                style={styles.iconCircle}
                accessibilityLabel="Refresh Vault"
              >
                <RefreshCw size={15} color="#cbd5e1" />
              </TouchableOpacity>
            </View>
          </View>

          {showSearchBar && (
            <View style={styles.searchBox}>
              <Search size={15} color="#c084fc" />
              <TextInput
                ref={searchInputRef}
                value={search}
                onChangeText={setSearch}
                placeholder="Search vault clips..."
                placeholderTextColor="#64748b"
                style={styles.searchInput}
              />
              {search.length > 0 && (
                <TouchableOpacity onPress={() => setSearch('')} hitSlop={8}>
                  <X size={15} color="#94a3b8" />
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Filter Capsule */}
          <View style={styles.segmentTrack}>
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'ready', label: 'Ready' },
                { id: 'offline', label: 'Offline' },
                { id: 'favorites', label: 'Favs' },
              ] as const
            ).map(({ id, label }) => {
              const active = filter === id;
              return (
                <TouchableOpacity
                  key={id}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setFilter(id);
                  }}
                  style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                  activeOpacity={0.82}
                >
                  <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {selectMode && (
            <View style={styles.selectStrip}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  if (selectedIds.size === displayedVideos.length && displayedVideos.length > 0) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(displayedVideos.map((v) => v.video_id)));
                  }
                }}
                style={styles.selectAllBtn}
              >
                <CheckSquare size={13} color="#e9d5ff" />
                <Text style={styles.selectAllText}>
                  {selectedIds.size === displayedVideos.length && displayedVideos.length > 0
                    ? 'Deselect All'
                    : `Select All (${displayedVideos.length})`}
                </Text>
              </TouchableOpacity>
              <Text style={styles.selectCountText}>{selectedIds.size} selected</Text>
              <TouchableOpacity
                onPress={() => {
                  setSelectMode(false);
                  setSelectedIds(new Set());
                }}
                style={styles.selectDoneBtn}
              >
                <Text style={styles.selectDoneText}>Done</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Body */}
        {loading && videos.length === 0 ? (
          <PosterSkeletonGrid columns={2} count={6} aspectRatio={3 / 4} />
        ) : errorMsg && videos.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWrap}>
              <Lock size={22} color="#c084fc" />
            </View>
            <Text style={styles.emptyTitle}>Couldn&apos;t load Vault</Text>
            <Text style={styles.emptySub}>{errorMsg}</Text>
            <TouchableOpacity onPress={() => loadVaultVideos(false)} style={styles.retryBtn}>
              <RefreshCw size={14} color="#09090b" />
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <FlatList
            data={displayedVideos}
            keyExtractor={(item) => item.video_id}
            numColumns={2}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.gridContent}
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={7}
            removeClippedSubviews
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadVaultVideos(true)}
                tintColor="#c084fc"
                colors={['#c084fc']}
                progressBackgroundColor="#121416"
              />
            }
            ListEmptyComponent={
              <View style={styles.emptyCard}>
                <View style={styles.emptyIconWrap}>
                  <Lock size={22} color="#c084fc" />
                </View>
                <Text style={styles.emptyTitle}>
                  {search.trim() || filter !== 'all' ? 'No matching Vault videos' : 'Your Private Vault is empty'}
                </Text>
                <Text style={styles.emptySub}>
                  {search.trim() || filter !== 'all'
                    ? 'Try clearing your search or switching back to All.'
                    : 'Videos you save to Cloud / Vault from RG, Browser, or Downloads will appear here privately.'}
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const rawPoster = item.poster_url || `/metadata/${item.video_id}/poster.jpg`;
              const posterUri = resolveAbsoluteUrl(serverBase, rawPoster);
              const posterSource = posterUri
                ? {
                    uri: posterUri,
                    headers:
                      authToken && posterUri.startsWith(serverBase)
                        ? { Authorization: `Bearer ${authToken}` }
                        : undefined,
                  }
                : null;
              const isOffline = offlineVideoIds.has(item.video_id);
              const isDownloading = item.status === 'DOWNLOADING' || item.status === 'PROCESSING';
              const durText = formatDuration(Number(item.duration_seconds || 0));
              const isSelected = selectedIds.has(item.video_id);
              return (
                <TouchableOpacity
                  activeOpacity={0.88}
                  onPress={() => {
                    if (selectMode) toggleSelectId(item.video_id);
                    else playVaultVideo(item);
                  }}
                  onLongPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    if (selectMode) toggleSelectId(item.video_id);
                    else setActionItem(item);
                  }}
                  style={[styles.card, isSelected && styles.cardSelected]}
                >
                  {posterSource ? (
                    <Image
                      source={posterSource}
                      style={styles.posterImg}
                      contentFit="cover"
                      cachePolicy="memory"
                      transition={150}
                    />
                  ) : (
                    <View style={styles.posterFallback}>
                      <Film size={26} color="#64748b" />
                    </View>
                  )}

                  <LinearFade colors={CARD_TOP_SCRIM} style={CARD_TOP_SCRIM_STYLE} />
                  <LinearFade colors={CARD_BOTTOM_SCRIM} style={CARD_BOTTOM_SCRIM_STYLE} />

                  {/* Top Row */}
                  <View style={styles.cardTopRow}>
                    <View style={styles.cardTopLeft}>
                      {isOffline ? (
                        <View style={styles.offlineBadge}>
                          <Text style={styles.offlineBadgeText}>OFFLINE</Text>
                        </View>
                      ) : isDownloading ? (
                        <View style={styles.statusBadge}>
                          <Text style={styles.statusBadgeText}>SAVING</Text>
                        </View>
                      ) : item.resolution_tag ? (
                        <View style={styles.resBadge}>
                          <Text style={styles.resBadgeText}>{item.resolution_tag}</Text>
                        </View>
                      ) : null}
                    </View>

                    <View style={styles.cardTopRight}>
                      {selectMode ? (
                        <View style={[styles.selectCircle, isSelected && styles.selectCircleActive]}>
                          {isSelected && <Check size={12} color="#090a0c" strokeWidth={3} />}
                        </View>
                      ) : (
                        <>
                          <TouchableOpacity
                            onPress={() => handleToggleFavorite(item)}
                            hitSlop={6}
                            style={[styles.cardIconBtn, item.is_favorite && styles.cardIconBtnFav]}
                          >
                            <Heart
                              size={12.5}
                              color={item.is_favorite ? '#fb7185' : '#f8fafc'}
                              fill={item.is_favorite ? '#fb7185' : 'none'}
                            />
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => setActionItem(item)}
                            hitSlop={6}
                            style={styles.cardIconBtn}
                          >
                            <MoreVertical size={13} color="#f8fafc" />
                          </TouchableOpacity>
                        </>
                      )}
                    </View>
                  </View>

                  {/* Bottom Metadata */}
                  <View style={styles.cardBottom}>
                    <Text numberOfLines={2} style={styles.cardTitle}>
                      {formatDisplayTitle(item.title)}
                    </Text>
                    <View style={styles.cardMetaRow}>
                      <Text numberOfLines={1} style={styles.cardMeta}>
                        {formatBytes(item.file_size_bytes)}
                      </Text>
                      {durText ? (
                        <View style={styles.durPill}>
                          <Text style={styles.durPillText}>{durText}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        )}

        {/* Bulk Action Bottom Bar when in Select Mode */}
        {selectMode && selectedIds.size > 0 && (
          <View style={styles.bulkBar}>
            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={async () => {
                const targets = displayedVideos.filter((v) => selectedIds.has(v.video_id));
                if (targets.length === 0) return;
                setBulkBusy('subtitles');
                let queued = 0;
                let skipped = 0;
                for (const item of targets) {
                  try {
                    const res = await api.generateSubtitles({
                      source_type: 'vault',
                      source_id: item.video_id,
                      title: formatDisplayTitle(item.title),
                      language: 'en',
                      task: 'transcribe',
                      engine: 'auto',
                    });
                    if (res.already_exists) skipped += 1;
                    else queued += 1;
                  } catch {}
                }
                setBulkBusy(null);
                setSelectedIds(new Set());
                setSelectMode(false);
                onNotify(
                  queued > 0
                    ? `Queued ${queued} for subtitles${skipped ? ` (${skipped} already done)` : ''}`
                    : skipped > 0
                    ? `${skipped} already have subtitles`
                    : 'Could not queue subtitles'
                );
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(167,139,250,0.45)', backgroundColor: 'rgba(139,92,246,0.18)' }]}
            >
              <Captions size={15} color="#c4b5fd" />
              <Text style={[styles.bulkBtnText, { color: '#ede9fe' }]}>
                {bulkBusy === 'subtitles' ? '...' : 'Subtitles'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={async () => {
                const targets = displayedVideos.filter((v) => selectedIds.has(v.video_id) && v.source !== 'GDRIVE');
                if (targets.length === 0) {
                  onNotify('Selected clips are already on Drive');
                  return;
                }
                setBulkBusy('drive');
                let started = 0;
                for (const item of targets) {
                  try {
                    await api.uploadToDrive(item.video_id);
                    started += 1;
                  } catch {}
                }
                setBulkBusy(null);
                setSelectedIds(new Set());
                setSelectMode(false);
                onNotify(started > 0 ? `Uploading ${started} clip(s) to Google Drive` : 'Drive upload failed');
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(56,189,248,0.4)', backgroundColor: 'rgba(56,189,248,0.15)' }]}
            >
              <CloudUpload size={15} color="#7dd3fc" />
              <Text style={[styles.bulkBtnText, { color: '#e0f2fe' }]}>
                {bulkBusy === 'drive' ? '...' : 'To Drive'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={async () => {
                const ids = Array.from(selectedIds);
                setBulkBusy('main');
                let moved = 0;
                for (const id of ids) {
                  try {
                    await api.setMediaFlags(id, { is_hidden: false });
                    moved += 1;
                  } catch {}
                }
                setBulkBusy(null);
                setSelectedIds(new Set());
                setSelectMode(false);
                setVideos((prev) => prev.filter((x) => !ids.includes(x.video_id)));
                onNotify(`Allowed ${moved} clip(s) on Main App`);
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(52,211,153,0.4)', backgroundColor: 'rgba(16,185,129,0.14)' }]}
            >
              <Globe size={15} color="#6ee7b7" />
              <Text style={[styles.bulkBtnText, { color: '#d1fae5' }]}>Main</Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={() => {
                const ids = Array.from(selectedIds);
                Alert.alert(
                  `Delete ${ids.length} Vault clips?`,
                  'This permanently removes the selected clips from your Private Vault server storage.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete All',
                      style: 'destructive',
                      onPress: async () => {
                        setBulkBusy('delete');
                        let removed = 0;
                        for (const id of ids) {
                          try {
                            await api.deleteMedia(id);
                            removed += 1;
                          } catch {}
                        }
                        setBulkBusy(null);
                        setSelectedIds(new Set());
                        setSelectMode(false);
                        setVideos((prev) => prev.filter((x) => !ids.includes(x.video_id)));
                        onNotify(`Deleted ${removed} clip(s) from Vault`);
                      },
                    },
                  ]
                );
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(251,113,133,0.42)', backgroundColor: 'rgba(244,63,94,0.15)' }]}
            >
              <Trash2 size={15} color="#fda4af" />
              <Text style={[styles.bulkBtnText, { color: '#fecdd3' }]}>Delete</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Vault Item Action Sheet */}
        {actionItem && (
          <View style={styles.sheetBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setActionItem(null)} />
            <View style={styles.sheetCard}>
              <View style={styles.sheetHandle} />
              <View style={styles.sheetHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sheetEyebrow}>VAULT ITEM</Text>
                  <Text numberOfLines={2} style={styles.sheetTitle}>
                    {formatDisplayTitle(actionItem.title)}
                  </Text>
                  <Text style={styles.sheetMeta}>
                    {[
                      actionItem.resolution_tag || 'HD',
                      formatBytes(actionItem.file_size_bytes),
                      formatDuration(Number(actionItem.duration_seconds || 0)),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setActionItem(null)} style={styles.iconCircle}>
                  <X size={16} color="#cbd5e1" />
                </TouchableOpacity>
              </View>

              <View style={styles.sheetActions}>
                <TouchableOpacity
                  onPress={() => playVaultVideo(actionItem)}
                  style={styles.sheetPrimaryBtn}
                  activeOpacity={0.85}
                >
                  <Play size={15} color="#090a0b" fill="#090a0b" />
                  <Text style={styles.sheetPrimaryText}>Play Video</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    const target = actionItem;
                    setActionItem(null);
                    setSubtitleItem(target);
                  }}
                  style={[styles.sheetBtn, { borderColor: 'rgba(167,139,250,0.38)', backgroundColor: 'rgba(139,92,246,0.12)' }]}
                  activeOpacity={0.84}
                >
                  <Captions size={16} color="#a78bfa" />
                  <Text style={[styles.sheetBtnText, { color: '#ede9fe' }]}>Generate Subtitles</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => handleDownloadToPhone(actionItem)}
                  style={styles.sheetBtn}
                  activeOpacity={0.84}
                >
                  <Download size={16} color="#e5e7eb" />
                  <Text style={styles.sheetBtnText}>Save Offline to Phone</Text>
                </TouchableOpacity>

                {actionItem.source !== 'GDRIVE' && (
                  <TouchableOpacity
                    disabled={uploadingDriveId === actionItem.video_id}
                    onPress={() => handleUploadToDrive(actionItem)}
                    style={styles.sheetBtn}
                    activeOpacity={0.84}
                  >
                    <CloudUpload size={16} color="#f3f4f6" />
                    <Text style={styles.sheetBtnText}>
                      {uploadingDriveId === actionItem.video_id
                        ? 'Starting Google Drive Upload...'
                        : 'Upload to Google Drive'}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={() => handleToggleFavorite(actionItem)}
                  style={styles.sheetBtn}
                  activeOpacity={0.84}
                >
                  <Heart
                    size={16}
                    color={actionItem.is_favorite ? '#fb7185' : '#cbd5e1'}
                    fill={actionItem.is_favorite ? '#fb7185' : 'none'}
                  />
                  <Text style={styles.sheetBtnText}>
                    {actionItem.is_favorite ? 'Remove from Favorites' : 'Add to Favorites'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => handleDeleteVideo(actionItem)}
                  style={[styles.sheetBtn, styles.sheetDangerBtn]}
                  activeOpacity={0.84}
                >
                  <Trash2 size={16} color="#fb7185" />
                  <Text style={[styles.sheetBtnText, { color: '#fecdd3' }]}>Delete from Vault</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        {/* Sort Picker Sheet */}
        {sortSheetOpen && (
          <View style={styles.sheetBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setSortSheetOpen(false)} />
            <View style={styles.sheetCard}>
              <View style={styles.sheetHandle} />
              <Text style={styles.sheetTitle}>Sort Vault Videos</Text>
              <View style={styles.sheetActions}>
                {VAULT_SORT_OPTIONS.map((opt) => {
                  const active = sortBy === opt.id;
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      onPress={() => {
                        setSortBy(opt.id);
                        setSortSheetOpen(false);
                      }}
                      style={[
                        styles.sheetBtn,
                        active && {
                          borderColor: 'rgba(192,132,252,0.55)',
                          backgroundColor: 'rgba(139,92,246,0.16)',
                        },
                      ]}
                    >
                      <Text style={[styles.sheetBtnText, { flex: 1 }, active && { color: '#e9d5ff' }]}>
                        {opt.label}
                      </Text>
                      {active && <Check size={16} color="#c084fc" />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        )}
        <GenerateSubtitlesSheet
          visible={Boolean(subtitleItem)}
          sourceType="vault"
          sourceId={subtitleItem?.video_id || ''}
          title={subtitleItem ? formatDisplayTitle(subtitleItem.title) : 'Vault Video'}
          onClose={() => setSubtitleItem(null)}
          onNotify={onNotify}
        />
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: MIDNIGHT.bg },
  topChrome: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  lockEmblem: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.44)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    color: '#c084fc',
    fontSize: 9,
    fontFamily: FONTS.extrabold,
    letterSpacing: 1.5,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  title: {
    color: MIDNIGHT.textPrimary,
    fontSize: 20,
    fontFamily: FONTS.extrabold,
    letterSpacing: -0.4,
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.42)',
  },
  countPillText: {
    color: '#e9d5ff',
    fontSize: 10.5,
    fontFamily: FONTS.extrabold,
    ...TABULAR_NUMS,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: MIDNIGHT.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleActive: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderColor: 'rgba(192, 132, 252, 0.5)',
  },
  selectStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  selectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.45)',
  },
  selectAllText: { color: '#ede9fe', fontSize: 11.5, fontFamily: FONTS.bold },
  selectCountText: { color: '#cbd5e1', fontSize: 11.5, fontFamily: FONTS.semibold, flex: 1, textAlign: 'center' },
  selectDoneBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  selectDoneText: { color: '#f8fafc', fontSize: 11.5, fontFamily: FONTS.bold },
  cardSelected: {
    borderColor: '#a78bfa',
    borderWidth: 2,
  },
  selectCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.8,
    borderColor: 'rgba(255,255,255,0.75)',
    backgroundColor: 'rgba(9,10,12,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectCircleActive: {
    backgroundColor: '#a78bfa',
    borderColor: '#ddd6fe',
  },
  bulkBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#131519',
    borderTopWidth: 1,
    borderTopColor: 'rgba(167,139,250,0.32)',
  },
  bulkBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1,
  },
  bulkBtnText: { fontSize: 11, fontFamily: FONTS.bold },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    borderRadius: 999,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.4)',
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    color: MIDNIGHT.textPrimary,
    fontSize: 13.5,
    fontFamily: FONTS.medium,
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: MIDNIGHT.surface,
    borderRadius: 999,
    padding: 4,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7.5,
    borderRadius: 999,
  },
  segmentBtnActive: {
    backgroundColor: '#c084fc',
  },
  segmentText: {
    color: MIDNIGHT.textMuted,
    fontSize: 11.5,
    fontFamily: FONTS.semibold,
  },
  segmentTextActive: {
    color: '#09090b',
    fontFamily: FONTS.extrabold,
  },
  gridContent: {
    padding: 14,
    paddingBottom: 32,
  },
  gridRow: {
    gap: 12,
    marginBottom: 12,
  },
  card: {
    flex: 1,
    maxWidth: '48.5%',
    aspectRatio: 3 / 4,
    borderRadius: 18,
    backgroundColor: MIDNIGHT.surface,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.22)',
    position: 'relative',
  },
  posterImg: { width: '100%', height: '100%' },
  posterFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: MIDNIGHT.surfaceElevated,
  },
  cardTopRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  cardTopLeft: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  cardTopRight: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  offlineBadge: {
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
    borderRadius: 7,
    backgroundColor: 'rgba(52, 211, 153, 0.92)',
  },
  offlineBadgeText: {
    color: '#042f2e',
    fontSize: 8.5,
    fontFamily: FONTS.extrabold,
  },
  statusBadge: {
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
    borderRadius: 7,
    backgroundColor: 'rgba(229,231,235, 0.88)',
  },
  statusBadgeText: {
    color: '#090a0b',
    fontSize: 8.5,
    fontFamily: FONTS.extrabold,
  },
  resBadge: {
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
    borderRadius: 7,
    backgroundColor: 'rgba(139, 92, 246, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(233, 213, 255, 0.35)',
  },
  resBadgeText: {
    color: '#ffffff',
    fontSize: 8.5,
    fontFamily: FONTS.extrabold,
  },
  cardIconBtn: {
    width: 27,
    height: 27,
    borderRadius: 14,
    backgroundColor: 'rgba(9, 10, 11, 0.68)',
    borderWidth: 1,
    borderColor: 'rgba(248, 250, 252, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardIconBtnFav: {
    backgroundColor: 'rgba(244, 63, 94, 0.3)',
    borderColor: 'rgba(251, 113, 133, 0.58)',
  },
  cardBottom: {
    position: 'absolute',
    left: 9,
    right: 9,
    bottom: 9,
    gap: 5,
  },
  cardTitle: {
    color: MIDNIGHT.textPrimary,
    fontSize: 12.5,
    fontFamily: FONTS.bold,
    lineHeight: 16,
  },
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  cardMeta: {
    color: MIDNIGHT.textSecondary,
    fontSize: 10.5,
    fontFamily: FONTS.semibold,
    ...TABULAR_NUMS,
  },
  durPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(9, 10, 11, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  durPillText: {
    color: MIDNIGHT.textPrimary,
    fontSize: 9.5,
    fontFamily: FONTS.bold,
    ...TABULAR_NUMS,
  },
  emptyCard: {
    margin: 16,
    marginTop: 28,
    padding: 26,
    borderRadius: 22,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.3)',
    alignItems: 'center',
    gap: 10,
  },
  emptyIconWrap: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(139, 92, 246, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    color: MIDNIGHT.textPrimary,
    fontSize: 16,
    fontFamily: FONTS.extrabold,
  },
  emptySub: {
    color: MIDNIGHT.textMuted,
    fontSize: 12.5,
    fontFamily: FONTS.medium,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    height: 40,
    borderRadius: 999,
    backgroundColor: '#c084fc',
    marginTop: 6,
  },
  retryText: {
    color: '#09090b',
    fontSize: 12.5,
    fontFamily: FONTS.extrabold,
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(2, 6, 23, 0.76)',
    justifyContent: 'flex-end',
    zIndex: 40,
  },
  sheetCard: {
    backgroundColor: MIDNIGHT.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.36)',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 14,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.34)',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  sheetEyebrow: {
    color: '#c084fc',
    fontSize: 9.5,
    fontFamily: FONTS.extrabold,
    letterSpacing: 1.3,
  },
  sheetTitle: {
    color: MIDNIGHT.textPrimary,
    fontSize: 16,
    fontFamily: FONTS.extrabold,
    marginTop: 2,
  },
  sheetMeta: {
    color: MIDNIGHT.textMuted,
    fontSize: 11.5,
    fontFamily: FONTS.semibold,
    marginTop: 4,
    ...TABULAR_NUMS,
  },
  sheetActions: { gap: 9 },
  sheetPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 15,
    backgroundColor: '#c084fc',
  },
  sheetPrimaryText: {
    color: '#090a0b',
    fontSize: 13.5,
    fontFamily: FONTS.extrabold,
  },
  sheetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 45,
    paddingHorizontal: 15,
    borderRadius: 14,
    backgroundColor: MIDNIGHT.surfaceElevated,
    borderWidth: 1,
    borderColor: MIDNIGHT.border,
  },
  sheetDangerBtn: {
    backgroundColor: 'rgba(244, 63, 94, 0.14)',
    borderColor: 'rgba(251, 113, 133, 0.38)',
  },
  sheetBtnText: {
    color: MIDNIGHT.textPrimary,
    fontSize: 13,
    fontFamily: FONTS.bold,
  },
});
