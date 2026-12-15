import { useState, useEffect, useCallback, useRef } from 'react';
import { TransferItem } from '../types';
import { api, getAuthToken } from '../api/client';
import { getTransferPackKey } from '../utils/transferGrouping';

const ACTIVE_STATUSES = new Set(['DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED']);

interface UseTransfersSSEOptions {
  enabled: boolean;
  includeHidden?: boolean;
  onTransferReady?: (title: string) => void;
}

export function useTransfersSSE({ enabled, includeHidden = false, onTransferReady }: UseTransfersSSEOptions) {
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [isLive, setIsLive] = useState<boolean>(false);

  const esRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const activeIdsRef = useRef<Set<string>>(new Set());
  const connGenRef = useRef(0);
  const backoffMsRef = useRef(5000);
  const isLiveRef = useRef(false);
  const onReadyRef = useRef(onTransferReady);
  onReadyRef.current = onTransferReady;

  const applyServerList = useCallback((list: TransferItem[]) => {
    const items = Array.isArray(list) ? list : [];
    const seenIds = new Set<string>();
    const readyLabels: string[] = [];
    const notifiedPacks = new Set<string>();

    items.forEach((t) => {
      const tid = t.video_id || t.id || '';
      if (!tid) return;
      seenIds.add(tid);

      if (ACTIVE_STATUSES.has(t.status)) {
        activeIdsRef.current.add(tid);
      } else if (t.status === 'LOCAL_READY' && activeIdsRef.current.has(tid)) {
        activeIdsRef.current.delete(tid);
        const { key: packKey, title: packTitle } = getTransferPackKey(t);
        const label = packTitle || t.title || 'Media';
        const dedupeKey = packKey || tid;
        if (!notifiedPacks.has(dedupeKey)) {
          notifiedPacks.add(dedupeKey);
          readyLabels.push(label);
        }
      } else {
        activeIdsRef.current.delete(tid);
      }
    });

    activeIdsRef.current.forEach((tid) => {
      if (!seenIds.has(tid)) {
        activeIdsRef.current.delete(tid);
      }
    });

    items.sort((a, b) => {
      const aActive = ACTIVE_STATUSES.has(a.status);
      const bActive = ACTIVE_STATUSES.has(b.status);
      if (aActive && !bActive) return -1;
      if (!aActive && bActive) return 1;
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });

    setTransfers(items);

    if (readyLabels.length > 0 && onReadyRef.current) {
      readyLabels.forEach((lbl) => onReadyRef.current?.(lbl));
    }
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startPollingFallback = useCallback(
    (gen: number) => {
      if (pollTimerRef.current !== null) return;
      const fetchOnce = async () => {
        if (connGenRef.current !== gen) return;
        try {
          const list = await api.getActiveTransfers(includeHidden);
          if (connGenRef.current !== gen) return;
          applyServerList(list);
        } catch {
          // ignore transient poll failures
        }
      };
      fetchOnce();
      pollTimerRef.current = window.setInterval(fetchOnce, 2500);
    },
    [applyServerList, includeHidden]
  );

  const disconnect = useCallback(() => {
    connGenRef.current += 1;
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    stopPolling();
    isLiveRef.current = false;
    setIsLive(false);
  }, [stopPolling]);

  const connectSSE = useCallback(() => {
    if (!enabled) return;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    stopPolling();
    const gen = ++connGenRef.current;

    // Immediate REST snapshot so initial drawer open isn't blank
    api
      .getActiveTransfers(includeHidden)
      .then((list) => {
        if (connGenRef.current === gen) applyServerList(list);
      })
      .catch(() => {});

    if (typeof EventSource !== 'function') {
      startPollingFallback(gen);
      return;
    }

    const token = getAuthToken();
    const qs = new URLSearchParams();
    if (token) qs.set('token', token);
    if (includeHidden) qs.set('include_hidden', '1');
    const q = qs.toString();
    const sseUrl = `/api/media/transfers/stream${q ? `?${q}` : ''}`;

    try {
      const es = new EventSource(sseUrl);
      esRef.current = es;

      const handleEvent = (ev: MessageEvent) => {
        if (connGenRef.current !== gen) return;
        try {
          const payload = JSON.parse(ev.data || '{}');
          if (Array.isArray(payload)) {
            applyServerList(payload);
          } else {
            applyServerList(payload.transfers || []);
          }
          backoffMsRef.current = 5000;
          isLiveRef.current = true;
          setIsLive(true);
          stopPolling();
        } catch {
          // ignore malformed JSON
        }
      };

      es.onopen = () => {
        if (connGenRef.current !== gen) return;
        backoffMsRef.current = 5000;
        isLiveRef.current = true;
        setIsLive(true);
        stopPolling();
      };

      es.addEventListener('snapshot', handleEvent);
      es.addEventListener('transfers', handleEvent);

      es.onerror = () => {
        if (connGenRef.current !== gen) return;
        isLiveRef.current = false;
        setIsLive(false);
        if (esRef.current) {
          esRef.current.close();
          esRef.current = null;
        }
        startPollingFallback(gen);
        if (reconnectTimerRef.current === null && enabled) {
          const delay = backoffMsRef.current;
          backoffMsRef.current = Math.min(30_000, delay * 2);
          reconnectTimerRef.current = window.setTimeout(() => {
            reconnectTimerRef.current = null;
            connectSSE();
          }, delay);
        }
      };
    } catch {
      isLiveRef.current = false;
      setIsLive(false);
      startPollingFallback(gen);
    }
  }, [enabled, includeHidden, applyServerList, startPollingFallback, stopPolling]);

  useEffect(() => {
    if (!enabled) {
      disconnect();
      setTransfers([]);
      activeIdsRef.current.clear();
      return;
    }
    activeIdsRef.current.clear();
    backoffMsRef.current = 5000;
    connectSSE();
    return () => disconnect();
  }, [enabled, connectSSE, disconnect]);

  const clearFinished = useCallback(async () => {
    const gen = connGenRef.current;
    try {
      const remaining = await api.clearFinishedTransfers(includeHidden);
      if (connGenRef.current === gen) applyServerList(remaining);
    } catch {
      // ignore
    }
  }, [applyServerList, includeHidden]);

  const refresh = useCallback(() => {
    if (!enabled) return;
    if (esRef.current && isLiveRef.current) {
      const gen = connGenRef.current;
      api
        .getActiveTransfers(includeHidden)
        .then((list) => {
          if (connGenRef.current === gen) applyServerList(list);
        })
        .catch(() => {});
      return;
    }
    connectSSE();
  }, [enabled, includeHidden, applyServerList, connectSSE]);

  const activeCount = transfers.filter((t) => ACTIVE_STATUSES.has(t.status)).length;

  return {
    transfers,
    activeCount,
    isLive,
    clearFinished,
    refresh,
  };
}
