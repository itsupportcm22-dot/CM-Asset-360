import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';

// Expanded Enterprise MAC OUI database (first 3 octets, uppercase colon-separated)
export const OUI_VENDORS = {
  // Dell
  '00:14:22': 'Dell', '14:FE:B5': 'Dell', '18:03:73': 'Dell', '18:66:DA': 'Dell',
  '24:B6:FD': 'Dell', '34:17:EB': 'Dell', '44:A8:42': 'Dell', '50:9A:4C': 'Dell',
  '54:9F:35': 'Dell', '64:00:6A': 'Dell', '74:86:7A': 'Dell', '84:7B:EB': 'Dell',
  '90:B1:1C': 'Dell', 'B0:83:FE': 'Dell', 'B8:2A:72': 'Dell', 'C8:F7:50': 'Dell',
  'D4:BE:D9': 'Dell', 'E4:43:4B': 'Dell', 'F4:8E:38': 'Dell', 'F8:B1:56': 'Dell',
  // Lenovo
  '00:21:CC': 'Lenovo', '00:26:2D': 'Lenovo', '28:D2:44': 'Lenovo', '40:B0:34': 'Lenovo',
  '50:7B:9D': 'Lenovo', '54:EE:75': 'Lenovo', '68:F7:28': 'Lenovo', '70:5A:0F': 'Lenovo',
  '8C:16:45': 'Lenovo', '98:FA:9B': 'Lenovo', 'A4:1F:72': 'Lenovo', 'C8:5B:76': 'Lenovo',
  'E8:6A:64': 'Lenovo', 'F0:DE:F1': 'Lenovo',
  // HP / Hewlett-Packard (PCs & Printers)
  '00:01:E6': 'HP', '00:0E:7F': 'HP', '00:14:38': 'HP', '00:1A:4B': 'HP',
  '00:21:5A': 'HP', '00:23:7D': 'HP', '00:25:B3': 'HP', '10:60:4B': 'HP',
  '18:A9:05': 'HP', '2C:44:FD': 'HP', '30:8D:99': 'HP', '3C:D9:2B': 'HP',
  '40:A8:F0': 'HP', '5C:B9:01': 'HP', '64:51:06': 'HP', '6C:C2:17': 'HP',
  '78:E3:B5': 'HP', '80:C1:6E': 'HP', '94:57:A5': 'HP', '9C:8E:99': 'HP',
  'A0:1D:48': 'HP', 'B4:99:BA': 'HP', 'C8:CB:B8': 'HP', 'D0:BF:9C': 'HP',
  'D4:C9:EF': 'HP', 'D8:9D:67': 'HP', 'EC:8E:B5': 'HP', 'FC:15:B4': 'HP',
  // Apple
  '00:1C:B3': 'Apple', '00:25:00': 'Apple', '3C:15:C2': 'Apple', 'A4:5E:60': 'Apple',
  'AC:BC:32': 'Apple', 'DC:A9:04': 'Apple', 'F0:18:98': 'Apple', 'F4:5C:89': 'Apple',
  // ASUS / Acer / Gigabyte / MSI / Intel / Realtek
  '00:1D:60': 'ASUS', '04:D4:C4': 'ASUS', '1C:87:2C': 'ASUS', '2C:FD:A1': 'ASUS',
  '30:85:A9': 'ASUS', '4C:ED:FB': 'ASUS', '50:46:5D': 'ASUS', '60:45:CB': 'ASUS',
  'AC:9E:17': 'ASUS', 'B0:6E:BF': 'ASUS', 'D4:5D:64': 'ASUS', 'F8:32:E4': 'ASUS',
  '00:1E:68': 'Acer', '20:6A:8A': 'Acer', '70:5A:B6': 'Acer', 'C0:98:79': 'Acer',
  '1C:1B:0D': 'Gigabyte', '40:8D:5C': 'Gigabyte', '74:D4:35': 'Gigabyte', '90:2B:34': 'Gigabyte',
  'B4:2E:99': 'Gigabyte', 'E0:D5:5E': 'Gigabyte',
  '00:D8:61': 'MSI', '2C:F0:5D': 'MSI', '4C:CC:6A': 'MSI', 'D8:CB:8A': 'MSI',
  '00:1B:21': 'Intel', '3C:97:0E': 'Intel', '48:51:B7': 'Intel', '68:05:CA': 'Intel',
  '8C:8D:28': 'Intel', 'A4:4C:C8': 'Intel', 'B4:6B:FC': 'Intel', 'D4:3B:04': 'Intel',
  '00:E0:4C': 'Realtek', '52:54:00': 'QEMU/KVM',
  // Hypervisors
  '00:0C:29': 'VMware', '00:50:56': 'VMware', '00:15:5D': 'Microsoft Hyper-V', '08:00:27': 'VirtualBox',
  // Printers (Zebra, Brother, Canon, Epson, Ricoh, Kyocera, Fuji Xerox, Konica Minolta, Lexmark, OKI, Bixolon, TSC)
  '00:07:4D': 'Zebra', '00:A0:F8': 'Zebra', 'AC:3F:A4': 'Zebra', 'CC:78:AB': 'Zebra', '48:A4:93': 'Zebra',
  '00:1B:A9': 'Brother', '00:80:77': 'Brother', '30:05:5C': 'Brother', '3C:2A:F4': 'Brother',
  '54:13:79': 'Brother', '60:6D:C7': 'Brother', '70:77:81': 'Brother', 'B4:22:00': 'Brother',
  '00:00:85': 'Canon', '00:1E:8F': 'Canon', '18:0C:AC': 'Canon', '2C:9E:FC': 'Canon',
  '60:12:8B': 'Canon', '84:BA:3B': 'Canon', '9C:32:CE': 'Canon', 'D8:49:2F': 'Canon',
  '00:00:48': 'Epson', '00:26:AB': 'Epson', '04:0E:3C': 'Epson', '38:1A:52': 'Epson',
  '44:D2:44': 'Epson', '64:EB:8C': 'Epson', 'A4:D7:3C': 'Epson', 'AC:18:26': 'Epson',
  '00:00:74': 'Ricoh', '00:26:73': 'Ricoh', '58:38:79': 'Ricoh',
  '00:17:C8': 'Kyocera', '00:C0:EE': 'Kyocera',
  '00:00:AA': 'Xerox', '08:00:37': 'Fuji Xerox', '9C:93:4E': 'Xerox',
  '00:20:6B': 'Konica Minolta', '00:04:00': 'Lexmark', '00:21:B7': 'Lexmark',
  '00:80:87': 'OKI', '00:80:91': 'OKI', '74:F0:7D': 'Bixolon', '00:1B:82': 'TSC',
  // Networking & Security
  '00:1B:54': 'Cisco', '00:26:0B': 'Cisco', '34:DB:FD': 'Cisco', '64:A0:E7': 'Cisco', 'F4:CF:E2': 'Cisco',
  '00:0C:42': 'MikroTik', '18:FD:74': 'MikroTik', '2C:C8:1B': 'MikroTik', '48:8F:5A': 'MikroTik',
  '4C:5E:0C': 'MikroTik', '64:D1:54': 'MikroTik', '74:4D:28': 'MikroTik', 'B8:69:F4': 'MikroTik',
  'CC:2D:E0': 'MikroTik', 'D4:01:C3': 'MikroTik', 'DC:2C:6E': 'MikroTik', 'E4:8D:8C': 'MikroTik',
  '04:18:D6': 'Ubiquiti', '18:E8:29': 'Ubiquiti', '24:A4:3C': 'Ubiquiti', '44:D9:E7': 'Ubiquiti',
  '68:D7:9A': 'Ubiquiti', '74:83:C2': 'Ubiquiti', '78:8A:20': 'Ubiquiti', '80:2A:A8': 'Ubiquiti',
  'B4:FB:E4': 'Ubiquiti', 'E0:63:DA': 'Ubiquiti', 'FC:EC:DA': 'Ubiquiti',
  '00:0B:86': 'Aruba', '20:4C:03': 'Aruba', '24:DE:C6': 'Aruba', '6C:F3:7F': 'Aruba', '9C:1C:12': 'Aruba',
  '00:09:0F': 'Fortinet', '08:5B:0E': 'Fortinet', '70:4C:A5': 'Fortinet', '90:6C:AC': 'Fortinet',
  '14:CC:20': 'TP-Link', '30:B5:C2': 'TP-Link', '50:C7:BF': 'TP-Link', '60:E3:27': 'TP-Link',
  '74:DA:88': 'TP-Link', '98:DA:C4': 'TP-Link', 'B0:BE:76': 'TP-Link', 'C0:25:E9': 'TP-Link',
  'D8:07:B6': 'TP-Link', 'E8:94:F6': 'TP-Link', 'F4:F2:6D': 'TP-Link',
  '00:1D:0F': 'TP-Link', '1C:7E:E5': 'D-Link', '28:10:7B': 'D-Link', 'C4:A8:1D': 'D-Link',
  '00:14:6C': 'Netgear', '20:4E:7F': 'Netgear', 'A0:40:A0': 'Netgear',
  '58:69:6C': 'Ruijie', '80:05:88': 'Ruijie', '00:13:49': 'Zyxel', '28:28:5D': 'Zyxel',
  '00:E0:FC': 'Huawei', '48:46:FB': 'Huawei', '70:72:3C': 'Huawei',
  // UPS / NAS / CCTV / IoT
  '00:C0:B7': 'APC', '28:29:86': 'APC', '00:20:85': 'Eaton',
  '00:11:32': 'Synology', '90:09:D0': 'Synology', '00:08:9B': 'QNAP', '24:5E:BE': 'QNAP',
  'B8:27:EB': 'Raspberry Pi', 'DC:A6:32': 'Raspberry Pi', 'E4:5F:01': 'Raspberry Pi',
  '28:57:BE': 'Hikvision', '44:19:B6': 'Hikvision', '54:C4:15': 'Hikvision', 'C0:56:E3': 'Hikvision',
  '14:A7:8B': 'Dahua', '3C:EF:8C': 'Dahua', '90:02:A9': 'Dahua', 'E0:50:8B': 'Dahua',
  '00:40:8C': 'Axis', 'AC:CC:8E': 'Axis', '48:EA:63': 'Uniview',
};

