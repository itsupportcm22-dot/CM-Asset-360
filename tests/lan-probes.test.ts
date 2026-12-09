import { describe, it, expect } from 'vitest';
// @ts-expect-error -- JS helper module outside tsconfig src root
import {
  buildSnmpGetPacket,
  parseSnmpResponse,
  extractDeviceInfoFromSnmp,
  extractDeviceInfoFromHttp,
  parseNetbiosResponse,
} from '../scripts/lan-deep-probes.mjs';

describe('deep LAN protocol probers (SNMP, HTTP, NetBIOS)', () => {
  it('encodes SNMP GetRequest and parses GetResponse with Printer model & serial', () => {
    const req = buildSnmpGetPacket(['1.3.6.1.2.1.1.1.0', '1.3.6.1.2.1.1.5.0'], 'public', 1, 42);
    expect(req[0]).toBe(0x30);

    // Construct a synthetic SNMPv2c GetResponse for an HP LaserJet printer
    const strNode = (s: string) => {
      const b = Buffer.from(s, 'utf8');
      return Buffer.concat([Buffer.from([0x04, b.length]), b]);
    };
    const oidSysDescr = Buffer.from([0x06, 0x08, 0x2b, 0x06, 0x01, 0x02, 0x01, 0x01, 0x01, 0x00]);
    const oidHrModel = Buffer.from([0x06, 0x0b, 0x2b, 0x06, 0x01, 0x02, 0x01, 0x19, 0x03, 0x02, 0x01, 0x03, 0x01]);
    const oidSerial = Buffer.from([0x06, 0x0b, 0x2b, 0x06, 0x01, 0x02, 0x01, 0x2b, 0x05, 0x01, 0x01, 0x11, 0x01]);
    const seq = (tag: number, buf: Buffer) =>
      Buffer.concat([
        Buffer.from(buf.length < 128 ? [tag, buf.length] : [tag, 0x81, buf.length]),
        buf,
      ]);

    const vb1 = seq(0x30, Buffer.concat([oidSysDescr, strNode('HP ETHERNET MULTI-ENVIRONMENT,SN:VNBR12345')]));
    const vb2 = seq(0x30, Buffer.concat([oidHrModel, strNode('HP LaserJet Pro MFP M428fdw')]));
    const vb3 = seq(0x30, Buffer.concat([oidSerial, strNode('VNB3R99881')]));
    const vbl = seq(0x30, Buffer.concat([vb1, vb2, vb3]));
    const pdu = seq(
      0xa2,
      Buffer.concat([
        Buffer.from([0x02, 0x01, 0x2a, 0x02, 0x01, 0x00, 0x02, 0x01, 0x00]),
        vbl,
      ]),
    );
    const msg = seq(0x30, Buffer.concat([Buffer.from([0x02, 0x01, 0x01]), strNode('public'), pdu]));

    const parsed = parseSnmpResponse(msg);
    expect(parsed['1.3.6.1.2.1.25.3.2.1.3.1']).toBe('HP LaserJet Pro MFP M428fdw');
    expect(parsed['1.3.6.1.2.1.43.5.1.1.17.1']).toBe('VNB3R99881');

    const info = extractDeviceInfoFromSnmp(parsed);
    expect(info.manufacturer).toBe('HP');
    expect(info.model).toBe('HP LaserJet Pro MFP M428fdw');
    expect(info.serialNumber).toBe('VNB3R99881');
    expect(info.deviceTypeHint).toBe('Printer');
  });

  it('extracts exact Printer and Router models from HTTP banners while ignoring generic titles', () => {
    const brother = extractDeviceInfoFromHttp({
      port: 80,
      server: 'debut/1.20',
      auth: '',
      body: '<html><head><title>Brother MFC-L2750DW series - Status</title></head></html>',
    });
    expect(brother.manufacturer).toBe('Brother');
    expect(brother.model).toBe('Brother MFC-L2750DW series');
    expect(brother.deviceTypeHint).toBe('Printer');

    const mikrotik = extractDeviceInfoFromHttp({
      port: 80,
      server: 'MikroTik',
      auth: '',
      body: '<html><title>RouterOS CRS326-24G-2S+</title></html>',
    });
    expect(mikrotik.manufacturer).toBe('MikroTik');
    expect(mikrotik.deviceTypeHint).toBe('Router');

    // Generic "Login" title with no brand/server returns null model
    const generic = extractDeviceInfoFromHttp({
      port: 80,
      server: '',
      auth: '',
      body: '<html><title>Login</title></html>',
    });
    expect(generic).toBeNull();
  });

  it('decodes NetBIOS Node Status packets for Windows Hostname, Domain/Workgroup, and MAC', () => {
    const header = Buffer.alloc(12);
    header.writeUInt16BE(0x1234, 0);
    header.writeUInt16BE(0x8400, 2);
    header.writeUInt16BE(0, 4); // Real Windows NBSTAT replies have QDCOUNT = 0
    header.writeUInt16BE(1, 6);
    const nameEntry = (name: string, suffix: number, isGroup: boolean) => {
      const b = Buffer.alloc(18);
      Buffer.from(name.padEnd(15, ' ').slice(0, 15), 'ascii').copy(b, 0);
      b[15] = suffix;
      b.writeUInt16BE(isGroup ? 0x8400 : 0x0400, 16);
      return b;
    };
    const rdata = Buffer.concat([
      Buffer.from([2]),
      nameEntry('PC-ACCOUNT-01', 0x00, false),
      nameEntry('CMFROZEN', 0x00, true),
      Buffer.from([0x14, 0xfe, 0xb5, 0xaa, 0xbb, 0xcc]),
    ]);
    const ansName = Buffer.from([0x20, 0x43, 0x4b, ...new Array(30).fill(0x41), 0x00]);
    const answerHeader = Buffer.alloc(10);
    answerHeader.writeUInt16BE(0x0021, 0);
    answerHeader.writeUInt16BE(0x0001, 2);
    answerHeader.writeUInt16BE(rdata.length, 8);

    const parsed = parseNetbiosResponse(Buffer.concat([header, ansName, answerHeader, rdata]));
    expect(parsed).toEqual({
      hostname: 'PC-ACCOUNT-01',
      domain: 'CMFROZEN',
      mac: '14:FE:B5:AA:BB:CC',
    });
  });
});
