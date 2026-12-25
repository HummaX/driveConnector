import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ArrowUpDown, CircleUserRound, HardDrive, Heart, LayoutGrid, Lock, Search, X } from 'lucide-react-native';
import { HealthInfo, StorageBreakdownInfo, VpnStatusInfo } from '../../types';
import { formatBytes } from '../../utils/format';
import { BrandLogo } from '../BrandLogo';
import { cinemaStyles as styles } from './cinemaStyles';

export type CinemaFilterType = 'all' | 'LOCAL_READY' | 'favorites';
export type CinemaSortType = 'newest' | 'oldest' | 'title' | 'title_desc' | 'largest' | 'smallest';

const SORT_CYCLE: CinemaSortType[] = ['newest', 'oldest', 'title', 'title_desc', 'largest', 'smallest'];
const SORT_LABELS: Record<CinemaSortType, string> = {
  newest: 'Newest',
  oldest: 'Oldest',
  title: 'A–Z',
  title_desc: 'Z–A',
  largest: 'Largest',
  smallest: 'Smallest',
};

interface CinemaHeaderProps {
  hasAppUpdate: boolean;
  canVault?: boolean;
  vpnStatus: VpnStatusInfo | null;
  serverHealth: HealthInfo | null;
  storageBreakdown: StorageBreakdownInfo | null;
  search: string;
  setSearch: (q: string) => void;
  filter: CinemaFilterType;
  setFilter: (f: CinemaFilterType) => void;
  sortBy: CinemaSortType;
  setSortBy: (s: CinemaSortType) => void;
  searchInputRef: React.MutableRefObject<TextInput | null>;
  onOpenStatus: () => void;
  onOpenVault?: () => void;
  onOpenAccount: () => void;
}

export const CinemaHeader: React.FC<CinemaHeaderProps> = ({
  hasAppUpdate,
  canVault = false,
  vpnStatus,
  serverHealth,
  storageBreakdown,
  search,
  setSearch,
  filter,
  setFilter,
  sortBy,
  setSortBy,
  searchInputRef,
  onOpenStatus,
  onOpenVault,
  onOpenAccount,
}) => {
  const [searchExpanded, setSearchExpanded] = useState(false);
  const showSearchBar = searchExpanded || search.length > 0;
  const freeBytes = storageBreakdown?.free_bytes ?? serverHealth?.storage?.free_bytes ?? 0;

  return (
    <View style={styles.controls}>
      {/* Row 1: Editorial Title + Compact Action Ring */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBox}>
            <BrandLogo size={18} />
          </View>
          <View>
            <Text style={styles.brandEyebrow}>LUMIO ATELIER</Text>
            <Text style={styles.brandTitle}>Showcase</Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity
            onPress={() => {
              if (showSearchBar && !search) {
                setSearchExpanded(false);
              } else {
                setSearchExpanded(true);
                setTimeout(() => searchInputRef.current?.focus(), 60);
              }
            }}
            style={[styles.userBtn, showSearchBar && { borderColor: '#86efac', backgroundColor: 'rgba(134,239,172,0.16)' }]}
            accessibilityLabel="Toggle library search"
          >
            <Search size={17} color={showSearchBar ? '#86efac' : '#cbd5e1'} />
          </TouchableOpacity>

          {canVault && onOpenVault ? (
            <TouchableOpacity
              onPress={onOpenVault}
              style={[styles.userBtn, { borderColor: 'rgba(192,132,252,0.42)', backgroundColor: 'rgba(139,92,246,0.16)' }]}
              accessibilityLabel="Open Private Vault videos"
            >
              <Lock size={16} color="#e9d5ff" />
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            onPress={onOpenStatus}
            style={[styles.vpnQuickPill, vpnStatus?.connected ? styles.vpnQuickPillOk : styles.vpnQuickPillOff]}
            accessibilityLabel="Server VPN and disk status"
          >
            <View style={[styles.vpnQuickDot, { backgroundColor: vpnStatus?.connected ? '#34d399' : '#f87171' }]} />
            <Text numberOfLines={1} style={styles.vpnQuickText}>
              {vpnStatus?.connected ? (vpnStatus.country_code || 'VPN') : 'Off'}
              {freeBytes > 0 ? ` · ${formatBytes(freeBytes)}` : ''}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={onOpenAccount} style={styles.userBtn} accessibilityLabel="Account and settings">
            <CircleUserRound size={19} color="#f8fafc" />
            {hasAppUpdate && <View style={styles.updateDot} />}
          </TouchableOpacity>
        </View>
      </View>

      {/* Collapsible Inline Search Bar */}
      {showSearchBar && (
        <View style={styles.searchBox}>
          <Search size={15} color="#86efac" />
          <TextInput
            ref={searchInputRef}
            value={search}
            onChangeText={setSearch}
            placeholder="Search movies, series, folders..."
            placeholderTextColor="#64748b"
            style={styles.searchInput}
          />
          <TouchableOpacity
            onPress={() => {
              setSearch('');
              setSearchExpanded(false);
            }}
            hitSlop={10}
            accessibilityLabel="Close search"
          >
            <X size={16} color="#94a3b8" />
          </TouchableOpacity>
        </View>
      )}

      {/* Row 2: Full-Width Recessed Segmented Filter Capsule + Sort */}
      <View style={styles.segmentTrack}>
        {(
          [
            { id: 'all', label: 'All', Icon: LayoutGrid },
            { id: 'LOCAL_READY', label: 'Ready', Icon: HardDrive },
            { id: 'favorites', label: 'Favs', Icon: Heart },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = filter === id;
          return (
            <TouchableOpacity
              key={id}
              onPress={() => setFilter(id)}
              style={[styles.segmentBtn, active && styles.segmentBtnActive]}
              activeOpacity={0.8}
            >
              <Icon size={12} color={active ? '#090a0b' : '#94a3b8'} />
              <Text numberOfLines={1} style={[styles.chipText, active && styles.chipTextActive]}>
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          onPress={() => {
            const nextIdx = (SORT_CYCLE.indexOf(sortBy) + 1) % SORT_CYCLE.length;
            setSortBy(SORT_CYCLE[nextIdx]);
          }}
          style={[styles.segmentBtn, sortBy !== 'newest' && { backgroundColor: 'rgba(134,239,172,0.18)' }]}
          activeOpacity={0.8}
          accessibilityLabel="Change sort order"
        >
          <ArrowUpDown size={11.5} color={sortBy !== 'newest' ? '#86efac' : '#94a3b8'} />
          <Text numberOfLines={1} style={[styles.chipText, sortBy !== 'newest' && { color: '#bbf7d0' }]}>
            {SORT_LABELS[sortBy]}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};
