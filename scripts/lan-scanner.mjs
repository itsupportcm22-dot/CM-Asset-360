import os from 'node:os';
import net from 'node:net';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  OUI_VENDORS,
  PRINTER_VENDORS,
  NETWORK_VENDORS,
  probeSnmp,
  extractDeviceInfoFromSnmp,
  probeNetbios,
  probeHttpBanner,
} from './lan-deep-probes.mjs';

const execFileAsync = promisify(execFile);
const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const inboxPath = path.join(os.tmpdir(), 'cm-asset-360-lan-inbox.json');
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

let activeScans = 0;
let activePings = 0;
let activeLocalCollect = 0;
let inboxLock = Promise.resolve();

function timingSafeTokenEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAllowedClientAddress(rawAddress) {
  if (!rawAddress) return false;
  const addr = String(rawAddress).replace(/^::ffff:/, '').trim();
  if (addr === '127.0.0.1' || addr === '::1' || addr === 'localhost') return true;
  return isPrivateIpv4(addr);
}

function isAllowedSameOriginRequest(req, requireJsonBody = false) {
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
  if (fetchSite && !['same-origin', 'same-site', 'none'].includes(fetchSite)) {
    return false;
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originUrl = new URL(String(origin));
      const host = String(req.headers.host ?? '').toLowerCase();
      if (host && originUrl.host.toLowerCase() !== host) {
        return false;
      }
    } catch {
      return false;
    }
  }
  if (requireJsonBody) {
    const contentLength = Number(req.headers['content-length'] ?? 0);
    const hasBody = contentLength > 0 || Boolean(req.headers['transfer-encoding']);
    const ct = String(req.headers['content-type'] ?? '').toLowerCase();
    if (hasBody && !ct.includes('application/json')) {
      return false;
    }
  }
  return true;
}

export function normalizeMac(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/-/g, ':').toUpperCase();
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned) ? cleaned : null;
}

export function vendorFromMac(mac) {
  const norm = normalizeMac(mac);
  if (!norm) return null;
  return OUI_VENDORS[norm.slice(0, 8)] ?? null;
}

function ipToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function intToIp(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function parsePrivateCidr(cidr) {
  const text = String(cidr ?? '').trim();
  const [ipStr, prefixStr = '24'] = text.split('/');
  const baseInt = ipToInt(ipStr);
  const prefix = Number(prefixStr);
  if (baseInt === null || !Number.isInteger(prefix) || prefix < 22 || prefix > 30) {
    throw new Error('กรุณาระบุช่วง Private Subnet ที่ถูกต้อง เช่น 192.168.1.0/24 (รองรับ /22 ถึง /30)');
  }
  if (!isPrivateIpv4(ipStr)) {
    throw new Error('อนุญาตให้สแกนเฉพาะวง Private LAN (10.x, 172.16-31.x, 192.168.x) เท่านั้น');
  }
  const mask = prefix === 0 ? 0 : (~((1 << (32 - prefix)) - 1)) >>> 0;
  const network = (baseInt & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const ips = [];
  for (let cur = network + 1; cur < broadcast; cur++) {
    ips.push(intToIp(cur >>> 0));
  }
  return { cidr: `${intToIp(network)}/${prefix}`, ips };
}

export function detectLocalSubnets() {
  const ifaces = os.networkInterfaces();
  const seen = new Set();
  const subnets = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal || !isPrivateIpv4(info.address)) continue;
      const cidr = info.cidr || `${info.address}/24`;
      try {
        const parsed = parsePrivateCidr(cidr);
        if (!seen.has(parsed.cidr)) {
          seen.add(parsed.cidr);
          subnets.push({
            interface: name,
            ip: info.address,
            mac: normalizeMac(info.mac),
            cidr: parsed.cidr,
            hostCount: parsed.ips.length,
          });
        }
      } catch {
        // Fallback to /24 around host IP if mask is wider than /22
        const fallback = info.address.split('.').slice(0, 3).join('.') + '.0/24';
        if (!seen.has(fallback)) {
          seen.add(fallback);
          subnets.push({
            interface: name,
            ip: info.address,
            mac: normalizeMac(info.mac),
            cidr: fallback,
            hostCount: 254,
          });
        }
      }
    }
  }
  // Prioritize real Ethernet / Wi-Fi corporate LAN adapters ahead of WSL / Hyper-V / Virtual switches.
  subnets.sort((a, b) => {
    const isVirtual = (name) => /vethernet|wsl|hyper-v|vmware|virtual|docker|loopback|tailscale|vpn/i.test(name);
    return Number(isVirtual(a.interface)) - Number(isVirtual(b.interface));
  });
  return subnets;
}

