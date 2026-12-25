import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Captions, CheckCircle2, Cpu, Download, Loader2, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { api } from '../api/client';

export interface GeneratedSubtitleTrack {
  track_id: string;
  language: string;
  task: string;
  label: string;
  gpu_tier: string;
  engine: string;
  cue_count: number;
  vtt_url: string;
  srt_url: string;
  json_url: string;
}

interface GenerateSubtitlesModalProps {
  isOpen: boolean;
  sourceType: 'drive' | 'vault' | 'local';
  sourceId: string;
  accountId?: string;
  title: string;
  onClose: () => void;
  onTrackReady?: (tracks: GeneratedSubtitleTrack[]) => void;
  onNotify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const LANGUAGES = [
  { code: 'en', label: 'English (Fast)' },
  { code: 'auto', label: 'Auto-Detect Language' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'ur', label: 'Urdu' },
  { code: 'hi', label: 'Hindi' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ru', label: 'Russian' },
  { code: 'it', label: 'Italian' },
];

export const GenerateSubtitlesModal: React.FC<GenerateSubtitlesModalProps> = ({
  isOpen,
  sourceType,
  sourceId,
  accountId = '',
  title,
  onClose,
  onTrackReady,
  onNotify,
}) => {
  const [language, setLanguage] = useState('en');
  const [task, setTask] = useState<'transcribe' | 'translate'>('transcribe');
  const [engine, setEngine] = useState<'auto' | 'whisperx'>('auto');
  const [submitting, setSubmitting] = useState(false);
  const [tracks, setTracks] = useState<GeneratedSubtitleTrack[]>([]);
  const [activeJob, setActiveJob] = useState<any | null>(null);

  const loadExisting = useCallback(async () => {
    if (!isOpen || !sourceId) return;
    try {
      const res = await api.listSubtitles(sourceType, sourceId);
      setTracks(res.tracks || []);
      setActiveJob(res.active_job || null);
      if (onTrackReady && (res.tracks || []).length > 0) {
        onTrackReady(res.tracks);
      }
    } catch {
      // ignore initial lookup error
    }
  }, [isOpen, sourceType, sourceId, onTrackReady]);

  useEffect(() => {
    if (isOpen) loadExisting();
  }, [isOpen, loadExisting]);

  // Poll gently while a job is active for this video so tracks auto-attach without reload
  useEffect(() => {
    if (!isOpen || !activeJob) return;
    const id = window.setInterval(loadExisting, 3000);
    return () => window.clearInterval(id);
  }, [isOpen, activeJob, loadExisting]);

  const matchingTrack = useMemo(
    () =>
      tracks.find(
        (t) =>
          (t.task || 'transcribe') === task &&
          (t.language === language || language === 'auto' || (task === 'translate' && t.language === 'en'))
      ) || null,
    [tracks, language, task]
  );

  if (!isOpen) return null;

  const handleGenerate = async (force = false) => {
    setSubmitting(true);
    try {
      const res = await api.generateSubtitles({
        source_type: sourceType,
        source_id: sourceId,
        account_id: accountId || undefined,
        title,
        language,
        task,
        engine,
        force,
      });
      if (res.already_exists) {
        onNotify?.('Subtitles are already generated for this video.', 'info');
        await loadExisting();
        return;
      }
      setActiveJob(res.job);
      onNotify?.('Subtitle generation queued on Colab GPU', 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to start subtitle generation', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTrack = async (trackId: string) => {
    try {
      await api.deleteSubtitleTrack(trackId);
      const next = tracks.filter((t) => t.track_id !== trackId);
      setTracks(next);
      onTrackReady?.(next);
      onNotify?.('Subtitle track deleted', 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Generate GPU Subtitles"
      className="fixed inset-0 z-[92] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-3xl bg-[#121416] border border-white/15 shadow-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-violet-300 flex items-center gap-1.5">
              <Sparkles className="w-3 h-3" />
              <span>Private Colab GPU Subtitles</span>
            </p>
            <h3 className="text-sm font-bold text-white truncate mt-0.5">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Job Progress */}
        {activeJob && (
          <div className="p-3.5 rounded-2xl bg-violet-300/[0.08] border border-violet-400/30 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-violet-200 flex items-center gap-1.5 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{activeJob.stage || 'Running on Colab GPU...'}</span>
              </span>
              <span className="font-mono font-bold text-white shrink-0">
                {Math.round(Number(activeJob.percentage || 0))}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-violet-300 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(4, Number(activeJob.percentage || 0)))}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
              <span>
                {activeJob.gpu_tier ? `GPU: ${activeJob.gpu_tier}` : 'Auto GPU ladder'}
                {activeJob.engine ? ` · ${activeJob.engine}` : ''}
              </span>
              <button
                type="button"
                onClick={() => api.cancelSubtitleJob(activeJob.job_id).then(loadExisting).catch(() => {})}
                className="text-rose-300 hover:underline"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="font-semibold text-zinc-300">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#090a0b] border border-white/15 text-white focus:outline-none focus:border-violet-400/45"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} className="bg-[#121416]">
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTask('transcribe')}
              className={`py-2 px-3 rounded-xl border font-semibold transition ${
                task === 'transcribe'
                  ? 'bg-violet-400/15 border-violet-400/45 text-violet-200'
                  : 'bg-[#090a0b] border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              Transcribe
            </button>
            <button
              type="button"
              onClick={() => setTask('translate')}
              className={`py-2 px-3 rounded-xl border font-semibold transition ${
                task === 'translate'
                  ? 'bg-violet-400/15 border-violet-400/45 text-violet-200'
                  : 'bg-[#090a0b] border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              Translate to English
            </button>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-zinc-300">Quality Mode</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEngine('auto')}
                className={`py-1.5 px-2.5 rounded-xl border text-[11px] font-semibold transition ${
                  engine === 'auto'
                    ? 'bg-white/10 border-violet-400/40 text-white'
                    : 'bg-[#090a0b] border-white/10 text-zinc-400'
                }`}
              >
                Auto (Fast &amp; Smart)
              </button>
              <button
                type="button"
                onClick={() => setEngine('whisperx')}
                className={`py-1.5 px-2.5 rounded-xl border text-[11px] font-semibold transition ${
                  engine === 'whisperx'
                    ? 'bg-white/10 border-violet-400/40 text-white'
                    : 'bg-[#090a0b] border-white/10 text-zinc-400'
                }`}
              >
                Multilingual High-Accuracy
              </button>
            </div>
          </div>

          {matchingTrack && !activeJob ? (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-400/30 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-emerald-200 truncate">
                    Subtitles Already Generated
                  </p>
                  <p className="text-[10.5px] text-zinc-400 truncate">
                    {matchingTrack.label} · {matchingTrack.cue_count} cues ready
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleGenerate(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-semibold text-zinc-200 shrink-0 transition disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Regenerate</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={submitting || Boolean(activeJob)}
              onClick={() => handleGenerate(false)}
              className="btn-cinema w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Captions className="w-4 h-4" />}
              <span>{submitting ? 'Queueing...' : 'Generate Subtitles on GPU'}</span>
            </button>
          )}
        </div>

        {/* Existing Saved Tracks */}
        {tracks.length > 0 && (
          <div className="pt-3 border-t border-white/10 space-y-2">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
              Saved Tracks ({tracks.length})
            </p>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {tracks.map((tr) => (
                <div
                  key={tr.track_id}
                  className="px-3 py-2 rounded-xl bg-[#090a0b] border border-white/10 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white truncate">{tr.label}</p>
                    <p className="text-[10px] font-mono text-violet-300/90 flex items-center gap-1 truncate">
                      <Cpu className="w-3 h-3 shrink-0" />
                      <span>
                        {tr.gpu_tier} · {tr.engine} · {tr.cue_count} cues
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <a
                      href={tr.vtt_url}
                      download={`${title}.${tr.language}.vtt`}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300"
                      title="Download VTT"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDeleteTrack(tr.track_id)}
                      className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300"
                      title="Delete track"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
