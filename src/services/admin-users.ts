import { supabase } from '../lib/supabase';

export type CreateUserInput = {
  email: string;
  name: string;
  employee_code?: string;
  mode: 'password' | 'invite';
  password?: string;
  role_ids: string[];
  redirect_to?: string;
};

export type CreatedUserResult = {
  id: string;
  email: string;
  name: string;
  employee_code: string | null;
};

async function extractInvokeError(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === 'object' && 'context' in error) {
    const ctx = (error as { context?: unknown }).context;
    if (ctx && typeof ctx === 'object' && 'json' in ctx && typeof (ctx as Response).json === 'function') {
      try {
        const payload = (await (ctx as Response).clone().json()) as { error?: unknown; message?: unknown };
        const msg = payload?.error ?? payload?.message;
        if (typeof msg === 'string' && msg.trim()) return msg.trim();
      } catch {
        // Fallback below if response body is not JSON.
      }
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

async function invokeAdminUsers<T>(body: Record<string, unknown>, fallbackError: string): Promise<T> {
  if (!supabase) {
    throw new Error('ฟีเจอร์นี้ใช้ได้เมื่อเชื่อมต่อ Supabase เท่านั้น');
  }
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่แล้วลองอีกครั้ง');
  }
  const { data, error } = await supabase.functions.invoke('admin-users', {
    body,
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (error) {
    throw new Error(await extractInvokeError(error, fallbackError));
  }
  if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
    throw new Error(data.error);
  }
  return data as T;
}

export async function createRealUser(input: CreateUserInput): Promise<CreatedUserResult> {
  const res = await invokeAdminUsers<{ ok: boolean; user: CreatedUserResult }>(
    {
      action: 'create_user',
      email: input.email.trim().toLowerCase(),
      name: input.name.trim(),
      employee_code: input.employee_code?.trim() || '',
      mode: input.mode,
      password: input.mode === 'password' ? input.password : undefined,
      role_ids: input.role_ids,
      redirect_to: input.redirect_to ?? window.location.origin,
    },
    'สร้างบัญชีผู้ใช้งานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
  );
  return res.user;
}

export async function resetUserPassword(userId: string, password: string): Promise<void> {
  await invokeAdminUsers<{ ok: boolean }>(
    {
      action: 'reset_password',
      user_id: userId,
      password,
    },
    'ตั้งรหัสผ่านใหม่ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
  );
}

export type AuthUserStatus = {
  banned: boolean;
  banned_until: string | null;
  last_sign_in_at: string | null;
};

export async function fetchUsersAuthStatus(): Promise<Record<string, AuthUserStatus>> {
  const res = await invokeAdminUsers<{ ok: boolean; statuses: Record<string, AuthUserStatus> }>(
    { action: 'list_auth_status' },
    'โหลดสถานะบัญชีผู้ใช้งานไม่สำเร็จ',
  );
  return res.statuses ?? {};
}

export async function setUserBanned(userId: string, banned: boolean): Promise<void> {
  await invokeAdminUsers<{ ok: boolean; banned: boolean }>(
    {
      action: 'set_ban',
      user_id: userId,
      banned,
    },
    banned ? 'ระงับบัญชีผู้ใช้งานไม่สำเร็จ' : 'เปิดใช้งานบัญชีผู้ใช้งานไม่สำเร็จ',
  );
}

/**
 * Generates an easy-to-share random initial password containing upper, lower, digit, and symbol
 * while excluding lookalike characters (0/O, 1/l/I).
 */
export function generateSecurePassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*!';
  const all = upper + lower + digits + symbols;

  const pick = (pool: string) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return pool[buf[0] % pool.length];
  };

  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < Math.max(8, length)) {
    chars.push(pick(all));
  }
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
