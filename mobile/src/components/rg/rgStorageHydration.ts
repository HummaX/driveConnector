import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../../services/api';
import { RgGifItem } from '../../utils/redgifsParser';

const RG_FAVORITES_KEY = 'cc_rg_favorites_v1';
const RG_TRANS_FOCUS_KEY = 'cc_rg_trans_focus_v1';
const RG_FOLLOWED_KEY = 'cc_rg_followed_v1';

interface HydrateRgCallbacks {
  isMounted: () => boolean;
  hasUserInteracted: () => boolean;
  onFavorites: (items: RgGifItem[]) => void;
  onFollowed: (items: Array<{ handle: string; source: string }>) => void;
  onDisableTransFocus: () => void;
}

export async function hydrateRgStateFromServer(cb: HydrateRgCallbacks): Promise<void> {
  const [favRes, followRes, appPrefsRes, rawFav, rawFollow, rawFocus] = await Promise.all([
    api.getRgFavorites().catch(() => null),
    api.getFollowedCreators().catch(() => null),
    api.getAppPrefs().catch(() => null),
    AsyncStorage.getItem(RG_FAVORITES_KEY).catch(() => null),
    AsyncStorage.getItem(RG_FOLLOWED_KEY).catch(() => null),
    AsyncStorage.getItem(RG_TRANS_FOCUS_KEY).catch(() => null),
  ]);
  if (!cb.isMounted()) return;

  let migratedFavs = false;
  if (favRes) {
    const serverFavs = Array.isArray(favRes.items) ? (favRes.items as RgGifItem[]) : [];
    if (serverFavs.length > 0) {
      cb.onFavorites(serverFavs);
      migratedFavs = true;
    } else if (rawFav) {
      try {
        const parsed = JSON.parse(rawFav) as RgGifItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          cb.onFavorites(parsed);
          await api.saveRgFavorites(parsed).catch(() => {});
        }
        migratedFavs = true;
      } catch {
        migratedFavs = true;
      }
    } else {
      migratedFavs = true;
    }
  } else if (rawFav) {
    try {
      const parsed = JSON.parse(rawFav) as RgGifItem[];
      if (Array.isArray(parsed)) cb.onFavorites(parsed);
    } catch {}
  }

  let migratedFollows = false;
  if (followRes) {
    const serverCreators = Array.isArray(followRes.creators) ? followRes.creators : [];
    if (serverCreators.length > 0) {
      cb.onFollowed(serverCreators);
      migratedFollows = true;
    } else if (rawFollow) {
      try {
        const parsed = JSON.parse(rawFollow) as Array<{ handle: string; source: string }>;
        if (Array.isArray(parsed) && parsed.length > 0) {
          cb.onFollowed(parsed);
          await api.saveFollowedCreators(parsed).catch(() => {});
        }
        migratedFollows = true;
      } catch {
        migratedFollows = true;
      }
    } else {
      migratedFollows = true;
    }
  } else if (rawFollow) {
    try {
      const parsed = JSON.parse(rawFollow) as Array<{ handle: string; source: string }>;
      if (Array.isArray(parsed)) cb.onFollowed(parsed);
    } catch {}
  }

  let migratedFocus = false;
  if (appPrefsRes) {
    if (!cb.hasUserInteracted()) {
      if (!appPrefsRes.has_saved && (rawFocus === '0' || rawFocus === 'false')) {
        cb.onDisableTransFocus();
        await api.saveAppPrefs({ rg_trans_focus: false }).catch(() => {});
      } else if (appPrefsRes.has_saved && appPrefsRes.rg_trans_focus === false) {
        cb.onDisableTransFocus();
      }
    }
    migratedFocus = true;
  } else if (!cb.hasUserInteracted() && (rawFocus === '0' || rawFocus === 'false')) {
    cb.onDisableTransFocus();
  }

  const toPurge: string[] = [];
  if (migratedFavs && rawFav !== null) toPurge.push(RG_FAVORITES_KEY);
  if (migratedFollows && rawFollow !== null) toPurge.push(RG_FOLLOWED_KEY);
  if (migratedFocus && rawFocus !== null) toPurge.push(RG_TRANS_FOCUS_KEY);
  if (toPurge.length > 0) {
    AsyncStorage.multiRemove(toPurge).catch(() => {});
  }
}
