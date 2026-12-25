import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import {
  ArrowLeft,
  ArrowUpDown,
  Captions,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  File,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  HardDriveDownload,
  Image as ImageIcon,
  Info,
  Layers,
  LayoutGrid,
  List,
  Lock,
  MoreVertical,
  Pencil,
  PieChart,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react-native';
import {
  DriveAccountSummary,
  DriveBrowserItem,
  DriveQuota,
  DriveViewMode,
  PlayerLaunchRequest,
} from '../types';
import { api } from '../services/api';
import { getServerUrl } from '../services/serverConfig';
import { formatBytes, formatDuration, resolveAbsoluteUrl } from '../utils/format';
import {
  DRIVE_FILTER_TYPES,
  DRIVE_SORT_OPTIONS,
  DRIVE_VIEW_TABS,
  DriveSortMode,
  formatDriveDate,
  getItemAccountId,
  isDriveImage,
  isDriveVideo,
  sortDriveItems,
} from '../components/drive/driveUtils';
import { driveStyles as styles } from '../components/drive/driveStyles';
import { DriveMoveSheet } from '../components/drive/DriveMoveSheet';
import { DriveDetailsSheet } from '../components/drive/DriveDetailsSheet';
import { DriveInsightsModal } from '../components/drive/DriveInsightsModal';
import { GenerateSubtitlesSheet } from '../components/GenerateSubtitlesSheet';

interface DriveScreenProps {
  isActive: boolean;
  canVault?: boolean;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onOpenBrowserUrl?: (url: string) => void;
  onNotify: (msg: string) => void;
}

export const DriveScreen: React.FC<DriveScreenProps> = ({
  isActive,
  canVault = false,
  onLaunchPlayer,
  onStartDownload,
  onOpenBrowserUrl,
  onNotify,
}) => {
  const [accounts, setAccounts] = useState<DriveAccountSummary[]>([]);
  const [combinedQuota, setCombinedQuota] = useState<DriveQuota | null>(null);
  const [accountId, setAccountId] = useState('');
  const [loadingAccounts, setLoadingAccounts] = useState(true);

  const [activeView, setActiveView] = useState<DriveViewMode>('my_drive');
  const [crumbs, setCrumbs] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [items, setItems] = useState<DriveBrowserItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [fileType, setFileType] = useState('all');
  const [sortBy, setSortBy] = useState<DriveSortMode>('name_asc');
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Selection & Sheets
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [actionItem, setActionItem] = useState<DriveBrowserItem | null>(null);
  const [detailsTarget, setDetailsTarget] = useState<{ accountId: string; item: DriveBrowserItem } | null>(null);
  const [subtitleTarget, setSubtitleTarget] = useState<{ accountId: string; item: DriveBrowserItem } | null>(null);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveBrowserItem | null>(null);
  const [renameText, setRenameText] = useState('');
  const [moveTargets, setMoveTargets] = useState<{ accountId: string; items: DriveBrowserItem[] } | null>(null);

  const searchRef = useRef<TextInput | null>(null);
  const seqRef = useRef(0);

  const serverBase = getServerUrl();
  const activeFolder = crumbs[crumbs.length - 1] || { id: 'root', name: 'My Drive' };
  const isUnified = accountId === 'all';
  const selectMode = selectedKeys.size > 0;

  const itemKey = (it: DriveBrowserItem) => `${getItemAccountId(it, accountId)}:${it.id}`;

  const accountsCountRef = useRef(0);
  accountsCountRef.current = accounts.length;

  const loadAccounts = useCallback(async (forceQuota = false, silent = false) => {
    if (!silent) setLoadingAccounts(true);
    try {
      const res = await api.getDriveAccountQuotas(forceQuota).catch(async () => {
        const list = await api.listDriveAccounts();
        return { accounts: list, combined_quota: null };
      });
      const list = res.accounts || [];
      setAccounts(list);
      setCombinedQuota(res.combined_quota || null);
      if (list.length > 0) {
        setAccountId((prev) => {
          if (prev === 'all' && list.length > 1) return 'all';
          if (prev && list.some((a) => a.account_id === prev)) return prev;
          return list[0].account_id;
        });
      } else {
        setAccountId('');
      }
    } catch (err) {
      if (!silent) onNotify(err instanceof Error ? err.message : 'Unable to load Drive accounts');
    } finally {
      if (!silent) setLoadingAccounts(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (isActive) loadAccounts(false, accountsCountRef.current > 0);
  }, [isActive, loadAccounts]);

  const loadFolder = useCallback(
    async (opts?: { isRefresh?: boolean; appendToken?: string }) => {
      if (!accountId) return;
      const reqSeq = ++seqRef.current;
      if (opts?.appendToken) setLoadingMore(true);
      else if (opts?.isRefresh) setRefreshing(true);
      else setLoadingItems(true);

      try {
        const res = await api.browseDriveAccount(accountId, activeFolder.id, search.trim(), {
          view: activeView,
          fileType,
          pageToken: opts?.appendToken || '',
          pageSize: 80,
          fetchAll: false,
        });
        if (reqSeq !== seqRef.current) return;
        const incoming = res.items || [];
        setNextPageToken(res.next_page_token || null);
        if (opts?.appendToken) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => `${x.account_id || accountId}:${x.id}`));
            return [...prev, ...incoming.filter((x) => !seen.has(`${x.account_id || accountId}:${x.id}`))];
          });
        } else {
          setItems(incoming);
        }
      } catch (err) {
        if (reqSeq === seqRef.current) {
          onNotify(err instanceof Error ? err.message : 'Unable to load Google Drive');
        }
      } finally {
        if (reqSeq === seqRef.current) {
          setLoadingItems(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    [accountId, activeFolder.id, search, activeView, fileType, onNotify]
  );

  useEffect(() => {
    if (!isActive || !accountId) return;
    const t = setTimeout(() => {
      loadFolder();
    }, search.trim() ? 260 : 0);
    return () => clearTimeout(t);
  }, [isActive, accountId, activeFolder.id, activeView, fileType, search, loadFolder]);

  const sortedItems = useMemo(() => sortDriveItems(items, sortBy), [items, sortBy]);
  const selectedItems = useMemo(
    () => sortedItems.filter((it) => selectedKeys.has(`${getItemAccountId(it, accountId)}:${it.id}`)),
    [sortedItems, selectedKeys, accountId]
  );

  const toggleSelect = (it: DriveBrowserItem) => {
    const k = itemKey(it);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const switchView = (v: DriveViewMode) => {
    const label = DRIVE_VIEW_TABS.find((t) => t.id === v)?.label || 'My Drive';
    setActiveView(v);
    setCrumbs([{ id: 'root', name: label }]);
    setSearch('');
    setSelectedKeys(new Set());
  };

  const openFolder = (folder: DriveBrowserItem) => {
    if (isUnified && folder.account_id) {
      setAccountId(folder.account_id);
    }
    setSearch('');
    setSelectedKeys(new Set());
    if (activeView === 'starred' || activeView === 'recent') {
      setActiveView('my_drive');
      setCrumbs([
        { id: 'root', name: 'My Drive' },
        { id: folder.id, name: folder.name },
      ]);
      return;
    }
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const jumpCrumb = (idx: number) => {
    setSearch('');
    setSelectedKeys(new Set());
    setCrumbs((prev) => prev.slice(0, idx + 1));
  };

  const handlePlayItem = async (item: DriveBrowserItem) => {
    const aid = getItemAccountId(item, accountId);
    if (item.is_folder) {
      openFolder(item);
      return;
    }
    try {
      // Prewarm head + EOF blocks in RAM while fetching signed stream URL & saved resume time
      if (isDriveVideo(item)) {
        api.prewarmDriveFile(aid, item.id).catch(() => {});
      }
      const [urls, cwList] = await Promise.all([
        api.getDriveFileSignedUrls(aid, item.id),
        isDriveVideo(item) ? api.getContinueWatching().catch(() => []) : Promise.resolve([]),
      ]);
      const streamUri = resolveAbsoluteUrl(serverBase, urls.stream_url) || urls.stream_url;
      const downloadUri = resolveAbsoluteUrl(serverBase, urls.download_url) || urls.download_url;
      const posterUri = item.thumbnail_url ? resolveAbsoluteUrl(serverBase, item.thumbnail_url) : null;
      const cwKey = `drive:${aid}:${item.id}`;
      const cwHit = (cwList || []).find((c: { item_id?: string; position_seconds?: number }) => c.item_id === cwKey);
      const resumeSec = cwHit && Number(cwHit.position_seconds || 0) > 8 ? Number(cwHit.position_seconds) : 0;

      if (isDriveVideo(item)) {
        onLaunchPlayer({
          uri: streamUri,
          title: item.name,
          subtitle: `Google Drive · ${formatBytes(item.size)}`,
          driveProgressKey: cwKey,
          subtitleSource: { sourceType: 'drive', sourceId: item.id, accountId: aid },
          posterUrl: posterUri,
          width: item.width,
          height: item.height,
          isCloudStream: true,
          fileSizeBytes: item.size,
          resumeSeconds: resumeSec,
          downloadUrl: downloadUri,
        });
      } else if (isDriveImage(item) && onOpenBrowserUrl) {
        onOpenBrowserUrl(streamUri);
      } else {
        onStartDownload(downloadUri, item.name);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to open Drive file');
    }
  };

  const handleDownloadOffline = async (item: DriveBrowserItem) => {
    const aid = getItemAccountId(item, accountId);
    try {
      const urls = await api.getDriveFileSignedUrls(aid, item.id);
      onStartDownload(resolveAbsoluteUrl(serverBase, urls.download_url) || urls.download_url, item.name);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start download');
    }
  };

  const handleImportToServer = async (item: DriveBrowserItem, isHidden = false) => {
    const aid = getItemAccountId(item, accountId);
    try {
      await api.importDriveFileToServer(aid, item.id, { isHidden });
      onNotify(isHidden ? `Saving "${item.name}" to Private Vault` : `Saving "${item.name}" to Server Library`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Server import failed');
    }
  };

  const handleToggleStar = async (item: DriveBrowserItem) => {
    const aid = getItemAccountId(item, accountId);
    const nextStar = !item.starred;
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, starred: nextStar } : x)));
    try {
      await api.starDriveFile(aid, item.id, nextStar);
      if (activeView === 'starred' && !nextStar) {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
      }
      onNotify(nextStar ? 'Added to Starred' : 'Removed from Starred');
    } catch (err) {
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, starred: !nextStar } : x)));
      onNotify(err instanceof Error ? err.message : 'Star failed');
    }
  };

  const handleDuplicate = async (item: DriveBrowserItem) => {
    if (item.is_folder) return;
    const aid = getItemAccountId(item, accountId);
    try {
      await api.copyDriveFile(aid, item.id, `Copy of ${item.name}`);
      onNotify(`Duplicated "${item.name}"`);
      loadFolder();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Duplicate failed');
    }
  };

  const handleRestore = async (item: DriveBrowserItem) => {
    const aid = getItemAccountId(item, accountId);
    try {
      await api.restoreDriveFile(aid, item.id);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      onNotify(`Restored "${item.name}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Restore failed');
    }
  };

  const handleTrashItemImmediate = async (item: DriveBrowserItem, permanent = false) => {
    const aid = getItemAccountId(item, accountId);
    await api.deleteDriveFile(aid, item.id, permanent);
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    onNotify(permanent ? `Deleted "${item.name}" forever` : `Moved "${item.name}" to Trash`);
  };

  const handleDelete = (item: DriveBrowserItem, permanent = false) => {
    Alert.alert(
      permanent ? 'Delete Forever?' : 'Move to Trash?',
      permanent
        ? `"${item.name}" will be permanently deleted from Google Drive.`
        : `"${item.name}" will be moved to Google Drive Trash.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: permanent ? 'Delete Forever' : 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            try {
              await handleTrashItemImmediate(item, permanent);
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Delete failed');
            }
          },
        },
      ]
    );
  };

  const handleEmptyTrash = () => {
    if (!accountId || isUnified) {
      onNotify('Select a specific account to empty its Trash');
      return;
    }
    Alert.alert('Empty Trash?', 'Permanently delete every item in this account’s Trash?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Empty Trash',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.emptyDriveTrash(accountId);
            setItems([]);
            onNotify('Trash emptied');
            loadAccounts(true);
          } catch (err) {
            onNotify(err instanceof Error ? err.message : 'Could not empty Trash');
          }
        },
      },
    ]);
  };

  const runBatch = async (
    action: 'star' | 'trash' | 'restore' | 'delete' | 'copy',
    permanent = false
  ) => {
    if (selectedItems.length === 0) return;
    const execute = async () => {
      const byAcct = new Map<string, string[]>();
      for (const it of selectedItems) {
        if (action === 'copy' && it.is_folder) continue;
        const aid = getItemAccountId(it, accountId);
        const arr = byAcct.get(aid) || [];
        arr.push(it.id);
        byAcct.set(aid, arr);
      }
      try {
        let count = 0;
        for (const [aid, fileIds] of byAcct.entries()) {
          if (fileIds.length === 0) continue;
          const res = await api.batchDriveAction(aid, { action, fileIds, permanent });
          count += res.processed;
        }
        setSelectedKeys(new Set());
        onNotify(`Updated ${count} ${count === 1 ? 'item' : 'items'}`);
        loadFolder();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Batch action failed');
      }
    };

    if (action === 'trash' || action === 'delete') {
      Alert.alert(
        permanent ? `Delete ${selectedItems.length} forever?` : `Trash ${selectedItems.length} items?`,
        permanent ? 'This cannot be undone.' : 'Selected items will be moved to Trash.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: permanent ? 'Delete Forever' : 'Trash', style: 'destructive', onPress: execute },
        ]
      );
      return;
    }
    await execute();
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || !accountId || isUnified) return;
    try {
      await api.createDriveFolder(accountId, clean, activeFolder.id);
      setNewFolderName('');
      setNewFolderOpen(false);
      onNotify(`Created "${clean}"`);
      loadFolder();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Create folder failed');
    }
  };

  const handleConfirmRename = async () => {
    const clean = renameText.trim();
    if (!clean || !renameTarget) return;
    const aid = getItemAccountId(renameTarget, accountId);
    try {
      await api.renameDriveFile(aid, renameTarget.id, clean);
      setRenameTarget(null);
      onNotify(`Renamed to "${clean}"`);
      setItems((prev) => prev.map((x) => (x.id === renameTarget.id ? { ...x, name: clean } : x)));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rename failed');
    }
  };

  const renderIcon = (item: DriveBrowserItem, size = 26) => {
    if (item.is_folder) return <Folder size={size} color="#60a5fa" fill="rgba(96,165,250,0.18)" />;
    if (isDriveVideo(item)) return <Film size={size} color="#60a5fa" />;
    if (isDriveImage(item)) return <ImageIcon size={size} color="#34d399" />;
    return <File size={size} color="#94a3b8" />;
  };

  const activeAcct = accounts.find((a) => a.account_id === accountId);
  const displayQuota = isUnified ? combinedQuota : activeAcct?.quota || combinedQuota;

  return (
    <View style={styles.root}>
      {/* Header & Controls */}
      <View style={styles.topChrome}>
        <View style={styles.headerRow}>
          <View style={styles.brandRow}>
            {crumbs.length > 1 ? (
              <TouchableOpacity onPress={() => jumpCrumb(crumbs.length - 2)} style={styles.iconBtn}>
                <ArrowLeft size={16} color="#f8fafc" />
              </TouchableOpacity>
            ) : (
              <View style={styles.emblem}>
                <Cloud size={17} color="#60a5fa" />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>
                {selectMode ? `${selectedItems.length} SELECTED` : 'GOOGLE DRIVE'}
              </Text>
              <Text numberOfLines={1} style={styles.title}>
                {activeFolder.name}
              </Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            {accounts.length > 0 && (
              <>
                <TouchableOpacity
                  onPress={() => {
                    const next = !searchOpen;
                    setSearchOpen(next);
                    if (next) setTimeout(() => searchRef.current?.focus(), 60);
                    else setSearch('');
                  }}
                  style={[styles.iconBtn, (searchOpen || search.length > 0) && styles.iconBtnActive]}
                  accessibilityLabel="Search Drive"
                >
                  <Search size={15} color={searchOpen || search ? '#60a5fa' : '#cbd5e1'} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setInsightsOpen(true)}
                  style={styles.iconBtn}
                  accessibilityLabel="Storage Insights and Duplicate Finder"
                >
                  <PieChart size={15} color="#60a5fa" />
                </TouchableOpacity>

                {!isUnified && activeView !== 'trash' && (
                  <TouchableOpacity
                    onPress={() => {
                      setNewFolderName('');
                      setNewFolderOpen(true);
                    }}
                    style={styles.iconBtn}
                    accessibilityLabel="New folder"
                  >
                    <FolderPlus size={15} color="#60a5fa" />
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
                  style={styles.iconBtn}
                  accessibilityLabel="Toggle grid or list"
                >
                  {viewMode === 'grid' ? (
                    <List size={15} color="#cbd5e1" />
                  ) : (
                    <LayoutGrid size={15} color="#cbd5e1" />
                  )}
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>

        {/* Account Switcher (All Accounts + Per-Account) + Compact Storage Pill */}
        {accounts.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.accountRow}>
            {accounts.length > 1 && (
              <TouchableOpacity
                onPress={() => {
                  setAccountId('all');
                  setCrumbs([{ id: 'root', name: DRIVE_VIEW_TABS.find((t) => t.id === activeView)?.label || 'My Drive' }]);
                  setSelectedKeys(new Set());
                }}
                style={[styles.accountChip, isUnified && styles.accountChipActive, { flexDirection: 'row', alignItems: 'center', gap: 5 }]}
              >
                <Layers size={11} color={isUnified ? '#60a5fa' : '#94a3b8'} />
                <Text style={[styles.accountChipText, isUnified && styles.accountChipTextActive]}>
                  All ({accounts.length})
                </Text>
              </TouchableOpacity>
            )}
            {accounts.map((a) => {
              const active = a.account_id === accountId;
              return (
                <TouchableOpacity
                  key={a.account_id}
                  onPress={() => {
                    setAccountId(a.account_id);
                    setCrumbs([{ id: 'root', name: DRIVE_VIEW_TABS.find((t) => t.id === activeView)?.label || 'My Drive' }]);
                    setSelectedKeys(new Set());
                  }}
                  style={[styles.accountChip, active && styles.accountChipActive]}
                >
                  <Text style={[styles.accountChipText, active && styles.accountChipTextActive]}>
                    {a.email ? a.email.split('@')[0] : a.display_name}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {displayQuota && displayQuota.limit_bytes > 0 && (
              <TouchableOpacity
                onPress={() => setInsightsOpen(true)}
                style={[styles.accountChip, { borderColor: 'rgba(96,165,250,0.28)' }]}
              >
                <Text style={[styles.accountChipText, { color: '#60a5fa' }]}>
                  {formatBytes(displayQuota.usage_bytes)} / {formatBytes(displayQuota.limit_bytes)} ({displayQuota.percent_used}%)
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        )}

        {/* Core Google Drive Views Bar */}
        {accounts.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {DRIVE_VIEW_TABS.map((t) => {
              const active = activeView === t.id;
              return (
                <TouchableOpacity
                  key={t.id}
                  onPress={() => switchView(t.id)}
                  style={[
                    local.viewPill,
                    active && local.viewPillActive,
                    t.id === 'trash' && active && { backgroundColor: 'rgba(244,63,94,0.2)', borderColor: 'rgba(251,113,133,0.45)' },
                  ]}
                >
                  <Text
                    style={[
                      local.viewPillText,
                      active && local.viewPillTextActive,
                      t.id === 'trash' && active && { color: '#fecdd3' },
                    ]}
                  >
                    {t.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        {/* Collapsible Search + Smart Type Filter Chips */}
        {(searchOpen || search.length > 0) && (
          <View style={{ gap: 8 }}>
            <View style={styles.searchBox}>
              <Search size={14} color="#60a5fa" />
              <TextInput
                ref={searchRef}
                value={search}
                onChangeText={setSearch}
                placeholder={isUnified ? 'Search across all Drives...' : 'Search files & folders...'}
                placeholderTextColor="#64748b"
                style={styles.searchInput}
              />
              <TouchableOpacity
                onPress={() => {
                  setSearch('');
                  setSearchOpen(false);
                }}
                hitSlop={8}
              >
                <X size={15} color="#94a3b8" />
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {DRIVE_FILTER_TYPES.map((ft) => {
                const active = fileType === ft.id;
                return (
                  <TouchableOpacity
                    key={ft.id}
                    onPress={() => setFileType(ft.id)}
                    style={[styles.accountChip, active && styles.accountChipActive]}
                  >
                    <Text style={[styles.accountChipText, active && styles.accountChipTextActive]}>
                      {ft.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Breadcrumbs + Sort Row */}
        {accounts.length > 0 && (
          <View style={styles.crumbRow}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.crumbScroll}
              contentContainerStyle={{ alignItems: 'center', gap: 4 }}
            >
              {crumbs.map((c, idx) => (
                <React.Fragment key={`${c.id}-${idx}`}>
                  {idx > 0 && <ChevronRight size={13} color="#475569" />}
                  <TouchableOpacity
                    onPress={() => jumpCrumb(idx)}
                    style={[styles.crumbChip, idx === crumbs.length - 1 && styles.crumbChipActive]}
                  >
                    <Text style={[styles.crumbText, idx === crumbs.length - 1 && styles.crumbTextActive]}>
                      {c.name}
                    </Text>
                  </TouchableOpacity>
                </React.Fragment>
              ))}
            </ScrollView>

            <TouchableOpacity onPress={() => setSortSheetOpen(true)} style={styles.sortPill}>
              <ArrowUpDown size={12} color="#60a5fa" />
              <Text style={styles.sortPillText}>
                {DRIVE_SORT_OPTIONS.find((s) => s.id === sortBy)?.label || 'Sort'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Trash Empty Banner */}
        {activeView === 'trash' && accounts.length > 0 && (
          <View style={local.trashBanner}>
            <Text style={local.trashBannerText}>Restore items or empty permanently</Text>
            <TouchableOpacity
              disabled={items.length === 0 || isUnified}
              onPress={handleEmptyTrash}
              style={[local.emptyTrashBtn, (items.length === 0 || isUnified) && { opacity: 0.45 }]}
            >
              <Text style={local.emptyTrashText}>Empty Trash</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Main Content */}
      {loadingAccounts ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <ActivityIndicator size="large" color="#60a5fa" />
          <Text style={styles.emptySub}>Connecting to Google Drive...</Text>
        </View>
      ) : accounts.length === 0 ? (
        <View style={styles.emptyCard}>
          <Cloud size={34} color="#60a5fa" />
          <Text style={styles.emptyTitle}>No Google Drive Connected</Text>
          <Text style={styles.emptySub}>
            Connect your Google Drive account from the Lumio web app to browse folders, stream videos directly, and manage files here.
          </Text>
          <TouchableOpacity onPress={() => loadAccounts(true)} style={styles.primaryBtn}>
            <RefreshCw size={14} color="#090a0b" />
            <Text style={styles.primaryBtnText}>Refresh</Text>
          </TouchableOpacity>
        </View>
      ) : loadingItems && sortedItems.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <ActivityIndicator size="large" color="#60a5fa" />
          <Text style={styles.emptySub}>Loading {activeFolder.name}...</Text>
        </View>
      ) : (
        <FlatList
          key={viewMode}
          data={sortedItems}
          keyExtractor={(it) => itemKey(it)}
          numColumns={viewMode === 'grid' ? 2 : 1}
          columnWrapperStyle={viewMode === 'grid' ? styles.gridRow : undefined}
          contentContainerStyle={[styles.gridContent, selectMode && { paddingBottom: 150 }]}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (nextPageToken && !loadingMore && !loadingItems) {
              loadFolder({ appendToken: nextPageToken });
            }
          }}
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 14, alignItems: 'center' }}>
                <ActivityIndicator size="small" color="#60a5fa" />
              </View>
            ) : null
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadFolder({ isRefresh: true })}
              tintColor="#60a5fa"
              colors={['#60a5fa']}
              progressBackgroundColor="#121416"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Folder size={30} color="#64748b" />
              <Text style={styles.emptyTitle}>
                {search.trim()
                  ? `No results for "${search.trim()}"`
                  : activeView === 'trash'
                  ? 'Trash is empty'
                  : activeView === 'starred'
                  ? 'No starred items'
                  : 'This folder is empty'}
              </Text>
              <Text style={styles.emptySub}>
                {activeView === 'my_drive'
                  ? 'Tap the folder+ icon above to create a subfolder.'
                  : 'Switch views or clear your search filter.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const selected = selectedKeys.has(itemKey(item));
            const thumbUri = item.thumbnail_url ? resolveAbsoluteUrl(serverBase, item.thumbnail_url) : null;
            const dur = item.duration_ms ? formatDuration(item.duration_ms / 1000) : '';

            const onItemPress = () => {
              if (selectMode) {
                toggleSelect(item);
                return;
              }
              if (activeView === 'trash') {
                setActionItem(item);
                return;
              }
              handlePlayItem(item);
            };

            const onItemLongPress = () => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              toggleSelect(item);
            };

            if (viewMode === 'list') {
              return (
                <TouchableOpacity
                  activeOpacity={0.82}
                  onPress={onItemPress}
                  onLongPress={onItemLongPress}
                  style={[styles.listRow, selected && local.selectedCard]}
                >
                  <View style={styles.listThumb}>
                    {thumbUri ? (
                      <Image source={{ uri: thumbUri }} style={styles.thumbImg} contentFit="cover" cachePolicy="memory-disk" />
                    ) : (
                      renderIcon(item, 20)
                    )}
                    {selected && (
                      <View style={local.checkOverlay}>
                        <Check size={14} color="#090a0b" strokeWidth={3} />
                      </View>
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Text numberOfLines={1} style={[styles.cardTitle, { flex: 1 }]}>
                        {item.name}
                      </Text>
                      {item.starred && <Star size={11} color="#fbbf24" fill="#fbbf24" />}
                    </View>
                    <Text numberOfLines={1} style={styles.cardMeta}>
                      {item.is_folder ? 'Folder' : formatBytes(item.size)}
                      {item.modified_time ? ` · ${formatDriveDate(item.modified_time)}` : ''}
                      {isUnified && item.account_email ? ` · ${item.account_email.split('@')[0]}` : ''}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setActionItem(item)}
                    hitSlop={8}
                    style={{ padding: 6 }}
                  >
                    <MoreVertical size={16} color="#94a3b8" />
                  </TouchableOpacity>
                </TouchableOpacity>
              );
            }

            return (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={onItemPress}
                onLongPress={onItemLongPress}
                style={[styles.card, selected && local.selectedCard]}
              >
                <View style={styles.thumbBox}>
                  {thumbUri ? (
                    <Image source={{ uri: thumbUri }} style={styles.thumbImg} contentFit="cover" cachePolicy="memory-disk" />
                  ) : (
                    renderIcon(item, 30)
                  )}
                  {selected && (
                    <View style={local.gridCheckBadge}>
                      <Check size={12} color="#090a0b" strokeWidth={3} />
                    </View>
                  )}
                  {item.starred && !selected && (
                    <View style={local.starBadge}>
                      <Star size={10} color="#fbbf24" fill="#fbbf24" />
                    </View>
                  )}
                  {dur ? (
                    <View style={styles.durBadge}>
                      <Text style={styles.durText}>{dur}</Text>
                    </View>
                  ) : null}
                  {isUnified && item.account_email ? (
                    <View style={local.acctBadge}>
                      <Text numberOfLines={1} style={local.acctBadgeText}>
                        {item.account_email.split('@')[0]}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <View style={styles.cardBody}>
                  <View style={styles.cardHeaderLine}>
                    <Text numberOfLines={1} style={styles.cardTitle}>
                      {item.name}
                    </Text>
                    <TouchableOpacity onPress={() => setActionItem(item)} hitSlop={8}>
                      <MoreVertical size={15} color="#94a3b8" />
                    </TouchableOpacity>
                  </View>
                  <Text numberOfLines={1} style={styles.cardMeta}>
                    {item.is_folder ? 'Folder' : formatBytes(item.size)}
                    {item.modified_time ? ` · ${formatDriveDate(item.modified_time)}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* Multi-Select Floating Batch Bar */}
      {selectMode && (
        <View style={local.batchBar}>
          {activeView === 'trash' ? (
            <>
              <TouchableOpacity onPress={() => runBatch('restore')} style={local.batchBtn}>
                <RotateCcw size={14} color="#60a5fa" />
                <Text style={local.batchBtnText}>Restore</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => runBatch('delete', true)} style={local.batchBtn}>
                <Trash2 size={14} color="#f87171" />
                <Text style={[local.batchBtnText, { color: '#fca5a5' }]}>Delete</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity onPress={() => runBatch('star')} style={local.batchBtn}>
                <Star size={14} color="#fbbf24" />
                <Text style={local.batchBtnText}>Star</Text>
              </TouchableOpacity>
              {!isUnified && (
                <TouchableOpacity
                  onPress={() => setMoveTargets({ accountId, items: selectedItems })}
                  style={local.batchBtn}
                >
                  <FolderInput size={14} color="#60a5fa" />
                  <Text style={local.batchBtnText}>Move</Text>
                </TouchableOpacity>
              )}
              {selectedItems.some((x) => !x.is_folder) && (
                <TouchableOpacity onPress={() => runBatch('copy')} style={local.batchBtn}>
                  <Copy size={14} color="#60a5fa" />
                  <Text style={local.batchBtnText}>Copy</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => runBatch('trash')} style={local.batchBtn}>
                <Trash2 size={14} color="#f87171" />
                <Text style={[local.batchBtnText, { color: '#fca5a5' }]}>Trash</Text>
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity onPress={() => setSelectedKeys(new Set())} style={local.batchBtn}>
            <X size={14} color="#94a3b8" />
          </TouchableOpacity>
        </View>
      )}

      {/* Item Action Sheet */}
      <Modal visible={Boolean(actionItem)} transparent animationType="slide" onRequestClose={() => setActionItem(null)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setActionItem(null)} />
          {actionItem && (
            <View style={styles.sheetCard}>
              <View style={styles.sheetHandle} />
              <Text numberOfLines={2} style={styles.sheetTitle}>{actionItem.name}</Text>
              <Text style={styles.sheetSub}>
                {actionItem.is_folder ? 'Folder' : formatBytes(actionItem.size)} · {actionItem.mime_type}
              </Text>

              {activeView === 'trash' ? (
                <>
                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      handleRestore(target);
                    }}
                    style={styles.sheetBtn}
                  >
                    <RotateCcw size={16} color="#60a5fa" />
                    <Text style={styles.sheetBtnText}>Restore from Trash</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      handleDelete(target, true);
                    }}
                    style={[styles.sheetBtn, styles.sheetBtnDanger]}
                  >
                    <Trash2 size={16} color="#f87171" />
                    <Text style={[styles.sheetBtnText, { color: '#fca5a5' }]}>Delete Permanently</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      handlePlayItem(target);
                    }}
                    style={styles.sheetBtn}
                  >
                    <Play size={16} color="#60a5fa" />
                    <Text style={styles.sheetBtnText}>
                      {actionItem.is_folder ? 'Open Folder' : isDriveVideo(actionItem) ? 'Stream Video' : 'Open / Download'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      const aid = getItemAccountId(target, accountId);
                      setActionItem(null);
                      setDetailsTarget({ accountId: aid, item: target });
                    }}
                    style={styles.sheetBtn}
                  >
                    <Info size={16} color="#60a5fa" />
                    <Text style={styles.sheetBtnText}>Details &amp; Link Sharing</Text>
                  </TouchableOpacity>

                  {isDriveVideo(actionItem) && (
                    <TouchableOpacity
                      onPress={() => {
                        const target = actionItem;
                        const aid = getItemAccountId(target, accountId);
                        setActionItem(null);
                        setSubtitleTarget({ accountId: aid, item: target });
                      }}
                      style={styles.sheetBtn}
                    >
                      <Captions size={16} color="#60a5fa" />
                      <Text style={styles.sheetBtnText}>Generate Subtitles (GPU)</Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      handleToggleStar(target);
                    }}
                    style={styles.sheetBtn}
                  >
                    <Star size={16} color="#fbbf24" fill={actionItem.starred ? '#fbbf24' : 'none'} />
                    <Text style={styles.sheetBtnText}>{actionItem.starred ? 'Remove Star' : 'Add to Starred'}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      setRenameTarget(target);
                      setRenameText(target.name);
                    }}
                    style={styles.sheetBtn}
                  >
                    <Pencil size={16} color="#cbd5e1" />
                    <Text style={styles.sheetBtnText}>Rename</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      const aid = getItemAccountId(target, accountId);
                      setActionItem(null);
                      setMoveTargets({ accountId: aid, items: [target] });
                    }}
                    style={styles.sheetBtn}
                  >
                    <FolderInput size={16} color="#cbd5e1" />
                    <Text style={styles.sheetBtnText}>Move to Folder</Text>
                  </TouchableOpacity>

                  {!actionItem.is_folder && (
                    <>
                      <TouchableOpacity
                        onPress={() => {
                          const target = actionItem;
                          setActionItem(null);
                          handleDuplicate(target);
                        }}
                        style={styles.sheetBtn}
                      >
                        <Copy size={16} color="#cbd5e1" />
                        <Text style={styles.sheetBtnText}>Make a Copy</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => {
                          const target = actionItem;
                          setActionItem(null);
                          handleDownloadOffline(target);
                        }}
                        style={styles.sheetBtn}
                      >
                        <Download size={16} color="#34d399" />
                        <Text style={styles.sheetBtnText}>Download to Phone</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => {
                          const target = actionItem;
                          setActionItem(null);
                          handleImportToServer(target, false);
                        }}
                        style={styles.sheetBtn}
                      >
                        <HardDriveDownload size={16} color="#60a5fa" />
                        <Text style={styles.sheetBtnText}>Save to Server Library</Text>
                      </TouchableOpacity>

                      {canVault && isDriveVideo(actionItem) && (
                        <TouchableOpacity
                          onPress={() => {
                            const target = actionItem;
                            setActionItem(null);
                            handleImportToServer(target, true);
                          }}
                          style={styles.sheetBtn}
                        >
                          <Lock size={16} color="#d8b4fe" />
                          <Text style={[styles.sheetBtnText, { color: '#e9d5ff' }]}>Save to Private Vault</Text>
                        </TouchableOpacity>
                      )}
                    </>
                  )}

                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      handleDelete(target, false);
                    }}
                    style={[styles.sheetBtn, styles.sheetBtnDanger]}
                  >
                    <Trash2 size={16} color="#f87171" />
                    <Text style={[styles.sheetBtnText, { color: '#fca5a5' }]}>Move to Trash</Text>
                  </TouchableOpacity>
                </ScrollView>
              )}
            </View>
          )}
        </View>
      </Modal>

      {/* Sort Sheet */}
      <Modal visible={sortSheetOpen} transparent animationType="slide" onRequestClose={() => setSortSheetOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSortSheetOpen(false)} />
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Sort Drive</Text>
            {DRIVE_SORT_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.id}
                onPress={() => {
                  setSortBy(opt.id);
                  setSortSheetOpen(false);
                }}
                style={[styles.sheetBtn, sortBy === opt.id && styles.accountChipActive]}
              >
                <Text style={[styles.sheetBtnText, { flex: 1 }]}>{opt.label}</Text>
                {sortBy === opt.id && <Check size={16} color="#60a5fa" />}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>

      {/* New Folder Sheet */}
      <Modal visible={newFolderOpen} transparent animationType="slide" onRequestClose={() => setNewFolderOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setNewFolderOpen(false)} />
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>New Folder in {activeFolder.name}</Text>
            <TextInput
              value={newFolderName}
              onChangeText={setNewFolderName}
              placeholder="Folder name"
              placeholderTextColor="#64748b"
              autoFocus
              style={styles.inputField}
              onSubmitEditing={handleCreateFolder}
            />
            <View style={styles.modalRowBtns}>
              <TouchableOpacity onPress={() => setNewFolderOpen(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleCreateFolder} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Rename Sheet */}
      <Modal visible={Boolean(renameTarget)} transparent animationType="slide" onRequestClose={() => setRenameTarget(null)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setRenameTarget(null)} />
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Rename Item</Text>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              placeholder="New name"
              placeholderTextColor="#64748b"
              autoFocus
              style={styles.inputField}
              onSubmitEditing={handleConfirmRename}
            />
            <View style={styles.modalRowBtns}>
              <TouchableOpacity onPress={() => setRenameTarget(null)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleConfirmRename} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Move Sheet (Single or Multi-Select Batch) */}
      <DriveMoveSheet
        visible={Boolean(moveTargets)}
        accountId={moveTargets?.accountId || accountId}
        item={moveTargets?.items[0] || null}
        items={moveTargets?.items}
        currentFolderId={activeFolder.id}
        onClose={() => setMoveTargets(null)}
        onMoved={(targetName) => {
          onNotify(`Moved to ${targetName}`);
          setSelectedKeys(new Set());
          loadFolder();
        }}
        onNotify={onNotify}
      />

      {/* Details & Link Sharing Sheet */}
      <DriveDetailsSheet
        visible={Boolean(detailsTarget)}
        accountId={detailsTarget?.accountId || accountId}
        item={detailsTarget?.item || null}
        canVault={canVault}
        onClose={() => setDetailsTarget(null)}
        onImportToServer={handleImportToServer}
        onNotify={onNotify}
      />

      {/* Storage Insights & Duplicate Finder Modal */}
      <DriveInsightsModal
        visible={insightsOpen}
        accountScope={accountId || 'all'}
        onClose={() => setInsightsOpen(false)}
        onPlayItem={handlePlayItem}
        onTrashItem={(it) => handleTrashItemImmediate(it, false)}
        onNotify={onNotify}
      />

      {/* GPU Subtitle Generator Sheet */}
      {subtitleTarget && (
        <GenerateSubtitlesSheet
          visible
          sourceType="drive"
          sourceId={subtitleTarget.item.id}
          accountId={subtitleTarget.accountId}
          title={subtitleTarget.item.name}
          onClose={() => setSubtitleTarget(null)}
          onNotify={onNotify}
        />
      )}
    </View>
  );
};

const local = StyleSheet.create({
  viewPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  viewPillActive: {
    backgroundColor: 'rgba(96,165,250,0.16)',
    borderColor: 'rgba(96,165,250,0.45)',
  },
  viewPillText: { color: '#94a3b8', fontSize: 11.5, fontWeight: '700' },
  viewPillTextActive: { color: '#e0f2fe', fontWeight: '800' },
  trashBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(244,63,94,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.28)',
  },
  trashBannerText: { color: '#fecdd3', fontSize: 11.5, flex: 1 },
  emptyTrashBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: 'rgba(244,63,94,0.25)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.45)',
  },
  emptyTrashText: { color: '#ffe4e6', fontSize: 11, fontWeight: '800' },
  selectedCard: {
    borderColor: '#60a5fa',
    backgroundColor: 'rgba(96,165,250,0.1)',
  },
  checkOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(96,165,250,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridCheckBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#60a5fa',
    alignItems: 'center',
    justifyContent: 'center',
  },
  starBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(9,10,11,0.78)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  acctBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    maxWidth: '60%',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(9,10,11,0.82)',
  },
  acctBadgeText: { color: '#60a5fa', fontSize: 9.5, fontWeight: '700' },
  batchBar: {
    position: 'absolute',
    bottom: 14,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 18,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(96,165,250,0.4)',
    elevation: 10,
  },
  batchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  batchBtnText: { color: '#f8fafc', fontSize: 12, fontWeight: '700' },
});
