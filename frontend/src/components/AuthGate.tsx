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
      if (idx < 5) digitRefs.current[idx + 1]?.focus();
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
    if (idx < 5) digitRefs.current[idx + 1]?.focus();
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
      setErrorMsg('Please enter all 6 digits shown in the Lumio mobile app.');
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const user = await api.verifyWebCode(joined);
      onSuccess(user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'That pairing code is invalid or expired.');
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
        setErrorMsg('Administrator privileges are required to access the Studio Console.');
        return;
      }
      onSuccess(user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed. Double-check your credentials.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="dc-on-dark fixed inset-0 z-[90] bg-[#090a0b] flex items-stretch justify-center overflow-y-auto dc-backdrop"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 68% 48% at 14% 12%, rgba(56, 189, 248, 0.14), transparent 62%), radial-gradient(ellipse 58% 46% at 86% 88%, rgba(129, 140, 248, 0.13), transparent 60%)',
      }}
    >
      <div className="w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-center gap-10 p-5 sm:p-10">
        {/* Left Editorial Atelier Manifesto (Desktop) */}
        <div className="hidden lg:flex lg:col-span-6 flex-col justify-between space-y-10 pr-6">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-400/20 via-indigo-400/20 to-rose-400/15 border border-white/20 flex items-center justify-center shadow-lg shadow-black/50">
              {mode === 'admin' ? <Shield className="w-6 h-6 text-violet-400" /> : <BrandLogo className="w-7 h-7" />}
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-white tracking-tight leading-none">Lumio</p>
              <p className="text-[10px] font-mono uppercase tracking-[0.24em] text-zinc-400 mt-1">
                Private Cinema Atelier
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-4xl xl:text-5xl font-bold text-white leading-[1.06] tracking-tight">
              {mode === 'admin' ? 'Command every stream, role & tunnel.' : 'Cinema, curated entirely by you.'}
            </h2>
            <p className="text-sm text-zinc-300 leading-relaxed max-w-md">
              {mode === 'admin'
                ? 'Audit active sessions, configure VPN routing, manage team permissions, and oversee server storage from one calm workspace.'
                : 'Stream full-bitrate films from your private server, organize Google Drive in its own workspace, and protect personal clips inside your Vault.'}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2">
            {[
              { k: 'Adaptive 4K', v: 'Direct & HLS', accent: 'text-sky-400' },
              { k: 'Drive Atelier', v: 'Full File Ops', accent: 'text-amber-400' },
              { k: 'Private Vault', v: 'Signed Media', accent: 'text-violet-400' },
            ].map((item) => (
              <div key={item.k} className="rounded-2xl bg-[#131519]/90 border border-white/12 p-3.5">
                <p className={`font-display text-sm font-bold ${item.accent}`}>{item.k}</p>
                <p className="text-[11px] font-mono text-zinc-400 mt-0.5">{item.v}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Right Sign-In Form Panel */}
        <div className="lg:col-span-6 flex justify-center">
          <div className="dc-auth-card w-full max-w-md rounded-3xl bg-[#131519]/95 backdrop-blur-2xl border border-white/15 shadow-2xl shadow-black/70 p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="lg:hidden w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-400/20 via-indigo-400/20 to-rose-400/15 border border-white/20 flex items-center justify-center mb-3">
                {mode === 'admin' ? <Shield className="w-5 h-5 text-violet-400" /> : <BrandLogo className="w-7 h-7" />}
              </div>
              <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-sky-400">
                {mode === 'admin' ? 'Studio Operations' : 'Browser Pairing'}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                {mode === 'admin' ? 'Admin Sign-In' : 'Pair This Browser'}
              </h1>
              <p className="text-xs text-zinc-400 leading-relaxed">
                {mode === 'admin'
                  ? 'Enter your administrator credentials to open the Lumio Studio Console.'
                  : 'Open Lumio on your phone → Settings → Login on Browser, then enter your 6-digit pairing key.'}
              </p>
            </div>

            {mode === 'code' ? (
              <form onSubmit={handleCodeSubmit} className="space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="flex items-center gap-1.5 font-medium text-zinc-200">
                      <KeyRound className="w-3.5 h-3.5 text-sky-400" />
                      6-Digit Pairing Key
                    </span>
                    <span className="font-mono text-[11px]">One-time · 3 min</span>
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
                        className="h-14 text-center text-xl font-mono font-bold rounded-2xl bg-[#090a0c] border border-white/15 text-white focus:outline-none focus:border-zinc-200 transition"
                      />
                    ))}
                  </div>
                </div>

                {errorMsg && (
                  <p className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 text-xs text-rose-200">{errorMsg}</p>
                )}

                <button
                  type="submit"
                  disabled={isLoading || codeDigits.join('').length !== 6}
                  className="btn-cinema w-full py-3 rounded-xl text-sm font-bold transition disabled:opacity-50"
                >
                  {isLoading ? 'Verifying Key...' : 'Enter Lumio'}
                </button>

                {isAndroidBrowser() && (
                  <div className="pt-4 border-t border-white/10 space-y-2 text-center">
                    <p className="text-[11px] text-zinc-400 flex items-center justify-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Need the mobile companion? Grab the latest Android APK</span>
                    </p>
                    <a
                      href={ANDROID_APK_DOWNLOAD_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition"
                    >
                      <Download className="w-4 h-4 text-sky-400" />
                      <span>Download Lumio for Android</span>
                    </a>
                  </div>
                )}
              </form>
            ) : (
              <form onSubmit={handleAdminSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="auth-username-input" className="block text-xs font-medium text-zinc-300">
                    Administrator Username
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
                    placeholder="e.g. admin"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090a0c] border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-200"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="auth-password-input" className="block text-xs font-medium text-zinc-300">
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
                    placeholder="Enter your password"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090a0c] border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-200"
                  />
                </div>

                {errorMsg && (
                  <p className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 text-xs text-rose-200">{errorMsg}</p>
                )}

                <button
                  type="submit"
                  disabled={isLoading}
                  className="btn-cinema w-full py-3 rounded-xl text-sm font-bold transition disabled:opacity-60"
                >
                  {isLoading ? 'Signing In...' : 'Open Admin Studio'}
                </button>

                {onBackToHome && (
                  <button
                    type="button"
                    onClick={onBackToHome}
                    className="w-full py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white flex items-center justify-center gap-1.5 transition"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Return to Lumio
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
