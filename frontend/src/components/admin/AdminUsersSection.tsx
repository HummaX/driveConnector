import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck, SlidersHorizontal, Unlock, Users } from 'lucide-react';
import { api } from '../../api/client';
import { AdminUserItem, AuthPolicy, UserPermissions } from '../../types';
import { FEATURE_LIST, resolveUserPermissions } from '../../utils/permissions';
import { formatShortTimestamp } from './adminFormat';
import { AdminAddUserForm } from './AdminAddUserForm';
import { UserPermissionsPicker } from './UserPermissionsPicker';

interface AdminUsersSectionProps {
  users: AdminUserItem[];
  authPolicy: AuthPolicy;
  onUpdateAuthPolicy: (policy: AuthPolicy) => void;
  onRefreshUsers: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

export const AdminUsersSection: React.FC<AdminUsersSectionProps> = ({
  users,
  authPolicy,
  onUpdateAuthPolicy,
  onRefreshUsers,
  onNotify,
  onRequestConfirm,
}) => {
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [permsTarget, setPermsTarget] = useState<string | null>(null);
  const [permsDraft, setPermsDraft] = useState<UserPermissions | null>(null);
  const [savingPerms, setSavingPerms] = useState(false);

  return (
    <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-accent" />
          <h2 className="text-sm font-bold text-white">Users &amp; Roles</h2>
          <span className="font-mono text-[11px] text-neutral-400">({users.length})</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              const next = !authPolicy.web_code_required;
              try {
                const saved = await api.adminUpdateAuthPolicy({ web_code_required: next });
                onUpdateAuthPolicy(saved);
                onNotify(
                  saved.web_code_required
                    ? 'Website App-Code Gate enabled (code required on open)'
                    : 'Website App-Code Gate disabled',
                  'success'
                );
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Failed to update policy', 'error');
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-mono border flex items-center gap-1.5 transition ${
              authPolicy.web_code_required
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-white/5 border-white/15 text-neutral-300 hover:bg-white/10'
            }`}
          >
            {authPolicy.web_code_required ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
            Website Code Gate: {authPolicy.web_code_required ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={onRefreshUsers}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
          >
            Refresh
          </button>
        </div>
      </div>

      <AdminAddUserForm onCreated={onRefreshUsers} onNotify={onNotify} />

      {users.length === 0 ? (
        <p className="text-xs text-neutral-400 font-mono">No user accounts found.</p>
      ) : (
        <div className="space-y-2">
          {users.map((u) => (
            <div key={u.username} className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-white">{u.display_name || u.username}</span>
                    <span className="font-mono text-[11px] text-neutral-400">@{u.username}</span>
                    <span
                      className={`px-2 py-0.5 rounded-md font-mono text-[10px] border ${
                        u.role === 'admin'
                          ? 'bg-white/15 border-white/30 text-white'
                          : u.role === 'viewer'
                          ? 'bg-white/5 border-white/10 text-neutral-400'
                          : 'bg-white/10 border-white/20 text-neutral-200'
                      }`}
                    >
                      {u.role}
                    </span>
                    {u.disabled && (
                      <span className="px-2 py-0.5 rounded-md font-mono text-[10px] bg-red-500/15 border border-red-500/40 text-red-300">
                        disabled
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[10px] text-neutral-400 mt-0.5">
                    Videos: {Number(u.video_count || 0)} · Created: {formatShortTimestamp(u.created_at)}
                  </p>
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {FEATURE_LIST.filter((f) => resolveUserPermissions(u)[f.key]).map((f) => (
                      <span
                        key={f.key}
                        className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/25 font-mono text-[9px] text-violet-200"
                      >
                        {f.label}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={u.role === 'user' ? 'member' : u.role}
                    aria-label={`Role for ${u.username}`}
                    onChange={async (e) => {
                      const nextRole = e.target.value;
                      try {
                        await api.adminUpdateUser(u.username, { role: nextRole });
                        onNotify(`Updated ${u.username} role to ${nextRole}`, 'success');
                        onRefreshUsers();
                      } catch (err: unknown) {
                        onNotify(err instanceof Error ? err.message : 'Role update failed', 'error');
                      }
                    }}
                    className="px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[11px] font-mono text-white"
                  >
                    <option value="admin" className="bg-zinc-900">admin</option>
                    <option value="member" className="bg-zinc-900">member</option>
                    <option value="viewer" className="bg-zinc-900">viewer</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      if (permsTarget === u.username) {
                        setPermsTarget(null);
                        setPermsDraft(null);
                      } else {
                        setPermsTarget(u.username);
                        setPermsDraft(resolveUserPermissions(u));
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/30 flex items-center gap-1 transition"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    Access
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setResetTarget(resetTarget === u.username ? null : u.username);
                      setResetPasswordVal('');
                    }}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-200 border border-white/15 flex items-center gap-1 transition"
                  >
                    <KeyRound className="w-3 h-3" />
                    Password
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.adminUpdateUser(u.username, { disabled: !u.disabled });
                        onNotify(u.disabled ? `Re-enabled ${u.username}` : `Disabled ${u.username}`, 'success');
                        onRefreshUsers();
                      } catch (err: unknown) {
                        onNotify(err instanceof Error ? err.message : 'Status update failed', 'error');
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-200 border border-white/15 flex items-center gap-1 transition"
                  >
                    <ShieldCheck className="w-3 h-3" />
                    {u.disabled ? 'Enable' : 'Disable'}
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await onRequestConfirm({
                        title: 'Remove User',
                        message: `Permanently delete user "@${u.username}"? They will no longer be able to log into the app or website.`,
                        confirmLabel: 'Remove User',
                      });
                      if (!ok) return;
                      try {
                        await api.adminDeleteUser(u.username);
                        onNotify(`Removed user @${u.username}`, 'success');
                        onRefreshUsers();
                      } catch (err: unknown) {
                        onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-red-500/20 text-neutral-300 hover:text-red-200 border border-white/15 transition"
                  >
                    Remove
                  </button>
                </div>
              </div>

              {permsTarget === u.username && permsDraft && (
                <div className="pt-2.5 border-t border-white/10 space-y-2.5">
                  <UserPermissionsPicker
                    role={u.role}
                    permissions={permsDraft}
                    onChange={setPermsDraft}
                    compact
                  />
                  {u.role !== 'admin' && (
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPermsTarget(null);
                          setPermsDraft(null);
                        }}
                        className="px-3 py-1 rounded-lg text-[11px] font-mono bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingPerms}
                        onClick={async () => {
                          setSavingPerms(true);
                          try {
                            await api.adminUpdateUser(u.username, { permissions: permsDraft });
                            onNotify(`Updated feature access for @${u.username}`, 'success');
                            setPermsTarget(null);
                            setPermsDraft(null);
                            onRefreshUsers();
                          } catch (err: unknown) {
                            onNotify(err instanceof Error ? err.message : 'Access update failed', 'error');
                          } finally {
                            setSavingPerms(false);
                          }
                        }}
                        className="btn-accent px-3 py-1 rounded-lg text-[11px] font-semibold disabled:opacity-50"
                      >
                        {savingPerms ? 'Saving...' : 'Save Access'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {resetTarget === u.username && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (resetPasswordVal.length < 6) return;
                    try {
                      await api.adminUpdateUser(u.username, { password: resetPasswordVal });
                      onNotify(`Password updated for @${u.username}`, 'success');
                      setResetTarget(null);
                      setResetPasswordVal('');
                    } catch (err: unknown) {
                      onNotify(err instanceof Error ? err.message : 'Password update failed', 'error');
                    }
                  }}
                  className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10"
                >
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={resetPasswordVal}
                    onChange={(e) => setResetPasswordVal(e.target.value)}
                    placeholder={`New password for @${u.username} (min 6 chars)`}
                    className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none"
                  />
                  <button type="submit" className="btn-accent px-3 py-1.5 rounded-lg text-xs font-semibold">
                    Save Password
                  </button>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
