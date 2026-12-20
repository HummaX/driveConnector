import { UserPermissions, UserRole, UserSession } from '../types';

export type FeatureKey = keyof UserPermissions;

export interface FeatureMeta {
  key: FeatureKey;
  label: string;
  scope: string;
}

export const FEATURE_LIST: FeatureMeta[] = [
  { key: 'library', label: 'Cinema / Library', scope: 'Web + App' },
  { key: 'discover', label: 'Discover & Torrents', scope: 'Web + App' },
  { key: 'rg', label: 'RG Reels', scope: 'Mobile App' },
  { key: 'browser', label: 'Private Browser', scope: 'Mobile App' },
  { key: 'downloads', label: 'Downloads & Transfers', scope: 'Web + App' },
  { key: 'uploads', label: 'Uploads & URL Ingest', scope: 'Web + App' },
  { key: 'drive', label: 'Google Drive Sync', scope: 'Web + App' },
  { key: 'vault', label: 'Private Vault', scope: 'Web + App' },
];

export const ALL_PERMISSIONS: UserPermissions = {
  library: true,
  discover: true,
  rg: true,
  browser: true,
  downloads: true,
  uploads: true,
  drive: true,
  vault: true,
};

export function defaultPermissionsForRole(role?: UserRole): UserPermissions {
  const clean = String(role || 'member').toLowerCase();
  if (clean === 'admin') return { ...ALL_PERMISSIONS };
  if (clean === 'viewer') {
    return {
      library: true,
      discover: false,
      rg: false,
      browser: false,
      downloads: false,
      uploads: false,
      drive: false,
      vault: false,
    };
  }
  return {
    library: true,
    discover: true,
    rg: false,
    browser: false,
    downloads: true,
    uploads: true,
    drive: true,
    vault: false,
  };
}

export function resolveUserPermissions(
  user?: Pick<UserSession, 'role' | 'permissions'> | null
): UserPermissions {
  if (!user) return defaultPermissionsForRole('viewer');
  if (String(user.role || '').toLowerCase() === 'admin') return { ...ALL_PERMISSIONS };
  return {
    ...defaultPermissionsForRole(user.role),
    ...(user.permissions || {}),
  };
}

export function canAccessFeature(
  user: Pick<UserSession, 'role' | 'permissions'> | null | undefined,
  feature: FeatureKey
): boolean {
  if (!user) return false;
  return Boolean(resolveUserPermissions(user)[feature]);
}
