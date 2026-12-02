import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  CloudDownload,
  Download,
  Pause,
  Play,
  RotateCw,
  Share2,
  Smartphone,
  Trash2,
} from 'lucide-react-native';
import { PlayerLaunchRequest, TransferItem } from '../types';
import { api } from '../services/api';
import { useDownloads } from '../services/downloadManager';
import { formatBytes, formatDisplayTitle, formatEta, formatSpeed } from '../utils/format';

interface DownloadsScreenProps {
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onNotify: (msg: string) => void;
}

export function sanitizeStageText(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\(\s*\)/g, '')
    .replace(/\s*·\s*(?=$|\))/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const DownloadsScreen: React.FC<DownloadsScreenProps> = ({ onLaunchPlayer, onNotify }) => {
  const [subTab, setSubTab] = useState<'phone' | 'server'>('phone');
  const [pasteUrl, setPasteUrl] = useState('');
  const [serverTransfers, setServerTransfers] = useState<TransferItem[]>([]);

  const {
    items: localItems,
    startDownload,
    pauseDownload,
    resumeDownload,
    retryDownload,
    deleteDownload,
    shareDownload,
  } = useDownloads();

  const loadServerTransfers = useCallback(async () => {
    try {
      const list = await api.getActiveTransfers();
      setServerTransfers(list);
    } catch {
      // ignore if server offline
    }
  }, []);

  useEffect(() => {
    loadServerTransfers();
    const timer = setInterval(loadServerTransfers, 3500);
    return () => clearInterval(timer);
  }, [loadServerTransfers]);

  const handleQuickAdd = async () => {
    const clean = pasteUrl.trim();
    if (!clean) return;
    if (subTab === 'server' || clean.startsWith('magnet:') || clean.endsWith('.torrent')) {
      try {
        await api.ingestUrl(clean);
        setPasteUrl('');
        setSubTab('server');
        loadServerTransfers();
        onNotify('Queued for download');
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
    await startDownload(clean, guessTitle);
    onNotify(`Downloading "${guessTitle}"`);
  };

  return (
    <View style={styles.root}>
      {/* Header + Phone / Cloud Queue Switcher */}
      <View style={styles.header}>
        <Text style={styles.title}>Downloads</Text>
        <View style={styles.switcher}>
          <TouchableOpacity
            onPress={() => setSubTab('phone')}
            style={[styles.switchBtn, subTab === 'phone' && styles.switchActive]}
          >
            <Smartphone size={13} color={subTab === 'phone' ? '#09090b' : '#a1a1aa'} />
            <Text style={[styles.switchText, subTab === 'phone' && styles.switchTextActive]}>
              On Phone ({localItems.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setSubTab('server')}
            style={[styles.switchBtn, subTab === 'server' && styles.switchActive]}
          >
            <CloudDownload size={13} color={subTab === 'server' ? '#09090b' : '#a1a1aa'} />
            <Text style={[styles.switchText, subTab === 'server' && styles.switchTextActive]}>
              Cloud Queue ({serverTransfers.length})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Quick Paste URL Bar */}
      <View style={styles.pasteRow}>
        <TextInput
          value={pasteUrl}
          onChangeText={setPasteUrl}
          onSubmitEditing={handleQuickAdd}
          placeholder={subTab === 'server' ? 'Paste any video or magnet link...' : 'Paste a direct video link to save on phone...'}
          placeholderTextColor="#71717a"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.pasteInput}
        />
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
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconCircle}>
                <Smartphone size={26} color="#34d399" />
              </View>
              <Text style={styles.emptyTitle}>No videos saved on this phone yet</Text>
              <Text style={styles.emptySub}>
                Tap Save Offline on any movie or download from Browser to watch anytime — even without internet.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const pct =
              item.status === 'completed'
                ? 100
                : item.totalBytes > 0
                ? Math.min(100, (item.downloadedBytes / item.totalBytes) * 100)
                : 0;
            return (
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <Text numberOfLines={1} style={styles.cardTitle}>
                    {item.title}
                  </Text>
                  <Text style={styles.pctText}>{Math.round(pct)}%</Text>
                </View>

                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${pct}%` }]} />
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    {item.totalBytes > 0
                      ? `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)}`
                      : formatBytes(item.downloadedBytes)}
                  </Text>
                  <Text style={styles.metaText}>
                    {item.status === 'completed'
                      ? 'Saved Offline'
                      : item.status === 'paused'
                      ? 'Paused'
                      : item.status === 'failed'
                      ? item.error || 'Failed'
                      : [formatSpeed(item.speedBps), formatEta(item.etaSeconds)].filter(Boolean).join(' · ')}
                  </Text>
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
                  {item.status === 'downloading' && (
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
                  <TouchableOpacity onPress={() => deleteDownload(item.id)} style={styles.secondaryPill}>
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
          data={serverTransfers}
          keyExtractor={(item) => item.video_id || item.id || Math.random().toString()}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            serverTransfers.length > 0 ? (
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
                <CloudDownload size={26} color="#a78bfa" />
              </View>
              <Text style={styles.emptyTitle}>Cloud queue is empty</Text>
              <Text style={styles.emptySub}>Pick a movie from Discover or paste a link above to start downloading.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const pct = Math.min(100, Math.max(0, Number(item.percentage || 0)));
            const isTorrent =
              item.source === 'TORRENT' ||
              item.source === 'DISCOVER_VPN' ||
              item.source === 'STREMIO_VPN' ||
              item.seeds !== undefined ||
              item.leechers !== undefined;
            const seeds = Math.max(0, Number(item.seeds ?? 0));
            const leechers = Math.max(0, Number(item.leechers ?? 0));
            return (
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <Text numberOfLines={1} style={styles.cardTitle}>
                    {formatDisplayTitle(item.title || item.video_id)}
                  </Text>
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

                {item.status !== 'LOCAL_READY' && (
                  <View style={styles.actionRow}>
                    {isTorrent && item.status === 'PAUSED' && (
                      <TouchableOpacity
                        onPress={async () => {
                          await api.resumeTransfer(item.video_id).catch(() => {});
                          loadServerTransfers();
                        }}
                        style={styles.primaryPill}
                      >
                        <Play size={12} color="#09090b" />
                        <Text style={styles.primaryPillText}>Resume</Text>
                      </TouchableOpacity>
                    )}
                    {isTorrent && item.status === 'DOWNLOADING' && (
                      <TouchableOpacity
                        onPress={async () => {
                          await api.pauseTransfer(item.video_id).catch(() => {});
                          loadServerTransfers();
                        }}
                        style={styles.secondaryPill}
                      >
                        <Pause size={12} color="#fafafa" />
                        <Text style={styles.secondaryPillText}>Pause</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      onPress={async () => {
                        await api.cancelTransfer(item.video_id).catch(() => {});
                        loadServerTransfers();
                      }}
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
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090b' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  title: { color: '#fafafa', fontSize: 18, fontWeight: '800' },
  switcher: { flexDirection: 'row', padding: 3, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.06)' },
  switchBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9 },
  switchActive: { backgroundColor: '#fafafa' },
  switchText: { color: '#a1a1aa', fontSize: 11, fontWeight: '600' },
  switchTextActive: { color: '#09090b', fontWeight: '700' },
  pasteRow: { flexDirection: 'row', gap: 8, padding: 14, paddingBottom: 8 },
  pasteInput: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    color: '#fafafa',
    fontSize: 12,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#fafafa',
  },
  addBtnText: { color: '#09090b', fontSize: 12, fontWeight: '700' },
  listContent: { padding: 14, gap: 10, paddingBottom: 28 },
  emptyBox: {
    padding: 32,
    borderRadius: 20,
    backgroundColor: '#111116',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(52,211,153,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.32)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyIconCloud: {
    backgroundColor: 'rgba(167,139,250,0.14)',
    borderColor: 'rgba(167,139,250,0.32)',
  },
  emptyTitle: { color: '#fafafa', fontSize: 15, fontWeight: '700' },
  emptySub: { color: '#a1a1aa', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  card: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#111116',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    gap: 8,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  cardTitle: { color: '#fafafa', fontSize: 13, fontWeight: '700', flex: 1 },
  pctText: { color: '#c4b5fd', fontSize: 12, fontWeight: '800' },
  progressTrack: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#6366f1' },
  metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metaText: { color: '#a1a1aa', fontSize: 11 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  primaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#fafafa',
  },
  primaryPillText: { color: '#09090b', fontSize: 11, fontWeight: '700' },
  secondaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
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
});
