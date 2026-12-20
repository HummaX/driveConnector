import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, Share, Switch, Text, TouchableOpacity, View } from 'react-native';
import {
  Ban,
  Cloud,
  EyeOff,
  Globe,
  Lock,
  Play,
  Plus,
  RotateCw,
  Share2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react-native';
import { BrowserTab } from '../../types';
import { api } from '../../services/api';
import { nativeBrowserBridge } from '../../services/nativeBrowserBridge';
import { BrowserPrefs, isAppPlayerEnabledForUrl, toggleAppPlayerHostException } from '../../utils/browserConfig';
import { getHostLabel, isNewTabUrl, LongPressTarget } from './browserTypes';
import { FaviconBadge } from './FaviconBadge';
import { modalStyles as styles } from './browserModalStyles';
import { mediaModalStyles as mStyles } from './browserMediaModalStyles';

interface BrowserContextModalsProps {
  activeTab: BrowserTab | undefined;
  browserPrefs: BrowserPrefs;
  siteInfoOpen: boolean;
  onCloseSiteInfo: () => void;
  longPressLink: LongPressTarget | null;
  onCloseLongPressLink: () => void;
  onUpdatePrefs: (patch: Partial<BrowserPrefs>) => void;
  onBlockAdElement: (pageHost: string, selector: string, adDomain?: string) => void;
  onBlockAdDomain: (domain: string) => void;
  onOpenNewTab: (url?: string, isPrivate?: boolean) => void;
  onReloadTab: () => void;
  onClearSiteData: () => void;
  onNotify: (msg: string) => void;
}

export const BrowserContextModals: React.FC<BrowserContextModalsProps> = ({
  activeTab,
  browserPrefs,
  siteInfoOpen,
  onCloseSiteInfo,
  longPressLink,
  onCloseLongPressLink,
  onUpdatePrefs,
  onBlockAdElement,
  onBlockAdDomain,
  onOpenNewTab,
  onReloadTab,
  onClearSiteData,
  onNotify,
}) => {
  const [sendingToCloud, setSendingToCloud] = useState(false);
  const currentUrl = activeTab && !isNewTabUrl(activeTab.url) ? activeTab.url : '';
  const currentHost = currentUrl ? getHostLabel(currentUrl) : '';
  const isHttps = /^https:\/\//i.test(currentUrl);
  const appPlayerEnabledHere = currentUrl ? isAppPlayerEnabledForUrl(browserPrefs, currentUrl) : true;

  return (
    <>
      <Modal visible={siteInfoOpen && Boolean(currentUrl)} transparent animationType="fade" onRequestClose={onCloseSiteInfo}>
        <Pressable style={styles.modalBackdrop} onPress={onCloseSiteInfo}>
          <Pressable style={styles.sheetCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <View style={styles.shieldsTitleRow}>
                <FaviconBadge url={currentUrl} size={32} radius={10} />
                <View style={{ maxWidth: 220 }}>
                  <Text style={styles.sheetTitle} numberOfLines={1}>{currentHost || 'Site Info'}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 }}>
                    {isHttps ? <Lock size={11} color="#34d399" /> : <Globe size={11} color="#f59e0b" />}
                    <Text style={{ color: isHttps ? '#6ee7b7' : '#fcd34d', fontSize: 11, fontWeight: '700' }}>
                      {isHttps ? 'Connection is secure (HTTPS)' : 'Not secure (HTTP)'}
                    </Text>
                  </View>
                </View>
              </View>
              <TouchableOpacity onPress={onCloseSiteInfo} style={styles.closeIconBtn}>
                <X size={18} color="#a1a1aa" />
              </TouchableOpacity>
            </View>

            <View style={styles.shieldToggleRow}>
              <Play size={16} color="#c4b5fd" />
              <View style={{ flex: 1 }}>
                <Text style={styles.shieldToggleText}>App Player on this site</Text>
                <Text style={styles.shieldToggleSub}>
                  {appPlayerEnabledHere ? 'Videos open in native player' : 'Using website built-in player'}
                </Text>
              </View>
              <Switch
                value={appPlayerEnabledHere}
                onValueChange={(nextVal) => {
                  const updated = toggleAppPlayerHostException(browserPrefs, currentUrl, nextVal);
                  onUpdatePrefs({ appPlayerExcludedHosts: updated, ...(nextVal && !browserPrefs.useAppPlayer ? { useAppPlayer: true } : {}) });
                }}
                trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                thumbColor="#ffffff"
              />
            </View>

            <TouchableOpacity
              style={styles.shieldToggleRow}
              onPress={() => {
                onCloseSiteInfo();
                onReloadTab();
              }}
            >
              <RotateCw size={16} color="#e4e4e7" />
              <Text style={[styles.shieldToggleText, { flex: 1 }]}>Reload page</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.shieldToggleRow}
              onPress={async () => {
                onCloseSiteInfo();
                try {
                  await Share.share({ message: currentUrl, title: activeTab?.title || currentHost });
                } catch {}
              }}
            >
              <Share2 size={16} color="#7dd3fc" />
              <Text style={[styles.shieldToggleText, { flex: 1 }]}>Share / Copy URL</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.shieldToggleRow}
              onPress={() => {
                onCloseSiteInfo();
                onClearSiteData();
              }}
            >
              <Trash2 size={16} color="#f87171" />
              <View style={{ flex: 1 }}>
                <Text style={[styles.shieldToggleText, { color: '#fca5a5' }]}>Clear site data</Text>
                <Text style={styles.shieldToggleSub}>Clear storage &amp; cookies for {currentHost}</Text>
              </View>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={Boolean(longPressLink)} transparent animationType="fade" onRequestClose={onCloseLongPressLink}>
        <Pressable style={styles.modalBackdrop} onPress={onCloseLongPressLink}>
          <Pressable style={mStyles.menuCard} onPress={(e) => e.stopPropagation()}>
            {longPressLink && (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' }}>
                  <FaviconBadge url={longPressLink.url || currentUrl} size={30} radius={9} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: '#fafafa', fontSize: 13, fontWeight: '700' }} numberOfLines={1}>
                      {longPressLink.text || longPressLink.label || getHostLabel(longPressLink.url || currentUrl)}
                    </Text>
                    <Text style={{ color: '#71717a', fontSize: 11 }} numberOfLines={1}>
                      {longPressLink.url || longPressLink.adDomain || longPressLink.selector || currentHost}
                    </Text>
                  </View>
                </View>

                {Boolean(longPressLink.selector) && (
                  <TouchableOpacity
                    style={mStyles.menuRow}
                    onPress={() => {
                      const host = longPressLink.pageHost || currentHost;
                      const sel = longPressLink.selector || '';
                      const adDom = longPressLink.adDomain;
                      onCloseLongPressLink();
                      if (host && sel) onBlockAdElement(host, sel, adDom);
                    }}
                  >
                    <Ban size={18} color="#f87171" />
                    <Text style={[mStyles.menuRowText, { color: '#fca5a5', fontWeight: '700' }]}>
                      Block This Ad{longPressLink.adDomain ? ` & ${longPressLink.adDomain}` : ''}
                    </Text>
                  </TouchableOpacity>
                )}

                {Boolean(longPressLink.adDomain) && (
                  <TouchableOpacity
                    style={mStyles.menuRow}
                    onPress={() => {
                      const dom = longPressLink.adDomain || '';
                      onCloseLongPressLink();
                      if (dom) onBlockAdDomain(dom);
                    }}
                  >
                    <ShieldAlert size={18} color="#fb923c" />
                    <Text style={mStyles.menuRowText} numberOfLines={1}>Block domain {longPressLink.adDomain}</Text>
                  </TouchableOpacity>
                )}

                {Boolean(longPressLink.url) && (
                  <>
                    <TouchableOpacity
                      style={mStyles.menuRow}
                      onPress={() => {
                        const u = longPressLink.url || '';
                        onCloseLongPressLink();
                        onOpenNewTab(u, false);
                      }}
                    >
                      <Plus size={18} color="#e4e4e7" />
                      <Text style={mStyles.menuRowText}>Open in new tab</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={mStyles.menuRow}
                      onPress={() => {
                        const u = longPressLink.url || '';
                        onCloseLongPressLink();
                        onOpenNewTab(u, true);
                      }}
                    >
                      <EyeOff size={18} color="#c084fc" />
                      <Text style={mStyles.menuRowText}>Open in private tab</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={mStyles.menuRow}
                      onPress={async () => {
                        const u = longPressLink.url || '';
                        onCloseLongPressLink();
                        try { await Share.share({ message: u }); } catch {}
                      }}
                    >
                      <Share2 size={18} color="#7dd3fc" />
                      <Text style={mStyles.menuRowText}>Share / Copy link</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={mStyles.menuRow}
                      disabled={sendingToCloud}
                      onPress={async () => {
                        const u = longPressLink.url || '';
                        const label = longPressLink.text || getHostLabel(u) || 'Web Video';
                        setSendingToCloud(true);
                        try {
                          const cookieStr = await nativeBrowserBridge.getCookiesForUrl(u).catch(() => '');
                          const hdrs: Record<string, string> = { Referer: currentUrl || u };
                          if (cookieStr) hdrs.Cookie = cookieStr;
                          await api.ingestUrl(u, label, hdrs, { isHidden: true });
                          onCloseLongPressLink();
                          onNotify('Queued on server behind VPN (yt-dlp)');
                        } catch (err: unknown) {
                          onNotify(err instanceof Error ? err.message : 'Server extraction failed');
                        } finally {
                          setSendingToCloud(false);
                        }
                      }}
                    >
                      {sendingToCloud ? <ActivityIndicator size="small" color="#c4b5fd" /> : <Cloud size={18} color="#a78bfa" />}
                      <Text style={mStyles.menuRowText}>Send to Server (yt-dlp)</Text>
                    </TouchableOpacity>
                  </>
                )}
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
};
