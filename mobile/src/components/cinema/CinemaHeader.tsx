import React from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { CircleUserRound, Cloud, HardDrive, Heart, LayoutGrid, Search, X } from 'lucide-react-native';
import { HealthInfo, StorageBreakdownInfo, VpnStatusInfo } from '../../types';
import { formatBytes } from '../../utils/format';
import { BrandLogo } from '../BrandLogo';
import { cinemaStyles as styles } from './cinemaStyles';

export type CinemaFilterType = 'all' | 'REMOTE_ONLY' | 'LOCAL_READY' | 'favorites';

interface CinemaHeaderProps {
  hasAppUpdate: boolean;
  vpnStatus: VpnStatusInfo | null;
  serverHealth: HealthInfo | null;
  storageBreakdown: StorageBreakdownInfo | null;
  search: string;
  setSearch: (q: string) => void;
  filter: CinemaFilterType;
  setFilter: (f: CinemaFilterType) => void;
  searchInputRef: React.MutableRefObject<TextInput | null>;
  onOpenStatus: () => void;
  onOpenAccount: () => void;
}

export const CinemaHeader: React.FC<CinemaHeaderProps> = ({
  hasAppUpdate,
  vpnStatus,
  serverHealth,
  storageBreakdown,
  search,
  setSearch,
  filter,
  setFilter,
  searchInputRef,
  onOpenStatus,
  onOpenAccount,
}) => (
  <>
    <View style={styles.header}>
      <View style={styles.brandRow}>
        <View style={styles.logoBox}>
          <BrandLogo size={20} />
        </View>
        <Text style={styles.brandTitle}>Cloud Cinema</Text>
      </View>

      <View style={styles.headerRight}>
        <TouchableOpacity
          onPress={onOpenStatus}
          style={[styles.vpnQuickPill, vpnStatus?.connected ? styles.vpnQuickPillOk : styles.vpnQuickPillOff]}
          accessibilityLabel="Server VPN and disk status"
        >
          <View style={[styles.vpnQuickDot, { backgroundColor: vpnStatus?.connected ? '#34d399' : '#f87171' }]} />
          <Text numberOfLines={1} style={styles.vpnQuickText}>
            {vpnStatus?.connected ? `VPN${vpnStatus.country_code ? ` · ${vpnStatus.country_code}` : ''}` : 'VPN Off'}
            {(storageBreakdown?.free_bytes ?? serverHealth?.storage?.free_bytes ?? 0) > 0
              ? ` · ${formatBytes(storageBreakdown?.free_bytes ?? serverHealth?.storage?.free_bytes)}`
              : ''}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={onOpenAccount} style={styles.userBtn} accessibilityLabel="Account and settings">
          <CircleUserRound size={20} color="#fafafa" />
          {hasAppUpdate && <View style={styles.updateDot} />}
        </TouchableOpacity>
      </View>
    </View>

    <View style={styles.controls}>
      <View style={styles.searchBox}>
        <Search size={15} color="#71717a" />
        <TextInput
          ref={searchInputRef}
          value={search}
          onChangeText={setSearch}
          placeholder="Search your movies & shows..."
          placeholderTextColor="#71717a"
          style={styles.searchInput}
        />
        {search.length > 0 && (
          <TouchableOpacity onPress={() => setSearch('')} hitSlop={10} accessibilityLabel="Clear search">
            <X size={15} color="#a1a1aa" />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {(
          [
            { id: 'all', label: 'All', Icon: LayoutGrid },
            { id: 'REMOTE_ONLY', label: 'Online', Icon: Cloud },
            { id: 'LOCAL_READY', label: 'Ready', Icon: HardDrive },
            { id: 'favorites', label: 'Favorites', Icon: Heart },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = filter === id;
          return (
            <TouchableOpacity key={id} onPress={() => setFilter(id)} style={[styles.chip, active && styles.chipActive]}>
              <Icon size={12} color={active ? '#09090b' : '#a1a1aa'} />
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  </>
);
