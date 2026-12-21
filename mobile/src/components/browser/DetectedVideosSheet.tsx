import React from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CircleCheck, Cloud, Download, Play, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../../types';
import { api } from '../../services/api';
import { nativeBrowserBridge } from '../../services/nativeBrowserBridge';
import { formatBytes } from '../../utils/format';
import { getHostLabel } from './browserTypes';
import { modalStyles as styles } from './browserModalStyles';
import { mediaModalStyles as mStyles } from './browserMediaModalStyles';

interface DetectedVideosSheetProps {
  visible: boolean;
  activeTab: BrowserTab | undefined;
  rankedSniffed: SniffedMediaItem[];
  ingestingUrl: string | null;
  ingestedUrls: Record<string, boolean>;
  setIngestingUrl: (u: string | null) => void;
  setIngestedUrls: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onSaveVideoToCloud: (item: SniffedMediaItem, isManifest: boolean) => Promise<void>;
  onClose: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

export const DetectedVideosSheet: React.FC<DetectedVideosSheetProps> = ({
  visible,
  activeTab,
  rankedSniffed,
  ingestingUrl,
  ingestedUrls,
  setIngestingUrl,
  setIngestedUrls,
  onSaveVideoToCloud,
  onClose,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const insets = useSafeAreaInsets();
  return (
  <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.modalBackdrop}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.mediaSheetCard, { maxHeight: '85%', paddingBottom: Math.max(insets.bottom + 12, 16) }]}>
        <View style={styles.sheetHeader}>
          <Text style={styles.sheetTitle}>Detected Files ({rankedSniffed.length})</Text>
          <TouchableOpacity onPress={onClose} style={styles.closeIconBtn}>
            <X size={18} color="#a1a1aa" />
          </TouchableOpacity>
        </View>

        <FlatList
          data={rankedSniffed}
          keyExtractor={(it) => it.url}
          style={{ maxHeight: 420 }}
          nestedScrollEnabled
          overScrollMode="always"
          contentContainerStyle={{ gap: 10, paddingBottom: 12 }}
          renderItem={({ item }) => {
            const isSaving = ingestingUrl === item.url;
            const isSaved = Boolean(ingestedUrls[item.url]);
            const isManifest = item.kind === 'hls' || item.kind === 'dash';
            return (
              <View style={[mStyles.mediaRow, item.isRecommended && mStyles.mediaRowRecommended]}>
                <View style={mStyles.mediaMetaRow}>
                  <View style={mStyles.mediaTagsRow}>
                    {item.isRecommended && (
                      <View style={mStyles.bestTag}>
                        <Text style={mStyles.bestTagText}>BEST</Text>
                      </View>
                    )}
                    {item.qualityLabel ? (
                      <View style={mStyles.qualityTag}>
                        <Text style={mStyles.qualityTagText}>{item.qualityLabel}</Text>
                      </View>
                    ) : null}
                    <View style={mStyles.kindTag}>
                      <Text style={mStyles.kindTagText}>{item.kind.toUpperCase()}</Text>
                    </View>
                    {item.bitrateKbps ? <Text style={mStyles.mediaExtraText}>{item.bitrateKbps} kbps</Text> : null}
                    {item.sizeBytes ? <Text style={mStyles.mediaExtraText}>{formatBytes(item.sizeBytes)}</Text> : null}
                  </View>
                </View>

                <Text style={mStyles.mediaTitle} numberOfLines={1}>{item.title || getHostLabel(item.url)}</Text>
                <Text style={mStyles.mediaUrlText} numberOfLines={1}>{item.url}</Text>

                <View style={mStyles.mediaActionRow}>
                  <TouchableOpacity
                    style={mStyles.mediaDlBtn}
                    disabled={isManifest && (isSaving || isSaved)}
                    onPress={async () => {
                      const cleanTitle = (item.title || 'Web Video').trim();
                      if (isManifest) {
                        await onSaveVideoToCloud(item, true);
                        return;
                      }
                      onClose();
                      onStartDownload(item.url, cleanTitle, item.headers);
                      onNotify('Starting download...');
                    }}
                  >
                    <Download size={14} color="#09090b" />
                    <Text style={mStyles.mediaDlBtnText}>
                      {isManifest ? (isSaved ? 'Saved HLS' : 'Save HLS') : 'Download'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={mStyles.mediaSecondaryBtn}
                    onPress={async () => {
                      const cookieStr = await nativeBrowserBridge.getCookiesForUrl(item.pageUrl || item.url).catch(() => '');
                      const headers: Record<string, string> = { ...(item.headers || {}) };
                      if (cookieStr) headers.Cookie = cookieStr;
                      onClose();
                      onLaunchPlayer({
                        uri: item.url,
                        title: item.title || 'Web Stream',
                        subtitle: item.qualityLabel || item.kind.toUpperCase(),
                        downloadUrl: item.url,
                        headers,
                        width: item.width,
                        height: item.height,
                      });
                    }}
                  >
                    <Play size={14} color="#f4f4f5" />
                    <Text style={mStyles.mediaSecondaryBtnText}>Play</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={mStyles.mediaSecondaryBtn}
                    disabled={isSaving || isSaved}
                    onPress={() => onSaveVideoToCloud(item, false)}
                  >
                    {isSaving ? (
                      <ActivityIndicator size="small" color="#34d399" />
                    ) : isSaved ? (
                      <CircleCheck size={14} color="#34d399" />
                    ) : (
                      <Cloud size={14} color="#38bdf8" />
                    )}
                    <Text style={mStyles.mediaSecondaryBtnText}>{isSaved ? 'Saved' : 'Cloud'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          }}
        />

        {activeTab?.url && /^https?:\/\//i.test(activeTab.url) ? (
          <TouchableOpacity
            style={mStyles.extractPageBtn}
            disabled={ingestingUrl === activeTab.url || Boolean(ingestedUrls[activeTab.url])}
            onPress={async () => {
              const pageUrl = activeTab.url;
              setIngestingUrl(pageUrl);
              try {
                const cookieStr = await nativeBrowserBridge.getCookiesForUrl(pageUrl);
                const hdrs: Record<string, string> = { Referer: pageUrl };
                if (cookieStr) hdrs.Cookie = cookieStr;
                await api.ingestUrl(pageUrl, activeTab.title || 'Web Video', hdrs, { isHidden: true });
                setIngestedUrls((p) => ({ ...p, [pageUrl]: true }));
                onClose();
                onNotify('Extracting video on server behind VPN (yt-dlp)');
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Server extraction failed');
              } finally {
                setIngestingUrl(null);
              }
            }}
          >
            {ingestingUrl === activeTab.url ? <ActivityIndicator size="small" color="#38bdf8" /> : <Cloud size={15} color="#38bdf8" />}
            <Text style={mStyles.extractPageBtnText}>
              {ingestedUrls[activeTab.url] ? 'Queued Current Page on Server' : 'Extract Current Page on Server (yt-dlp)'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  </Modal>
  );
};
