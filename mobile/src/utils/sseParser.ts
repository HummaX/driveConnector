import type { TransferItem } from '../types';

export interface SseFrame {
  event: string;
  data: string;
}

export function parseSseChunks(buffer: string): { events: SseFrame[]; remainder: string } {
  const normalized = (buffer || '').replace(/\r\n/g, '\n');
  const parts = normalized.split('\n\n');
  const remainder = parts.pop() ?? '';
  const events: SseFrame[] = [];

  for (const block of parts) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of block.split('\n')) {
      if (!rawLine || rawLine.startsWith(':')) continue;
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim() || 'message';
      } else if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).replace(/^ /, ''));
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join('\n') });
    }
  }

  return { events, remainder };
}

export function parseTransferEventPayload(data: string): TransferItem[] | null {
  if (!data || !data.trim()) return null;
  try {
    const parsed = JSON.parse(data) as { transfers?: unknown };
    if (parsed && Array.isArray(parsed.transfers)) {
      return parsed.transfers as TransferItem[];
    }
  } catch {
    // ignore malformed SSE chunk
  }
  return null;
}
