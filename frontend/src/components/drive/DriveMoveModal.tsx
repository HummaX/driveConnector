import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Folder, FolderInput, FolderPlus, Loader2, X } from 'lucide-react';
import { api } from '../../api/client';
import { DriveBreadcrumb, DriveBrowserItem } from './driveTypes';

interface DriveMoveModalProps {
  isOpen: boolean;
  accountId: string;
  item: DriveBrowserItem | null;
  items?: DriveBrowserItem[];
  currentFolderId: string;
  onClose: () => void;
  onMoved: (targetName: string) => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const DriveMoveModal: React.FC<DriveMoveModalProps> = ({
  isOpen,
  accountId,
  item,
  items,
  currentFolderId,
  onClose,
  onMoved,
  onNotify,
}) => {
  const targets = useMemo(() => (items && items.length > 0 ? items : item ? [item] : []), [items, item]);
  const targetKey = useMemo(() => targets.map((t) => t.id).sort().join(','), [targets]);
  const targetIds = useMemo(() => new Set(targets.map((t) => t.id)), [targets]);
  const seqRef = useRef(0);
  const [crumbs, setCrumbs] = useState<DriveBreadcrumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [folders, setFolders] = useState<DriveBrowserItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [moving, setMoving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const activeFolder = crumbs[crumbs.length - 1] || { id: 'root', name: 'My Drive' };

  const loadFolders = useCallback(
    async (folderId: string) => {
      if (!accountId) return;
      const seq = ++seqRef.current;
      setLoading(true);
      try {
        const res = await api.browseDriveAccount(accountId, folderId, '', '', true, { view: 'my_drive', fileType: 'folders' });
        if (seq !== seqRef.current) return;
        const onlyFolders = (res.items || []).filter(
          (f) => f.is_folder && !targetIds.has(f.id)
        );
        setFolders(onlyFolders);
      } catch (err) {
        if (seq !== seqRef.current) return;
        onNotify(err instanceof Error ? err.message : 'Failed to load Drive folders', 'error');
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [accountId, targetIds, onNotify]
  );

  useEffect(() => {
    if (!isOpen || !targetKey) return;
    setCrumbs([{ id: 'root', name: 'My Drive' }]);
    setCreating(false);
    setNewFolderName('');
    loadFolders('root');
  }, [isOpen, targetKey, loadFolders]);

  if (!isOpen || targets.length === 0) return null;

  const enterFolder = (folder: DriveBrowserItem) => {
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
    loadFolders(folder.id);
  };

  const jumpToCrumb = (idx: number) => {
    const next = crumbs.slice(0, idx + 1);
    setCrumbs(next);
    loadFolders(next[next.length - 1].id);
  };

  const handleCreateSubfolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    try {
      const created = await api.createDriveAccountFolder(accountId, clean, activeFolder.id);
      setNewFolderName('');
      setCreating(false);
      setCrumbs((prev) => [...prev, { id: created.id, name: created.name }]);
      loadFolders(created.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create folder', 'error');
    }
  };

  const handleConfirmMove = async () => {
    setMoving(true);
    try {
      if (targets.length === 1) {
        await api.moveDriveFile(accountId, targets[0].id, activeFolder.id, currentFolderId);
      } else {
        await api.batchDriveAction(accountId, {
          action: 'move',
          fileIds: targets.map((t) => t.id),
          targetFolderId: activeFolder.id,
          sourceFolderId: currentFolderId,
        });
      }
      onMoved(activeFolder.name);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Move failed', 'error');
    } finally {
      setMoving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Move item in Google Drive"
      className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !moving) onClose();
      }}
    >
      <div className="dc-surface w-full max-w-md rounded-2xl bg-[#121416] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-400/15 border border-white/18 flex items-center justify-center shrink-0">
              <FolderInput className="w-4 h-4 text-sky-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                {targets.length === 1 ? `Move “${targets[0].name}”` : `Move ${targets.length} Items`}
              </h3>
              <p className="text-[11px] text-slate-400">Pick destination folder</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Breadcrumbs */}
        <div className="px-5 py-2.5 bg-white/[0.02] border-b border-white/10 flex items-center gap-1 overflow-x-auto no-scrollbar text-xs">
          {crumbs.map((c, idx) => (
            <React.Fragment key={c.id}>
              {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
              <button
                type="button"
                onClick={() => jumpToCrumb(idx)}
                className={`px-2 py-1 rounded-lg whitespace-nowrap transition ${
                  idx === crumbs.length - 1
                    ? 'bg-sky-400/15 text-sky-200 font-semibold'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {c.name}
              </button>
            </React.Fragment>
          ))}
        </div>

        {/* Folder list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1 min-h-[220px]">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-sky-300" />
              <span>Loading folders...</span>
            </div>
          ) : folders.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No subfolders inside <span className="text-white font-medium">{activeFolder.name}</span>
            </div>
          ) : (
            folders.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => enterFolder(f)}
                className="w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-transparent hover:border-white/18 text-left transition"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Folder className="w-4 h-4 text-sky-300 shrink-0" />
                  <span className="text-xs font-medium text-white truncate">{f.name}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            ))
          )}
        </div>

        {/* Inline new folder creator */}
        {creating && (
          <div className="px-4 py-2.5 border-t border-white/10 bg-white/[0.02] flex items-center gap-2">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateSubfolder();
              }}
              placeholder="New folder name..."
              autoFocus
              className="flex-1 px-3 py-1.5 rounded-lg bg-[#121416]/90 border border-white/15 text-xs text-white focus:outline-none focus:border-sky-400/55"
            />
            <button
              type="button"
              onClick={handleCreateSubfolder}
              className="btn-accent px-3 py-1.5 rounded-lg text-xs font-semibold"
            >
              Create
            </button>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/10 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition"
          >
            <FolderPlus className="w-3.5 h-3.5 text-sky-300" />
            <span>New Folder</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={moving}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmMove}
              disabled={moving || activeFolder.id === currentFolderId}
              className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-45"
            >
              {moving ? 'Moving...' : `Move to ${activeFolder.name}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
