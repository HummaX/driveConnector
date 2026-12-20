import React, { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { api } from '../../api/client';
import { UserPermissions, UserRole } from '../../types';
import { defaultPermissionsForRole } from '../../utils/permissions';
import { UserPermissionsPicker } from './UserPermissionsPicker';

interface AdminAddUserFormProps {
  onCreated: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AdminAddUserForm: React.FC<AdminAddUserFormProps> = ({ onCreated, onNotify }) => {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [permissions, setPermissions] = useState<UserPermissions>(() =>
    defaultPermissionsForRole('member')
  );
  const [creating, setCreating] = useState(false);

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    setPermissions(defaultPermissionsForRole(nextRole));
  };

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!username.trim() || !password) return;
        setCreating(true);
        try {
          await api.adminCreateUser({
            username: username.trim().toLowerCase(),
            display_name: displayName.trim() || undefined,
            password,
            role,
            permissions,
          });
          setUsername('');
          setDisplayName('');
          setPassword('');
          setRole('member');
          setPermissions(defaultPermissionsForRole('member'));
          onNotify('User account created with feature permissions', 'success');
          onCreated();
        } catch (err: unknown) {
          onNotify(err instanceof Error ? err.message : 'Failed to create user', 'error');
        } finally {
          setCreating(false);
        }
      }}
      className="p-3 rounded-xl bg-black/25 border border-white/10 space-y-3"
    >
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        <input
          type="text"
          required
          minLength={3}
          maxLength={32}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Username (e.g. alex)"
          className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
        />
        <input
          type="text"
          maxLength={64}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Display name (optional)"
          className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
        />
        <input
          type="password"
          required
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password (min 6 chars)"
          className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
        />
        <select
          value={role}
          onChange={(e) => handleRoleChange(e.target.value as UserRole)}
          className="px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs font-mono text-white focus:outline-none"
        >
          <option value="admin" className="bg-zinc-900">admin (Full + Admin)</option>
          <option value="member" className="bg-zinc-900">member (Stream &amp; Upload)</option>
          <option value="viewer" className="bg-zinc-900">viewer (Cinema Only)</option>
        </select>
        <button
          type="submit"
          disabled={creating}
          className="btn-accent px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <UserPlus className="w-3.5 h-3.5" />
          {creating ? 'Adding...' : 'Add User'}
        </button>
      </div>

      <UserPermissionsPicker role={role} permissions={permissions} onChange={setPermissions} />
    </form>
  );
};
