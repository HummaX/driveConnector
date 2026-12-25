/** Offline transcript cache stored in app-private storage (strictly skips Private Vault items). */

import * as FileSystem from 'expo-file-system';
import { SubtitleTrackInfo, TranscriptCue } from '../types';

const CACHE_DIR = `${FileSystem.documentDirectory || ''}transcripts/`;

function safeKey(sourceType: string, sourceId: string): string {
  return `${sourceType}_${sourceId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export async function loadCachedTranscript(
  sourceType: 'drive' | 'vault' | 'local',
  sourceId: string
): Promise<{ tracks: SubtitleTrackInfo[]; cuesByTrack: Record<string, TranscriptCue[]> } | null> {
  // Never persist Private Vault transcripts to disk cache
  if (sourceType === 'vault' || !FileSystem.documentDirectory) return null;
  try {
    const path = `${CACHE_DIR}${safeKey(sourceType, sourceId)}.json`;
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return null;
    const raw = await FileSystem.readAsStringAsync(path);
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.tracks)) return null;
    return {
      tracks: parsed.tracks,
      cuesByTrack: parsed.cuesByTrack || {},
    };
  } catch {
    return null;
  }
}

export async function saveCachedTranscript(
  sourceType: 'drive' | 'vault' | 'local',
  sourceId: string,
  tracks: SubtitleTrackInfo[],
  cuesByTrack: Record<string, TranscriptCue[]>
): Promise<void> {
  if (sourceType === 'vault' || !FileSystem.documentDirectory) return;
  try {
    await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true });
    const path = `${CACHE_DIR}${safeKey(sourceType, sourceId)}.json`;
    await FileSystem.writeAsStringAsync(
      path,
      JSON.stringify({ tracks, cuesByTrack, savedAt: Date.now() })
    );
  } catch {
    // Non-fatal offline cache failure
  }
}