export const PRINTER_VENDORS = new Set([
  'Zebra', 'Brother', 'Canon', 'Epson', 'Ricoh', 'Kyocera',
  'Xerox', 'Fuji Xerox', 'Konica Minolta', 'Lexmark', 'OKI', 'Bixolon', 'TSC', 'Pantum',
]);

export const NETWORK_VENDORS = new Set([
  'Cisco', 'MikroTik', 'Ubiquiti', 'Aruba', 'Fortinet', 'TP-Link',
  'D-Link', 'Netgear', 'Ruijie', 'Zyxel', 'Huawei',
]);

const KNOWN_BRAND_PATTERNS = [
  [/\bhewlett[- ]?packard\b|\bhp\b/i, 'HP'],
  [/\bbrother\b/i, 'Brother'],
  [/\bcanon\b/i, 'Canon'],
  [/\bepson\b|\bseiko epson\b/i, 'Epson'],
  [/\bricoh\b|\baficio\b/i, 'Ricoh'],
  [/\bkyocera\b|\becosys\b|\btaskalfa\b/i, 'Kyocera'],
  [/\bfuji xerox\b|\bfujifilm\b/i, 'Fuji Xerox'],
  [/\bxerox\b/i, 'Xerox'],
  [/\bzebra\b|\bzt\d{3}\b|\bgk420\b|\bzd\d{3}\b/i, 'Zebra'],
  [/\bkonica minolta\b|\bbizhub\b/i, 'Konica Minolta'],
  [/\blexmark\b/i, 'Lexmark'],
  [/\boki\b/i, 'OKI'],
  [/\bpantum\b/i, 'Pantum'],
  [/\bbixolon\b/i, 'Bixolon'],
  [/\bmikrotik\b|\brouteros\b/i, 'MikroTik'],
  [/\bcisco\b|\bcatalyst\b/i, 'Cisco'],
  [/\bubiquiti\b|\bunifi\b|\bedgerouter\b|\bedgeswitch\b/i, 'Ubiquiti'],
  [/\baruba\b/i, 'Aruba'],
  [/\bfortinet\b|\bfortigate\b|\bfortiswitch\b/i, 'Fortinet'],
  [/\btp-?link\b|\bomada\b/i, 'TP-Link'],
  [/\bd-?link\b/i, 'D-Link'],
  [/\bnetgear\b/i, 'Netgear'],
  [/\bruijie\b|\breyee\b/i, 'Ruijie'],
  [/\bzyxel\b/i, 'Zyxel'],
  [/\bhuawei\b/i, 'Huawei'],
  [/\bapc\b|\bschneider electric\b/i, 'APC'],
  [/\beaton\b/i, 'Eaton'],
  [/\bsynology\b|\bdiskstation\b/i, 'Synology'],
  [/\bqnap\b/i, 'QNAP'],
  [/\bhikvision\b/i, 'Hikvision'],
  [/\bdahua\b/i, 'Dahua'],
  [/\baxis\b/i, 'Axis'],
  [/\bdell\b/i, 'Dell'],
  [/\blenovo\b/i, 'Lenovo'],
  [/\basus\b/i, 'ASUS'],
  [/\bacer\b/i, 'Acer'],
];

