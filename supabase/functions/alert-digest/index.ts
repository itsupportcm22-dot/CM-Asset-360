// Supabase Edge Function: Daily / Real-time Alert Digest (LINE Messaging API, Webhook, Email)
// Deploy with: supabase functions deploy alert-digest --no-verify-jwt (protect with ALERT_CRON_SECRET)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

type AlertRow = {
  kind: string;
  name: string;
  detail?: string;
};

const kindThai: Record<string, string> = {
  'PM overdue': 'บำรุงรักษาเกินกำหนด',
  'PM due': 'ถึงกำหนดบำรุงรักษา',
  'Low stock': 'สต็อกอะไหล่ต่ำ',
  'Warranty expiring': 'ประกันใกล้หมดอายุ',
  'License expiring': 'สิทธิ์ซอฟต์แวร์ใกล้หมดอายุ',
  'Contract expiring': 'สัญญาใกล้หมดอายุ',
  'SLA breached': 'ใบงานเกินกำหนด SLA',
  'SLA near breach': 'ใบงานใกล้เกินกำหนด SLA',
};

function constantTimeEqual(a: string | null, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < b.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function formatDigestMessage(alerts: AlertRow[], appUrl: string): string {
  const grouped = new Map<string, string[]>();
  for (const a of alerts) {
    const label = kindThai[a.kind] ?? a.kind;
    const list = grouped.get(label) ?? [];
    list.push(a.name);
    grouped.set(label, list);
  }
  const lines = [`[CM Asset 360] สรุปการแจ้งเตือน (${alerts.length} รายการ)`];
  for (const [label, names] of grouped.entries()) {
    const preview = names.slice(0, 5).join(', ') + (names.length > 5 ? ` (+${names.length - 5})` : '');
    lines.push(`• ${label} (${names.length}): ${preview}`);
  }
  if (appUrl) lines.push(`\nเปิดดูรายละเอียด: ${appUrl.replace(/\/$/, '')}/notifications`);
  return lines.join('\n');
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Fail-closed: require ALERT_CRON_SECRET to be configured and match in constant time.
  const cronSecret = Deno.env.get('ALERT_CRON_SECRET')?.trim();
  if (!cronSecret || !constantTimeEqual(req.headers.get('x-cron-secret'), cronSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ error: 'Missing Supabase credentials' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const admin = createClient(supabaseUrl, serviceKey);

  // Use Asia/Bangkok local calendar dates (UTC+7) so Thailand daily digests match business dates.
  const bkkDateString = (offsetDays = 0): string => {
    const dt = new Date(Date.now() + 7 * 3600000 + offsetDays * 86400000);
    return dt.toISOString().slice(0, 10);
  };
  const settingInt = (rows: { name?: string; value?: string }[] | null, key: string, fallback: number) => {
    const raw = rows?.find((r) => r.name === key)?.value;
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  };

  const { data: settingsRows } = await admin
    .from('system_settings')
    .select('name,value')
    .in('name', ['warranty_warning_days', 'license_warning_days']);
  const warrantyDays = settingInt(settingsRows, 'warranty_warning_days', 30);
  const licenseDays = settingInt(settingsRows, 'license_warning_days', 30);

  const today = bkkDateString(0);
  const soon7 = bkkDateString(7);
  const warrantySoon = bkkDateString(warrantyDays);
  const licenseSoon = bkkDateString(licenseDays);

  const [pmRes, stockRes, warRes, licRes, contractRes, woRes] = await Promise.all([
    admin.from('pm_plans').select('name,next_maintenance').eq('active', true).lte('next_maintenance', soon7),
    admin.from('low_stock_parts').select('name,quantity,minimum_quantity'),
    admin.from('warranty_overview').select('name,asset_code,end_date').gte('end_date', today).lte('end_date', warrantySoon),
    admin.from('software_licenses').select('name,expiration_date').gte('expiration_date', today).lte('expiration_date', licenseSoon),
    admin.from('contracts').select('name,end_date,warning_days').gte('end_date', today),
    admin.from('work_orders').select('code,created_at,started_at,response_hours,resolution_hours,status').not('status', 'in', '("Completed","Verified","Closed","Cancelled")'),
  ]);

  const alerts: AlertRow[] = [];
  for (const p of pmRes.data ?? []) {
    alerts.push({
      kind: String(p.next_maintenance) < today ? 'PM overdue' : 'PM due',
      name: String(p.name),
    });
  }
  for (const s of stockRes.data ?? []) {
    alerts.push({ kind: 'Low stock', name: `${s.name} (เหลือ ${s.quantity}/${s.minimum_quantity})` });
  }
  for (const w of warRes.data ?? []) {
    alerts.push({ kind: 'Warranty expiring', name: String(w.name ?? w.asset_code) });
  }
  for (const l of licRes.data ?? []) {
    alerts.push({ kind: 'License expiring', name: String(l.name) });
  }
  for (const c of contractRes.data ?? []) {
    const warn = Number(c.warning_days) > 0 ? Number(c.warning_days) : 30;
    if (c.end_date && String(c.end_date) <= bkkDateString(warn)) {
      alerts.push({ kind: 'Contract expiring', name: String(c.name) });
    }
  }
  const nowMs = Date.now();
  for (const wo of woRes.data ?? []) {
    const res = Number(wo.resolution_hours ?? 48);
    const resp = Number(wo.response_hours ?? 24);
    const target = wo.started_at ? res : Math.min(resp, res);
    const elapsedHrs = (nowMs - new Date(String(wo.created_at)).getTime()) / 3600000;
    if (elapsedHrs > target) alerts.push({ kind: 'SLA breached', name: String(wo.code) });
    else if (elapsedHrs > target * 0.8) alerts.push({ kind: 'SLA near breach', name: String(wo.code) });
  }

  if (!alerts.length) {
    return new Response(JSON.stringify({ sent: false, reason: 'No active alerts' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const appUrl = Deno.env.get('APP_PUBLIC_URL') ?? '';
  const text = formatDigestMessage(alerts, appUrl);
  const deliveries: Record<string, string> = {};

  // 1) LINE Messaging API Push (Official replacement for discontinued LINE Notify)
  const lineToken = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN');
  const lineTarget = Deno.env.get('LINE_TARGET_ID'); // Group ID or User ID
  if (lineToken && lineTarget) {
    try {
      const res = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${lineToken}`,
        },
        body: JSON.stringify({ to: lineTarget, messages: [{ type: 'text', text }] }),
      });
      deliveries.line = res.ok ? 'ok' : `error:${res.status}`;
    } catch {
      deliveries.line = 'error:timeout';
    }
  }

  // 2) Generic Webhook (Microsoft Teams / Slack / Google Chat)
  const webhookUrl = Deno.env.get('ALERT_WEBHOOK_URL');
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      deliveries.webhook = res.ok ? 'ok' : `error:${res.status}`;
    } catch {
      deliveries.webhook = 'error:timeout';
    }
  }

  // 3) Email via Resend API
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const emailTo = Deno.env.get('ALERT_EMAIL_TO');
  const emailFrom = Deno.env.get('ALERT_EMAIL_FROM') ?? 'CM Asset 360 <alerts@example.com>';
  if (resendKey && emailTo) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from: emailFrom,
          to: emailTo.split(',').map((s) => s.trim()).filter(Boolean),
          subject: `[CM Asset 360] แจ้งเตือนระบบ ${alerts.length} รายการ`,
          text,
        }),
      });
      deliveries.email = res.ok ? 'ok' : `error:${res.status}`;
    } catch {
      deliveries.email = 'error:timeout';
    }
  }

  return new Response(JSON.stringify({ sent: true, count: alerts.length, deliveries }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
