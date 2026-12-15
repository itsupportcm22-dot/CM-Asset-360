import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Check,
  Copy,
  Download,
  ExternalLink,
  Monitor,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { save } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import {
  buildAssetPatchFromDevice,
  diffDiscoveredWithAsset,
  type DiscoveredDevice,
} from '../lib/discovery';
import { subnetPrefixOf } from '../lib/monitor';
import { fieldLabel, formatDate } from '../lib/locale';
import { byKey } from '../lib/modules';
import { friendlyError } from '../lib/permissions';
import { copyText, parseJsonResponse } from '../lib/clipboard';
import { Modal } from './ui';
import type { Row } from '../types/domain';

type SinglePing = {
  online: boolean;
  latencyMs: number | null;
  checkedAt: string;
};

export function downloadRdpFile(ip: string, label: string) {
  const safeName = label.replace(/[^A-Za-z0-9._-]/g, '_') || ip;
  const content = [
    `full address:s:${ip}`,
    'prompt for credentials:i:1',
    'administrative session:i:0',
    'smart sizing:i:1',
    'screen mode id:i:2',
    'compression:i:1',
    '',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'application/x-rdp' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.rdp`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function ItQuickTools({
  asset,
  canUpdate,
  disabled,
}: {
  asset: Row;
  canUpdate: boolean;
  disabled: boolean;
}) {
  const qc = useQueryClient();
  const [pinging, setPinging] = useState(false);
  const [ping, setPing] = useState<SinglePing | null>(null);
  const [pulling, setPulling] = useState(false);
  const [savingSync, setSavingSync] = useState(false);
  const [pendingDevice, setPendingDevice] = useState<Partial<DiscoveredDevice> | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Reset transient network/sync state when switching directly to another asset.
  useEffect(() => {
    setPing(null);
    setPendingDevice(null);
    setPinging(false);
    setPulling(false);
    setCopiedKey(null);
  }, [asset.id]);

  const ip = asset.ip_address ? String(asset.ip_address).trim() : '';
  const mac = asset.mac_address ? String(asset.mac_address).trim() : '';
  const serial = asset.serial_number ? String(asset.serial_number).trim() : '';
  const hostname = asset.hostname ? String(asset.hostname).trim() : '';
  const remoteId = asset.remote_support_id ? String(asset.remote_support_id).trim() : '';
  const subnet = subnetPrefixOf(ip);

  async function copyChip(label: string, val: string) {
    const ok = await copyText(val);
    if (ok) {
      setCopiedKey(label);
      setTimeout(() => setCopiedKey((cur) => (cur === label ? null : cur)), 1800);
      toast.success(`คัดลอก ${label}: ${val}`);
    } else {
      toast.error('ไม่สามารถคัดลอกได้');
    }
  }

  async function runPing() {
    if (!ip) return;
    setPinging(true);
    try {
      const res = await fetch('/api/lan/ping-hosts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ips: [ip] }),
      });
      const data = await parseJsonResponse<{
        checkedAt?: string;
        results?: { ip: string; online: boolean; latencyMs: number | null }[];
        error?: string;
      }>(res, 'ไม่สามารถเช็ก Ping ได้ (ต้องเปิดผ่าน Local/LAN Server)');
      if (!res.ok) {
        throw new Error(data.error || 'ไม่สามารถเช็ก Ping ได้ (ต้องเปิดผ่าน Local/LAN Server)');
      }
      const hit = data.results?.[0];
      if (hit) {
        setPing({
          online: hit.online,
          latencyMs: hit.latencyMs,
          checkedAt: data.checkedAt ?? new Date().toISOString(),
        });
        if (hit.online) {
          toast.success(
            `${hostname || ip} ออนไลน์ (${hit.latencyMs != null ? hit.latencyMs : '<1'} ms)`,
          );
        } else {
          toast.warning(`${hostname || ip} ออฟไลน์หรือไม่ตอบสนอง`);
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'เช็กสถานะออนไลน์ไม่สำเร็จ');
    } finally {
      setPinging(false);
    }
  }

  async function pullLatestSpecs() {
    const target = ip || hostname;
    if (!target) {
      toast.error('เครื่องนี้ยังไม่มีข้อมูล IP หรือ Hostname');
      return;
    }
    setPulling(true);
    try {
      const res = await fetch('/api/lan/collect-remote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      const json = await parseJsonResponse<{ device?: Partial<DiscoveredDevice>; error?: string }>(
        res,
        `ไม่สามารถดึงสเปกจาก ${target} ได้`,
      );
      if (!res.ok || !json.device) {
        throw new Error(json.error || `ไม่สามารถดึงสเปกจาก ${target} ได้`);
      }
      setPendingDevice(json.device);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'ดึงสเปกผ่าน LAN ไม่สำเร็จ');
    } finally {
      setPulling(false);
    }
  }

  const diffs = pendingDevice ? diffDiscoveredWithAsset(pendingDevice, asset) : [];

  async function applySyncedSpecs() {
    if (!pendingDevice) return;
    setSavingSync(true);
    try {
      await save('assets', buildAssetPatchFromDevice(pendingDevice), asset.id);
      setPendingDevice(null);
      await invalidateModule(qc, 'assets', asset.id);
      toast.success('อัปเดตสเปกคอมพิวเตอร์เรียบร้อยแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSavingSync(false);
    }
  }

  const anyDeskClean = remoteId.replace(/\s+/g, '');

  return (
    <>
      <div className="it-tools-bar panel no-print">
        <div className="it-tools-info">
          <span className="it-tools-badge">
            <Monitor size={14} />
            เครื่องมือไอที
          </span>
          {ping ? (
            <span className={'monitor-pill ' + (ping.online ? 'online' : 'offline')}>
              <span className="monitor-dot" />
              {ping.online
                ? `ออนไลน์${ping.latencyMs != null ? ` · ${ping.latencyMs} ms` : ''}`
                : 'ออฟไลน์'}
            </span>
          ) : asset.last_seen_at ? (
            <span className="muted" style={{ fontSize: 12.5 }}>
              พบออนไลน์ล่าสุด: {formatDate(asset.last_seen_at, true)}
            </span>
          ) : null}

          <div className="it-copy-chips">
            {ip && (
              <button
                type="button"
                className={'copy-chip' + (copiedKey === 'IP' ? ' copied' : '')}
                title="คลิกเพื่อคัดลอก IP"
                onClick={() => void copyChip('IP', ip)}
              >
                <span>IP: {ip}</span>
                {copiedKey === 'IP' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            )}
            {mac && (
              <button
                type="button"
                className={'copy-chip' + (copiedKey === 'MAC' ? ' copied' : '')}
                title="คลิกเพื่อคัดลอก MAC"
                onClick={() => void copyChip('MAC', mac)}
              >
                <span>MAC: {mac}</span>
                {copiedKey === 'MAC' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            )}
            {serial && (
              <button
                type="button"
                className={'copy-chip' + (copiedKey === 'Serial' ? ' copied' : '')}
                title="คลิกเพื่อคัดลอก Serial"
                onClick={() => void copyChip('Serial', serial)}
              >
                <span>S/N: {serial}</span>
                {copiedKey === 'Serial' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            )}
            {remoteId && (
              <button
                type="button"
                className={'copy-chip' + (copiedKey === 'Remote ID' ? ' copied' : '')}
                title="คลิกเพื่อคัดลอก Remote Support ID"
                onClick={() => void copyChip('Remote ID', remoteId)}
              >
                <span>Remote: {remoteId}</span>
                {copiedKey === 'Remote ID' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            )}
          </div>
        </div>

        <div className="actions">
          {ip && (
            <button type="button" disabled={pinging} onClick={() => void runPing()}>
              {pinging ? (
                <RefreshCw size={14} className="spin" />
              ) : ping?.online === false ? (
                <WifiOff size={14} />
              ) : (
                <Wifi size={14} />
              )}
              {pinging ? 'กำลัง Ping…' : 'เช็กออนไลน์'}
            </button>
          )}
          {ip && (
            <button
              type="button"
              onClick={() => {
                downloadRdpFile(ip, hostname || String(asset.code ?? ip));
                toast.success(`สร้างไฟล์เชื่อมต่อ RDP (${ip}) แล้ว`);
              }}
            >
              <Download size={14} />
              รีโมต (.rdp)
            </button>
          )}
          {anyDeskClean && /^\d{6,12}$/.test(anyDeskClean) && (
            <a
              className="button"
              href={`anydesk:${anyDeskClean}`}
              onClick={() => void copyChip('AnyDesk ID', anyDeskClean)}
            >
              <ExternalLink size={14} />
              เปิด AnyDesk
            </a>
          )}
          {canUpdate && !disabled && (ip || hostname) && (
            <button type="button" disabled={pulling} onClick={() => void pullLatestSpecs()}>
              <RefreshCw size={14} className={pulling ? 'spin' : ''} />
              {pulling ? 'กำลังดึงสเปก…' : 'อัปเดตสเปกผ่าน LAN'}
            </button>
          )}
          {subnet && ['Desktop', 'Laptop', 'Server'].includes(String(asset.it_type)) && (
            <Link className="button" to={`/monitor?subnet=${encodeURIComponent(subnet)}`}>
              <Activity size={14} />
              มอนิเตอร์วง {subnet}.x
            </Link>
          )}
        </div>
      </div>

      {pendingDevice && (
        <Modal
          title={`ยืนยันอัปเดตสเปก · ${hostname || String(asset.name)}`}
          onClose={() => setPendingDevice(null)}
          busy={savingSync}
        >
          {diffs.length === 0 ? (
            <p>สเปกในระบบตรงกับข้อมูลล่าสุดจากเครื่องแล้ว ไม่มีความเปลี่ยนแปลงเพิ่มเติม (สามารถกดยืนยันเพื่ออัปเดตเวลาพบล่าสุดได้)</p>
          ) : (
            <>
              <p className="muted" style={{ marginTop: 0 }}>
                ตรวจพบข้อมูลที่เปลี่ยนแปลง {diffs.length} รายการ ตรวจสอบก่อนยืนยันบันทึก:
              </p>
              <div className="table-scroll" style={{ marginBottom: 14 }}>
                <table>
                  <thead>
                    <tr>
                      <th>ฟิลด์</th>
                      <th>ค่าเดิมในทะเบียน</th>
                      <th>ค่าล่าสุดจากเครื่อง</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffs.map((d) => (
                      <tr key={d.field}>
                        <td>
                          <strong>{fieldLabel(d.field, byKey.assets.fields)}</strong>
                        </td>
                        <td className="muted">{d.before || '—'}</td>
                        <td>
                          <strong>{d.after}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="form-actions">
            <button type="button" disabled={savingSync} onClick={() => setPendingDevice(null)}>
              ยกเลิก
            </button>
            <button
              type="button"
              className="primary"
              disabled={savingSync}
              onClick={() => void applySyncedSpecs()}
            >
              {savingSync ? 'กำลังบันทึก…' : 'ยืนยันอัปเดตสเปก'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
