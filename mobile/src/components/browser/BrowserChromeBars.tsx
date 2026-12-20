import React from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Ellipsis,
  EyeOff,
  Globe,
  House,
  Lock,
  RotateCw,
  Search,
  Shield,
  ShieldOff,
  X,
} from 'lucide-react-native';
import { BrowserTab } from '../../types';
import { BrowserPrefs, SEARCH_ENGINES, SearchEngineId, SpeedDialItem } from '../../utils/browserConfig';
import { getHostLabel } from './browserTypes';
import { browserStyles as styles } from './browserScreenStyles';
import { browserBottomStyles as bStyles } from './browserBottomStyles';

interface BrowserTopBarProps {
  activeTab: BrowserTab | undefined;
  isNtp: boolean;
  isHttps: boolean;
  omniboxInputRef: React.MutableRefObject<TextInput | null>;
  omniboxBlurTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  omniboxFocused: boolean;
  setOmniboxFocused: (v: boolean) => void;
  omniboxText: string;
  setOmniboxText: (v: string) => void;
  quickSearchSiteHost: string | null;
  setQuickSearchSiteHost: (host: string | null) => void;
  browserPrefs: BrowserPrefs;
  speedDials: SpeedDialItem[];
  findOpen: boolean;
  findQuery: string;
  setFindQuery: (v: string) => void;
  onCloseFind: () => void;
  onRunFind: (backward: boolean) => void;
  onNavigateTab: (tabId: string, url: string, siteHost?: string) => void;
  onStopOrReload: () => void;
  onOpenShields: () => void;
  onUpdatePrefs: (patch: Partial<BrowserPrefs>) => void;
}

