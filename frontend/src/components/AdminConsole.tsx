import React from 'react';
import { Theme } from '../hooks/useTheme';
import { AdminAnalyticsSection } from './admin/AdminAnalyticsSection';
import { AdminHeader } from './admin/AdminHeader';
import { AdminKpiCards } from './admin/AdminKpiCards';
import { AdminMediaSection } from './admin/AdminMediaSection';
import { AdminSessionsSection } from './admin/AdminSessionsSection';
import { AdminStorageCard } from './admin/AdminStorageCard';
import { AdminTransfersSection } from './admin/AdminTransfersSection';
import { AdminUsersSection } from './admin/AdminUsersSection';
import { AdminVpnCard } from './admin/AdminVpnCard';
import { useAdminData } from './admin/useAdminData';

interface AdminConsoleProps {
  theme: Theme;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  theme,
  onToggleTheme,
  onBackToCinema,
  onNotify,
  onRequestConfirm,
}) => {
  const data = useAdminData();

  return (
    <div className="min-h-screen flex flex-col">
      <AdminHeader
        theme={theme}
        onToggleTheme={onToggleTheme}
        onBackToCinema={onBackToCinema}
        onRefresh={() => {
          data.refreshAll();
          onNotify('Server telemetry refreshed', 'info');
        }}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5 sm:space-y-6">
        <AdminKpiCards health={data.health} healthLoaded={data.healthLoaded} />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <AdminVpnCard
            vpn={data.vpn}
            wireguard={data.wireguard}
            onRefreshVpn={data.loadVpn}
            onRefreshWireguard={data.loadWireguard}
            onNotify={onNotify}
          />
          <AdminStorageCard
            storage={data.storage}
            onRefreshStorage={data.loadStorage}
            onRefreshAll={data.refreshAll}
            onNotify={onNotify}
            onRequestConfirm={onRequestConfirm}
          />
        </div>

        {data.analytics && (
          <AdminAnalyticsSection analytics={data.analytics} onRefresh={data.loadAnalytics} />
        )}

        <AdminTransfersSection transfers={data.transfers} onRefresh={data.loadTransfers} />

        <AdminMediaSection
          media={data.media}
          mediaTotal={data.mediaTotal}
          onRefreshMedia={data.loadMedia}
          onRefreshAll={data.refreshAll}
          onNotify={onNotify}
          onRequestConfirm={onRequestConfirm}
        />

        <AdminUsersSection
          users={data.users}
          authPolicy={data.authPolicy}
          onUpdateAuthPolicy={data.setAuthPolicy}
          onRefreshUsers={data.loadUsers}
          onNotify={onNotify}
          onRequestConfirm={onRequestConfirm}
        />

        <AdminSessionsSection
          deviceSessions={data.deviceSessions}
          sessions={data.sessions}
          onRefreshDeviceSessions={data.loadDeviceSessions}
          onRefreshSessions={data.loadSessions}
          onNotify={onNotify}
        />
      </main>
    </div>
  );
};