export function detectBrandFromText(text) {
  if (!text) return null;
  for (const [re, brand] of KNOWN_BRAND_PATTERNS) {
    if (re.test(text)) return brand;
  }
  return null;
}

// ── 1. Pure Node SNMP v1/v2c BER Encoder & Decoder ───────────────────────────

function encodeLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function encodeTlv(tag, valueBuf) {
  return Buffer.concat([Buffer.from([tag]), encodeLength(valueBuf.length), valueBuf]);
}

function encodeInteger(num) {
  let n = num | 0;
  const bytes = [];
  do {
    bytes.unshift(n & 0xff);
    n >>= 8;
  } while (n !== 0 && n !== -1);
  if (num >= 0 && (bytes[0] & 0x80)) bytes.unshift(0x00);
  if (num < 0 && !(bytes[0] & 0x80)) bytes.unshift(0xff);
  return encodeTlv(0x02, Buffer.from(bytes));
}

function encodeOctetString(str) {
  return encodeTlv(0x04, Buffer.from(str, 'utf8'));
}

function encodeOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    if (val === 0) {
      out.push(0);
      continue;
    }
    const enc = [];
    while (val > 0) {
      enc.unshift(val & 0x7f);
      val >>>= 7;
    }
    for (let j = 0; j < enc.length - 1; j++) enc[j] |= 0x80;
    out.push(...enc);
  }
  return encodeTlv(0x06, Buffer.from(out));
}

