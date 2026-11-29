import { useState, useEffect, useCallback, useRef } from 'react';
import { TransferItem } from '../types';
import { api, getAuthToken } from '../api/client';

const ACTIVE_STATUSES = new Set(['DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED']);

interface UseTransfersSSEOptions {
  enabled: boolean;
  onTransferReady?: (title: string) => void;
}

export function useTransfersSSE({ enabled, onTransferReady }: UseTransfersSSEOptions) {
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
    let readyTitle: string | null = null;

    items.forEach((t) => {
      const tid = t.video_id || t.id || '';
      if (!tid) return;
      if (ACTIVE_STATUSES.has(t.status)) {
        activeIdsRef.current.add(tid);
      } else if (t.status === 'LOCAL_READY' && activeIdsRef.current.has(tid)) {
        activeIdsRef.current.delete(tid);
        readyTitle = t.title || 'Media';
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

    if (readyTitle && onReadyRef.current) {
      onReadyRef.current(readyTitle);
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
        const list = await api.getActiveTransfers();
        applyServerList(list);
      } catch {
        // ignore transient poll failures
      }
    };
    fetchOnce();
    pollTimerRef.current = window.setInterval(fetchOnce, 2500);
  }, [applyServerList]);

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
    api.getActiveTransfers().then(applyServerList).catch(() => {});

    if (typeof EventSource !== 'function') {
      startPollingFallback();
      return;
    }

    const token = getAuthToken();
    const sseUrl = token
      ? `/api/media/transfers/stream?token=${encodeURIComponent(token)}`
      : '/api/media/transfers/stream';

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
  }, [enabled, applyServerList, startPollingFallback, stopPolling]);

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
