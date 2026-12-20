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
        <span className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
          Feature Access (Website &amp; Mobile App)
        </span>
        {isAdmin && (
          <span className="font-mono text-[10px] text-emerald-300">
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
              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-left transition ${
                active
                  ? 'bg-violet-500/20 border-violet-400/45 text-white'
                  : 'bg-black/30 border-white/10 text-neutral-400 hover:bg-white/5'
              } ${isAdmin ? 'opacity-75 cursor-default' : 'cursor-pointer'}`}
            >
              <span
                className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border ${
                  active ? 'bg-violet-500 border-violet-400 text-white' : 'border-white/20'
                }`}
              >
                {active && <Check className="w-2.5 h-2.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-semibold truncate">{f.label}</span>
                <span className="block text-[9px] font-mono text-neutral-400">{f.scope}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