export function buildSnmpGetPacket(oids, community = 'public', version = 1, requestId = 1001) {
  const varBinds = Buffer.concat(
    oids.map((oid) => encodeTlv(0x30, Buffer.concat([encodeOid(oid), Buffer.from([0x05, 0x00])]))),
  );
  const pduBody = Buffer.concat([
    encodeInteger(requestId),
    encodeInteger(0), // error-status
    encodeInteger(0), // error-index
    encodeTlv(0x30, varBinds),
  ]);
  const msgBody = Buffer.concat([
    encodeInteger(version), // 0 = v1, 1 = v2c
    encodeOctetString(community),
    encodeTlv(0xa0, pduBody), // GetRequest-PDU
  ]);
  return encodeTlv(0x30, msgBody);
}

function readBerNode(buf, offset) {
  if (offset >= buf.length) return null;
  const tag = buf[offset++];
  if (offset >= buf.length) return null;
  let len = buf[offset++];
  if (len & 0x80) {
    const count = len & 0x7f;
    if (count === 0 || count > 4 || offset + count > buf.length) return null;
    len = 0;
    for (let i = 0; i < count; i++) len = (len << 8) | buf[offset++];
  }
  if (offset + len > buf.length) return null;
  return { tag, value: buf.subarray(offset, offset + len), next: offset + len };
}

function decodeOid(buf) {
  if (!buf.length) return '';
  const parts = [Math.floor(buf[0] / 40), buf[0] % 40];
  let val = 0;
  for (let i = 1; i < buf.length; i++) {
    val = (val << 7) | (buf[i] & 0x7f);
    if (!(buf[i] & 0x80)) {
      parts.push(val);
      val = 0;
    }
  }
  return parts.join('.');
}

function decodePrintableString(buf) {
  // Filter non-printable control chars cleanly without control-char regex.
  let out = '';
  const raw = buf.toString('utf8');
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if ((code >= 32 && code !== 127) || code === 9 || code === 10 || code === 13) {
      out += raw[i];
    } else {
      out += ' ';
    }
  }
  const text = out.replace(/\s+/g, ' ').trim();
  return text || null;
}

export function parseSnmpResponse(buf) {
  const outer = readBerNode(buf, 0);
  if (!outer || outer.tag !== 0x30) return null;
  const ver = readBerNode(outer.value, 0);
  if (!ver) return null;
  const comm = readBerNode(outer.value, ver.next);
  if (!comm) return null;
  const pdu = readBerNode(outer.value, comm.next);
  if (!pdu || pdu.tag !== 0xa2) return null; // GetResponse-PDU

  const reqId = readBerNode(pdu.value, 0);
  const errStatus = reqId ? readBerNode(pdu.value, reqId.next) : null;
  const errIndex = errStatus ? readBerNode(pdu.value, errStatus.next) : null;
  const vbList = errIndex ? readBerNode(pdu.value, errIndex.next) : null;
  if (!vbList || vbList.tag !== 0x30) return null;

  const result = {};
  let pos = 0;
  while (pos < vbList.value.length) {
    const vb = readBerNode(vbList.value, pos);
    if (!vb || vb.tag !== 0x30) break;
    pos = vb.next;
    const oidNode = readBerNode(vb.value, 0);
    const valNode = oidNode ? readBerNode(vb.value, oidNode.next) : null;
    if (!oidNode || oidNode.tag !== 0x06 || !valNode) continue;
    // Skip NULL (0x05), noSuchObject (0x80), noSuchInstance (0x81), endOfMibView (0x82)
    if (valNode.tag === 0x04) {
      const str = decodePrintableString(valNode.value);
      if (str) result[decodeOid(oidNode.value)] = str;
    }
  }
  return result;
}

