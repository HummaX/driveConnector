import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import {
  ChevronDown,
  ChevronUp,
  CloudDownload,
  Download,
  Film,
  Lock,
  Pause,
  Play,
  RotateCw,
  Share2,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react-native';
import { PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import { useDownloads } from '../services/downloadManager';
import {
  ensureLocalVideoThumb,
  getCachedLocalThumb,
  hasFailedLocalThumb,
  isThumbnailCandidateUri,
} from '../services/localThumbCache';
import { useServerTransfers } from '../services/transferStream';
import { formatBytes, formatDisplayTitle, formatEta, formatSpeed, parseMagnetLink } from '../utils/format';
import { compileTransferPacks } from '../utils/transferGrouping';
import { FONTS, TABULAR_NUMS } from '../theme/typography';

interface DownloadsScreenProps {
  isActive?: boolean;
  canVault?: boolean;
  initialSubTab?: { subTab: 'phone' | 'server'; nonce: number } | null;
  onOpenVault?: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onNotify: (msg: string) => void;
}

function sanitizeStageText(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\(\s*\)/g, '')
    .replace(/\s*·\s*(?=$|\))/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const DownloadsScreen: React.FC<DownloadsScreenProps> = React.memo(({
  isActive = true,
  canVault = false,
  initialSubTab = null,
  onOpenVault,
  onLaunchPlayer,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'phone' | 'server'>(initialSubTab?.subTab || 'phone');
  const [pasteUrl, setPasteUrl] = useState('');
  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>({});
  const [localThumbs, setLocalThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab.subTab);
    }
  }, [initialSubTab?.nonce, initialSubTab]);
  const {
    transfers: serverTransfers,
    connectionState,
    refresh: loadServerTransfers,
  } = useServerTransfers(isActive);
  const compiledServerTransfers = useMemo(() => compileTransferPacks(serverTransfers), [serverTransfers]);

  const {
    items: localItems,
    startDownload,
    pauseDownload,
    resumeDownload,
    pauseAll,
    resumeAll,
    retryDownload,
    deleteDownload,
    shareDownload,
  } = useDownloads();

  const completedThumbKey = useMemo(
    () =>
      localItems
        .filter((it) => it.status === 'completed' && it.fileUri && isThumbnailCandidateUri(it.fileUri))
        .map((it) => `${it.id}:${it.fileUri}`)
        .join('|'),
    [localItems]
  );

  useEffect(() => {
    if (!isActive || subTab !== 'phone' || !completedThumbKey) return;
    let cancelled = false;
    const pairs = completedThumbKey.split('|').filter(Boolean);
    pairs.forEach((pair) => {
      const sep = pair.indexOf(':');
      if (sep <= 0) return;
      const id = pair.slice(0, sep);
      const uri = pair.slice(sep + 1);
      if (!uri || hasFailedLocalThumb(id)) return;
      const cached = getCachedLocalThumb(id);
      if (cached) {
        setLocalThumbs((prev) => (prev[id] === cached ? prev : { ...prev, [id]: cached }));
        return;
      }
      ensureLocalVideoThumb(id, uri).then((thumbUri) => {
        if (!cancelled && thumbUri) {
          setLocalThumbs((prev) => (prev[id] === thumbUri ? prev : { ...prev, [id]: thumbUri }));
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [isActive, subTab, completedThumbKey]);

  const phoneSummary = useMemo(() => {
    const saved = localItems.filter((item) => item.status === 'completed');
    const active = localItems.filter((item) => item.status === 'downloading');
    const queued = localItems.filter((item) => item.status === 'queued');
    const paused = localItems.filter((item) => item.status === 'paused');
    const totalSavedBytes = saved.reduce(
      (acc, item) => acc + (item.totalBytes || item.downloadedBytes || 0),
      0
    );
    return {
      savedCount: saved.length,
      activeCount: active.length,
      queuedCount: queued.length,
      pausedCount: paused.length,
      totalSavedBytes,
    };
  }, [localItems]);

  const handleQuickAdd = async () => {
    const clean = pasteUrl.trim();
    if (!clean) return;
    const magnet = parseMagnetLink(clean);
    if (magnet.isTorrent) {
      try {
        const res = await api.downloadCatalogStream({
          infohash: magnet.infohash,
          title: magnet.title || undefined,
          sources: magnet.sources,
        });
        setPasteUrl('');
        setSubTab('server');
        loadServerTransfers();
        onNotify(res.message || 'Torrent queued on server');
      } catch (err: unknown) {
        onNotify(err instanceof Error ? err.message : 'Unable to queue torrent');
      }
      return;
    }
    if (subTab === 'server') {
      try {
        await api.ingestUrl(clean, undefined, undefined, { isHidden: canVault });
        setPasteUrl('');
        setSubTab('server');
        loadServerTransfers();
        onNotify(canVault ? 'Saved to Private Vault behind VPN' : 'Queued for download');
      } catch (err: unknown) {
        onNotify(err instanceof Error ? err.message : 'Unable to connect');
      }
      return;
    }
    if (!/^https?:\/\//i.test(clean)) {
      onNotify('Enter a valid http:// or https:// link');
      return;
    }
    const guessTitle = clean.split('/').pop()?.split('?')[0] || 'Download.mp4';
    setPasteUrl('');
    try {
      await startDownload(clean, guessTitle);
      onNotify(`Downloading "${guessTitle}"`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Download failed');
    }
  };

  return (
    <View style={styles.root}>
      {/* Editorial Header + 2-Card Bento Metric Switcher */}
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View>
            <Text style={styles.eyebrow}>OFFLINE &amp; CLOUD</Text>
            <Text style={styles.title}>Transfer Hub</Text>
          </View>
          {canVault && onOpenVault ? (
            <TouchableOpacity
              onPress={onOpenVault}
              activeOpacity={0.82}
              style={styles.vaultQuickBtn}
              accessibilityLabel="Open Private Vault videos"
            >
              <Lock size={13} color="#c4b5fd" />
              <Text style={styles.vaultQuickText}>Vault</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <View style={styles.bentoSwitcher}>
          <TouchableOpacity
            onPress={() => setSubTab('phone')}
            activeOpacity={0.85}
            style={[styles.bentoCard, subTab === 'phone' && styles.bentoCardActive]}
          >
            <View style={styles.bentoTopRow}>
              <Smartphone size={14} color={subTab === 'phone' ? '#090a0b' : '#86efac'} />
              <Text style={[styles.bentoLabel, subTab === 'phone' && styles.bentoLabelActive]}>ON PHONE</Text>
            </View>
            <Text style={[styles.bentoCount, subTab === 'phone' && styles.bentoCountActive]}>
              {localItems.length}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setSubTab('server')}
            activeOpacity={0.85}
            style={[styles.bentoCard, subTab === 'server' && styles.bentoCardActive]}
          >
            <View style={styles.bentoTopRow}>
              <CloudDownload size={14} color={subTab === 'server' ? '#090a0b' : '#818cf8'} />
              <Text style={[styles.bentoLabel, subTab === 'server' && styles.bentoLabelActive]}>CLOUD QUEUE</Text>
              {connectionState === 'live' && (
                <View style={[styles.liveDot, subTab === 'server' && { backgroundColor: '#042f2e', borderWidth: 1.5, borderColor: '#090a0b' }]} />
              )}
            </View>
            <Text style={[styles.bentoCount, subTab === 'server' && styles.bentoCountActive]}>
              {compiledServerTransfers.length}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

        {/* Quick Paste URL Bar */}
      <View style={styles.pasteRow}>
        <View style={styles.pasteBox}>
          <TextInput
            value={pasteUrl}
            onChangeText={setPasteUrl}
            onSubmitEditing={handleQuickAdd}
            placeholder={subTab === 'server' ? 'Paste any video or magnet link...' : 'Paste a direct video link to save on phone...'}
            placeholderTextColor="#71717a"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            style={styles.pasteInput}
          />
          {pasteUrl.length > 0 && (
            <TouchableOpacity onPress={() => setPasteUrl('')} hitSlop={6}>
              <X size={15} color="#a1a1aa" />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity onPress={handleQuickAdd} style={styles.addBtn}>
          <Download size={15} color="#09090b" />
          <Text style={styles.addBtnText}>Go</Text>
        </TouchableOpacity>
      </View>

      {subTab === 'phone' ? (
        <FlatList
          data={localItems}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            localItems.length > 0 ? (
              <View style={styles.summaryBanner}>
                <View style={styles.summaryLeft}>
                  <View style={styles.summaryIcon}>
                    <Smartphone size={14} color="#34d399" />
                  </View>
                  <Text style={styles.summaryText}>
                    {phoneSummary.savedCount} saved offline · {formatBytes(phoneSummary.totalSavedBytes)}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {phoneSummary.activeCount + phoneSummary.queuedCount > 0 ? (
                    <TouchableOpacity onPress={pauseAll} style={styles.summaryActivePill}>
                      <Text style={styles.summaryActiveText}>Pause All</Text>
                    </TouchableOpacity>
                  ) : null}
                  {phoneSummary.pausedCount > 0 ? (
                    <TouchableOpacity
                      onPress={resumeAll}
                      style={[styles.summaryActivePill, { backgroundColor: 'rgba(52,211,153,0.16)', borderColor: 'rgba(52,211,153,0.35)' }]}
                    >
                      <Text style={[styles.summaryActiveText, { color: '#6ee7b7' }]}>Resume All</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconCircle}>
                <Smartphone size={26} color="#34d399" />
              </View>
              <Text style={styles.emptyTitle}>No offline downloads</Text>
            </View>
          }
          renderItem={({ item }) => {
            const pct =
              item.status === 'completed'
                ? 100
                : item.totalBytes > 0
                ? Math.min(100, (item.downloadedBytes / item.totalBytes) * 100)
                : 0;
            const thumbUri = localThumbs[item.id] || getCachedLocalThumb(item.id);
            return (
              <View style={styles.card}>
                <View style={styles.cardHeaderRow}>
                  {item.status === 'completed' && (
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() =>
                        onLaunchPlayer({
                          uri: item.fileUri,
                          title: item.title,
                          subtitle: 'Offline Playback',
                          videoId: item.videoId,
                          isLocalFile: true,
                        })
                      }
                      style={styles.thumbBox}
                    >
                      {thumbUri ? (
                        <Image source={{ uri: thumbUri }} style={styles.thumbImg} contentFit="cover" cachePolicy="memory-disk" />
                      ) : (
                        <Film size={20} color="#52525b" />
                      )}
                    </TouchableOpacity>
                  )}
                  <View style={styles.cardHeaderBody}>
                    <View style={styles.cardTop}>
                      <Text numberOfLines={1} style={styles.cardTitle}>
                        {item.title}
                      </Text>
                      <Text style={styles.pctText}>{Math.round(pct)}%</Text>
                    </View>

                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, styles.progressFillPhone, { width: `${pct}%` }]} />
                    </View>
                  </View>
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    {item.totalBytes > 0
                      ? `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)}`
                      : formatBytes(item.downloadedBytes)}
                  </Text>
                  <View
                    style={[
                      styles.statusPill,
                      item.status === 'completed'
                        ? styles.statusCompleted
                        : item.status === 'failed'
                        ? styles.statusFailed
                        : item.status === 'paused' || item.status === 'queued'
                        ? styles.statusPaused
                        : styles.statusActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        item.status === 'completed'
                          ? { color: '#4ade80' }
                          : item.status === 'failed'
                          ? { color: '#fca5a5' }
                          : item.status === 'paused'
                          ? { color: '#bbf7d0' }
                          : item.status === 'queued'
                          ? { color: '#c4b5fd' }
                          : { color: '#93c5fd' },
                      ]}
                      numberOfLines={1}
                    >
                      {item.status === 'completed'
                        ? 'Saved Offline'
                        : item.status === 'queued'
                        ? 'Queued'
                        : item.status === 'paused'
                        ? 'Paused'
                        : item.status === 'failed'
                        ? item.error || 'Failed'
                        : [formatSpeed(item.speedBps), formatEta(item.etaSeconds)].filter(Boolean).join(' · ') || 'Downloading'}
                    </Text>
                  </View>
                </View>

                <View style={styles.actionRow}>
                  {item.status === 'completed' && (
                    <>
                      <TouchableOpacity
                        onPress={() =>
                          onLaunchPlayer({
                            uri: item.fileUri,
                            title: item.title,
                            subtitle: 'Offline Playback',
                            videoId: item.videoId,
                            isLocalFile: true,
                          })
                        }
                        style={styles.primaryPill}
                      >
                        <Play size={13} color="#09090b" />
                        <Text style={styles.primaryPillText}>Play Offline</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => shareDownload(item.id)} style={styles.secondaryPill}>
                        <Share2 size={13} color="#fafafa" />
                        <Text style={styles.secondaryPillText}>Share</Text>
                      </TouchableOpacity>
                    </>
                  )}
                  {(item.status === 'downloading' || item.status === 'queued') && (
                    <TouchableOpacity onPress={() => pauseDownload(item.id)} style={styles.secondaryPill}>
                      <Pause size={13} color="#fafafa" />
                      <Text style={styles.secondaryPillText}>Pause</Text>
                    </TouchableOpacity>
                  )}
                  {item.status === 'paused' && (
                    <TouchableOpacity onPress={() => resumeDownload(item.id)} style={styles.primaryPill}>
                      <Play size={13} color="#09090b" />
                      <Text style={styles.primaryPillText}>Resume</Text>
                    </TouchableOpacity>
                  )}
                  {item.status === 'failed' && (
                    <TouchableOpacity onPress={() => retryDownload(item.id)} style={styles.primaryPill}>
                      <RotateCw size={13} color="#09090b" />
                      <Text style={styles.primaryPillText}>Retry</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={() =>
                      Alert.alert('Delete Offline Download', `Remove "${item.title}" from phone storage?`, [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Delete', style: 'destructive', onPress: () => deleteDownload(item.id) },
                      ])
                    }
                    style={styles.secondaryPill}
                  >
                    <Trash2 size={13} color="#f87171" />
                    <Text style={[styles.secondaryPillText, { color: '#f87171' }]}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          }}
        />
      ) : (
        <FlatList
          data={compiledServerTransfers}
          keyExtractor={(item, idx) => item.id || item.videoIds?.[0] || String(idx)}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            compiledServerTransfers.length > 0 ? (
              <TouchableOpacity
                onPress={async () => {
                  await api.clearFinishedTransfers().catch(() => {});
                  loadServerTransfers();
                }}
                style={styles.clearBtn}
              >
                <Text style={styles.secondaryPillText}>Clear Finished Downloads</Text>
              </TouchableOpacity>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <View style={[styles.emptyIconCircle, styles.emptyIconCloud]}>
                <CloudDownload size={26} color="#86efac" />
              </View>
              <Text style={styles.emptyTitle}>Cloud queue is empty</Text>
            </View>
          }
          renderItem={({ item }) => {
            const pct = Math.min(100, Math.max(0, Number(item.percentage || 0)));
            const isTorrent = item.isTorrent;
            const seeds = Math.max(0, Number(item.seeds ?? 0));
            const leechers = Math.max(0, Number(item.leechers ?? 0));
            const activeIds = item.children
              .filter((c) => ['DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED'].includes(c.status))
              .map((c) => c.video_id || c.id || '')
              .filter(Boolean);
            const targetIds = activeIds.length > 0 ? activeIds : item.videoIds;
            const isExpanded = Boolean(expandedPacks[item.id]);
            return (
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text numberOfLines={1} style={[styles.cardTitle, { flexShrink: 1 }]}>
                      {formatDisplayTitle(item.title || item.id)}
                    </Text>
                    {item.isPack && (
                      <TouchableOpacity
                        onPress={() => setExpandedPacks((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                        style={styles.packBadge}
                      >
                        <Text style={styles.packBadgeText}>{item.children.length} eps</Text>
                        {isExpanded ? <ChevronUp size={11} color="#bbf7d0" /> : <ChevronDown size={11} color="#bbf7d0" />}
                      </TouchableOpacity>
                    )}
                  </View>
                  <Text style={styles.pctText}>{Math.round(pct)}%</Text>
                </View>

                <Text numberOfLines={1} style={styles.metaText}>
                  {sanitizeStageText(item.stage) || item.status}
                </Text>

                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${pct}%` }]} />
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    {item.total_bytes ? `${formatBytes(item.downloaded_bytes)} / ${formatBytes(item.total_bytes)}` : ''}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                    {isTorrent && (
                      <>
                        <View style={seeds > 0 ? styles.seedBadge : styles.leechBadge}>
                          <Text style={seeds > 0 ? styles.seedText : styles.leechText}>▲ {seeds}</Text>
                        </View>
                        <View style={styles.leechBadge}>
                          <Text style={styles.leechText}>▼ {leechers}</Text>
                        </View>
                      </>
                    )}
                    {Number(item.speed_mbs || 0) > 0 && (
                      <Text style={styles.metaText}>{Number(item.speed_mbs).toFixed(1)} MB/s</Text>
                    )}
                  </View>
                </View>

                {item.isPack && isExpanded && (
                  <View style={styles.packChildrenBox}>
                    {item.children.map((ep) => {
                      const epId = ep.video_id || ep.id || '';
                      const epPct = Math.round(Math.min(100, Math.max(0, Number(ep.percentage || 0))));
                      return (
                        <View key={epId} style={styles.packChildRow}>
                          <Text numberOfLines={1} style={styles.packChildTitle}>
                            {formatDisplayTitle(ep.title || epId)}
                          </Text>
                          <Text style={styles.metaText}>
                            {ep.status === 'LOCAL_READY' ? 'Ready' : ep.status === 'FAILED' ? 'Failed' : `${epPct}%`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                )}

                {item.status === 'LOCAL_READY' && item.videoIds[0] && (
                  <View style={styles.actionRow}>
                    <TouchableOpacity
                      onPress={async () => {
                        const vid = item.videoIds[0];
                        if (!vid) return;
                        const media = await api.getMediaItem(vid).catch(() => null);
                        onLaunchPlayer({
                          uri: api.getStreamUrl(vid),
                          title: formatDisplayTitle(media?.title || item.title || vid),
                          subtitle: media
                            ? `${media.resolution_tag || 'HD'} · ${formatBytes(media.file_size_bytes)}`
                            : formatBytes(item.total_bytes),
                          videoId: vid,
                          resumeSeconds: media ? Number(media.last_position_seconds || 0) : 0,
                          isCloudStream: false,
                          fileSizeBytes: Number(media?.file_size_bytes || item.total_bytes || 0),
                          downloadUrl: api.getDeviceDownloadUrl(vid),
                          audioTracks: media?.audio_tracks || [],
                          subtitleTracks: media?.subtitle_tracks || [],
                        });
                      }}
                      style={styles.primaryPill}
                    >
                      <Play size={12} color="#09090b" />
                      <Text style={styles.primaryPillText}>Watch Now</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {item.status !== 'LOCAL_READY' && targetIds.length > 0 && (
                  <View style={styles.actionRow}>
                    {isTorrent && item.status === 'PAUSED' && activeIds.length > 0 && (
                      <TouchableOpacity
                        onPress={async () => {
                          await Promise.all(activeIds.map((vid) => api.resumeTransfer(vid).catch(() => {})));
                          loadServerTransfers();
                        }}
                        style={styles.primaryPill}
                      >
                        <Play size={12} color="#09090b" />
                        <Text style={styles.primaryPillText}>Resume</Text>
                      </TouchableOpacity>
                    )}
                    {isTorrent && item.status === 'DOWNLOADING' && activeIds.length > 0 && (
                      <TouchableOpacity
                        onPress={async () => {
                          await Promise.all(activeIds.map((vid) => api.pauseTransfer(vid).catch(() => {})));
                          loadServerTransfers();
                        }}
                        style={styles.secondaryPill}
                      >
                        <Pause size={12} color="#fafafa" />
                        <Text style={styles.secondaryPillText}>Pause</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      onPress={() =>
                        Alert.alert(
                          'Cancel Server Transfer',
                          `Cancel transfer for "${formatDisplayTitle(item.title || item.id)}"?`,
                          [
                            { text: 'Keep', style: 'cancel' },
                            {
                              text: 'Cancel Transfer',
                              style: 'destructive',
                              onPress: async () => {
                                await Promise.all(targetIds.map((vid) => api.cancelTransfer(vid).catch(() => {})));
                                loadServerTransfers();
                              },
                            },
                          ]
                        )
                      }
                      style={styles.secondaryPill}
                    >
                      <Trash2 size={12} color="#f87171" />
                      <Text style={[styles.secondaryPillText, { color: '#f87171' }]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          }}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#090a0b' },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 12,
  },
  eyebrow: { color: '#86efac', fontSize: 9.5, fontFamily: FONTS.extrabold, letterSpacing: 1.6 },
  title: { color: '#f8fafc', fontSize: 24, fontFamily: FONTS.extrabold, letterSpacing: -0.6, marginTop: 1 },
  bentoSwitcher: {
    flexDirection: 'row',
    gap: 10,
  },
  bentoCard: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 20,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    gap: 4,
  },
  bentoCardActive: {
    backgroundColor: '#86efac',
    borderColor: '#bbf7d0',
  },
  bentoTopRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bentoLabel: { color: '#94a3b8', fontSize: 10, fontFamily: FONTS.extrabold, letterSpacing: 1 },
  bentoLabelActive: { color: '#090a0b' },
  bentoCount: { color: '#f8fafc', fontSize: 24, fontFamily: FONTS.extrabold, letterSpacing: -0.6 },
  bentoCountActive: { color: '#090a0b' },
  switcher: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 15,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  switchBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7.5,
    borderRadius: 12,
  },
  switchActive: { backgroundColor: '#86efac' },
  switchText: { color: '#94a3b8', fontSize: 11, fontWeight: '600' },
  switchTextActive: { color: '#090a0b', fontWeight: '800' },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10b981',
  },
  pasteRow: { flexDirection: 'row', gap: 8, padding: 14, paddingBottom: 8 },
  pasteBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 43,
    borderRadius: 15,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 12,
  },
  pasteInput: {
    flex: 1,
    color: '#f8fafc',
    fontSize: 12,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 43,
    paddingHorizontal: 15,
    borderRadius: 15,
    backgroundColor: '#86efac',
  },
  addBtnText: { color: '#090a0b', fontSize: 12, fontWeight: '800' },
  listContent: { padding: 14, gap: 10, paddingBottom: 28 },
  summaryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 15,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.24)',
  },
  summaryLeft: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 },
  summaryIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: 'rgba(52,211,153,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryText: { color: '#e4e4e7', fontSize: 12, fontFamily: FONTS.bold, ...TABULAR_NUMS },
  summaryActivePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.4)',
  },
  summaryActiveText: { color: '#c4b5fd', fontSize: 10, fontWeight: '800' },
  emptyBox: {
    padding: 32,
    borderRadius: 22,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.18)',
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(52,211,153,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyIconCloud: {
    backgroundColor: 'rgba(134,239,172,0.14)',
    borderColor: 'rgba(134,239,172,0.35)',
  },
  emptyTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '700' },
  vaultQuickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(192,132,252,0.45)',
  },
  vaultQuickText: {
    color: '#e9d5ff',
    fontSize: 12,
    fontFamily: FONTS.extrabold,
  },
  card: {
    padding: 14,
    borderRadius: 19,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    gap: 8,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  cardHeaderBody: { flex: 1, gap: 7, minWidth: 0 },
  thumbBox: {
    width: 82,
    height: 50,
    borderRadius: 11,
    backgroundColor: '#1a1d20',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.22)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImg: { width: '100%', height: '100%' },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  cardTitle: { color: '#f8fafc', fontSize: 13, fontFamily: FONTS.bold, flex: 1 },
  pctText: { color: '#bbf7d0', fontSize: 12, fontFamily: FONTS.extrabold, ...TABULAR_NUMS },
  progressTrack: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#6366f1' },
  progressFillPhone: { backgroundColor: '#4ade80' },
  metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  metaText: { color: '#a1a1aa', fontSize: 11, fontFamily: FONTS.medium, ...TABULAR_NUMS },
  statusPill: {
    maxWidth: '58%',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusCompleted: { backgroundColor: 'rgba(34,197,94,0.12)', borderColor: 'rgba(34,197,94,0.35)' },
  statusPaused: { backgroundColor: 'rgba(245,158,11,0.12)', borderColor: 'rgba(245,158,11,0.35)' },
  statusFailed: { backgroundColor: 'rgba(239,68,68,0.12)', borderColor: 'rgba(239,68,68,0.35)' },
  statusActive: { backgroundColor: 'rgba(59,130,246,0.12)', borderColor: 'rgba(59,130,246,0.35)' },
  statusPillText: { fontSize: 10, fontWeight: '700' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  primaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#86efac',
  },
  primaryPillText: { color: '#090a0b', fontSize: 11, fontWeight: '800' },
  secondaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#1a1d20',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  secondaryPillText: { color: '#e4e4e7', fontSize: 11, fontWeight: '600' },
  clearBtn: {
    alignSelf: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    marginBottom: 4,
  },
  seedBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(34,197,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(34,197,94,0.35)',
  },
  seedText: { color: '#4ade80', fontSize: 10, fontWeight: '700' },
  leechBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
  },
  leechText: { color: '#f87171', fontSize: 10, fontWeight: '700' },
  packBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(134,239,172,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.38)',
  },
  packBadgeText: {
    color: '#dcfce7',
    fontSize: 11,
    fontWeight: '700',
  },
  packChildrenBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    gap: 6,
  },
  packChildRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  packChildTitle: {
    flex: 1,
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '500',
  },
});
