import { useState, useEffect, useCallback, useRef } from 'react';
import { TransferItem } from '../types';
import { api, getAuthToken } from '../api/client';

export function useTransfersSSE() {
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [isLive, setIsLive] = useState<boolean>(false);
  const esRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const pollIntervalRef = useRef<number | null>(null);

  // Normalize map or array from SSE snapshot into TransferItem[]
  const handleSnapshot = useCallback((data: unknown) => {
    if (!data) return;
    let list: TransferItem[] = [];
    if (Array.isArray(data)) {
      list = data as TransferItem[];
    } else if (typeof data === 'object') {
      list = Object.values(data as Record<string, TransferItem>);
    }
    // Sort active first, then recent
    list.sort((a, b) => {
      const aActive = a.status === 'processing' || a.status === 'pending';
      const bActive = b.status === 'processing' || b.status === 'pending';
      if (aActive && !bActive) return -1;
      if (!aActive && bActive) return 1;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
    setTransfers(list);
  }, []);

  const handleUpdate = useCallback((item: TransferItem) => {
    if (!item || !item.id) return;
    setTransfers((prev) => {
      const idx = prev.findIndex((t) => t.id === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...item };
        return next;
      }
      return [item, ...prev];
    });
  }, []);

  const startPollingFallback = useCallback(() => {
    if (pollIntervalRef.current) return;
    const fetchActive = async () => {
      try {
        const list = await api.getActiveTransfers();
        handleSnapshot(list);
      } catch {
        // ignore
      }
    };
    fetchActive();
    pollIntervalRef.current = window.setInterval(fetchActive, 2500);
  }, [handleSnapshot]);

  const stopPollingFallback = useCallback(() => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, []);

  const connectSSE = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }

    const token = getAuthToken();
    const sseUrl = token
      ? `/api/media/transfers/stream?token=${encodeURIComponent(token)}`
      : '/api/media/transfers/stream';

    try {
      const es = new EventSource(sseUrl);
      esRef.current = es;

      es.onopen = () => {
        setIsLive(true);
        stopPollingFallback();
      };

      es.addEventListener('snapshot', (e: MessageEvent) => {
        try {
          const parsed = JSON.parse(e.data);
          handleSnapshot(parsed);
        } catch {
          // ignore
        }
      });

      es.addEventListener('progress', (e: MessageEvent) => {
        try {
          const item = JSON.parse(e.data) as TransferItem;
          handleUpdate(item);
        } catch {
          // ignore
        }
      });

      es.addEventListener('complete', (e: MessageEvent) => {
        try {
          const item = JSON.parse(e.data) as TransferItem;
          handleUpdate({ ...item, status: 'completed', progress: 100 });
        } catch {
          // ignore
        }
      });

      es.addEventListener('error', () => {
        setIsLive(false);
        if (esRef.current) {
          esRef.current.close();
          esRef.current = null;
        }
        // Start fallback polling while attempting reconnect
        startPollingFallback();
        if (!reconnectTimeoutRef.current) {
          reconnectTimeoutRef.current = window.setTimeout(() => {
            reconnectTimeoutRef.current = null;
            connectSSE();
          }, 5000);
        }
      });
    } catch {
      setIsLive(false);
      startPollingFallback();
    }
  }, [handleSnapshot, handleUpdate, startPollingFallback, stopPollingFallback]);

  useEffect(() => {
    connectSSE();
    return () => {
      if (esRef.current) {
        esRef.current.close();
        esRef.current = null;
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      stopPollingFallback();
    };
  }, [connectSSE, stopPollingFallback]);

  const clearCompleted = useCallback(async () => {
    try {
      await api.clearFinishedTransfers();
      setTransfers((prev) => prev.filter((t) => t.status === 'processing' || t.status === 'pending'));
    } catch {
      // ignore
    }
  }, []);

  const activeCount = transfers.filter(
    (t) => t.status === 'processing' || t.status === 'pending'
  ).length;

  return {
    transfers,
    activeCount,
    isLive,
    clearCompleted,
    refresh: connectSSE,
  };
}