const SNMP_OIDS = [
  '1.3.6.1.2.1.1.1.0', // sysDescr
  '1.3.6.1.2.1.1.5.0', // sysName
  '1.3.6.1.2.1.25.3.2.1.3.1', // hrDeviceDescr (exact Printer/Host model)
  '1.3.6.1.2.1.43.5.1.1.16.1', // prtGeneralPrinterName (Printer-MIB model/name)
  '1.3.6.1.2.1.43.5.1.1.17.1', // prtGeneralSerialNumber (Printer S/N)
  '1.3.6.1.4.1.11.2.3.9.1.1.7.0', // HP JetDirect IEEE-1284 Device ID (MFG:...;MDL:...)
  '1.3.6.1.2.1.47.1.1.1.1.11.1', // entPhysicalSerialNum (Switch/Router S/N)
];

function sendSnmpOnce(ip, oids, community, version, timeoutMs) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Ignore double-close
      }
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.once('error', () => finish(null));
    socket.once('message', (msg) => {
      finish(parseSnmpResponse(msg));
    });
    const packet = buildSnmpGetPacket(oids, community, version, Math.floor(Math.random() * 60000) + 1);
    socket.send(packet, 161, ip, (err) => {
      if (err) finish(null);
    });
  });
}

export async function probeSnmp(ip, community = 'public', timeoutMs = 650) {
  // Try SNMPv2c with all 5 enterprise OIDs first
  const v2 = await sendSnmpOnce(ip, SNMP_OIDS, community, 1, timeoutMs);
  if (v2 && Object.keys(v2).length > 0) return v2;
  // Fallback to SNMPv1 requesting core sysDescr + sysName (many older printers only speak v1)
  const v1 = await sendSnmpOnce(ip, SNMP_OIDS.slice(0, 2), community, 0, Math.min(timeoutMs, 500));
  if (v1 && Object.keys(v1).length > 0) return v1;
  return null;
}

