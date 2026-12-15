import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  FileJson,
  Laptop,
  Network,
  Radar,
  RefreshCw,
  Upload,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { all } from '../services/data';
import { buildFormValuesFromSpec, parseSpecJsonInput } from '../lib/asset-autofill';
import { copyText, parseJsonResponse } from '../lib/clipboard';
import type { DiscoveredDevice } from '../lib/discovery';
import type { Row, Value } from '../types/domain';

type AutofillTab = 'local' | 'remote' | 'discovered' | 'json';

const CLIP_COMMAND =
  'powershell -ExecutionPolicy Bypass -File .\\scripts\\collect-windows-asset.ps1 -JsonOnly | clip';

export function AssetSpecAutofill({
  currentName,
  currentDescription,
  onApply,
}: {
  currentName: string;
  currentDescription: string;
  onApply: (values: Record<string, Value>, summary: { label: string; filledCount: number }) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<AutofillTab>('local');
  const [busyMode, setBusyMode] = useState<'local' | 'remote' | null>(null);
  const [lastSummary, setLastSummary] = useState<string>('');

  // Method 2 (Remote WinRM)
  const [remoteTarget, setRemoteTarget] = useState('');
  const [useAltCred, setUseAltCred] = useState(false);
  const [remoteUser, setRemoteUser] = useState('');
  const [remotePass, setRemotePass] = useState('');

  // Method 3 (Discovered / Agent queue)
  const [discSearch, setDiscSearch] = useState('');
  const [selectedDiscId, setSelectedDiscId] = useState('');

  // Method 4 (JSON File / Paste)
  const [jsonText, setJsonText] = useState('');

  // Check whether the local/LAN Node scanner API is reachable on this origin (lazy until expanded).
  const apiProbe = useQuery({
    queryKey: ['lan-interfaces-probe'],
    enabled: expanded,
    retry: false,
    staleTime: 300000,
    queryFn: async () => {
      const res = await fetch('/api/lan/interfaces');
      const ct = res.headers.get('content-type') ?? '';
      if (!res.ok || !ct.includes('application/json')) throw new Error('unavailable');
      return (await res.json()) as { hostname?: string };
    },
  });

  // Load master lookups (Categories / Brands / Models) lazily only when expanded.
  const lookupsQuery = useQuery({
    queryKey: ['asset-autofill-lookups'],
    enabled: expanded,
    staleTime: 300000,
    queryFn: async () => {
      const [categories, brands, models] = await Promise.all([
        all('asset_categories', { select: 'id,code,name' }).catch(() => [] as Row[]),
        all('brands', { select: 'id,code,name' }).catch(() => [] as Row[]),
        all('asset_models', { select: 'id,code,name,brand_id' }).catch(() => [] as Row[]),
      ]);
      return { categories, brands, models };
    },
  });

  // Load discovered/agent-reported devices only when Method 3 tab is opened.
  const discoveredQuery = useQuery({
    queryKey: ['asset-autofill-discovered'],
    enabled: expanded && tab === 'discovered',
    staleTime: 30000,
    queryFn: () => all('discovered_devices').catch(() => [] as Row[]),
  });

  const filteredDiscovered = useMemo(() => {
    const rows = [...(discoveredQuery.data ?? [])].sort((a, b) =>
      String(b.last_seen_at ?? b.updated_at ?? '').localeCompare(
        String(a.last_seen_at ?? a.updated_at ?? ''),
      ),
    );
    const q = discSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.hostname, r.ip_address, r.mac_address, r.serial_number, r.manufacturer, r.model, r.cpu].some(
        (v) => v && String(v).toLowerCase().includes(q),
      ),
    );
  }, [discoveredQuery.data, discSearch]);

  function applyDevice(device: Partial<DiscoveredDevice>) {
    const result = buildFormValuesFromSpec(device, lookupsQuery.data, {
      preserveExistingName: currentName,
      preserveExistingDescription: currentDescription,
    });
    if (!result.filledCount) {
      toast.error('ไม่พบข้อมูลสเปกที่สามารถเติมลงฟอร์มได้');
      return;
    }
    onApply(result.values, { label: result.label, filledCount: result.filledCount });
    const specPreview = [device.cpu, device.ram, device.operating_system]
      .filter(Boolean)
      .slice(0, 3)
      .join(' · ');
    setLastSummary(
      `เติมสเปกจาก ${result.label} แล้ว ${result.filledCount} ช่อง${specPreview ? ` (${specPreview})` : ''}`,
    );
    toast.success(`ดึงสเปก ${result.label} เติมลงฟอร์มแล้ว ${result.filledCount} ช่อง`);
  }

  async function pullLocalPc() {
    setBusyMode('local');
    try {
      const res = await fetch('/api/lan/collect-local', { method: 'POST' });
      const json = await parseJsonResponse<{ device?: Partial<DiscoveredDevice>; error?: string }>(
        res,
        'ไม่สามารถติดต่อ Local Scanner API ได้ กรุณาเลือกวิธีจากรายการที่สแกนหรือไฟล์ JSON แทน',
      );
      if (!res.ok || !json.device) {
        throw new Error(json.error || 'ไม่สามารถดึงสเปกเครื่องนี้ได้');
      }
      applyDevice(json.device);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'ไม่สามารถติดต่อ Local Scanner API ได้ กรุณาเลือกวิธีจากรายการที่สแกนหรือไฟล์ JSON แทน',
      );
    } finally {
      setBusyMode(null);
    }
  }

  async function pullRemotePc() {
    const target = remoteTarget.trim();
    if (!target) {
      toast.error('กรุณาระบุ IP หรือ Hostname ของเครื่องในวง LAN');
      return;
    }
    setBusyMode('remote');
    try {
      const res = await fetch('/api/lan/collect-remote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          ...(useAltCred && remoteUser.trim() && remotePass
            ? { username: remoteUser.trim(), password: remotePass }
            : {}),
        }),
      });
      const json = await parseJsonResponse<{ device?: Partial<DiscoveredDevice>; error?: string }>(
        res,
        `ไม่สามารถดึงสเปกจาก ${target} ได้`,
      );
      if (!res.ok || !json.device) {
        throw new Error(json.error || `ไม่สามารถดึงสเปกจาก ${target} ได้`);
      }
      setRemotePass('');
      applyDevice(json.device);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ดึงสเปกผ่าน LAN ไม่สำเร็จ');
    } finally {
      setBusyMode(null);
    }
  }

  function applySelectedDiscovered() {
    const targetId = selectedDiscId || filteredDiscovered[0]?.id;
    const row = filteredDiscovered.find((r) => r.id === targetId);
    if (!row) {
      toast.error('กรุณาเลือกเครื่องจากรายการที่สแกนก่อน');
      return;
    }
    applyDevice({
      hostname: row.hostname ? String(row.hostname) : null,
      ip_address: row.ip_address ? String(row.ip_address) : null,
      mac_address: row.mac_address ? String(row.mac_address) : null,
      serial_number: row.serial_number ? String(row.serial_number) : null,
      manufacturer: row.manufacturer ? String(row.manufacturer) : null,
      model: row.model ? String(row.model) : null,
      it_type: row.it_type ? String(row.it_type) : 'Desktop',
      operating_system: row.operating_system ? String(row.operating_system) : null,
      os_version: row.os_version ? String(row.os_version) : null,
      cpu: row.cpu ? String(row.cpu) : null,
      ram: row.ram ? String(row.ram) : null,
      storage: row.storage ? String(row.storage) : null,
      gpu: row.gpu ? String(row.gpu) : null,
      domain: row.domain ? String(row.domain) : null,
      antivirus: row.antivirus ? String(row.antivirus) : null,
      logged_in_user: row.logged_in_user ? String(row.logged_in_user) : null,
    });
  }

  function applyJsonPayload(raw: string) {
    try {
      const devices = parseSpecJsonInput(raw);
      applyDevice(devices[0]);
      if (devices.length > 1) {
        toast.info(`ไฟล์นี้มี ${devices.length} เครื่อง ระบบเติมข้อมูลเครื่องแรก (${devices[0].hostname ?? devices[0].ip_address ?? ''}) ให้แล้ว`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'อ่านข้อมูล JSON ไม่สำเร็จ');
    }
  }

  async function handleJsonFile(file: File) {
    const text = await file.text();
    setJsonText(text);
    applyJsonPayload(text);
  }

  const localApiReady = Boolean(apiProbe.data);

  return (
    <div className="autofill-card">
      <div className="autofill-bar">
        <div className="autofill-title">
          <Zap size={16} />
          <div>
            <strong>ดึงสเปกคอมพิวเตอร์อัตโนมัติ</strong>
            <small>กรอก Hostname, Serial, IP, MAC, CPU, RAM, Disk, OS ให้อัตโนมัติในคลิกเดียว</small>
          </div>
        </div>
        <div className="autofill-quick-actions">
          {localApiReady && (
            <button
              type="button"
              className="primary"
              disabled={busyMode !== null}
              onClick={() => void pullLocalPc()}
            >
              {busyMode === 'local' ? <RefreshCw size={14} className="spin" /> : <Laptop size={14} />}
              {busyMode === 'local' ? 'กำลังดึงสเปก…' : 'ดึงสเปกเครื่องนี้'}
            </button>
          )}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <span>{expanded ? 'ซ่อนตัวเลือก' : 'เลือกวิธีดึงสเปก (4 วิธี)'}</span>
            <ChevronDown
              size={14}
              style={{
                transform: expanded ? 'rotate(180deg)' : 'none',
                transition: 'transform 0.15s',
              }}
            />
          </button>
        </div>
      </div>

      {lastSummary && (
        <div className="autofill-success" role="status">
          <CheckCircle2 size={15} />
          <span>{lastSummary}</span>
        </div>
      )}

      {expanded && (
        <div className="autofill-body">
          <div className="autofill-tabs" role="tablist" aria-label="วิธีดึงสเปกคอมพิวเตอร์">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'local'}
              className={tab === 'local' ? 'active' : ''}
              onClick={() => setTab('local')}
            >
              <Laptop size={14} />
              1. เครื่องนี้
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'remote'}
              className={tab === 'remote' ? 'active' : ''}
              onClick={() => setTab('remote')}
            >
              <Network size={14} />
              2. ผ่านวง LAN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'discovered'}
              className={tab === 'discovered' ? 'active' : ''}
              onClick={() => setTab('discovered')}
            >
              <Radar size={14} />
              3. จากรายการที่สแกน
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'json'}
              className={tab === 'json' ? 'active' : ''}
              onClick={() => setTab('json')}
            >
              <FileJson size={14} />
              4. ไฟล์ / วาง JSON
            </button>
          </div>

          {tab === 'local' && (
            <div className="autofill-pane">
              {localApiReady ? (
                <div className="autofill-row">
                  <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                    ดึงสเปกฮาร์ดแวร์และซอฟต์แวร์จากเครื่องที่เปิดเซิร์ฟเวอร์อยู่ ({apiProbe.data?.hostname ?? 'เครื่องนี้'}) ทันที
                  </p>
                  <button
                    type="button"
                    className="primary"
                    disabled={busyMode !== null}
                    onClick={() => void pullLocalPc()}
                  >
                    {busyMode === 'local' ? <RefreshCw size={14} className="spin" /> : <Laptop size={14} />}
                    {busyMode === 'local' ? 'กำลังอ่านสเปก…' : 'ดึงสเปกเครื่องนี้ทันที'}
                  </button>
                </div>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  โหมดนี้ต้องเปิดผ่าน Local/LAN Server (<code>npm run local</code> หรือ{' '}
                  <code>npm run local:lan</code>) หากใช้งานผ่านเว็บคลาวด์ให้เลือกแท็บ{' '}
                  <b>3. จากรายการที่สแกน</b> หรือ <b>4. ไฟล์ / วาง JSON</b> แทน
                </p>
              )}
            </div>
          )}

          {tab === 'remote' && (
            <div className="autofill-pane">
              {!localApiReady ? (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  การดึงสเปกผ่าน WinRM ต้องรันผ่าน Local/LAN Server บนเครื่อง Windows ในวงเครือข่ายเดียวกับเครื่องปลายทาง
                </p>
              ) : (
                <>
                  <div className="autofill-remote-row">
                    <input
                      aria-label="IP หรือ Hostname ในวง LAN"
                      placeholder="ระบุ IP หรือ Hostname เช่น 192.168.0.50 หรือ PC-ACC-01"
                      value={remoteTarget}
                      onChange={(e) => setRemoteTarget(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void pullRemotePc();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="primary"
                      disabled={busyMode !== null}
                      onClick={() => void pullRemotePc()}
                    >
                      {busyMode === 'remote' ? (
                        <RefreshCw size={14} className="spin" />
                      ) : (
                        <Network size={14} />
                      )}
                      {busyMode === 'remote' ? 'กำลังเชื่อมต่อ…' : 'ดึงสเปกผ่าน LAN'}
                    </button>
                  </div>
                  <label className="check-row" style={{ margin: '8px 0 0', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={useAltCred}
                      onChange={(e) => setUseAltCred(e.target.checked)}
                    />
                    ใช้บัญชีผู้ดูแลระบบอื่น (เช่น DOMAIN\Administrator — ไม่มีการบันทึกรหัสผ่าน)
                  </label>
                  {useAltCred && (
                    <div className="autofill-cred-grid">
                      <input
                        aria-label="ชื่อผู้ใช้ผู้ดูแลระบบ"
                        placeholder="DOMAIN\Administrator หรือ .\Administrator"
                        autoComplete="off"
                        value={remoteUser}
                        onChange={(e) => setRemoteUser(e.target.value)}
                      />
                      <input
                        type="password"
                        aria-label="รหัสผ่านผู้ดูแลระบบ"
                        placeholder="รหัสผ่าน"
                        autoComplete="new-password"
                        value={remotePass}
                        onChange={(e) => setRemotePass(e.target.value)}
                      />
                    </div>
                  )}
                  <small className="muted" style={{ display: 'block', marginTop: 6 }}>
                    เครื่องปลายทางต้องเปิด PowerShell Remoting (
                    <code>Enable-PSRemoting -Force</code>) หากเป็นเครื่องนอกโดเมนแนะนำใช้วิธีที่ 3 หรือ 4
                  </small>
                </>
              )}
            </div>
          )}

          {tab === 'discovered' && (
            <div className="autofill-pane">
              <div className="autofill-remote-row" style={{ marginBottom: 8 }}>
                <input
                  aria-label="ค้นหาเครื่องที่สแกนแล้ว"
                  placeholder="ค้นหาด้วย Hostname, IP, Serial, ยี่ห้อ…"
                  value={discSearch}
                  onChange={(e) => setDiscSearch(e.target.value)}
                />
                <button
                  type="button"
                  disabled={discoveredQuery.isFetching}
                  onClick={() => void discoveredQuery.refetch()}
                >
                  <RefreshCw size={14} className={discoveredQuery.isFetching ? 'spin' : ''} />
                  รีเฟรช
                </button>
              </div>
              {discoveredQuery.isLoading ? (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  กำลังโหลดรายการอุปกรณ์ที่สแกนไว้…
                </p>
              ) : !filteredDiscovered.length ? (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  ยังไม่พบเครื่องในกล่องตรวจสอบ (สามารถสแกนหรือส่งข้อมูลจาก PowerShell Agent ได้ที่เมนู <b>สแกนเครือข่าย LAN</b>)
                </p>
              ) : (
                <div className="autofill-remote-row">
                  <select
                    aria-label="เลือกเครื่องจากรายการที่สแกนแล้ว"
                    value={selectedDiscId || filteredDiscovered[0]?.id || ''}
                    onChange={(e) => setSelectedDiscId(e.target.value)}
                  >
                    {filteredDiscovered.map((r) => (
                      <option key={r.id} value={r.id}>
                        {[
                          r.hostname || r.ip_address || r.mac_address || 'ไม่ระบุชื่อ',
                          r.ip_address ? `(${r.ip_address})` : '',
                          r.model || r.manufacturer || '',
                          r.ram || '',
                          r.operating_system || '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="primary" onClick={applySelectedDiscovered}>
                    เติมสเปกลงฟอร์ม
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'json' && (
            <div className="autofill-pane">
              <div className="autofill-row" style={{ marginBottom: 8 }}>
                <label className="button" style={{ margin: 0 }}>
                  <Upload size={14} />
                  เลือกไฟล์ .json
                  <input
                    type="file"
                    aria-label="เลือกไฟล์สเปกคอม JSON"
                    className="sr-only"
                    accept=".json,application/json"
                    onChange={(e) => {
                      if (e.target.files?.[0]) void handleJsonFile(e.target.files[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyText(CLIP_COMMAND);
                    if (ok) toast.success('คัดลอกคำสั่ง PowerShell แล้ว');
                    else toast.error('ไม่สามารถคัดลอกคำสั่งได้');
                  }}
                >
                  <Copy size={14} />
                  คัดลอกคำสั่งดึงสเปกลงคลิปบอร์ด
                </button>
              </div>
              <textarea
                rows={3}
                aria-label="วางข้อความ JSON สเปกคอมพิวเตอร์"
                placeholder='วางผลลัพธ์ JSON จาก PowerShell เช่น {"hostname":"PC-01","ip_address":"192.168.0.50","cpu":"Intel Core i5","ram":"16 GB",...}'
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                <button
                  type="button"
                  className="primary"
                  disabled={!jsonText.trim()}
                  onClick={() => applyJsonPayload(jsonText)}
                >
                  อ่าน JSON และเติมลงฟอร์ม
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