export const BrowserTopBar: React.FC<BrowserTopBarProps> = ({
  activeTab,
  isNtp,
  isHttps,
  omniboxInputRef,
  omniboxBlurTimerRef,
  omniboxFocused,
  setOmniboxFocused,
  omniboxText,
  setOmniboxText,
  quickSearchSiteHost,
  setQuickSearchSiteHost,
  browserPrefs,
  speedDials,
  findOpen,
  findQuery,
  setFindQuery,
  onCloseFind,
  onRunFind,
  onNavigateTab,
  onStopOrReload,
  onOpenShields,
  onUpdatePrefs,
}) => (
  <>
    <View style={[styles.omniboxRow, activeTab?.isPrivate && styles.omniboxRowPrivate]}>
      <View
        style={[
          styles.omniboxPill,
          omniboxFocused && styles.omniboxPillFocused,
          activeTab?.isPrivate && styles.omniboxPillPrivate,
        ]}
      >
        <View style={styles.omniboxLeadingIcon}>
          {activeTab?.isPrivate ? (
            <EyeOff size={15} color="#c084fc" />
          ) : isNtp ? (
            <Search size={15} color="#7dd3fc" />
          ) : isHttps ? (
            <Lock size={14} color="#34d399" />
          ) : (
            <Globe size={14} color="#f59e0b" />
          )}
        </View>

        <TextInput
          ref={omniboxInputRef}
          style={styles.omniboxInput}
          value={omniboxFocused ? omniboxText : isNtp || !activeTab ? '' : getHostLabel(activeTab.url)}
          placeholder={
            quickSearchSiteHost
              ? `Search ${quickSearchSiteHost}...`
              : activeTab?.isPrivate
              ? 'Search privately or enter URL'
              : `Search (${SEARCH_ENGINES[browserPrefs.searchEngine]?.short || 'DDG'}) or enter URL`
          }
          placeholderTextColor="#71717a"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="web-search"
          returnKeyType="go"
          selectTextOnFocus
          onFocus={() => {
            if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
            setOmniboxFocused(true);
            setOmniboxText(isNtp || !activeTab ? '' : activeTab.url);
          }}
          onBlur={() => {
            if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
            omniboxBlurTimerRef.current = setTimeout(() => setOmniboxFocused(false), 160);
          }}
          onChangeText={setOmniboxText}
          onSubmitEditing={() => {
            setOmniboxFocused(false);
            if (activeTab && omniboxText.trim()) {
              onNavigateTab(activeTab.id, omniboxText, quickSearchSiteHost || undefined);
            }
          }}
        />

        {quickSearchSiteHost && (omniboxFocused || isNtp) ? (
          <TouchableOpacity onPress={() => setQuickSearchSiteHost(null)} style={styles.siteScopeBadge} hitSlop={6}>
            <Text style={styles.siteScopeBadgeText} numberOfLines={1}>
              {quickSearchSiteHost.replace(/^www\./, '').split('.')[0]} ×
            </Text>
          </TouchableOpacity>
        ) : null}

        {omniboxFocused && omniboxText.length > 0 ? (
          <TouchableOpacity onPress={() => setOmniboxText('')} style={styles.omniboxActionBtn}>
            <X size={15} color="#a1a1aa" />
          </TouchableOpacity>
        ) : !isNtp ? (
          <TouchableOpacity onPress={onStopOrReload} style={styles.omniboxActionBtn}>
            {activeTab?.loading ? <X size={15} color="#e4e4e7" /> : <RotateCw size={14} color="#a1a1aa" />}
          </TouchableOpacity>
        ) : null}
      </View>

      <TouchableOpacity
        onPress={onOpenShields}
        style={[styles.shieldsBtn, activeTab?.adblockEnabled ? styles.shieldsBtnOn : styles.shieldsBtnOff]}
        accessibilityLabel="Ad Shield"
      >
        {activeTab?.adblockEnabled ? (
          <Shield size={18} color="#a78bfa" fill="rgba(167,139,250,0.22)" />
        ) : (
          <ShieldOff size={18} color="#71717a" />
        )}
        {(activeTab?.blockedCount || 0) > 0 && (
          <View style={styles.shieldsCountPill}>
            <Text style={styles.shieldsCountText}>
              {activeTab!.blockedCount > 99 ? '99+' : activeTab!.blockedCount}
            </Text>
          </View>
        )}
      </TouchableOpacity>
    </View>

    {omniboxFocused && (
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={styles.focusChipScroll}
        contentContainerStyle={styles.focusChipRow}
      >
        {(['ddg', 'yandex', 'bing', 'google'] as SearchEngineId[]).map((engId) => {
          const active = browserPrefs.searchEngine === engId;
          return (
            <TouchableOpacity
              key={engId}
              onPress={() => {
                if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
                onUpdatePrefs({ searchEngine: engId });
                omniboxInputRef.current?.focus();
              }}
              style={[styles.enginePill, active && styles.enginePillActive]}
            >
              <Text style={[styles.enginePillText, active && styles.enginePillTextActive]}>
                {SEARCH_ENGINES[engId].short}
              </Text>
            </TouchableOpacity>
          );
        })}
        <View style={styles.engineDivider} />
        <TouchableOpacity
          onPress={() => {
            if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
            setQuickSearchSiteHost(null);
            omniboxInputRef.current?.focus();
          }}
          style={[styles.enginePill, !quickSearchSiteHost && styles.enginePillSiteActive]}
        >
          <Text style={[styles.enginePillText, !quickSearchSiteHost && styles.enginePillSiteTextActive]}>All Web</Text>
        </TouchableOpacity>
        {speedDials.slice(0, 5).map((d) => {
          const host = getHostLabel(d.url);
          const isSel = quickSearchSiteHost === host;
          return (
            <TouchableOpacity
              key={d.id}
              onPress={() => {
                if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
                setQuickSearchSiteHost(isSel ? null : host);
                omniboxInputRef.current?.focus();
              }}
              style={[styles.enginePill, isSel && styles.enginePillSiteActive]}
            >
              <Text style={[styles.enginePillText, isSel && styles.enginePillSiteTextActive]}>{d.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    )}

    {activeTab?.loading && !isNtp && (
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.max(8, Math.min(100, Math.round((activeTab.progress || 0.2) * 100)))}%` }]} />
      </View>
    )}

    {findOpen && (
      <View style={styles.findBar}>
        <Search size={14} color="#a1a1aa" />
        <TextInput
          style={styles.findInput}
          value={findQuery}
          onChangeText={setFindQuery}
          placeholder="Find in page..."
          placeholderTextColor="#71717a"
          autoFocus
          returnKeyType="search"
          onSubmitEditing={() => onRunFind(false)}
        />
        <TouchableOpacity onPress={() => onRunFind(true)} style={styles.findBtn}>
          <ChevronUp size={16} color="#e4e4e7" />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => onRunFind(false)} style={styles.findBtn}>
          <ChevronDown size={16} color="#e4e4e7" />
        </TouchableOpacity>
        <TouchableOpacity onPress={onCloseFind} style={styles.findBtn}>
          <X size={16} color="#a1a1aa" />
        </TouchableOpacity>
      </View>
    )}
  </>
);

interface BrowserBottomBarProps {
  activeTab: BrowserTab | undefined;
  tabCount: number;
  onGoBack: () => void;
  onGoForward: () => void;
  onGoHome: () => void;
  onOpenTabs: () => void;
  onOpenMenu: () => void;
}

export const BrowserBottomBar: React.FC<BrowserBottomBarProps> = ({
  activeTab,
  tabCount,
  onGoBack,
  onGoForward,
  onGoHome,
  onOpenTabs,
  onOpenMenu,
}) => (
  <View style={[bStyles.bottomBar, activeTab?.isPrivate && bStyles.bottomBarPrivate]}>
    <TouchableOpacity style={bStyles.bottomBtn} disabled={!activeTab?.canGoBack} onPress={onGoBack}>
      <ChevronLeft size={22} color={activeTab?.canGoBack ? '#f4f4f5' : '#52525b'} />
    </TouchableOpacity>
    <TouchableOpacity style={bStyles.bottomBtn} disabled={!activeTab?.canGoForward} onPress={onGoForward}>
      <ChevronRight size={22} color={activeTab?.canGoForward ? '#f4f4f5' : '#52525b'} />
    </TouchableOpacity>
    <TouchableOpacity style={bStyles.bottomBtn} onPress={onGoHome}>
      <House size={20} color="#e4e4e7" />
    </TouchableOpacity>
    <TouchableOpacity style={bStyles.bottomBtn} onPress={onOpenTabs} accessibilityLabel="Open tabs">
      <View style={[bStyles.tabCountSquare, activeTab?.isPrivate && { borderColor: '#c084fc' }]}>
        <Text style={[bStyles.tabCountSquareText, activeTab?.isPrivate && { color: '#e9d5ff' }]}>{tabCount}</Text>
      </View>
    </TouchableOpacity>
    <TouchableOpacity style={bStyles.bottomBtn} onPress={onOpenMenu} accessibilityLabel="Browser menu">
      <Ellipsis size={21} color="#e4e4e7" />
    </TouchableOpacity>
  </View>
);
