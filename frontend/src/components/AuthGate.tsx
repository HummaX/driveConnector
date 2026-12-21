import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, KeyRound, Shield, Smartphone } from 'lucide-react';
import { api } from '../api/client';
import { UserSession } from '../types';
import { BrandLogo } from './BrandLogo';
import { ANDROID_APK_DOWNLOAD_URL, isAndroidBrowser } from './MobileAppBanner';

interface AuthGateProps {
  mode: 'code' | 'admin';
  initialError?: string | null;
  onSuccess: (user: UserSession) => void;
  onBackToHome?: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  mode,
  initialError = null,
  onSuccess,
  onBackToHome,
}) => {
  const [codeDigits, setCodeDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);
  const digitRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    setErrorMsg(initialError);
  }, [initialError, mode]);

  const applyPastedCode = (clean: string) => {
    const chars = clean.slice(0, 6).split('');
    setCodeDigits((prev) => {
      const next = [...prev];
      chars.forEach((ch, offset) => {
        next[offset] = ch;
      });
      return next;
    });
    const focusTarget = Math.min(5, chars.length);
    digitRefs.current[focusTarget]?.focus();
  };

  const handleDigitChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      setCodeDigits((prev) => {
        const next = [...prev];
        next[idx] = '';
        return next;
      });
      return;
    }

    if (clean.length >= 6) {
      applyPastedCode(clean);
      return;
    }

    if (clean.length === 2 && codeDigits[idx]) {
      const nextChar = clean.charAt(0) === codeDigits[idx] ? clean.charAt(1) : clean.charAt(0);
      setCodeDigits((prev) => {
        const next = [...prev];
        next[idx] = nextChar;
        return next;
      });
      if (idx < 5) {
        digitRefs.current[idx + 1]?.focus();
      }
      return;
    }

    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split('');
      setCodeDigits((prev) => {
        const next = [...prev];
        chars.forEach((ch, offset) => {
          if (idx + offset < 6) next[idx + offset] = ch;
        });
        return next;
      });
      const focusTarget = Math.min(5, idx + chars.length);
      digitRefs.current[focusTarget]?.focus();
      return;
    }

    setCodeDigits((prev) => {
      const next = [...prev];
      next[idx] = clean;
      return next;
    });
    if (idx < 5) {
      digitRefs.current[idx + 1]?.focus();
    }
  };

  const handleDigitPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData?.getData('text') || '';
    const clean = pasted.replace(/\D/g, '');
    if (clean.length > 1) {
      e.preventDefault();
      applyPastedCode(clean);
    }
  };

  const handleDigitKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !codeDigits[idx] && idx > 0) {
      e.preventDefault();
      setCodeDigits((prev) => {
        const next = [...prev];
        next[idx - 1] = '';
        return next;
      });
      digitRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault();
      digitRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 5) {
      e.preventDefault();
      digitRefs.current[idx + 1]?.focus();
    }
  };

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const joined = codeDigits.join('');
    if (joined.length !== 6) {
      setErrorMsg('Enter the 6-digit code shown inside the Lumio mobile app.');
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const user = await api.verifyWebCode(joined);
      onSuccess(user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid or expired code');
      setCodeDigits(['', '', '', '', '', '']);
      digitRefs.current[0]?.focus();
    } finally {
      setIsLoading(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const user = await api.login(username.trim(), password);
      if (user.role !== 'admin') {
        await api.logout();
        setErrorMsg('Administrator access required for /admin.');
        return;
      }
      onSuccess(user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="dc-on-dark fixed inset-0 z-[90] bg-[#050814] flex items-stretch justify-center overflow-y-auto dc-backdrop"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 65% 50% at 15% 15%, rgba(34, 211, 238, 0.16), transparent 62%), radial-gradient(ellipse 60% 50% at 85% 90%, rgba(99, 102, 241, 0.16), transparent 60%)',
      }}
    >
      <div className="w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-center gap-8 p-5 sm:p-10">
        {/* Left Editorial Studio Showcase (Desktop) */}
        <div className="hidden lg:flex lg:col-span-6 flex-col justify-between space-y-10 pr-6">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-400/20 via-sky-500/15 to-indigo-500/25 border border-cyan-300/35 flex items-center justify-center shadow-lg shadow-cyan-500/15">
              {mode === 'admin' ? <Shield className="w-6 h-6 text-cyan-300" /> : <BrandLogo className="w-7 h-7 text-white" />}
            </div>
            <div>
              <p className="font-display text-xl font-extrabold text-white tracking-tight leading-none">Lumio</p>
              <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-300/80 mt-1">Cinema Studio</p>
            </div>
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-4xl xl:text-5xl font-extrabold text-white leading-[1.06] tracking-tight">
              {mode === 'admin' ? 'Control every stream & device.' : 'Your private cinema, reimagined.'}
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed max-w-md">
              {mode === 'admin'
                ? 'Manage user access roles, storage vaults, VPN routing, and live transfer queues from one unified console.'
                : 'Stream full-bitrate media from your personal cloud and server with zero ads, adaptive HLS, and seamless resume across devices.'}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2">
            {[
              { k: '4K HDR', v: 'Direct & HLS' },
              { k: 'Cloud Sync', v: 'Multi-Drive' },
              { k: 'Private', v: 'Encrypted Vault' },
            ].map((item) => (
              <div key={item.k} className="rounded-2xl bg-[#0b1124]/80 border border-cyan-400/15 p-3.5">
                <p className="font-display text-sm font-bold text-white">{item.k}</p>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">{item.v}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Right Sign-In Form Panel */}
        <div className="lg:col-span-6 flex justify-center">
          <div className="dc-auth-card w-full max-w-md rounded-3xl bg-[#0b1124]/92 backdrop-blur-2xl border border-cyan-400/20 shadow-2xl shadow-cyan-950/60 p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="lg:hidden w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-400/20 to-indigo-500/25 border border-cyan-300/35 flex items-center justify-center mb-3">
                {mode === 'admin' ? <Shield className="w-5 h-5 text-cyan-300" /> : <BrandLogo className="w-7 h-7 text-white" />}
              </div>
              <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-300">
                {mode === 'admin' ? 'Administrator Access' : 'Device Pairing'}
              </p>
              <h1 className="font-display text-2xl font-extrabold text-white tracking-tight">
                {mode === 'admin' ? 'Sign in to Console' : 'Unlock Your Studio'}
              </h1>
              <p className="text-xs text-slate-400 leading-relaxed">
                {mode === 'admin'
                  ? 'Enter your administrator credentials to manage users, VPN, and media.'
                  : 'Open Lumio on your phone → Settings → Login on Browser, then enter your 6-digit code.'}
              </p>
            </div>

        {mode === 'code' ? (
          <form onSubmit={handleCodeSubmit} className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-neutral-400">
                <span className="flex items-center gap-1.5 font-medium text-neutral-300">
                  <KeyRound className="w-3.5 h-3.5" />
                  6-Digit App Code
                </span>
                <span className="font-mono text-[11px]">Single-use · 3 min</span>
              </div>

              <div className="grid grid-cols-6 gap-2">
                {codeDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      digitRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                    maxLength={6}
                    value={digit}
                    autoFocus={idx === 0}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onPaste={handleDigitPaste}
                    onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                    aria-label={`Code digit ${idx + 1}`}
                    className="h-14 text-center text-xl font-mono font-bold rounded-2xl bg-[#060b19] border border-cyan-400/20 text-white focus:outline-none focus:border-cyan-400 transition"
                  />
                ))}
              </div>
            </div>

            {errorMsg && (
              <p className="p-3 rounded-xl bg-white/5 border border-white/25 text-xs text-neutral-200">{errorMsg}</p>
            )}

            <button
              type="submit"
              disabled={isLoading || codeDigits.join('').length !== 6}
              className="btn-cinema w-full py-3 rounded-xl text-sm font-bold transition disabled:opacity-50"
            >
              {isLoading ? 'Verifying Code...' : 'Unlock Website'}
            </button>

            {isAndroidBrowser() && (
              <div className="pt-4 border-t border-white/10 space-y-2 text-center">
                <p className="text-[11px] text-neutral-400 flex items-center justify-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-neutral-400" />
                  <span>Don&apos;t have the app yet? Download the latest APK</span>
                </p>
                <a
                  href={ANDROID_APK_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Android App</span>
                </a>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={handleAdminSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="auth-username-input" className="block text-xs font-medium text-neutral-300">
                Admin Username
              </label>
              <input
                id="auth-username-input"
                type="text"
                required
                autoComplete="username"
                minLength={3}
                maxLength={32}
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter admin username"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#060b19] border border-cyan-400/20 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auth-password-input" className="block text-xs font-medium text-neutral-300">
                Password
              </label>
              <input
                id="auth-password-input"
                type="password"
                required
                autoComplete="current-password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#060b19] border border-cyan-400/20 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            {errorMsg && (
              <p className="p-3 rounded-xl bg-white/5 border border-white/25 text-xs text-neutral-200">{errorMsg}</p>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="btn-cinema w-full py-3 rounded-xl text-sm font-bold transition disabled:opacity-60"
            >
              {isLoading ? 'Signing In...' : 'Sign In to Admin'}
            </button>

            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="w-full py-2 rounded-xl text-xs font-medium text-neutral-400 hover:text-white flex items-center justify-center gap-1.5 transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Lumio
              </button>
            )}
          </form>
        )}
          </div>
        </div>
      </div>
    </div>
  );
};