export function extractDeviceInfoFromSnmp(oidMap) {
  if (!oidMap || typeof oidMap !== 'object') return null;
  const sysDescr = oidMap['1.3.6.1.2.1.1.1.0'] ?? null;
  const sysName = oidMap['1.3.6.1.2.1.1.5.0'] ?? null;
  const hrModel = oidMap['1.3.6.1.2.1.25.3.2.1.3.1'] ?? null;
  const prtName = oidMap['1.3.6.1.2.1.43.5.1.1.16.1'] ?? null;
  const prtSerial = oidMap['1.3.6.1.2.1.43.5.1.1.17.1'] ?? null;
  const hpDevId = oidMap['1.3.6.1.4.1.11.2.3.9.1.1.7.0'] ?? null;
  const entSerial = oidMap['1.3.6.1.2.1.47.1.1.1.1.11.1'] ?? null;

  // Parse IEEE-1284 Device ID string (e.g. "MFG:Hewlett-Packard;MDL:HP LaserJet P2055dn;...")
  const ieeeMdl = hpDevId?.match(/(?:^|;)\s*(?:MDL|MODEL)\s*:\s*([^;]+)/i)?.[1]?.trim() ?? null;
  const ieeeMfg = hpDevId?.match(/(?:^|;)\s*(?:MFG|MANUFACTURER)\s*:\s*([^;]+)/i)?.[1]?.trim() ?? null;

  const combined = [ieeeMfg, ieeeMdl, hrModel, prtName, sysDescr, sysName].filter(Boolean).join(' ');
  const manufacturer = detectBrandFromText(combined);

  // Extract serial number from Printer-MIB, Entity-MIB, or HP sysDescr "SN:XXXX"
  let serialNumber = prtSerial || entSerial || null;
  if (!serialNumber && sysDescr) {
    const m = sysDescr.match(/\bSN[:=]\s*([A-Z0-9-]{5,32})/i);
    if (m) serialNumber = m[1].trim();
  }

  // Extract clean model string (avoid generic "HP ETHERNET MULTI-ENVIRONMENT" placeholder)
  const isGenericSys = (s) =>
    !s ||
    /^(unknown|none|hp ethernet multi-environment|jetdirect|linux|windows)/i.test(s.trim()) ||
    /^hardware:/i.test(s.trim());

  let model = null;
  if (ieeeMdl && !isGenericSys(ieeeMdl)) {
    model = ieeeMdl.replace(/\s+/g, ' ').trim();
  } else if (hrModel && hrModel.length <= 100 && !isGenericSys(hrModel)) {
    model = hrModel.replace(/\s+/g, ' ').trim();
  } else if (prtName && prtName.length <= 100 && !isGenericSys(prtName)) {
    model = prtName.replace(/\s+/g, ' ').trim();
  } else if (sysDescr) {
    // Parse common printer / network sysDescr patterns
    const hpModel = sysDescr.match(/(HP\s+(?:Color\s+)?(?:LaserJet|OfficeJet|DeskJet|DesignJet|PageWide|Smart Tank|Neverstop)[^,;]*)/i);
    const brotherModel = sysDescr.match(/((?:Brother\s+)?(?:HL|MFC|DCP|PJ|QL|PT|TD)-[A-Z0-9-]+)/i);
    const canonModel = sysDescr.match(/(Canon\s+(?:iR|imageRUNNER|LBP|MF|G|MAXIFY|PIXMA)[^,;]*)/i);
    const epsonModel = sysDescr.match(/(EPSON\s+(?:AL|WF|L|M|LQ|TM|WorkForce|EcoTank|SureColor)[^,;]*)/i);
    const ricohModel = sysDescr.match(/(RICOH\s+(?:Aficio\s+)?(?:MP|SP|IM|P|M)\s*[A-Z0-9-]+)/i);
    const kyoceraModel = sysDescr.match(/(KYOCERA\s+(?:ECOSYS|TASKalfa|FS)[^,;]*)/i);
    const zebraModel = sysDescr.match(/(Zebra\s+[A-Z0-9-]+|ZTC\s+[A-Z0-9-]+)/i);
    const mikrotikModel = sysDescr.match(/(RouterOS\s+[A-Z0-9-]+|CRS\d+[A-Z0-9-]*|CCR\d+[A-Z0-9-]*|RB\d+[A-Z0-9-]*)/i);
    const apcModel = sysDescr.match(/(Smart-UPS\s+[A-Z0-9-]+|Back-UPS\s+[A-Z0-9-]+)/i);
    const hit =
      hpModel || brotherModel || canonModel || epsonModel || ricohModel || kyoceraModel || zebraModel || mikrotikModel || apcModel;
    if (hit) {
      model = hit[1].replace(/\s+/g, ' ').trim();
    } else {
      // Fallback: first concise segment of sysDescr
      const firstPart = sysDescr.split(/[\r\n,;]/)[0]?.trim() ?? '';
      if (firstPart && firstPart.length <= 90 && !isGenericSys(firstPart)) {
        model = firstPart;
      }
    }
  }

  let deviceTypeHint = null;
  if (
    prtSerial ||
    ieeeMdl ||
    /print\s*server|printer|laserjet|officejet|deskjet|inkjet|ecotank|workforce|ecosys|taskalfa|bizhub|aficio|mfc-|dcp-|hl-|lbp|jetdirect|zebra/i.test(
      combined,
    )
  ) {
    deviceTypeHint = 'Printer';
  } else if (/smart-ups|back-ups|ups\b/i.test(combined)) {
    deviceTypeHint = 'UPS';
  } else if (/synology|diskstation|qnap|nas\b/i.test(combined)) {
    deviceTypeHint = 'Server';
  } else if (/routeros|fortigate|edgerouter|router/i.test(combined)) {
    deviceTypeHint = 'Router';
  } else if (/unifi\s*ap|access point|aironet|wap/i.test(combined)) {
    deviceTypeHint = 'Access Point';
  } else if (/switch|catalyst|procurve|aruba|crs\d|edgeswitch/i.test(combined)) {
    deviceTypeHint = 'Switch';
  }

  return {
    hostname: sysName && !/^(localhost|unknown|none)$/i.test(sysName) ? sysName : null,
    manufacturer,
    model,
    serialNumber,
    deviceTypeHint,
    sysDescr,
  };
}

// ── 2. Pure Node NetBIOS Node Status Prober (UDP 137) ────────────────────────

