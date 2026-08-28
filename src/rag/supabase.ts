import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Admin client for the ingest scripts.
 *
 * This uses the secret key, which bypasses RLS entirely — it can read and write
 * every row belonging to every user. It must therefore never be imported by
 * anything that reaches the browser. The guard below makes that a hard failure
 * rather than a silent leak, because the symptom otherwise appears only in a
 * shipped bundle.
 */
export function adminClient(): SupabaseClient {
  if (typeof window !== 'undefined') {
    throw new Error('adminClient() is server-only — it holds a key that bypasses RLS');
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set — see .env.example');
  }

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