function probePort(ip, port, timeoutMs = 260) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, ip);
  });
}

async function pingHost(ip) {
  const args = process.platform === 'win32' ? ['-n', '1', '-w', '350', ip] : ['-c', '1', '-W', '1', ip];
  const t0 = Date.now();
  try {
    const { stdout } = await execFileAsync('ping', args, { timeout: 1300, windowsHide: true });
    // Extract exact RTT latency (e.g. "time=2ms", "time<1ms", "time=0.42 ms")
    const m = stdout.match(/time[=<]\s*([\d.]+)\s*ms/i);
    const latencyMs = m ? Math.max(1, Math.round(Number(m[1]))) : Math.max(1, Date.now() - t0);
    return { ok: true, latencyMs };
  } catch {
    return { ok: false, latencyMs: null };
  }
}

export async function pingHosts(rawIps) {
  const unique = [...new Set((Array.isArray(rawIps) ? rawIps : []).map((x) => String(x ?? '').trim()))]
    .filter((ip) => isPrivateIpv4(ip))
    .slice(0, 256);

  const results = await mapLimit(unique, 32, async (ip) => {
    const ping = await pingHost(ip);
    if (ping.ok) {
      return { ip, online: true, latencyMs: ping.latencyMs, method: 'icmp' };
    }
    // Fallback TCP check for Windows hosts with ICMP echo blocked by firewall (SMB / RDP / RPC)
    const t0 = Date.now();
    const tcpHits = await Promise.all([445, 3389, 135].map((p) => probePort(ip, p, 260)));
    if (tcpHits.some(Boolean)) {
      return { ip, online: true, latencyMs: Math.max(1, Date.now() - t0), method: 'tcp' };
    }
    return { ip, online: false, latencyMs: null, method: null };
  });

  return { checkedAt: new Date().toISOString(), results };
}

async function readArpTable() {
  const map = new Map();
  try {
    const { stdout } = await execFileAsync('arp', ['-a'], { timeout: 4000, windowsHide: true });
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F]{2}[:-](?:[0-9a-fA-F]{2}[:-]){4}[0-9a-fA-F]{2})/);
      if (m) {
        const ip = m[1];
        const mac = normalizeMac(m[2]);
        if (mac && mac !== 'FF:FF:FF:FF:FF:FF' && !mac.startsWith('01:00:5E')) {
          map.set(ip, mac);
        }
      }
    }
  } catch {
    // ARP command unavailable; continue with IP/hostname discovery.
  }
  return map;
}

async function resolveHostname(ip) {
  try {
    const names = await Promise.race([
      dns.promises.reverse(ip),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 600)),
    ]);
    return Array.isArray(names) && names[0] ? String(names[0]).replace(/\.$/, '') : null;
  } catch {
    return null;
  }
}