export function parseNetbiosResponse(buf) {
  if (!buf || buf.length < 30) return null;
  const qdCount = buf.readUInt16BE(4);
  const anCount = buf.readUInt16BE(6);
  if (anCount < 1) return null;

  let pos = 12;
  // Skip question records ONLY if present (Windows NBSTAT replies normally set QDCOUNT=0!).
  for (let q = 0; q < qdCount && pos < buf.length; q++) {
    while (pos < buf.length && buf[pos] !== 0) {
      if ((buf[pos] & 0xc0) === 0xc0) {
        pos += 2;
        break;
      }
      pos += buf[pos] + 1;
    }
    if (pos < buf.length && buf[pos] === 0) pos++;
    pos += 4; // QTYPE + QCLASS
  }

  // Skip answer name (either uncompressed 32-byte encoded name or 2-byte pointer 0xC0 0x0C)
  if (pos >= buf.length) return null;
  if ((buf[pos] & 0xc0) === 0xc0) {
    pos += 2;
  } else {
    while (pos < buf.length && buf[pos] !== 0) pos += buf[pos] + 1;
    if (pos < buf.length && buf[pos] === 0) pos++;
  }
  if (pos + 10 > buf.length) return null;
  const rType = buf.readUInt16BE(pos);
  const rdLen = buf.readUInt16BE(pos + 8);
  pos += 10;
  if (rType !== 0x0021 || pos + rdLen > buf.length || rdLen < 1) return null;

  const numNames = buf[pos++];
  let hostname = null;
  let domain = null;

  for (let i = 0; i < numNames && pos + 18 <= buf.length; i++) {
    const rawName = buf.subarray(pos, pos + 15).toString('ascii').trim();
    const suffix = buf[pos + 15];
    const flags = buf.readUInt16BE(pos + 16);
    const isGroup = Boolean(flags & 0x8000);
    pos += 18;
    if (!rawName || /^__MSBROWSE__/i.test(rawName)) continue;
    if (suffix === 0x00 && !isGroup && !hostname) hostname = rawName;
    if (suffix === 0x00 && isGroup && !domain) domain = rawName;
  }

  let mac = null;
  if (pos + 6 <= buf.length) {
    const bytes = [...buf.subarray(pos, pos + 6)];
    if (bytes.some((b) => b !== 0)) {
      mac = bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
    }
  }

  if (!hostname && !domain && !mac) return null;
  return { hostname, domain, mac };
}

export function probeNetbios(ip, timeoutMs = 550) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Ignore
      }
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.once('error', () => finish(null));
    socket.once('message', (msg) => finish(parseNetbiosResponse(msg)));

    // Standard RFC 1002 NBSTAT wildcard query packet (50 bytes)
    const txId = Math.floor(Math.random() * 65535);
    const pkt = Buffer.from([
      (txId >> 8) & 0xff, txId & 0xff, // Transaction ID
      0x00, 0x00, // Flags
      0x00, 0x01, // QDCOUNT = 1
      0x00, 0x00, // ANCOUNT
      0x00, 0x00, // NSCOUNT
      0x00, 0x00, // ARCOUNT
      0x20, // Name length = 32
      0x43, 0x4b, // "*" encoded as "CK"
      ...new Array(30).fill(0x41), // 15 spaces encoded as "AA"
      0x00, // Null terminator
      0x00, 0x21, // QTYPE = NBSTAT (33)
      0x00, 0x01, // QCLASS = IN
    ]);
    socket.send(pkt, 137, ip, (err) => {
      if (err) finish(null);
    });
  });
}

// ── 3. HTTP / HTTPS / IPP Web Admin Title & Banner Prober ────────────────────

const GENERIC_HTTP_TITLES = new Set([
  'login', 'log in', 'sign in', 'index', 'home', 'welcome', 'error', '404',
  '404 not found', '403 forbidden', '401 unauthorized', 'document moved',
  'object moved', 'moved permanently', '301 moved permanently', '302 found',
  'found', 'bad request', '502 bad gateway', '503 service unavailable',
  'under construction', 'redirect', 'web page', 'untitled', 'router', 'admin',
  'web image monitor', 'embedded web server', 'configuration', 'status',
  'loading', 'loading...', 'loading…', 'please wait', 'please wait...',
  'iis windows server', 'welcome to nginx!', 'apache2 ubuntu default page',
]);

function isNoisyHttpTitle(title) {
  if (!title) return true;
  const lower = title.toLowerCase();
  if (GENERIC_HTTP_TITLES.has(lower)) return true;
  if (/^(test page for|apache2? |welcome to nginx|loading\.{0,3}$|please wait|redirecting)/i.test(lower)) {
    return true;
  }
  return false;
}

