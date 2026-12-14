// Supabase Edge Function: Windows Inventory Agent & LAN Discovery Ingest
// Deploy: supabase functions deploy agent-ingest --no-verify-jwt (secured with AGENT_INGEST_TOKEN)

import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-agent-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const ALLOWED_IT_TYPES = new Set([
  'Desktop',
  'Laptop',
  'Server',
  'Printer',
  'Monitor',
  'Network Device',
  'Access Point',
  'Switch',
  'Router',
  'UPS',
  'Mobile Device',
  'Tablet',
  'Other',
]);

function constantTimeEqual(a: string | null, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < b.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normalizeMac(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/-/g, ':').toUpperCase();
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned) ? cleaned : null;
}

function normalizePrivateIp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const ip = raw.trim();
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  const [a, b] = parts;
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
    ? ip
    : null;
}

function clip(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return s ? s.slice(0, max) : null;
}

function escapeIlike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function buildFingerprint(d: Record<string, unknown>, mac: string | null, ip: string | null): string | null {
  const serial = clip(d.serial_number, 120) ?? '';
  if (serial && !/^(to be filled|default|none|0+|n\/a)/i.test(serial)) {
    return 'sn:' + serial.toUpperCase();
  }
  if (mac) return 'mac:' + mac;
  const host = clip(d.hostname, 120) ?? '';
  if (host) return 'host:' + host.toUpperCase();
  return ip ? 'ip:' + ip : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedToken = Deno.env.get('AGENT_INGEST_TOKEN')?.trim();
  if (!expectedToken || !constantTimeEqual(req.headers.get('x-agent-token'), expectedToken)) {
    return jsonResponse({ error: 'Unauthorized agent token' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ error: 'Server misconfigured' }, 500);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  const rawList: Record<string, unknown>[] = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { devices?: unknown }).devices)
      ? ((body as { devices: Record<string, unknown>[] }).devices)
      : body && typeof body === 'object'
        ? [body as Record<string, unknown>]
        : [];

  if (!rawList.length || rawList.length > 500) {
    return jsonResponse({ error: 'Expected 1 to 500 devices' }, 400);
  }

  let processed = 0;
  let failed = 0;
  for (const item of rawList) {
    if (!item || typeof item !== 'object') {
      failed++;
      continue;
    }
    const mac = normalizeMac(item.mac_address);
    const ip = normalizePrivateIp(item.ip_address);
    const fingerprint = buildFingerprint(item, mac, ip);
    if (!fingerprint) {
      failed++;
      continue;
    }

    const serial = clip(item.serial_number, 120);
    const hostname = clip(item.hostname, 120);

    // Match existing asset by priority: Serial Number -> MAC Address -> Hostname
    let matchedAssetId: string | null = null;
    if (serial) {
      const { data } = await admin.from('assets').select('id').ilike('serial_number', escapeIlike(serial)).limit(1);
      if (data?.[0]?.id) matchedAssetId = data[0].id;
    }
    if (!matchedAssetId && mac) {
      const { data } = await admin.from('assets').select('id').ilike('mac_address', escapeIlike(mac)).limit(1);
      if (data?.[0]?.id) matchedAssetId = data[0].id;
    }
    if (!matchedAssetId && hostname) {
      const { data } = await admin.from('assets').select('id').ilike('hostname', escapeIlike(hostname)).limit(1);
      if (data?.[0]?.id) matchedAssetId = data[0].id;
    }

    const rawType = clip(item.it_type, 40);
    const safeItType = rawType && ALLOWED_IT_TYPES.has(rawType) ? rawType : 'Desktop';
    const safeSoftware = Array.isArray(item.installed_software)
      ? item.installed_software
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && (s as Record<string, unknown>).name))
          .slice(0, 200)
          .map((s) => ({
            name: clip(s.name, 140) ?? '',
            version: clip(s.version, 60),
            publisher: clip(s.publisher, 120),
          }))
          .filter((s) => s.name)
      : [];

    const nowIso = new Date().toISOString();
    const record = {
      source:
        item.source === 'lan_scan'
          ? 'lan_scan'
          : item.source === 'json_upload'
            ? 'json_upload'
            : 'windows_agent',
      fingerprint,
      hostname,
      ip_address: ip,
      mac_address: mac,
      serial_number: serial,
      manufacturer: clip(item.manufacturer, 120),
      model: clip(item.model, 120),
      it_type: safeItType,
      operating_system: clip(item.operating_system, 140),
      os_version: clip(item.os_version, 80),
      cpu: clip(item.cpu, 140),
      ram: clip(item.ram, 60),
      storage: clip(item.storage, 140),
      gpu: clip(item.gpu, 140),
      domain: clip(item.domain, 120),
      antivirus: clip(item.antivirus, 140),
      logged_in_user: clip(item.logged_in_user, 120),
      open_ports: clip(item.open_ports, 120),
      installed_software: safeSoftware,
      matched_asset_id: matchedAssetId,
      last_seen_at: nowIso,
    };

    const { error } = await admin
      .from('discovered_devices')
      .upsert(record, { onConflict: 'fingerprint', ignoreDuplicates: false });
    if (!error) {
      processed++;
      if (matchedAssetId) {
        await admin.from('assets').update({ last_seen_at: nowIso }).eq('id', matchedAssetId);
      }
    } else {
      failed++;
    }
  }

  return jsonResponse({ ok: true, received: processed, failed }, 200);
});