function classifyDevice(ports, vendor, hostname, hints = {}) {
  if (hints.snmpType) return hints.snmpType;
  if (hints.httpType) return hints.httpType;
  const portSet = new Set(ports);
  const hostLower = String(hostname ?? '').toLowerCase();
  if (
    portSet.has(9100) ||
    portSet.has(631) ||
    (vendor && PRINTER_VENDORS.has(vendor)) ||
    /printer|prn|zebra|laserjet|brother|epson|canon|ricoh|kyocera/.test(hostLower)
  ) {
    return 'Printer';
  }
  if (vendor === 'APC' || vendor === 'Eaton' || /\bups\b/.test(hostLower)) return 'UPS';
  if (vendor && NETWORK_VENDORS.has(vendor)) {
    if (/ap|wifi|wlan|unifi/.test(hostLower)) return 'Access Point';
    if (/gw|router|fw|firewall|mikrotik/.test(hostLower)) return 'Router';
    return 'Switch';
  }
  if (portSet.has(445) || portSet.has(3389) || portSet.has(135) || hints.hasNetbios) {
    if (/srv|server|dc\d|sql|nas|ad\d|erp|db\d|intranet|backup/.test(hostLower)) return 'Server';
    if (/nb|laptop|thinkpad|latitude|elitebook|probook|book/.test(hostLower)) return 'Laptop';
    return 'Desktop';
  }
  if (vendor === 'Synology' || vendor === 'QNAP' || (portSet.has(22) && (portSet.has(80) || portSet.has(443)))) {
    return 'Server';
  }
  if (vendor === 'Apple') return 'Laptop';
  return 'Other';
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

export async function scanLanSubnet(cidr, options = {}) {
  const { cidr: normalizedCidr, ips } = parsePrivateCidr(cidr);
  const snmpCommunity =
    typeof options.snmpCommunity === 'string' && options.snmpCommunity.trim()
      ? options.snmpCommunity.trim().slice(0, 64)
      : 'public';
  const deepWindows = Boolean(options.deepWindows);
  const startedAt = Date.now();
  const localIfaces = os.networkInterfaces();
  const selfByIp = new Map();
  for (const list of Object.values(localIfaces)) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        selfByIp.set(info.address, normalizeMac(info.mac));
      }
    }
  }

  // Step 1: Fast ping + TCP probe sweep (includes IPP 631 for printers & RPC 135 for Windows WMI).
  const active = [];
  const fullProbePorts = [445, 3389, 135, 9100, 631, 22, 80, 443, 8080];
  const fallbackPorts = [445, 3389, 135, 9100, 631, 80, 443];
  await mapLimit(ips, 36, async (ip) => {
    const ping = await pingHost(ip);
    if (ping.ok) {
      const open = (
        await Promise.all(fullProbePorts.map(async (p) => ((await probePort(ip, p, 240)) ? p : null)))
      ).filter(Boolean);
      active.push({ ip, openPorts: open });
      return;
    }
    // Check Windows SMB/RDP/WMI or Printer/Web ports even if ICMP ping is blocked by firewall.
    const quick = (
      await Promise.all(fallbackPorts.map(async (p) => ((await probePort(ip, p, 220)) ? p : null)))
    ).filter(Boolean);
    if (quick.length > 0) active.push({ ip, openPorts: quick });
  });

  // Step 2: Harvest ARP table for MAC addresses.
  const arpMap = await readArpTable();

  // Also include any ARP neighbors inside the target CIDR that responded at L2.
  const activeIpSet = new Set(active.map((a) => a.ip));
  const ipSet = new Set(ips);
  for (const ip of arpMap.keys()) {
    if (ipSet.has(ip) && !activeIpSet.has(ip)) {
      active.push({ ip, openPorts: [] });
      activeIpSet.add(ip);
    }
  }

  // Step 3: Deep Protocol Fingerprinting (SNMP + HTTP/IPP Banner + NetBIOS + DNS + Expanded OUI).
  let snmpEnriched = 0;
  let httpEnriched = 0;
  let netbiosEnriched = 0;
  let windowsDeepAttempted = 0;
  let windowsDeepSucceeded = 0;

  const devices = await mapLimit(active, 18, async ({ ip, openPorts }) => {
    const isSelf = selfByIp.has(ip);
    const [dnsHost, netbios, snmpRaw, httpInfo] = await Promise.all([
      isSelf ? Promise.resolve(os.hostname()) : resolveHostname(ip),
      isSelf ? Promise.resolve(null) : probeNetbios(ip, 550),
      isSelf ? Promise.resolve(null) : probeSnmp(ip, snmpCommunity, 650),
      !isSelf && openPorts.some((p) => [80, 443, 631, 8080].includes(p))
        ? probeHttpBanner(ip, openPorts, 850)
        : Promise.resolve(null),
    ]);

    const snmpInfo = extractDeviceInfoFromSnmp(snmpRaw);
    if (snmpInfo && (snmpInfo.model || snmpInfo.manufacturer || snmpInfo.serialNumber)) snmpEnriched++;
    if (httpInfo && (httpInfo.model || httpInfo.manufacturer)) httpEnriched++;
    if (netbios?.hostname) netbiosEnriched++;

    const mac = selfByIp.get(ip) ?? arpMap.get(ip) ?? normalizeMac(netbios?.mac) ?? null;
    const hostname =
      (isSelf ? os.hostname() : null) ??
      netbios?.hostname ??
      snmpInfo?.hostname ??
      dnsHost ??
      null;
    const manufacturer =
      snmpInfo?.manufacturer ?? httpInfo?.manufacturer ?? vendorFromMac(mac) ?? null;
    const model = snmpInfo?.model ?? httpInfo?.model ?? null;
    const serialNumber = snmpInfo?.serialNumber ?? null;
    const itType = classifyDevice(openPorts, manufacturer, hostname, {
      snmpType: snmpInfo?.deviceTypeHint,
      httpType: httpInfo?.deviceTypeHint,
      hasNetbios: Boolean(netbios?.hostname),
    });

    const now = new Date().toISOString();
    const isWinCandidate =
      !isSelf &&
      ['Desktop', 'Laptop', 'Server'].includes(itType) &&
      (openPorts.includes(445) ||
        openPorts.includes(3389) ||
        openPorts.includes(135) ||
        Boolean(netbios?.hostname));

    const baseDevice = {
      source: 'lan_scan',
      fingerprint: serialNumber
        ? `sn:${serialNumber.toUpperCase()}`
        : mac
          ? `mac:${mac}`
          : hostname
            ? `host:${hostname.toUpperCase()}`
            : `ip:${ip}`,
      ip_address: ip,
      mac_address: mac,
      hostname,
      manufacturer,
      model,
      serial_number: serialNumber,
      it_type: itType,
      operating_system:
        openPorts.includes(445) || openPorts.includes(3389) || openPorts.includes(135) || netbios?.hostname
          ? 'Windows'
          : null,
      os_version: null,
      cpu: null,
      ram: null,
      storage: null,
      gpu: null,
      domain: netbios?.domain ?? null,
      antivirus: null,
      logged_in_user: null,
      open_ports: openPorts.join(', ') || null,
      installed_software: [],
      last_seen_at: now,
      _isSelf: isSelf,
      _isWinCandidate: isWinCandidate,
    };

    return baseDevice;
  });

  // Step 4: Deep Windows Hardware/OS Collection (always enrich local PC first + remote WMI/WinRM when enabled).
  const deepTargets = devices
    .filter((d) => d._isSelf || (deepWindows && process.platform === 'win32' && d._isWinCandidate))
    .sort((a, b) => Number(b._isSelf) - Number(a._isSelf));
  if (deepTargets.length > 0) {
    await mapLimit(deepTargets.slice(0, 40), 8, async (dev) => {
      if (dev._isSelf) {
        try {
          const localSpecs = await collectLocalMachine();
          Object.assign(dev, {
            ...localSpecs,
            source: 'windows_agent',
            open_ports: dev.open_ports,
          });
          windowsDeepSucceeded++;
        } catch {
          // Keep network-discovered fields if local PowerShell collection fails.
        }
        return;
      }
      windowsDeepAttempted++;
      try {
        const remoteSpecs = await collectRemoteMachine(
          dev.ip_address,
          options.username,
          options.password,
          6500,
        );
        Object.assign(dev, {
          ...remoteSpecs,
          source: 'windows_agent',
          ip_address: remoteSpecs.ip_address || dev.ip_address,
          mac_address: remoteSpecs.mac_address || dev.mac_address,
          open_ports: dev.open_ports,
        });
        windowsDeepSucceeded++;
      } catch {
        // Target PC may have Firewall/WinRM/WMI blocked; keep NetBIOS/ARP/OUI details cleanly.
      }
    });
  }

  for (const d of devices) {
    delete d._isSelf;
    delete d._isWinCandidate;
  }

  devices.sort((a, b) => (ipToInt(a.ip_address) ?? 0) - (ipToInt(b.ip_address) ?? 0));
  return {
    cidr: normalizedCidr,
    scannedHosts: ips.length,
    durationMs: Date.now() - startedAt,
    stats: {
      totalFound: devices.length,
      snmpEnriched,
      httpEnriched,
      netbiosEnriched,
      windowsDeepAttempted,
      windowsDeepSucceeded,
    },
    devices,
  };
}