function fetchHttpHeadSnippet(ip, port, useTls, reqPath = '/', timeoutMs = 850, redirectsLeft = 1) {
  return new Promise((resolve) => {
    const mod = useTls ? https : http;
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const req = mod.request(
      {
        host: ip,
        port,
        path: reqPath,
        method: 'GET',
        timeout: timeoutMs,
        rejectUnauthorized: false,
        headers: {
          'User-Agent': 'CM-Asset-360-Scanner/1.0',
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.5',
        },
      },
      (res) => {
        const server = typeof res.headers.server === 'string' ? res.headers.server : '';
        const auth = typeof res.headers['www-authenticate'] === 'string' ? res.headers['www-authenticate'] : '';
        const loc = typeof res.headers.location === 'string' ? res.headers.location : '';
        if (
          redirectsLeft > 0 &&
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          loc.startsWith('/')
        ) {
          res.resume();
          void fetchHttpHeadSnippet(ip, port, useTls, loc, timeoutMs, redirectsLeft - 1).then(finish);
          return;
        }
        const chunks = [];
        let bytes = 0;
        res.on('data', (chunk) => {
          bytes += chunk.length;
          chunks.push(chunk);
          if (bytes >= 20 * 1024) {
            res.destroy();
          }
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          finish({ status: res.statusCode ?? 0, server, auth, body, port });
        });
        res.on('close', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          finish({ status: res.statusCode ?? 0, server, auth, body, port });
        });
        res.on('error', () => finish(null));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}

export function extractDeviceInfoFromHttp(resp) {
  if (!resp) return null;
  const titleMatch = resp.body.match(/<title[^>]*>([\s\S]{1,160}?)<\/title>/i);
  const rawTitle = titleMatch
    ? titleMatch[1]
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&#\d+;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : '';
  const cleanTitle = !isNoisyHttpTitle(rawTitle) ? rawTitle.slice(0, 100) : '';

  const realmMatch = resp.auth.match(/realm="([^"]+)"/i);
  const realm = realmMatch ? realmMatch[1].trim() : '';

  const combined = [cleanTitle, realm, resp.server].filter(Boolean).join(' ');
  if (!combined) return null;

  const manufacturer = detectBrandFromText(combined);
  let model = null;
  if (cleanTitle && !/^\d{1,3}(\.\d{1,3}){3}$/.test(cleanTitle)) {
    model = cleanTitle
      .replace(/\s*[-|–]\s*(web|status|home|login|configuration|embedded web server|remote ui).*$/i, '')
      .replace(/\s+\d{1,3}(?:\.\d{1,3}){3}\s*$/, '')
      .trim();
  } else if (realm && !isNoisyHttpTitle(realm)) {
    model = realm.slice(0, 90);
  }

  let deviceTypeHint = null;
  if (
    resp.port === 631 ||
    /print\s*server|printer|laserjet|officejet|deskjet|inkjet|ecotank|workforce|mfc-|dcp-|hl-|lbp|ecosys|taskalfa|bizhub|zebra|remote ui/i.test(
      combined,
    )
  ) {
    deviceTypeHint = 'Printer';
  } else if (/routeros|fortigate|router|gateway|opnsense|pfsense/i.test(combined)) {
    deviceTypeHint = 'Router';
  } else if (/unifi|access point|omada/i.test(combined)) {
    deviceTypeHint = 'Access Point';
  } else if (/switch|catalyst|procurve|aruba/i.test(combined)) {
    deviceTypeHint = 'Switch';
  } else if (/synology|qnap|diskstation|truenas/i.test(combined)) {
    deviceTypeHint = 'Server';
  } else if (/ups|smart-ups|powerchute/i.test(combined)) {
    deviceTypeHint = 'UPS';
  }

  return { manufacturer, model: model || null, deviceTypeHint, server: resp.server || null };
}

export async function probeHttpBanner(ip, openPorts, timeoutMs = 850) {
  const candidates = [];
  if (openPorts.includes(631)) candidates.push([631, false]);
  if (openPorts.includes(80)) candidates.push([80, false]);
  if (openPorts.includes(443)) candidates.push([443, true]);
  if (openPorts.includes(8080)) candidates.push([8080, false]);

  for (const [port, tls] of candidates) {
    const resp = await fetchHttpHeadSnippet(ip, port, tls, '/', timeoutMs);
    const info = extractDeviceInfoFromHttp(resp);
    if (info && (info.model || info.manufacturer || info.deviceTypeHint)) {
      return info;
    }
  }
  return null;
}
