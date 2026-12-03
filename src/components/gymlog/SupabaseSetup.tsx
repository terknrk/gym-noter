'use client';

import { useState } from 'react';
import { Database, ExternalLink, Loader2, Lock, ArrowRight } from 'lucide-react';
import { saveSupabaseConfig } from '@/lib/supabase';

/**
 * Setup gate — shown when no Supabase config is available (env vars missing).
 * Saves Project URL + anon publishable key to localStorage so the app can
 * run without a rebuild. On Cloudflare Pages, setting the NEXT_PUBLIC_* env
 * vars makes this screen unnecessary.
 */
export default function SupabaseSetup({ onConfigured }: { onConfigured: () => void }) {
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = url.trim().replace(/\/+$/, '');
    const cleanKey = anonKey.trim();
    if (
      !/^https:\/\/.+\.supabase\.(co|in)$/.test(cleanUrl) &&
      !/^https:\/\/.+/i.test(cleanUrl) &&
      !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleanUrl)
    ) {
      setError('Enter your Supabase Project URL, e.g. https://abcdefgh.supabase.co');
      return;
    }
    if (!cleanKey) {
      setError('Enter your anon publishable key (Settings → API Keys).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      saveSupabaseConfig({ url: cleanUrl, anonKey: cleanKey });
      onConfigured();
    } catch {
      setError('Could not save the configuration.');
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#FFF3E2] px-5 py-10 font-sans text-[#222222] antialiased">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-[#222222] shadow-md">
            <Database className="h-8 w-8 text-[#FBAB57]" />
          </div>
          <h1 className="text-[22px] font-bold tracking-tight">Connect Supabase</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-[#222222]/65">
            GymLog talks to <b>your own</b> Supabase project. Paste the Project
            URL and anon key once — they stay in this browser only.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label htmlFor="sb-url" className="mb-1.5 block text-xs font-bold">
              Project URL
            </label>
            <input
              id="sb-url"
              type="url"
              required
              placeholder="https://abcdefgh.supabase.co"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full rounded-xl border border-[#222222]/15 bg-white px-3.5 py-2.5 text-sm text-[#222222] placeholder:text-[#222222]/40 focus:border-[#FBAB57] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sb-key" className="mb-1.5 block text-xs font-bold">
              Anon publishable key
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#222222]/45" />
              <input
                id="sb-key"
                type="password"
                required
                autoComplete="off"
                placeholder="eyJhbGciOi…"
                value={anonKey}
                onChange={(e) => setAnonKey(e.target.value)}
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
                <span>Save & Continue</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <a
          href="https://supabase.com/dashboard/project/_/settings/api"
          target="_blank"
          rel="noreferrer"
          className="mt-5 flex items-start justify-center gap-1.5 text-[11px] text-[#222222]/55 hover:text-[#222222]"
        >
          Find both values in Supabase → Project Settings → API
          <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
        </a>

        <p className="mt-3 text-center text-[10px] leading-relaxed text-[#222222]/45">
          Deploying? Skip this screen by setting NEXT_PUBLIC_SUPABASE_URL and
          NEXT_PUBLIC_SUPABASE_ANON_KEY as build environment variables.
        </p>
      </div>
    </div>
  );
}