// Collect full hardware/OS/software inventory of the current Windows machine via PowerShell CIM.
export async function collectLocalMachine() {
  if (process.platform !== 'win32') {
    const subnets = detectLocalSubnets();
    const primary = subnets[0];
    return {
      source: 'windows_agent',
      fingerprint: primary?.mac ? `mac:${primary.mac}` : `host:${os.hostname()}`,
      hostname: os.hostname(),
      ip_address: primary?.ip ?? null,
      mac_address: primary?.mac ?? null,
      serial_number: null,
      manufacturer: null,
      model: null,
      it_type: 'Desktop',
      operating_system: `${os.type()} ${os.release()}`,
      os_version: os.release(),
      cpu: os.cpus()[0]?.model ?? null,
      ram: `${Math.round(os.totalmem() / 1073741824)} GB`,
      storage: null,
      gpu: null,
      domain: null,
      antivirus: null,
      logged_in_user: os.userInfo().username,
      open_ports: null,
      installed_software: [],
      last_seen_at: new Date().toISOString(),
    };
  }

  const scriptPath = path.join(scriptsDir, 'collect-windows-asset.ps1');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-JsonOnly'],
    { timeout: 25000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  );
  const parsed = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
  const device = Array.isArray(parsed) ? parsed[0] : parsed;
  return sanitizeAgentPayload(device);
}

