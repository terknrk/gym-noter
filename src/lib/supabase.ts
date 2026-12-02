// Supabase client factory — the ONLY place that knows how to reach the database.
//
// Config resolution order:
//   1. Build-time env vars (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY)
//      — set these in Cloudflare Pages → Settings → Environment variables.
//   2. Runtime localStorage fallback — a setup modal lets the user paste their
//      Project URL + anon key for quick local testing without a rebuild.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const LS_KEY = 'gymlog.supabase';

export type SupabaseConfig = { url: string; anonKey: string };

/** Read config from env first, then localStorage. Returns null when unconfigured. */
export function getSupabaseConfig(): SupabaseConfig | null {
  const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const envKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (envUrl && envKey) return { url: envUrl, anonKey: envKey };

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SupabaseConfig>;
        if (parsed?.url && parsed?.anonKey) {
          return { url: parsed.url, anonKey: parsed.anonKey };
        }
      }
    } catch {
      // corrupted localStorage entry — ignore
    }
  }
  return null;
}

export function hasSupabaseConfig(): boolean {
  return getSupabaseConfig() !== null;
}

/** Persist manually-entered creds (setup modal) and drop the cached client. */
export function saveSupabaseConfig(config: SupabaseConfig): void {
  window.localStorage.setItem(LS_KEY, JSON.stringify(config));
  resetSupabaseClient();
}

export function clearSupabaseConfig(): void {
  window.localStorage.removeItem(LS_KEY);
  resetSupabaseClient();
}

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

function resetSupabaseClient(): void {
  cachedClient = null;
  cachedKey = '';
}

/** Memoized singleton; rebuilt automatically when the config changes. */
export function getSupabase(): SupabaseClient {
  const config = getSupabaseConfig();
  if (!config) {
    throw new Error('Supabase is not configured yet.');
  }
  const cacheKey = `${config.url}|${config.anonKey}`;
  if (!cachedClient || cachedKey !== cacheKey) {
    cachedClient = createClient(config.url, config.anonKey, {
      auth: {
        persist: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    cachedKey = cacheKey;
  }
  return cachedClient;
}
