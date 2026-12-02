import { createClient, SupabaseClient } from '@supabase/supabase-js';

// The ONE database client for the whole app. Nothing else may call createClient.
//
// Values come from .env (project root) at build time. Vite only inlines vars
// prefixed VITE_, so both of these are browser-visible by design:
//   VITE_SUPABASE_URL        project URL          - public
//   VITE_SUPABASE_ANON_KEY   publishable/anon key - public, RLS-enforced
//
// NEVER add a service_role key or DB password here: anything in this file ends
// up in the shipped bundle. Server-side work belongs in a Supabase Edge Function.
//
// No literal fallbacks, deliberately. A missing var must fail loudly instead of
// silently pointing the app at a different project.
const env = (import.meta as any).env ?? {};
const SUPABASE_URL: string = env.VITE_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY: string = env.VITE_SUPABASE_ANON_KEY ?? '';

export const isSupabaseConfigured = (): boolean =>
  SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0;

if (!isSupabaseConfigured()) {
  console.error(
    '[supabase] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are missing. ' +
    'Copy .env.example to .env, fill both, then restart the dev server.'
  );
}

export const supabase: SupabaseClient = isSupabaseConfigured()
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
      realtime: {
        params: { eventsPerSecond: 0 }
      },
      db: { schema: 'public' }
    })
  : ({} as SupabaseClient);
