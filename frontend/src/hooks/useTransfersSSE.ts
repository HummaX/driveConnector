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
  const onReadyRef = useRef(onTransferReady);
  onReadyRef.current = onTransferReady;

  const applyServerList = useCallback((list: TransferItem[]) => {
    const items = Array.isArray(list) ? list : [];
    const packStates = new Map<
      string,
      { label: string; active: number; ready: number; total: number }
    >();

    items.forEach((t) => {
      const tid = t.video_id || t.id || '';
      if (!tid) return;
      const { key: packKey, title: packTitle } = getTransferPackKey(t);
      const trackKey = packKey || tid;
      const existing = packStates.get(trackKey) || {
        label: packTitle || t.title || 'Media',
        active: 0,
        ready: 0,
        total: 0,
      };
      existing.total += 1;
      if (ACTIVE_STATUSES.has(t.status)) existing.active += 1;
      if (t.status === 'LOCAL_READY') existing.ready += 1;
      packStates.set(trackKey, existing);
    });

    const readyLabels: string[] = [];
    packStates.forEach((state, trackKey) => {
      if (state.active > 0) {
        activeIdsRef.current.add(trackKey);
      } else if (state.ready > 0 && activeIdsRef.current.has(trackKey)) {
        activeIdsRef.current.delete(trackKey);
        const label =
          state.total > 1 ? `${state.label} (${state.ready} episodes)` : state.label;
        readyLabels.push(label);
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

  const startPollingFallback = useCallback(() => {
    if (pollTimerRef.current !== null) return;
    const fetchOnce = async () => {
      try {
        const list = await api.getActiveTransfers(includeHidden);
        applyServerList(list);
      } catch {
        // ignore transient poll failures
      }
    };
    fetchOnce();
    pollTimerRef.current = window.setInterval(fetchOnce, 2500);
  }, [applyServerList, includeHidden]);

  const disconnect = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    stopPolling();
    setIsLive(false);
  }, [stopPolling]);

  const connectSSE = useCallback(() => {
    if (!enabled) return;
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }

    // Also do an immediate REST fetch so initial drawer open isn't blank
    api.getActiveTransfers(includeHidden).then(applyServerList).catch(() => {});

    if (typeof EventSource !== 'function') {
      startPollingFallback();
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
        try {
          const payload = JSON.parse(ev.data || '{}');
          if (Array.isArray(payload)) {
            applyServerList(payload);
          } else {
            applyServerList(payload.transfers || []);
          }
          setIsLive(true);
          stopPolling();
        } catch {
          // ignore malformed JSON
        }
      };

      es.onopen = () => {
        setIsLive(true);
        stopPolling();
      };

      es.addEventListener('snapshot', handleEvent);
      es.addEventListener('transfers', handleEvent);

      es.onerror = () => {
        setIsLive(false);
        if (esRef.current) {
          esRef.current.close();
          esRef.current = null;
        }
        startPollingFallback();
        if (reconnectTimerRef.current === null && enabled) {
          reconnectTimerRef.current = window.setTimeout(() => {
            reconnectTimerRef.current = null;
            connectSSE();
          }, 5000);
        }
      };
    } catch {
      setIsLive(false);
      startPollingFallback();
    }
  }, [enabled, includeHidden, applyServerList, startPollingFallback, stopPolling]);

  useEffect(() => {
    if (!enabled) {
      disconnect();
      setTransfers([]);
      activeIdsRef.current.clear();
      return;
    }
    connectSSE();
    return () => disconnect();
  }, [enabled, connectSSE, disconnect]);

  const clearFinished = useCallback(async () => {
    try {
      const remaining = await api.clearFinishedTransfers();
      applyServerList(remaining);
    } catch {
      // ignore
    }
  }, [applyServerList]);

  const activeCount = transfers.filter((t) => ACTIVE_STATUSES.has(t.status)).length;

  return {
    transfers,
    activeCount,
    isLive,
    clearFinished,
    refresh: connectSSE,
  };
}