export function validateRemoteTarget(raw) {
  const target = String(raw ?? '').trim();
  if (!target) throw new Error('กรุณาระบุ IP หรือชื่อเครื่องคอมพิวเตอร์ (Hostname)');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(target)) {
    if (target !== '127.0.0.1' && !isPrivateIpv4(target)) {
      throw new Error('อนุญาตให้ดึงสเปกเฉพาะ IP วง Private LAN (10.x, 172.16-31.x, 192.168.x) เท่านั้น');
    }
    return target;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(target)) {
    throw new Error('รูปแบบชื่อเครื่อง (Hostname) ไม่ถูกต้อง');
  }
  return target;
}

function isSelfTarget(target) {
  const lower = target.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === os.hostname().toLowerCase()) {
    return true;
  }
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && info.address === target) return true;
    }
  }
  return false;
}

// Collect full hardware/OS/software inventory from another Windows PC over WinRM / WMI (DCOM).
export async function collectRemoteMachine(rawTarget, username, password, timeoutMs = 30000) {
  const target = validateRemoteTarget(rawTarget);
  if (isSelfTarget(target)) {
    return collectLocalMachine();
  }
  if (process.platform !== 'win32') {
    throw new Error('การดึงสเปกเครื่องอื่นผ่าน WinRM/WMI รองรับเมื่อรันเซิร์ฟเวอร์บน Windows');
  }

  const scriptPath = path.join(scriptsDir, 'collect-windows-asset.ps1');
  const env = { ...process.env };
  const cleanUser = typeof username === 'string' ? username.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';
  if (cleanUser && cleanPass) {
    env.CM_REMOTE_USER = cleanUser;
    env.CM_REMOTE_PASS = cleanPass;
  } else {
    delete env.CM_REMOTE_USER;
    delete env.CM_REMOTE_PASS;
  }

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-Computers',
        target,
        '-JsonOnly',
      ],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env },
    );
    const cleaned = stdout.replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      throw new Error(`ไม่ได้รับข้อมูลจากเครื่อง ${target}`);
    }
    const parsed = JSON.parse(cleaned);
    const device = Array.isArray(parsed)
      ? parsed[0]
      : Array.isArray(parsed?.devices)
        ? parsed.devices[0]
        : parsed;
    if (!device) {
      throw new Error(`ไม่พบข้อมูลสเปกจากเครื่อง ${target}`);
    }
    return sanitizeAgentPayload(device);
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim() : '';
    if (detail.includes('REMOTE_COLLECT_FAILED')) {
      throw new Error(
        `ไม่สามารถดึงสเปกจาก ${target} ผ่าน WinRM ได้ กรุณาตรวจสอบว่าเครื่องเปิดอยู่ เปิด Enable-PSRemoting และสิทธิ์ผู้ดูแลระบบถูกต้อง (หรือใช้วิธี Agent / ไฟล์ JSON แทน)`,
      );
    }
    throw new Error(
      err instanceof Error
        ? err.message
        : `ไม่สามารถดึงสเปกจาก ${target} ได้ กรุณาตรวจสอบการเชื่อมต่อเครือข่ายและสิทธิ์ WinRM`,
    );
  }
}

