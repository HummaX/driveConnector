import type { AppTab, UserPermissions, UserSession } from '../types';

export type FeatureKey = keyof UserPermissions;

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

export function defaultPermissionsForRole(role?: string): UserPermissions {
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

const TAB_TO_FEATURE: Record<AppTab, FeatureKey> = {
  cinema: 'library',
  discover: 'discover',
  drive: 'drive',
  rg: 'rg',
  browser: 'browser',
  downloads: 'downloads',
};

export function getAllowedTabs(user: Pick<UserSession, 'role' | 'permissions'> | null | undefined): AppTab[] {
  const order: AppTab[] = ['cinema', 'discover', 'drive', 'rg', 'browser', 'downloads'];
  const allowed = order.filter((tab) => canAccessFeature(user, TAB_TO_FEATURE[tab]));
  return allowed.length > 0 ? allowed : ['cinema'];
}
