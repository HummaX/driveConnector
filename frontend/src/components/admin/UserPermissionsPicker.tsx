import React from 'react';
import { Check } from 'lucide-react';
import { UserPermissions, UserRole } from '../../types';
import { FEATURE_LIST, FeatureKey } from '../../utils/permissions';

interface UserPermissionsPickerProps {
  role: UserRole;
  permissions: UserPermissions;
  onChange: (next: UserPermissions) => void;
  compact?: boolean;
}

export const UserPermissionsPicker: React.FC<UserPermissionsPickerProps> = ({
  role,
  permissions,
  onChange,
  compact = false,
}) => {
  const isAdmin = String(role || '').toLowerCase() === 'admin';

  const toggle = (key: FeatureKey) => {
    if (isAdmin) return;
    onChange({ ...permissions, [key]: !permissions[key] });
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
          Feature Access (Website &amp; Mobile App)
        </span>
        {isAdmin && (
          <span className="font-mono text-[10px] text-green-300">
            Admin role always has full access
          </span>
        )}
      </div>
      <div className={`grid gap-1.5 ${compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-4'}`}>
        {FEATURE_LIST.map((f) => {
          const active = isAdmin || Boolean(permissions[f.key]);
          return (
            <button
              key={f.key}
              type="button"
              disabled={isAdmin}
              onClick={() => toggle(f.key)}
              className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left transition ${
                active
                  ? 'bg-green-300/15 border-green-300/40 text-white'
                  : 'bg-[#0d0f11] border-white/10 text-zinc-400 hover:bg-white/[0.04]'
              } ${isAdmin ? 'opacity-75 cursor-default' : 'cursor-pointer'}`}
            >
              <span
                className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 border ${
                  active ? 'bg-green-300 border-green-300 text-[#06140c]' : 'border-white/20'
                }`}
              >
                {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-semibold truncate">{f.label}</span>
                <span className="block text-[9px] font-mono text-zinc-400">{f.scope}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
