import { createClient, type SupabaseClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
export let configurationError: string | null =
  Boolean(url) !== Boolean(key)
    ? 'กรุณาตั้งค่าตัวแปร Supabase ทั้งสองค่า หรือเว้นว่างทั้งสองค่าเพื่อใช้โหมดทดลอง'
    : null;
export let supabase: SupabaseClient | null = null;
if (url && key) {
  try {
    supabase = createClient(url, key);
  } catch {
    configurationError =
      'การตั้งค่า Supabase ไม่ถูกต้อง กรุณาตรวจสอบ URL โครงการและ public anon key';
  }
}
export const isDemo = !url && !key;
