'use client';

import { useState } from 'react';
import { Dumbbell, Loader2, ArrowRight, Lock, Mail, Check } from 'lucide-react';
import { authRequest } from '@/lib/gymlog/api';
import type { AuthUser } from '@/lib/gymlog/types';

export default function AuthScreen({ onAuthed }: { onAuthed: (u: AuthUser) => void }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const user = await authRequest(mode, email, password);
      onAuthed(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const isSignup = mode === 'signup';

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#FFF3E2] px-5 py-10 font-sans text-[#222222] antialiased">
      <div className="w-full max-w-sm">
        {/* Brand mark */}
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-[#222222] shadow-md">
            <Dumbbell className="h-8 w-8 text-[#FBAB57]" />
          </div>
          <h1 className="text-[28px] font-bold tracking-tight">GymLog</h1>
          <p className="mt-1 text-xs leading-relaxed text-[#222222]/65">
            {isSignup
              ? 'Create your account. Your split, your rules.'
              : 'Welcome back. Time to log some quality sets.'}
          </p>
        </div>

        {/* Mode segmented toggle */}
        <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-[#222222]/10 bg-white/70 p-1">
          {(['signin', 'signup'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={`py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
                mode === m ? 'bg-[#222222] text-[#FFF3E2] shadow-xs' : 'text-[#222222]/60 hover:text-[#222222]'
              }`}
            >
              {m === 'signin' ? 'Sign In' : 'Sign Up'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label htmlFor="email" className="mb-1.5 block text-xs font-bold">
              Email
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#222222]/45" />
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-[#222222]/15 bg-white px-10 py-2.5 text-sm text-[#222222] placeholder:text-[#222222]/40 focus:border-[#FBAB57] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-xs font-bold">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#222222]/45" />
              <input
                id="password"
                type="password"
                required
                minLength={6}
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                placeholder={isSignup ? 'At least 6 characters' : 'Your password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-[#222222]/15 bg-white px-10 py-2.5 text-sm text-[#222222] placeholder:text-[#222222]/40 focus:border-[#FBAB57] focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-[#FBAB57]/60 bg-[#FBAB57]/20 px-3 py-2.5 text-xs font-semibold text-[#222222]"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#222222]/15 bg-[#FBAB57] py-3 text-xs font-bold text-[#222222] shadow-sm transition hover:bg-[#FEC674] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <span>{isSignup ? 'Create Account' : 'Sign In'}</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <div className="mt-6 flex items-start justify-center gap-1.5 text-[11px] text-[#222222]/55">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FBAB57]" />
          <span>
            Your account creates a private space — programs, logs and PRs stay yours.
          </span>
        </div>
      </div>
    </div>
  );
}
