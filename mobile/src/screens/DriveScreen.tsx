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
  Check,
  ChevronRight,
  Cloud,
  Download,
  File,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  HardDriveDownload,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MoreVertical,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react-native';
import { DriveAccountSummary, DriveBrowserItem, PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import { getServerUrl } from '../services/serverConfig';
import { formatBytes, formatDuration, resolveAbsoluteUrl } from '../utils/format';
import {
  DRIVE_SORT_OPTIONS,
  DriveSortMode,
  formatDriveDate,
  isDriveImage,
  isDriveVideo,
  sortDriveItems,
} from '../components/drive/driveUtils';
import { driveStyles as styles } from '../components/drive/driveStyles';
import { DriveMoveSheet } from '../components/drive/DriveMoveSheet';

interface DriveScreenProps {
  isActive: boolean;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onOpenBrowserUrl?: (url: string) => void;
  onNotify: (msg: string) => void;
}

export const DriveScreen: React.FC<DriveScreenProps> = ({
  isActive,
  onLaunchPlayer,
  onStartDownload,
  onOpenBrowserUrl,
  onNotify,
}) => {
  const [accounts, setAccounts] = useState<DriveAccountSummary[]>([]);
  const [accountId, setAccountId] = useState('');
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [crumbs, setCrumbs] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [items, setItems] = useState<DriveBrowserItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortBy, setSortBy] = useState<DriveSortMode>('name_asc');
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const [actionItem, setActionItem] = useState<DriveBrowserItem | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveBrowserItem | null>(null);
  const [renameText, setRenameText] = useState('');
  const [moveTarget, setMoveTarget] = useState<DriveBrowserItem | null>(null);
  const searchRef = useRef<TextInput | null>(null);
  const seqRef = useRef(0);

  const serverBase = getServerUrl();
  const activeFolder = crumbs[crumbs.length - 1] || { id: 'root', name: 'My Drive' };

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    try {
      const list = await api.listDriveAccounts();
      setAccounts(list);
      if (list.length > 0) {
        setAccountId((prev) => (prev && list.some((a) => a.account_id === prev) ? prev : list[0].account_id));
      } else {
        setAccountId('');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load Drive accounts');
    } finally {
      setLoadingAccounts(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (isActive) loadAccounts();
  }, [isActive, loadAccounts]);

  const loadFolder = useCallback(
    async (acctId: string, folderId: string, q: string, isRefresh = false) => {
      if (!acctId) return;
      const seq = ++seqRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoadingItems(true);
      try {
        const res = await api.browseDriveAccount(acctId, folderId, q);
        if (seq === seqRef.current) setItems(res.items || []);
      } catch (err) {
        if (seq === seqRef.current) {
          onNotify(err instanceof Error ? err.message : 'Could not load Drive folder');
        }
      } finally {
        if (seq === seqRef.current) {
          setLoadingItems(false);
          setRefreshing(false);
        }
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!accountId || !isActive) return;
    const t = setTimeout(() => {
      loadFolder(accountId, activeFolder.id, search.trim(), false);
    }, search.trim() ? 240 : 0);
    return () => clearTimeout(t);
  }, [accountId, activeFolder.id, search, isActive, loadFolder]);

  const sortedItems = useMemo(() => sortDriveItems(items, sortBy), [items, sortBy]);
  const sortLabel = DRIVE_SORT_OPTIONS.find((o) => o.id === sortBy)?.label || 'Sort';

  const openFolder = (folder: DriveBrowserItem) => {
    Haptics.selectionAsync().catch(() => {});
    setSearch('');
    setSearchOpen(false);
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const goBackCrumb = () => {
    if (crumbs.length <= 1) return;
    setCrumbs((prev) => prev.slice(0, -1));
  };

  const handlePlayFile = async (item: DriveBrowserItem) => {
    setActionItem(null);
    if (!accountId) return;
    try {
      const urls = await api.getDriveFileSignedUrls(accountId, item.id);
      const streamAbs = resolveAbsoluteUrl(serverBase, urls.stream_url);
      const dlAbs = resolveAbsoluteUrl(serverBase, urls.download_url) || undefined;
      const thumbAbs = resolveAbsoluteUrl(serverBase, item.thumbnail_url || urls.thumbnail_url);
      if (!streamAbs) return;
      onLaunchPlayer({
        uri: streamAbs,
        title: item.name,
        subtitle: `Google Drive · ${formatBytes(item.size)}`,
        posterUrl: thumbAbs,
        width: item.width || null,
        height: item.height || null,
        isCloudStream: true,
        fileSizeBytes: Number(item.size || 0),
        downloadUrl: dlAbs,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not play Drive file');
    }
  };

  const handleDownloadPhone = async (item: DriveBrowserItem) => {
    setActionItem(null);
    if (!accountId) return;
    try {
      const urls = await api.getDriveFileSignedUrls(accountId, item.id);
      const dlAbs = resolveAbsoluteUrl(serverBase, urls.download_url);
      if (dlAbs) onStartDownload(dlAbs, item.name);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const handleImportServer = async (item: DriveBrowserItem) => {
    setActionItem(null);
    if (!accountId) return;
    try {
      await api.importDriveFileToServer(accountId, item.id);
      onNotify(`Importing "${item.name}" to Server Library`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Import failed');
    }
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || !accountId) return;
    try {
      await api.createDriveFolder(accountId, clean, activeFolder.id);
      setNewFolderOpen(false);
      setNewFolderName('');
      onNotify(`Created "${clean}"`);
      loadFolder(accountId, activeFolder.id, search.trim(), false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Create folder failed');
    }
  };

  const handleConfirmRename = async () => {
    const clean = renameText.trim();
    if (!clean || !renameTarget || !accountId) return;
    try {
      await api.renameDriveFile(accountId, renameTarget.id, clean);
      setRenameTarget(null);
      onNotify(`Renamed to "${clean}"`);
      loadFolder(accountId, activeFolder.id, search.trim(), false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rename failed');
    }
  };

  const handleDeleteItem = (item: DriveBrowserItem) => {
    setActionItem(null);
    Alert.alert(
      `Move "${item.name}" to Trash?`,
      item.is_folder
        ? 'This folder and its contents will be moved to Google Drive Trash.'
        : 'This file will be moved to Google Drive Trash.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteDriveFile(accountId, item.id, false);
              setItems((prev) => prev.filter((x) => x.id !== item.id));
              onNotify(`Moved "${item.name}" to Trash`);
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Delete failed');
            }
          },
        },
      ]
    );
  };

  const renderIcon = (item: DriveBrowserItem, size = 26) => {
    if (item.is_folder) return <Folder size={size} color="#fbbf24" fill="rgba(251,191,36,0.2)" />;
    if (isDriveVideo(item)) return <Film size={size} color="#86efac" />;
    if (isDriveImage(item)) return <ImageIcon size={size} color="#34d399" />;
    return <File size={size} color="#94a3b8" />;
  };

  const showSearch = searchOpen || search.length > 0;

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topChrome}>
        <View style={styles.headerRow}>
          <View style={styles.brandRow}>
            {crumbs.length > 1 ? (
              <TouchableOpacity onPress={goBackCrumb} style={styles.iconBtn}>
                <ArrowLeft size={16} color="#f8fafc" />
              </TouchableOpacity>
            ) : (
              <View style={styles.emblem}>
                <Cloud size={17} color="#86efac" />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>DRIVE ATELIER</Text>
              <Text numberOfLines={1} style={styles.title}>
                {activeFolder.name}
              </Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => {
                if (showSearch && !search) setSearchOpen(false);
                else if (showSearch && search) {
                  setSearch('');
                  setSearchOpen(false);
                } else {
                  setSearchOpen(true);
                  setTimeout(() => searchRef.current?.focus(), 60);
                }
              }}
              style={[styles.iconBtn, showSearch && styles.iconBtnActive]}
            >
              {showSearch ? <X size={15} color="#86efac" /> : <Search size={15} color="#cbd5e1" />}
            </TouchableOpacity>

            {accountId ? (
              <TouchableOpacity
                onPress={() => {
                  setNewFolderName('');
                  setNewFolderOpen(true);
                }}
                style={styles.iconBtn}
                accessibilityLabel="New Drive folder"
              >
                <FolderPlus size={15} color="#fbbf24" />
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              onPress={() => setViewMode((m) => (m === 'grid' ? 'list' : 'grid'))}
              style={styles.iconBtn}
              accessibilityLabel="Toggle Grid or List"
            >
              {viewMode === 'grid' ? <List size={15} color="#cbd5e1" /> : <LayoutGrid size={15} color="#cbd5e1" />}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => (accountId ? loadFolder(accountId, activeFolder.id, search.trim(), true) : loadAccounts())}
              style={styles.iconBtn}
            >
              <RefreshCw size={14} color="#cbd5e1" />
            </TouchableOpacity>
          </View>
        </View>

        {accounts.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.accountRow}>
            {accounts.map((a) => {
              const active = a.account_id === accountId;
              return (
                <TouchableOpacity
                  key={a.account_id}
                  onPress={() => {
                    setAccountId(a.account_id);
                    setCrumbs([{ id: 'root', name: 'My Drive' }]);
                  }}
                  style={[styles.accountChip, active && styles.accountChipActive]}
                >
                  <Text style={[styles.accountChipText, active && styles.accountChipTextActive]}>
                    {a.email || a.display_name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        {showSearch && (
          <View style={styles.searchBox}>
            <Search size={14} color="#86efac" />
            <TextInput
              ref={searchRef}
              value={search}
              onChangeText={setSearch}
              placeholder="Search Google Drive..."
              placeholderTextColor="#64748b"
              style={styles.searchInput}
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch('')} hitSlop={8}>
                <X size={14} color="#94a3b8" />
              </TouchableOpacity>
            )}
          </View>
        )}

        {accountId ? (
          <View style={styles.crumbRow}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.crumbScroll} contentContainerStyle={{ gap: 5, alignItems: 'center' }}>
              {crumbs.map((c, idx) => (
                <React.Fragment key={c.id}>
                  {idx > 0 && <ChevronRight size={13} color="#64748b" />}
                  <TouchableOpacity
                    onPress={() => setCrumbs((prev) => prev.slice(0, idx + 1))}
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
              <ArrowUpDown size={12} color="#86efac" />
              <Text style={styles.sortPillText}>{sortLabel}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      {/* Body */}
      {loadingAccounts ? (
        <ActivityIndicator color="#86efac" style={{ marginTop: 60 }} />
      ) : accounts.length === 0 ? (
        <View style={styles.emptyCard}>
          <View style={styles.emblem}>
            <Cloud size={20} color="#86efac" />
          </View>
          <Text style={styles.emptyTitle}>No Google Drive Linked</Text>
          <Text style={styles.emptySub}>
            Connect your Google Drive account from the Lumio Web dashboard (/drive) to browse, play, rename, move, and manage your Drive files right here.
          </Text>
          {onOpenBrowserUrl ? (
            <TouchableOpacity
              onPress={() => onOpenBrowserUrl(`${serverBase.replace(/\/+$/, '')}/drive`)}
              style={styles.primaryBtn}
            >
              <Cloud size={14} color="#090a0b" />
              <Text style={styles.primaryBtnText}>Open Drive Setup</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : loadingItems && sortedItems.length === 0 ? (
        <ActivityIndicator color="#86efac" style={{ marginTop: 60 }} />
      ) : (
        <FlatList
          key={viewMode}
          data={sortedItems}
          keyExtractor={(item) => item.id}
          numColumns={viewMode === 'grid' ? 2 : 1}
          columnWrapperStyle={viewMode === 'grid' ? styles.gridRow : undefined}
          contentContainerStyle={styles.gridContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadFolder(accountId, activeFolder.id, search.trim(), true)}
              tintColor="#86efac"
              colors={['#86efac']}
              progressBackgroundColor="#121416"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Folder size={24} color="#fbbf24" />
              <Text style={styles.emptyTitle}>
                {search.trim() ? 'No matching files' : 'Folder is empty'}
              </Text>
              <Text style={styles.emptySub}>
                Tap the + Folder button above to organize your Google Drive.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const thumbUri = resolveAbsoluteUrl(serverBase, item.thumbnail_url);
            const durText = item.duration_ms ? formatDuration(item.duration_ms / 1000) : '';
            const onTap = () => {
              if (item.is_folder) openFolder(item);
              else if (isDriveVideo(item)) handlePlayFile(item);
              else setActionItem(item);
            };

            if (viewMode === 'list') {
              return (
                <TouchableOpacity
                  onPress={onTap}
                  onLongPress={() => setActionItem(item)}
                  activeOpacity={0.84}
                  style={styles.listRow}
                >
                  <View style={styles.listThumb}>
                    {thumbUri ? (
                      <Image source={{ uri: thumbUri }} style={styles.thumbImg} contentFit="cover" cachePolicy="memory-disk" />
                    ) : (
                      renderIcon(item, 20)
                    )}
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={1} style={styles.cardTitle}>
                      {item.name}
                    </Text>
                    <Text numberOfLines={1} style={styles.cardMeta}>
                      {[item.is_folder ? 'Folder' : formatBytes(item.size), durText, formatDriveDate(item.modified_time)]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setActionItem(item)} hitSlop={8} style={{ padding: 6 }}>
                    <MoreVertical size={16} color="#94a3b8" />
                  </TouchableOpacity>
                </TouchableOpacity>
              );
            }

            return (
              <TouchableOpacity
                onPress={onTap}
                onLongPress={() => setActionItem(item)}
                activeOpacity={0.86}
                style={styles.card}
              >
                <View style={styles.thumbBox}>
                  {thumbUri ? (
                    <Image source={{ uri: thumbUri }} style={styles.thumbImg} contentFit="cover" cachePolicy="memory-disk" transition={140} />
                  ) : (
                    renderIcon(item, 30)
                  )}
                  {durText ? (
                    <View style={styles.durBadge}>
                      <Text style={styles.durText}>{durText}</Text>
                    </View>
                  ) : null}
                </View>
                <View style={styles.cardBody}>
                  <View style={styles.cardHeaderLine}>
                    <Text numberOfLines={1} style={styles.cardTitle}>
                      {item.name}
                    </Text>
                    <TouchableOpacity onPress={() => setActionItem(item)} hitSlop={8}>
                      <MoreVertical size={14} color="#94a3b8" />
                    </TouchableOpacity>
                  </View>
                  <Text numberOfLines={1} style={styles.cardMeta}>
                    {item.is_folder ? 'Folder' : formatBytes(item.size)}
                    {formatDriveDate(item.modified_time) ? ` · ${formatDriveDate(item.modified_time)}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* Sort Picker Sheet */}
      <Modal visible={sortSheetOpen} transparent animationType="fade" onRequestClose={() => setSortSheetOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSortSheetOpen(false)} />
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Sort Google Drive</Text>
            {DRIVE_SORT_OPTIONS.map((opt) => {
              const active = sortBy === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => {
                    setSortBy(opt.id);
                    setSortSheetOpen(false);
                  }}
                  style={[styles.sheetBtn, active && { borderColor: 'rgba(134,239,172,0.5)', backgroundColor: 'rgba(134,239,172,0.12)' }]}
                >
                  <Text style={[styles.sheetBtnText, { flex: 1 }, active && { color: '#bbf7d0' }]}>
                    {opt.label}
                  </Text>
                  {active && <Check size={16} color="#86efac" />}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </Modal>

      {/* Item Action Sheet */}
      <Modal visible={Boolean(actionItem)} transparent animationType="slide" onRequestClose={() => setActionItem(null)}>
        {actionItem && (
          <View style={styles.sheetBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setActionItem(null)} />
            <View style={styles.sheetCard}>
              <View style={styles.sheetHandle} />
              <View style={styles.headerRow}>
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={styles.sheetTitle}>
                    {actionItem.name}
                  </Text>
                  <Text style={styles.sheetSub}>
                    {actionItem.is_folder ? 'Google Drive Folder' : `${formatBytes(actionItem.size)} · ${actionItem.mime_type}`}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setActionItem(null)} style={styles.iconBtn}>
                  <X size={16} color="#cbd5e1" />
                </TouchableOpacity>
              </View>

              {isDriveVideo(actionItem) && (
                <TouchableOpacity onPress={() => handlePlayFile(actionItem)} style={styles.primaryBtn}>
                  <Play size={15} color="#090a0b" fill="#090a0b" />
                  <Text style={styles.primaryBtnText}>Play Video</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  setActionItem(null);
                  setRenameTarget(target);
                  setRenameText(target.name);
                }}
                style={styles.sheetBtn}
              >
                <Pencil size={15} color="#86efac" />
                <Text style={styles.sheetBtnText}>Rename</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  setActionItem(null);
                  setMoveTarget(target);
                }}
                style={styles.sheetBtn}
              >
                <FolderInput size={15} color="#fbbf24" />
                <Text style={styles.sheetBtnText}>Move to Folder</Text>
              </TouchableOpacity>

              {!actionItem.is_folder && (
                <>
                  <TouchableOpacity onPress={() => handleDownloadPhone(actionItem)} style={styles.sheetBtn}>
                    <Download size={15} color="#34d399" />
                    <Text style={styles.sheetBtnText}>Download to Phone</Text>
                  </TouchableOpacity>

                  {isDriveVideo(actionItem) && (
                    <TouchableOpacity onPress={() => handleImportServer(actionItem)} style={styles.sheetBtn}>
                      <HardDriveDownload size={15} color="#a78bfa" />
                      <Text style={styles.sheetBtnText}>Save to Server Library</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              <TouchableOpacity
                onPress={() => handleDeleteItem(actionItem)}
                style={[styles.sheetBtn, styles.sheetBtnDanger]}
              >
                <Trash2 size={15} color="#fb7185" />
                <Text style={[styles.sheetBtnText, { color: '#fecdd3' }]}>Move to Trash</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </Modal>

      {/* New Folder Modal */}
      <Modal visible={newFolderOpen} transparent animationType="fade" onRequestClose={() => setNewFolderOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setNewFolderOpen(false)} />
          <View style={styles.sheetCard}>
            <Text style={styles.sheetTitle}>New Folder in {activeFolder.name}</Text>
            <TextInput
              value={newFolderName}
              onChangeText={setNewFolderName}
              placeholder="Folder name..."
              placeholderTextColor="#64748b"
              style={styles.inputField}
              autoFocus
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

      {/* Rename Modal */}
      <Modal visible={Boolean(renameTarget)} transparent animationType="fade" onRequestClose={() => setRenameTarget(null)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setRenameTarget(null)} />
          <View style={styles.sheetCard}>
            <Text style={styles.sheetTitle}>Rename Item</Text>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              placeholder="New name..."
              placeholderTextColor="#64748b"
              style={styles.inputField}
              autoFocus
            />
            <View style={styles.modalRowBtns}>
              <TouchableOpacity onPress={() => setRenameTarget(null)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleConfirmRename} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Save Name</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <DriveMoveSheet
        visible={Boolean(moveTarget)}
        accountId={accountId}
        item={moveTarget}
        currentFolderId={activeFolder.id}
        onClose={() => setMoveTarget(null)}
        onMoved={(targetName) => {
          onNotify(`Moved "${moveTarget?.name}" to ${targetName}`);
          loadFolder(accountId, activeFolder.id, search.trim(), false);
        }}
        onNotify={onNotify}
      />
    </View>
  );
};
