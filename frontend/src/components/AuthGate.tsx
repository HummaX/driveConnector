import React, { useRef, useState } from 'react';
import { ArrowLeft, KeyRound, Shield } from 'lucide-react';
import { api } from '../api/client';
import { UserSession } from '../types';
import { BrandLogo } from './BrandLogo';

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

  const handleDigitKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !codeDigits[idx] && idx > 0) {
      digitRefs.current[idx - 1]?.focus();
    }
  };

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const joined = codeDigits.join('');
    if (joined.length !== 6) {
      setErrorMsg('Enter the 6-digit code shown inside the Cloud Cinema mobile app.');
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
      className="fixed inset-0 z-[90] bg-[#09090b] flex items-center justify-center p-4 overflow-y-auto dc-backdrop"
      style={{
        backgroundImage: 'radial-gradient(circle at 50% 0%, rgba(255, 255, 255, 0.08), transparent 55%)',
      }}
    >
      <div className="dc-auth-card w-full max-w-md rounded-3xl bg-[#111114] border border-white/15 shadow-2xl p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-2.5">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-white shadow-lg">
            {mode === 'admin' ? <Shield className="w-6 h-6 text-white" /> : <BrandLogo className="w-8 h-8 text-white" />}
          </div>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">
              {mode === 'admin' ? 'Admin Console' : 'Cloud Cinema'}
            </h1>
            <p className="text-xs text-neutral-400 mt-1">
              {mode === 'admin'
                ? 'Sign in with an administrator username and password.'
                : 'Open the Cloud Cinema app on your phone, tap Web Code, and enter the 6-digit code.'}
            </p>
          </div>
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
                    onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                    aria-label={`Code digit ${idx + 1}`}
                    className="h-12 text-center text-lg font-mono font-bold rounded-xl bg-black/45 border border-white/15 text-white focus:outline-none focus:border-white/60 transition"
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
              className="btn-accent w-full py-2.5 rounded-xl text-sm font-semibold transition disabled:opacity-50"
            >
              {isLoading ? 'Verifying Code...' : 'Unlock Website'}
            </button>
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
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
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
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
              />
            </div>

            {errorMsg && (
              <p className="p-3 rounded-xl bg-white/5 border border-white/25 text-xs text-neutral-200">{errorMsg}</p>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="btn-accent w-full py-2.5 rounded-xl text-sm font-semibold transition disabled:opacity-60"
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
                Back to Cloud Cinema
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
