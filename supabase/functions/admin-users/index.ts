// Supabase Edge Function: Admin User Provisioning & Password Reset
// Secured with Supabase Auth JWT verification + PostgreSQL RBAC checks (roles:manage + profiles:create/update).

import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function safeRedirectUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocal)) {
      return parsed.origin + '/reset-password';
    }
  } catch {
    return undefined;
  }
  return undefined;
}

type GrantRow = { module: string; action: string };

function hasGrant(grants: GrantRow[], module: string, action: string): boolean {
  return grants.some(
    (g) =>
      (g.module === module || g.module === '*') &&
      (g.action === action || g.action === 'manage'),
  );
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'รองรับเฉพาะคำขอแบบ POST เท่านั้น' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ error: 'การตั้งค่าเซิร์ฟเวอร์ยังไม่ครบถ้วน' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return jsonResponse({ error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' }, 401);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Verify caller session directly with Supabase Auth
  const {
    data: { user: caller },
    error: authError,
  } = await admin.auth.getUser(token);
  if (authError || !caller) {
    return jsonResponse({ error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่แล้วลองอีกครั้ง' }, 401);
  }

  // 2. Load caller's live RBAC grants from Postgres (never trust user_metadata)
  const { data: callerRoleRows, error: roleLookupErr } = await admin
    .from('user_roles')
    .select('role_id')
    .eq('user_id', caller.id);
  if (roleLookupErr) {
    return jsonResponse({ error: 'ตรวจสอบสิทธิ์ผู้ใช้งานไม่สำเร็จ' }, 500);
  }

  const callerRoleIds = (callerRoleRows ?? []).map((r: { role_id: string }) => r.role_id);
  let grants: GrantRow[] = [];
  if (callerRoleIds.length > 0) {
    const { data: permRows, error: permErr } = await admin
      .from('role_permissions')
      .select('module, action')
      .in('role_id', callerRoleIds);
    if (permErr) {
      return jsonResponse({ error: 'ตรวจสอบสิทธิ์ผู้ใช้งานไม่สำเร็จ' }, 500);
    }
    grants = (permRows ?? []) as GrantRow[];
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง' }, 400);
  }

  const action = String(body.action ?? '');

  // ── Action 1: Create or invite a real Auth user + profile + roles ───────────
  if (action === 'create_user') {
    if (!hasGrant(grants, 'roles', 'manage') || !hasGrant(grants, 'profiles', 'create')) {
      return jsonResponse(
        { error: 'คุณไม่มีสิทธิ์สร้างบัญชีผู้ใช้งาน (ต้องเป็นผู้ดูแลระบบสูงสุด)' },
        403,
      );
    }

    const email = String(body.email ?? '').trim().toLowerCase();
    const name = String(body.name ?? '').trim();
    const employeeCode = String(body.employee_code ?? '').trim().slice(0, 60);
    const mode = body.mode === 'invite' ? 'invite' : 'password';
    const password = typeof body.password === 'string' ? body.password : '';
    const rawRoleIds = Array.isArray(body.role_ids) ? body.role_ids : [];
    const roleIds = [
      ...new Set(
        rawRoleIds
          .map((id) => String(id ?? '').trim())
          .filter((id) => UUID_RE.test(id)),
      ),
    ];

    if (!EMAIL_RE.test(email) || email.length > 254) {
      return jsonResponse({ error: 'กรุณาระบุอีเมลให้ถูกต้อง' }, 400);
    }
    if (!name || name.length > 120) {
      return jsonResponse({ error: 'กรุณาระบุชื่อ-นามสกุล (ไม่เกิน 120 ตัวอักษร)' }, 400);
    }
    if (mode === 'password' && (password.length < 8 || password.length > 128)) {
      return jsonResponse({ error: 'รหัสผ่านต้องมีความยาว 8–128 ตัวอักษร' }, 400);
    }

    // Validate all requested role IDs exist before creating Auth user
    if (roleIds.length > 0) {
      const { data: validRoles, error: validRolesErr } = await admin
        .from('roles')
        .select('id')
        .in('id', roleIds);
      if (validRolesErr || (validRoles?.length ?? 0) !== roleIds.length) {
        return jsonResponse({ error: 'พบบทบาทที่ไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' }, 400);
      }
    }

    let createdUserId = '';
    if (mode === 'invite') {
      const redirectTo = safeRedirectUrl(body.redirect_to);
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { name },
        ...(redirectTo ? { redirectTo } : {}),
      });
      if (error || !data.user) {
        const msg = (error?.message ?? '').toLowerCase();
        if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
          return jsonResponse({ error: 'อีเมลนี้มีบัญชีอยู่ในระบบแล้ว' }, 409);
        }
        return jsonResponse(
          { error: `ส่งคำเชิญไม่สำเร็จ: ${error?.message ?? 'ไม่ทราบสาเหตุ'}` },
          400,
        );
      }
      createdUserId = data.user.id;
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { name },
      });
      if (error || !data.user) {
        const msg = (error?.message ?? '').toLowerCase();
        if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
          return jsonResponse({ error: 'อีเมลนี้มีบัญชีอยู่ในระบบแล้ว' }, 409);
        }
        return jsonResponse(
          { error: `สร้างบัญชีผู้ใช้ไม่สำเร็จ: ${error?.message ?? 'ไม่ทราบสาเหตุ'}` },
          400,
        );
      }
      createdUserId = data.user.id;
    }

    // Ensure profile reflects exact name & optional employee_code
    const { error: profileErr } = await admin.from('profiles').upsert(
      {
        id: createdUserId,
        name,
        email,
        employee_code: employeeCode || null,
        created_by: caller.id,
        updated_by: caller.id,
      },
      { onConflict: 'id' },
    );
    if (profileErr) {
      return jsonResponse(
        { error: `สร้างบัญชีแล้วแต่บันทึกข้อมูลโปรไฟล์ไม่สำเร็จ: ${profileErr.message}` },
        500,
      );
    }

    // Apply requested roles (replaces the trigger's default Requester when specific roles were chosen)
    if (roleIds.length > 0) {
      const { error: delErr } = await admin
        .from('user_roles')
        .delete()
        .eq('user_id', createdUserId);
      if (delErr) {
        return jsonResponse({ error: 'สร้างบัญชีแล้วแต่ล้างบทบาทเดิมไม่สำเร็จ' }, 500);
      }
      const { error: insErr } = await admin
        .from('user_roles')
        .insert(roleIds.map((role_id) => ({ user_id: createdUserId, role_id })));
      if (insErr) {
        return jsonResponse({ error: 'สร้างบัญชีแล้วแต่กำหนดบทบาทไม่สำเร็จ' }, 500);
      }
    }

    await admin.from('audit_logs').insert({
      module: 'profiles',
      entity_id: createdUserId,
      action: 'CREATE',
      actor_id: caller.id,
      new_value: {
        email,
        name,
        employee_code: employeeCode || null,
        mode,
        role_ids: roleIds,
      },
    });

    return jsonResponse(
      {
        ok: true,
        user: {
          id: createdUserId,
          email,
          name,
          employee_code: employeeCode || null,
        },
      },
      201,
    );
  }

  // ── Action 2: Reset another user's password as Super Admin ──────────────────
  if (action === 'reset_password') {
    if (!hasGrant(grants, 'roles', 'manage') || !hasGrant(grants, 'profiles', 'update')) {
      return jsonResponse(
        { error: 'คุณไม่มีสิทธิ์ตั้งรหัสผ่านใหม่ให้ผู้ใช้งาน (ต้องเป็นผู้ดูแลระบบสูงสุด)' },
        403,
      );
    }

    const userId = String(body.user_id ?? '').trim();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!UUID_RE.test(userId)) {
      return jsonResponse({ error: 'รหัสผู้ใช้งานไม่ถูกต้อง' }, 400);
    }
    if (password.length < 8 || password.length > 128) {
      return jsonResponse({ error: 'รหัสผ่านใหม่ต้องมีความยาว 8–128 ตัวอักษร' }, 400);
    }

    const { data: targetProfile, error: targetErr } = await admin
      .from('profiles')
      .select('id, email')
      .eq('id', userId)
      .maybeSingle();
    if (targetErr || !targetProfile) {
      return jsonResponse({ error: 'ไม่พบผู้ใช้งานในระบบ' }, 404);
    }

    const { error: updateErr } = await admin.auth.admin.updateUserById(userId, {
      password,
      email_confirm: true,
    });
    if (updateErr) {
      return jsonResponse(
        { error: `ตั้งรหัสผ่านใหม่ไม่สำเร็จ: ${updateErr.message}` },
        400,
      );
    }

    await admin.from('audit_logs').insert({
      module: 'profiles',
      entity_id: userId,
      action: 'UPDATE',
      actor_id: caller.id,
      new_value: { password_reset_by_admin: true, email: targetProfile.email },
    });

    return jsonResponse({ ok: true });
  }

  // ── Action 3: List Auth account statuses (banned / last sign-in) ────────────
  if (action === 'list_auth_status') {
    if (!hasGrant(grants, 'roles', 'manage') || !hasGrant(grants, 'profiles', 'view')) {
      return jsonResponse({ error: 'คุณไม่มีสิทธิ์ดูสถานะบัญชีผู้ใช้งาน' }, 403);
    }

    const statuses: Record<
      string,
      { banned: boolean; banned_until: string | null; last_sign_in_at: string | null }
    > = {};
    const nowMs = Date.now();
    let page = 1;
    const perPage = 1000;
    while (page <= 20) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
      if (error) {
        return jsonResponse({ error: `โหลดสถานะบัญชีไม่สำเร็จ: ${error.message}` }, 500);
      }
      const users = data?.users ?? [];
      for (const u of users) {
        const bannedUntil = u.banned_until ?? null;
        const banned = Boolean(bannedUntil && new Date(bannedUntil).getTime() > nowMs);
        statuses[u.id] = {
          banned,
          banned_until: bannedUntil,
          last_sign_in_at: u.last_sign_in_at ?? null,
        };
      }
      if (users.length < perPage) break;
      page++;
    }

    return jsonResponse({ ok: true, statuses });
  }

  // ── Action 4: Ban / unban (disable / enable) an Auth user account ───────────
  if (action === 'set_ban') {
    if (!hasGrant(grants, 'roles', 'manage') || !hasGrant(grants, 'profiles', 'update')) {
      return jsonResponse(
        { error: 'คุณไม่มีสิทธิ์ระงับหรือเปิดใช้งานบัญชีผู้ใช้งาน (ต้องเป็นผู้ดูแลระบบสูงสุด)' },
        403,
      );
    }

    const userId = String(body.user_id ?? '').trim();
    const banned = body.banned === true;
    if (!UUID_RE.test(userId)) {
      return jsonResponse({ error: 'รหัสผู้ใช้งานไม่ถูกต้อง' }, 400);
    }
    if (userId === caller.id && banned) {
      return jsonResponse({ error: 'ไม่สามารถระงับบัญชีของตนเองได้' }, 400);
    }

    const { data: targetProfile, error: targetErr } = await admin
      .from('profiles')
      .select('id, email')
      .eq('id', userId)
      .maybeSingle();
    if (targetErr || !targetProfile) {
      return jsonResponse({ error: 'ไม่พบผู้ใช้งานในระบบ' }, 404);
    }

    const { data: updated, error: updateErr } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: banned ? '876000h' : 'none',
    });
    if (updateErr) {
      return jsonResponse(
        {
          error: `${banned ? 'ระงับบัญชี' : 'เปิดใช้งานบัญชี'}ไม่สำเร็จ: ${updateErr.message}`,
        },
        400,
      );
    }

    await admin.from('audit_logs').insert({
      module: 'profiles',
      entity_id: userId,
      action: 'UPDATE',
      actor_id: caller.id,
      new_value: { account_banned: banned, email: targetProfile.email },
    });

    return jsonResponse({
      ok: true,
      banned,
      banned_until: updated.user?.banned_until ?? null,
    });
  }

  return jsonResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
});
