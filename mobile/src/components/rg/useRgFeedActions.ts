import { useCallback, useState } from 'react';
import { RgGifItem } from '../../utils/redgifsParser';
import { headersForRgMediaUrl } from './useRgActivePlayer';

interface UseRgFeedActionsArgs {
  favoriteIds: Record<string, boolean>;
  followedCreators: Record<string, boolean>;
  flashNotice: (msg: string) => void;
  onClose: () => void;
  onToggleFavorite: (item: RgGifItem) => void;
  onSaveLinkToDb?: (item: RgGifItem) => void;
  onToggleFollowCreator?: (username: string) => void;
  onSelectCreator: (username: string) => void;
  onSelectTag: (tag: string) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onSaveToCloud: (item: RgGifItem) => Promise<void>;
  onOpenFullPlayer: (item: RgGifItem, quality: 'hd' | 'sd') => void;
}

export function useRgFeedActions({
  favoriteIds,
  followedCreators,
  flashNotice,
  onClose,
  onToggleFavorite,
  onSaveLinkToDb,
  onToggleFollowCreator,
  onSelectCreator,
  onSelectTag,
  onStartDownload,
  onSaveToCloud,
  onOpenFullPlayer,
}: UseRgFeedActionsArgs) {
  const [muted, setMuted] = useState(false);
  const [quality, setQuality] = useState<'hd' | 'sd'>('sd');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});

  const handleToggleMute = useCallback(() => setMuted((m) => !m), []);
  const handleToggleQuality = useCallback(() => {
    setQuality((q) => {
      const next = q === 'hd' ? 'sd' : 'hd';
      flashNotice(`Quality: ${next.toUpperCase()}`);
      return next;
    });
  }, [flashNotice]);

  const handleDoubleTapLikeItem = useCallback((item: RgGifItem) => {
    if (!favoriteIds[item.id]) onToggleFavorite(item);
  }, [favoriteIds, onToggleFavorite]);

  const handleToggleFollowName = useCallback((userName: string) => {
    onToggleFollowCreator?.(userName);
    const nowFollowed = !followedCreators[(userName || '').toLowerCase()];
    flashNotice(nowFollowed ? `Following @${userName}` : `Unfollowed @${userName}`);
  }, [onToggleFollowCreator, followedCreators, flashNotice]);

  const handleSelectCreatorName = useCallback((userName: string) => {
    onClose();
    onSelectCreator(userName);
  }, [onClose, onSelectCreator]);

  const handleSelectTagAndClose = useCallback((tag: string) => {
    onClose();
    onSelectTag(tag);
  }, [onClose, onSelectTag]);

  const handleDownloadItem = useCallback((item: RgGifItem) => {
    const dlUrl = quality === 'hd' ? item.hdUrl || item.sdUrl : item.sdUrl || item.hdUrl;
    onSaveLinkToDb?.(item);
    onStartDownload(dlUrl, `${item.userName}_${item.id}.mp4`, headersForRgMediaUrl(dlUrl));
    flashNotice('Saved link & added to Downloads');
  }, [quality, onSaveLinkToDb, onStartDownload, flashNotice]);

  const handleSaveCloudItem = useCallback(async (item: RgGifItem) => {
    setSavingId(item.id);
    try {
      onSaveLinkToDb?.(item);
      await onSaveToCloud(item);
      setSavedIds((prev) => ({ ...prev, [item.id]: true }));
      flashNotice('Saved to Cloud Library');
    } catch {
      flashNotice('Cloud save failed');
    } finally {
      setSavingId(null);
    }
  }, [onSaveLinkToDb, onSaveToCloud, flashNotice]);

  const handleOpenFullItem = useCallback((item: RgGifItem) => {
    onOpenFullPlayer(item, quality);
  }, [onOpenFullPlayer, quality]);

  return {
    muted,
    setMuted,
    quality,
    savingId,
    savedIds,
    handleToggleMute,
    handleToggleQuality,
    handleDoubleTapLikeItem,
    handleToggleFollowName,
    handleSelectCreatorName,
    handleSelectTagAndClose,
    handleDownloadItem,
    handleSaveCloudItem,
    handleOpenFullItem,
  };
}
