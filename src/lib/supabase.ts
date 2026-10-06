import { createClient, type SupabaseClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
export let configurationError: string | null =
  Boolean(url) !== Boolean(key)
    ? 'Set both Supabase environment variables, or leave both blank for Demo Mode.'
    : null;
export let supabase: SupabaseClient | null = null;
if (url && key) {
  try {
    supabase = createClient(url, key);
  } catch {
    configurationError =
      'The Supabase configuration is invalid. Check the project URL and public anon key.';
  }
}
export const isDemo = !url && !key;
