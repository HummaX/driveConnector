import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, LogOut, Monitor, Smartphone, X } from 'lucide-react';
import { api } from '../api/client';
import { DeviceSessionItem } from '../types';

interface ActiveDevicesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onCurrentDeviceSignedOut?: () => void;
}

export const ActiveDevicesModal: React.FC<ActiveDevicesModalProps> = ({
  isOpen,
  onClose,
  onNotify,
  onCurrentDeviceSignedOut,
}) => {
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [autoplayNext, setAutoplayNext] = useState<boolean>(() => localStorage.getItem('dc_autoplay_next') !== '0');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDevices(await api.getDeviceSessions());
    } catch {
      setDevices([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  if (!isOpen) return null;

  const toggleAutoplay = () => {
    const next = !autoplayNext;
    setAutoplayNext(next);
    localStorage.setItem('dc_autoplay_next', next ? '1' : '0');
    onNotify(next ? 'Auto-Play Next Episode enabled' : 'Auto-Play Next Episode paused', 'info');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Devices and Playback"
        className="dc-modal-panel w-full max-w-md rounded-3xl bg-[#111114] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-white" />
            <h2 className="text-sm sm:text-base font-bold text-white">Devices &amp; Playback</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close devices modal"
            className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-neutral-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Auto-play next episode toggle */}
          <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-white">Auto-Play Next Episode</p>
              <p className="text-[11px] text-neutral-400">Show 5s countdown card near episode end</p>
            </div>
            <button
              type="button"
              onClick={toggleAutoplay}
              className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition ${
                autoplayNext ? 'btn-accent' : 'bg-white/10 text-neutral-300'
              }`}
            >
              {autoplayNext ? 'On' : 'Off'}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                Signed-In Devices ({devices.length})
              </p>
              {devices.length > 1 && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.revokeOtherDeviceSessions();
                      onNotify(`Signed out ${res.revoked_count} other device session(s)`, 'success');
                      load();
                    } catch (err: unknown) {
                      onNotify(err instanceof Error ? err.message : 'Sign out others failed', 'error');
                    }
                  }}
                  className="text-[10px] font-semibold text-neutral-300 hover:text-white underline underline-offset-2"
                >
                  Sign Out Others
                </button>
              )}
            </div>
            {loading ? (
              <div className="py-6 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-neutral-400" />
              </div>
            ) : devices.length === 0 ? (
              <p className="text-neutral-400 py-3">Only this active browser session.</p>
            ) : (
              devices.map((d) => (
                <div
                  key={d.session_id}
                  className="p-3 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                      {d.platform === 'android' ||
                      d.platform === 'ios' ||
                      /pixel|android|iphone|ipad|mobile|cloud cinema app/i.test(d.device_label || '') ? (
                        <Smartphone className="w-4 h-4 text-violet-400" />
                      ) : (
                        <Monitor className="w-4 h-4 text-sky-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="font-semibold text-white truncate">{d.device_label}</p>
                        {d.is_current && (
                          <span className="px-1.5 py-0.5 rounded bg-green-500/20 text-green-300 text-[9px] font-semibold shrink-0">
                            This Device
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-neutral-400 truncate">
                        {[
                          d.ip || 'Active',
                          (d.login_count || 1) > 1 ? `${d.login_count} logins` : '',
                          d.last_seen ? new Date(d.last_seen).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.revokeDeviceSession(d.session_id);
                        onNotify(`Signed out ${d.device_label}`, 'success');
                        if (d.is_current && onCurrentDeviceSignedOut) {
                          onClose();
                          onCurrentDeviceSignedOut();
                          return;
                        }
                        load();
                      } catch (err: unknown) {
                        onNotify(err instanceof Error ? err.message : 'Sign out failed', 'error');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[11px] font-semibold shrink-0 transition"
                  >
                    <LogOut className="w-3 h-3" />
                    <span>Sign Out</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