export function sanitizeAgentPayload(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('ข้อมูลเครื่องที่ส่งมาไม่ถูกต้อง');
  const mac = normalizeMac(raw.mac_address);
  const serial = raw.serial_number ? String(raw.serial_number).trim() : null;
  const hostname = raw.hostname ? String(raw.hostname).trim() : null;
  const ip = raw.ip_address && isPrivateIpv4(String(raw.ip_address).trim()) ? String(raw.ip_address).trim() : null;
  const fingerprint =
    serial && !/^(to be filled|default|none|0+|n\/a)/i.test(serial)
      ? `sn:${serial.toUpperCase()}`
      : mac
        ? `mac:${mac}`
        : hostname
          ? `host:${hostname.toUpperCase()}`
          : ip
            ? `ip:${ip}`
            : null;
  if (!fingerprint) throw new Error('ข้อมูลเครื่องต้องมีอย่างน้อย Serial Number, MAC Address, Hostname หรือ IP');

  const sw = Array.isArray(raw.installed_software)
    ? raw.installed_software
        .filter((s) => s && typeof s === 'object' && s.name)
        .slice(0, 200)
        .map((s) => ({
          name: String(s.name).slice(0, 140),
          version: s.version ? String(s.version).slice(0, 60) : null,
          publisher: s.publisher ? String(s.publisher).slice(0, 120) : null,
        }))
    : [];

  return {
    source: raw.source === 'lan_scan' ? 'lan_scan' : raw.source === 'json_upload' ? 'json_upload' : 'windows_agent',
    fingerprint,
    hostname,
    ip_address: ip,
    mac_address: mac,
    serial_number: serial,
    manufacturer: raw.manufacturer ? String(raw.manufacturer).trim().slice(0, 120) : vendorFromMac(mac),
    model: raw.model ? String(raw.model).trim().slice(0, 120) : null,
    it_type:
      raw.it_type && ALLOWED_IT_TYPES.has(String(raw.it_type).trim())
        ? String(raw.it_type).trim()
        : 'Desktop',
    operating_system: raw.operating_system ? String(raw.operating_system).trim().slice(0, 140) : null,
    os_version: raw.os_version ? String(raw.os_version).trim().slice(0, 80) : null,
    cpu: raw.cpu ? String(raw.cpu).trim().slice(0, 140) : null,
    ram: raw.ram ? String(raw.ram).trim().slice(0, 60) : null,
    storage: raw.storage ? String(raw.storage).trim().slice(0, 140) : null,
    gpu: raw.gpu ? String(raw.gpu).trim().slice(0, 140) : null,
    domain: raw.domain ? String(raw.domain).trim().slice(0, 120) : null,
    antivirus: raw.antivirus ? String(raw.antivirus).trim().slice(0, 140) : null,
    logged_in_user: raw.logged_in_user ? String(raw.logged_in_user).trim().slice(0, 120) : null,
    open_ports: raw.open_ports ? String(raw.open_ports).trim().slice(0, 120) : null,
    installed_software: sw,
    last_seen_at: raw.last_seen_at || new Date().toISOString(),
  };
}

