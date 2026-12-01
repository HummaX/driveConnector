import React, { useState } from 'react';
import { api } from '../api/client';
import { UserSession } from '../types';
import { BrandLogo } from './BrandLogo';

interface AuthGateProps {
  initialError?: string | null;
  onSuccess: (user: UserSession) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ initialError = null, onSuccess }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const user =
        mode === 'register'
          ? await api.register({
              username: username.trim(),
              password,
              displayName: displayName.trim(),
            })
          : await api.login(username.trim(), password);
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
            <BrandLogo className="w-8 h-8 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">Cloud Cinema</h1>
            <p className="text-xs text-neutral-400 mt-1">
              Your private media library and Google Drive, all in one place.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/10">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`py-2 rounded-lg text-xs font-semibold transition ${
              mode === 'login' ? 'bg-white/10 text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode('register')}
            className={`py-2 rounded-lg text-xs font-semibold transition ${
              mode === 'register' ? 'bg-white/10 text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div className="space-y-1.5">
              <label htmlFor="auth-displayname-input" className="block text-xs font-medium text-neutral-300">
                Name (optional)
              </label>
              <input
                id="auth-displayname-input"
                type="text"
                autoComplete="name"
                maxLength={64}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Alex"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-username-input" className="block text-xs font-medium text-neutral-300">
              Username
            </label>
            <input
              id="auth-username-input"
              type="text"
              required
              autoComplete="username"
              minLength={3}
              maxLength={32}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter your username"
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
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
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
            {isLoading
              ? mode === 'register'
                ? 'Creating Account...'
                : 'Signing In...'
              : mode === 'register'
              ? 'Create Account'
              : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
};
