import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { ChevronLeft, ChevronRight, Ellipsis, House } from 'lucide-react-native';
import { BrowserTab } from '../../types';
import { browserBottomStyles as bStyles } from './browserBottomStyles';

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