export function readAgentInbox() {
  try {
    if (!fs.existsSync(inboxPath)) return [];
    const parsed = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function upsertAgentInbox(items) {
  const incoming = (Array.isArray(items) ? items : [items]).map(sanitizeAgentPayload);
  const existing = readAgentInbox();
  const byFp = new Map(existing.map((d) => [d.fingerprint, d]));
  for (const item of incoming) {
    byFp.set(item.fingerprint, item);
  }
  const merged = [...byFp.values()].slice(0, 1000);
  const tmp = `${inboxPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmp, inboxPath);
  return incoming.length;
}

function serializeInbox(fn) {
  const next = inboxLock.then(fn);
  inboxLock = next.catch(() => {});
  return next;
}

export function clearAgentInbox() {
  try {
    if (fs.existsSync(inboxPath)) fs.unlinkSync(inboxPath);
  } catch {
    // Ignore cleanup errors.
  }
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        fail(new Error('ข้อมูลขนาดใหญ่เกินกำหนด'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('รูปแบบ JSON ไม่ถูกต้อง'));
      }
    });
    req.on('error', fail);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  res.end(body);
}

// Reusable HTTP middleware for both `scripts/local-server.mjs` and Vite Dev Server!
export async function handleLanApi(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (!url.pathname.startsWith('/api/lan/')) return false;

  // Defense in depth: only accept LAN API calls from loopback or RFC 1918 private networks.
  if (!isAllowedClientAddress(req.socket?.remoteAddress)) {
    sendJson(res, 403, { error: 'อนุญาตให้เข้าถึง LAN API จากเครือข่ายภายในองค์กรเท่านั้น' });
    return true;
  }

  // CSRF protection: reject cross-site browser requests on mutating LAN routes.
  const isMutating = req.method === 'POST' || req.method === 'DELETE' || req.method === 'PUT' || req.method === 'PATCH';
  if (isMutating) {
    const isAgentIngest = url.pathname === '/api/lan/ingest';
    if (!isAllowedSameOriginRequest(req, !isAgentIngest)) {
      sendJson(res, 403, { error: 'ปฏิเสธคำขอข้ามโดเมน (CSRF protection)' });
      return true;
    }
  }

  try {
    if (url.pathname === '/api/lan/interfaces' && req.method === 'GET') {
      sendJson(res, 200, { subnets: detectLocalSubnets(), hostname: os.hostname() });
      return true;
    }

    if (url.pathname === '/api/lan/scan' && req.method === 'POST') {
      if (activeScans >= 1) {
        sendJson(res, 429, { error: 'กำลังสแกนวง LAN อยู่แล้ว กรุณารอให้รอบปัจจุบันเสร็จก่อน' });
        return true;
      }
      const body = await readJsonBody(req);
      const cidr = body.cidr || detectLocalSubnets()[0]?.cidr;
      if (!cidr) {
        sendJson(res, 400, { error: 'ไม่พบวง Private LAN บนเครื่องนี้ กรุณาระบุช่วง CIDR เช่น 192.168.1.0/24' });
        return true;
      }
      activeScans++;
      try {
        const result = await scanLanSubnet(cidr, {
          deepWindows: Boolean(body.deepWindows),
          snmpCommunity: typeof body.snmpCommunity === 'string' ? body.snmpCommunity : 'public',
          username: typeof body.username === 'string' ? body.username : undefined,
          password: typeof body.password === 'string' ? body.password : undefined,
        });
        sendJson(res, 200, result);
      } finally {
        activeScans--;
      }
      return true;
    }

    if (url.pathname === '/api/lan/collect-local' && req.method === 'POST') {
      if (activeLocalCollect >= 1) {
        sendJson(res, 429, { error: 'กำลังดึงข้อมูลสเปกเครื่องนี้อยู่แล้ว กรุณารอสักครู่' });
        return true;
      }
      activeLocalCollect++;
      try {
        const device = await collectLocalMachine();
        sendJson(res, 200, { device });
      } finally {
        activeLocalCollect--;
      }
      return true;
    }

    if (url.pathname === '/api/lan/collect-remote' && req.method === 'POST') {
      if (activeLocalCollect >= 1) {
        sendJson(res, 429, { error: 'กำลังดึงข้อมูลสเปกคอมพิวเตอร์อยู่แล้ว กรุณารอสักครู่' });
        return true;
      }
      const body = await readJsonBody(req);
      activeLocalCollect++;
      try {
        const device = await collectRemoteMachine(body.target, body.username, body.password);
        sendJson(res, 200, { device });
      } finally {
        activeLocalCollect--;
      }
      return true;
    }

    if (url.pathname === '/api/lan/ping-hosts' && req.method === 'POST') {
      if (activePings >= 2) {
        sendJson(res, 429, { error: 'กำลังตรวจเช็กสถานะเครือข่ายอยู่หลายรายการ กรุณารอสักครู่' });
        return true;
      }
      const body = await readJsonBody(req);
      activePings++;
      try {
        const data = await pingHosts(body.ips);
        sendJson(res, 200, data);
      } finally {
        activePings--;
      }
      return true;
    }

    if (url.pathname === '/api/lan/ingest' && req.method === 'POST') {
      const expectedToken = process.env.CM_AGENT_TOKEN?.trim();
      const providedToken = Array.isArray(req.headers['x-agent-token'])
        ? req.headers['x-agent-token'][0]
        : req.headers['x-agent-token'];
      if (expectedToken && !timingSafeTokenEqual(providedToken, expectedToken)) {
        sendJson(res, 401, { error: 'Invalid x-agent-token' });
        return true;
      }
      const body = await readJsonBody(req);
      const items = Array.isArray(body) ? body : body.devices ?? body;
      const count = await serializeInbox(() => upsertAgentInbox(items));
      sendJson(res, 200, { ok: true, received: count });
      return true;
    }

    if (url.pathname === '/api/lan/inbox' && req.method === 'GET') {
      sendJson(res, 200, { devices: readAgentInbox() });
      return true;
    }

    if (url.pathname === '/api/lan/inbox' && req.method === 'DELETE') {
      await serializeInbox(() => clearAgentInbox());
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === '/api/lan/agent-script' && req.method === 'GET') {
      const scriptPath = path.join(scriptsDir, 'collect-windows-asset.ps1');
      const content = fs.readFileSync(scriptPath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="collect-windows-asset.ps1"',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(content);
      return true;
    }

    sendJson(res, 404, { error: 'Not found' });
    return true;
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : 'LAN scan failed' });
    return true;
  }
}
