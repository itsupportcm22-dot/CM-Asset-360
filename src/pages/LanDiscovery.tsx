import { Fragment, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Radar,
  Monitor,
  Printer,
  Network,
  Package,
  Layers,
  Upload,
  RefreshCw,
  Plus,
  CheckCircle2,
  EyeOff,
  Eye,
  Download,
  Copy,
  Terminal,
  Cpu,
} from 'lucide-react';
import { toast } from 'sonner';
import { all, save } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { isDemo } from '../lib/supabase';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  Modal,
  PageHeader,
  SearchInput,
  StatusBadge,
} from '../components/ui';
import {
  buildAssetPatchFromDevice,
  buildDeviceFingerprint,
  classifyDiscoveryCategory,
  compareDiscoveredDevices,
  diffDiscoveredWithAsset,
  DISCOVERY_CATEGORY_META,
  matchDiscoveredAsset,
  type DiscoveredDevice,
  type DiscoveryCategory,
  type DiscoveryCategoryFilter,
  type SoftwareEntry,
} from '../lib/discovery';
import { byKey } from '../lib/modules';
import { fieldLabel, formatDate, t } from '../lib/locale';
import { copyText as safeCopyText, parseJsonResponse } from '../lib/clipboard';
import {
  buildAutoTaskInstallerCmd,
  buildLinuxAgentSh,
  buildOneShotAgentCmd,
  triggerTextDownload,
} from '../lib/agent-cmd';
import type { Row } from '../types/domain';

type LocalSubnet = {
  interface: string;
  ip: string;
  mac: string | null;
  cidr: string;
  hostCount: number;
};

function parseSoftwareList(raw: unknown): SoftwareEntry[] {
  if (Array.isArray(raw)) return raw as SoftwareEntry[];
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SoftwareEntry[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function rowToDiscovered(row: Row): DiscoveredDevice {
  return {
    id: row.id,
    source: (row.source as DiscoveredDevice['source']) ?? 'lan_scan',
    fingerprint: String(row.fingerprint ?? row.id),
    hostname: row.hostname ? String(row.hostname) : null,
    ip_address: row.ip_address ? String(row.ip_address) : null,
    mac_address: row.mac_address ? String(row.mac_address) : null,
    serial_number: row.serial_number ? String(row.serial_number) : null,
    manufacturer: row.manufacturer ? String(row.manufacturer) : null,
    model: row.model ? String(row.model) : null,
    it_type: row.it_type ? String(row.it_type) : null,
    operating_system: row.operating_system ? String(row.operating_system) : null,
    os_version: row.os_version ? String(row.os_version) : null,
    cpu: row.cpu ? String(row.cpu) : null,
    ram: row.ram ? String(row.ram) : null,
    storage: row.storage ? String(row.storage) : null,
    gpu: row.gpu ? String(row.gpu) : null,
    domain: row.domain ? String(row.domain) : null,
    antivirus: row.antivirus ? String(row.antivirus) : null,
    logged_in_user: row.logged_in_user ? String(row.logged_in_user) : null,
    open_ports: row.open_ports ? String(row.open_ports) : null,
    installed_software: parseSoftwareList(row.installed_software),
    status: (row.status as DiscoveredDevice['status']) ?? 'Pending',
    matched_asset_id: row.matched_asset_id ? String(row.matched_asset_id) : null,
    last_seen_at: row.last_seen_at ? String(row.last_seen_at) : row.updated_at,
  };
}

function CategoryIcon({ category, size = 15 }: { category: DiscoveryCategoryFilter; size?: number }) {
  if (category === 'computer') return <Monitor size={size} />;
  if (category === 'printer') return <Printer size={size} />;
  if (category === 'network') return <Network size={size} />;
  if (category === 'other') return <Package size={size} />;
  return <Layers size={size} />;
}

export default function LanDiscovery() {
  const { grants } = useAuth();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'scan' | 'agent'>('scan');
  const [cidr, setCidr] = useState('');
  const [deepWindows, setDeepWindows] = useState(true);
  const [showScanAdvanced, setShowScanAdvanced] = useState(false);
  const [snmpCommunity, setSnmpCommunity] = useState('public');
  const [scanUser, setScanUser] = useState('');
  const [scanPass, setScanPass] = useState('');
  const [scanning, setScanning] = useState(false);
  const [collectingLocal, setCollectingLocal] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'new' | 'matched' | 'ignored'>('all');
  const [categoryFilter, setCategoryFilter] = useState<DiscoveryCategoryFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkImportConfirm, setBulkImportConfirm] = useState<DiscoveredDevice[] | null>(null);
  const [bulkIncludeSoftware, setBulkIncludeSoftware] = useState(true);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [inspecting, setInspecting] = useState<DiscoveredDevice | null>(null);
  const [syncSoftware, setSyncSoftware] = useState(true);
  const [targetCategoryId, setTargetCategoryId] = useState('');
  const [targetSiteId, setTargetSiteId] = useState('');
  const [targetDeptId, setTargetDeptId] = useState('');
  const [scanSummary, setScanSummary] = useState('');
  const [agentToken, setAgentToken] = useState('');
  const [showAgentToken, setShowAgentToken] = useState(false);

  const canView = can(grants, 'assets', 'view');
  const canWrite = can(grants, 'assets', 'create') || can(grants, 'assets', 'update');

  // Probe whether the local Node LAN Scanner API is available on this origin.
  const ifaceQuery = useQuery({
    queryKey: ['lan-interfaces'],
    retry: false,
    staleTime: 300000,
    queryFn: async () => {
      const res = await fetch('/api/lan/interfaces');
      const ct = res.headers.get('content-type') ?? '';
      if (!res.ok || !ct.includes('application/json')) throw new Error('Scanner API unavailable');
      const data = (await res.json()) as { subnets: LocalSubnet[]; hostname: string };
      if (data.subnets[0]?.cidr) setCidr((cur) => cur || data.subnets[0].cidr);
      return data;
    },
  });

  const dataQuery = useQuery({
    queryKey: ['lan-discovery-data'],
    enabled: canView,
    queryFn: async () => {
      const [discovered, assets, categories, brands, sites, departments] = await Promise.all([
        all('discovered_devices').catch(() => [] as Row[]),
        all('assets', {
          select:
            'id,code,name,serial_number,mac_address,hostname,ip_address,it_type,operating_system,os_version,cpu,ram,storage,gpu,domain,antivirus',
        }),
        all('asset_categories', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('brands', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('sites', { select: 'id,name,company_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('departments', { select: 'id,name,site_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
      ]);
      return {
        devices: discovered.map(rowToDiscovered),
        assets,
        categories,
        brands,
        sites,
        departments,
      };
    },
  });

  const targetDepartments = useMemo(() => {
    const depts = dataQuery.data?.departments ?? [];
    if (!targetSiteId) return depts;
    return depts.filter((d) => !d.site_id || String(d.site_id) === targetSiteId);
  }, [dataQuery.data?.departments, targetSiteId]);

  // Persist a batch of discovered/agent devices into `discovered_devices` (deduplicated by fingerprint).
  async function saveDiscoveredBatch(incoming: DiscoveredDevice[]) {
    const existing = dataQuery.data?.devices ?? [];
    const assets = dataQuery.data?.assets ?? [];
    const byFp = new Map(existing.map((d) => [d.fingerprint, d]));

    let savedCount = 0;
    for (const raw of incoming) {
      const fp = raw.fingerprint || buildDeviceFingerprint(raw);
      const prev = byFp.get(fp);
      const match = matchDiscoveredAsset(raw, assets);
      const swPayload = isDemo
        ? JSON.stringify(raw.installed_software ?? [])
        : ((raw.installed_software ?? []) as unknown as string);

      const recordValues = {
        source: raw.source ?? 'lan_scan',
        fingerprint: fp,
        hostname: raw.hostname || prev?.hostname || null,
        ip_address: raw.ip_address || prev?.ip_address || null,
        mac_address: raw.mac_address || prev?.mac_address || null,
        serial_number: raw.serial_number || prev?.serial_number || null,
        manufacturer: raw.manufacturer || prev?.manufacturer || null,
        model: raw.model || prev?.model || null,
        it_type: raw.it_type || prev?.it_type || 'Other',
        operating_system: raw.operating_system || prev?.operating_system || null,
        os_version: raw.os_version || prev?.os_version || null,
        cpu: raw.cpu || prev?.cpu || null,
        ram: raw.ram || prev?.ram || null,
        storage: raw.storage || prev?.storage || null,
        gpu: raw.gpu || prev?.gpu || null,
        domain: raw.domain || prev?.domain || null,
        antivirus: raw.antivirus || prev?.antivirus || null,
        logged_in_user: raw.logged_in_user || prev?.logged_in_user || null,
        open_ports: raw.open_ports || prev?.open_ports || null,
        installed_software:
          raw.installed_software?.length
            ? swPayload
            : isDemo
              ? JSON.stringify(prev?.installed_software ?? [])
              : ((prev?.installed_software ?? []) as unknown as string),
        matched_asset_id: match?.asset.id ?? prev?.matched_asset_id ?? null,
        status: prev?.status === 'Ignored' ? 'Ignored' : 'Pending',
        last_seen_at: raw.last_seen_at || new Date().toISOString(),
      };

      await save('discovered_devices', recordValues, prev?.id);
      savedCount++;
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['lan-discovery-data'] }),
      qc.invalidateQueries({ queryKey: ['dashboard-pending-discovered'] }),
    ]);
    return savedCount;
  }

  async function runLanScan() {
    const targetCidr = cidr.trim() || ifaceQuery.data?.subnets[0]?.cidr;
    if (!targetCidr) {
      toast.error('กรุณาระบุช่วง Private Subnet เช่น 192.168.1.0/24');
      return;
    }
    setScanning(true);
    setScanSummary(
      `กำลังสแกนเชิงลึกวง ${targetCidr} (Ping + ARP + NetBIOS + SNMP ปริ้นเตอร์/สวิตช์ + HTTP${deepWindows ? ' + ดึงสเปก Windows WinRM/WMI' : ''})…`,
    );
    try {
      const res = await fetch('/api/lan/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cidr: targetCidr,
          deepWindows,
          snmpCommunity: snmpCommunity.trim() || 'public',
          ...(deepWindows && scanUser.trim() && scanPass
            ? { username: scanUser.trim(), password: scanPass }
            : {}),
        }),
      });
      const json = await parseJsonResponse<{
        devices?: DiscoveredDevice[];
        cidr?: string;
        scannedHosts?: number;
        durationMs?: number;
        stats?: {
          snmpEnriched?: number;
          httpEnriched?: number;
          netbiosEnriched?: number;
          windowsDeepSucceeded?: number;
        };
        error?: string;
      }>(res, 'สแกนวง LAN ไม่สำเร็จ');
      if (!res.ok) throw new Error(json.error || 'สแกนวง LAN ไม่สำเร็จ');
      setScanPass('');
      const count = await saveDiscoveredBatch(json.devices ?? []);
      const sec = ((json.durationMs ?? 0) / 1000).toFixed(1);
      const st = json.stats;
      const details = st
        ? [
            st.windowsDeepSucceeded ? `สเปกลึก Windows ${st.windowsDeepSucceeded}` : '',
            st.snmpEnriched ? `SNMP ${st.snmpEnriched}` : '',
            st.httpEnriched ? `เว็บ/ปริ้นเตอร์ ${st.httpEnriched}` : '',
            st.netbiosEnriched ? `NetBIOS ${st.netbiosEnriched}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : '';
      setScanSummary(
        `สแกน ${json.cidr} (${json.scannedHosts} IP) เสร็จใน ${sec} วินาที · พบอุปกรณ์ออนไลน์ ${count} รายการ${details ? ` (${details})` : ''}`,
      );
      toast.success(`สแกนเสร็จสิ้น พบอุปกรณ์ ${count} รายการ`);
    } catch (e) {
      setScanSummary('');
      toast.error(friendlyError(e));
    } finally {
      setScanning(false);
    }
  }

  async function runLocalDeepScan() {
    setCollectingLocal(true);
    try {
      const res = await fetch('/api/lan/collect-local', { method: 'POST' });
      const json = await parseJsonResponse<{ device?: DiscoveredDevice; error?: string }>(
        res,
        'ดึงข้อมูลเครื่องปัจจุบันไม่สำเร็จ',
      );
      if (!res.ok) throw new Error(json.error || 'ดึงข้อมูลเครื่องปัจจุบันไม่สำเร็จ');
      if (json.device) {
        await saveDiscoveredBatch([json.device]);
        toast.success(`ดึงสเปกเครื่อง ${json.device.hostname ?? 'ปัจจุบัน'} เรียบร้อยแล้ว`);
      }
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setCollectingLocal(false);
    }
  }

  async function pullAgentInbox() {
    setCollectingLocal(true);
    try {
      const res = await fetch('/api/lan/inbox');
      const json = await parseJsonResponse<{ devices?: DiscoveredDevice[]; error?: string }>(
        res,
        'โหลดข้อมูลจาก Agent Inbox ไม่สำเร็จ',
      );
      if (!res.ok) throw new Error(json.error || 'โหลดข้อมูลจาก Agent Inbox ไม่สำเร็จ');
      const list = json.devices ?? [];
      if (!list.length) {
        toast.info('ยังไม่มีข้อมูลใหม่ใน Agent Inbox');
        return;
      }
      await saveDiscoveredBatch(list);
      await fetch('/api/lan/inbox', { method: 'DELETE' });
      toast.success(`นำเข้าข้อมูลจาก PowerShell Agent แล้ว ${list.length} เครื่อง`);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setCollectingLocal(false);
    }
  }

  async function handleJsonUpload(file: File) {
    setCollectingLocal(true);
    try {
      const parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      const rawList = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.devices)
          ? parsed.devices
          : [parsed];
      const normalized: DiscoveredDevice[] = rawList
        .filter((d: unknown) => d && typeof d === 'object')
        .map((d: Record<string, unknown>) => ({
          source: 'json_upload',
          fingerprint: buildDeviceFingerprint(d as Partial<DiscoveredDevice>),
          hostname: d.hostname ? String(d.hostname) : null,
          ip_address: d.ip_address ? String(d.ip_address) : null,
          mac_address: d.mac_address ? String(d.mac_address) : null,
          serial_number: d.serial_number ? String(d.serial_number) : null,
          manufacturer: d.manufacturer ? String(d.manufacturer) : null,
          model: d.model ? String(d.model) : null,
          it_type: d.it_type ? String(d.it_type) : 'Desktop',
          operating_system: d.operating_system ? String(d.operating_system) : null,
          os_version: d.os_version ? String(d.os_version) : null,
          cpu: d.cpu ? String(d.cpu) : null,
          ram: d.ram ? String(d.ram) : null,
          storage: d.storage ? String(d.storage) : null,
          gpu: d.gpu ? String(d.gpu) : null,
          domain: d.domain ? String(d.domain) : null,
          antivirus: d.antivirus ? String(d.antivirus) : null,
          logged_in_user: d.logged_in_user ? String(d.logged_in_user) : null,
          open_ports: d.open_ports ? String(d.open_ports) : null,
          installed_software: parseSoftwareList(d.installed_software),
          last_seen_at: d.last_seen_at ? String(d.last_seen_at) : new Date().toISOString(),
        }));
      if (!normalized.length) throw new Error('ไม่พบข้อมูลอุปกรณ์ในไฟล์ JSON');
      const count = await saveDiscoveredBatch(normalized);
      toast.success(`นำเข้าผลสแกนจากไฟล์ JSON แล้ว ${count} เครื่อง`);
    } catch (e) {
      toast.error(e instanceof SyntaxError ? 'ไฟล์ JSON ไม่ถูกต้อง' : friendlyError(e));
    } finally {
      setCollectingLocal(false);
    }
  }

  async function syncInstalledSoftware(assetId: string, softwareList: SoftwareEntry[]) {
    if (!softwareList.length || !can(grants, 'software', 'create')) return;
    const [existingSoftware, existingInstalls] = await Promise.all([
      all('software').catch(() => [] as Row[]),
      all('software_installations', { filters: { asset_id: assetId } }).catch(() => [] as Row[]),
    ]);
    const swByName = new Map(existingSoftware.map((s) => [String(s.name).toLowerCase(), s]));
    const installedIds = new Set(existingInstalls.map((i) => String(i.software_id)));

    // Sync up to 40 key software entries per device to keep database tidy.
    for (const item of softwareList.slice(0, 40)) {
      const key = item.name.trim().toLowerCase();
      if (!key) continue;
      let swRow = swByName.get(key);
      if (!swRow) {
        swRow = await save('software', {
          name: item.name.trim(),
          publisher: item.publisher ?? null,
          version: item.version ?? null,
        });
        swByName.set(key, swRow);
      }
      if (!installedIds.has(swRow.id)) {
        await save('software_installations', {
          software_id: swRow.id,
          asset_id: assetId,
          installed_date: new Date().toISOString().slice(0, 10),
          notes: 'ตรวจพบอัตโนมัติจาก Windows Inventory Agent',
        });
        installedIds.add(swRow.id);
      }
    }
  }

  async function importAsNewAsset(
    device: DiscoveredDevice,
    includeSoftware = false,
    options?: { silent?: boolean; skipInvalidate?: boolean },
  ) {
    if (!device.id) return;
    setBusyId(device.id);
    try {
      const categories = dataQuery.data?.categories ?? [];
      const brands = dataQuery.data?.brands ?? [];

      const devCategory = classifyDiscoveryCategory(device.it_type);
      const matchedCat =
        categories.find((c) => {
          const name = String(c.name ?? '').toLowerCase();
          if (devCategory === 'network') return /เครือข่าย|network/.test(name);
          if (devCategory === 'printer') return /ปริ้น|พิมพ์|printer|ต่อพ่วง|สำนักงาน/.test(name);
          if (devCategory === 'other') return /ต่อพ่วง|อุปกรณ์|สำนักงาน|peripheral|other/.test(name);
          return /คอมพิวเตอร์|ไอที|computer|it/.test(name);
        }) ??
        categories.find((c) => /คอมพิวเตอร์|ไอที|computer|it/.test(String(c.name ?? '').toLowerCase()));
      const matchedBrand = device.manufacturer
        ? brands.find((b) =>
            device.manufacturer!.toLowerCase().includes(String(b.name ?? '').toLowerCase()),
          )
        : undefined;

      const brandModelTitle = device.model
        ? device.manufacturer &&
          !device.model.toLowerCase().includes(device.manufacturer.toLowerCase())
          ? `${device.manufacturer} ${device.model}`
          : device.model
        : '';

      const displayName =
        device.hostname ||
        brandModelTitle ||
        device.manufacturer ||
        device.ip_address ||
        device.mac_address ||
        'อุปกรณ์เครือข่าย';

      const sites = dataQuery.data?.sites ?? [];
      const departments = dataQuery.data?.departments ?? [];
      const selectedDept = targetDeptId
        ? departments.find((d) => d.id === targetDeptId)
        : undefined;
      const resolvedSiteId =
        targetSiteId || (selectedDept?.site_id ? String(selectedDept.site_id) : '');
      const resolvedSite = resolvedSiteId
        ? sites.find((s) => s.id === resolvedSiteId)
        : undefined;

      const created = await save('assets', {
        name: displayName,
        status: 'active',
        category_id: targetCategoryId || matchedCat?.id || null,
        brand_id: matchedBrand?.id ?? null,
        company_id: resolvedSite?.company_id ? String(resolvedSite.company_id) : null,
        site_id: resolvedSiteId || null,
        department_id: targetDeptId || null,
        description:
          [device.manufacturer, device.model, device.logged_in_user ? `ผู้ใช้ล่าสุด: ${device.logged_in_user}` : '']
            .filter(Boolean)
            .join(' · ') || null,
        ...buildAssetPatchFromDevice(device),
      });

      if (includeSoftware && device.installed_software?.length) {
        await syncInstalledSoftware(created.id, device.installed_software);
      }

      await save(
        'discovered_devices',
        { status: 'Imported', matched_asset_id: created.id },
        device.id,
      );
      setSelectedIds((prev) => prev.filter((id) => id !== device.id));
      setInspecting(null);
      if (!options?.skipInvalidate) {
        await invalidateModule(qc, 'assets');
      await invalidateModule(qc, 'discovered_devices');
      }
      if (!options?.silent) {
        toast.success(`ลงทะเบียนทรัพย์สิน ${created.code} · ${created.name} แล้ว`);
      }
      return true;
    } catch (e) {
      toast.error(friendlyError(e));
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function updateExistingAsset(
    device: DiscoveredDevice,
    asset: Row,
    includeSoftware = false,
  ) {
    if (!device.id) return;
    setBusyId(device.id);
    try {
      await save('assets', buildAssetPatchFromDevice(device), asset.id);
      if (includeSoftware && device.installed_software?.length) {
        await syncInstalledSoftware(asset.id, device.installed_software);
      }
      await save(
        'discovered_devices',
        { status: 'Updated', matched_asset_id: asset.id },
        device.id,
      );
      setInspecting(null);
      await invalidateModule(qc, 'assets');
      await invalidateModule(qc, 'discovered_devices');
      toast.success(`อัปเดตข้อมูล ${asset.code} · ${asset.name} แล้ว`);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusyId(null);
    }
  }

  async function toggleIgnore(device: DiscoveredDevice) {
    if (!device.id) return;
    setBusyId(device.id);
    try {
      const nextStatus = device.status === 'Ignored' ? 'Pending' : 'Ignored';
      await save('discovered_devices', { status: nextStatus }, device.id);
      await Promise.all([
      qc.invalidateQueries({ queryKey: ['lan-discovery-data'] }),
      qc.invalidateQueries({ queryKey: ['dashboard-pending-discovered'] }),
    ]);
      toast.success(nextStatus === 'Ignored' ? 'ย้ายไประบุว่าละเว้นแล้ว' : 'นำกลับมารอตรวจสอบแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusyId(null);
    }
  }

  async function bulkImportSelected(targets: DiscoveredDevice[], includeSoftware = false) {
    if (!targets.length) return;
    setBulkBusy(true);
    setBulkProgress({ done: 0, total: targets.length });
    let okCount = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        const ok = await importAsNewAsset(targets[i], includeSoftware, {
          silent: true,
          skipInvalidate: true,
        });
        if (ok) okCount++;
        setBulkProgress({ done: i + 1, total: targets.length });
      }
      await invalidateModule(qc, 'assets');
      await invalidateModule(qc, 'discovered_devices');
      if (includeSoftware) await invalidateModule(qc, 'software_installations');
      if (okCount > 0) {
        toast.success(`ลงทะเบียนทรัพย์สินใหม่เรียบร้อยแล้ว ${okCount} รายการ`);
      }
    } finally {
      setBulkProgress(null);
      setBulkBusy(false);
    }
  }

  async function bulkUpdateChanged(
    targets: { device: DiscoveredDevice; asset: Row }[],
  ) {
    if (!targets.length) return;
    setBulkBusy(true);
    setBulkProgress({ done: 0, total: targets.length });
    let okCount = 0;
    let failCount = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        const { device, asset } = targets[i];
        try {
          await save('assets', buildAssetPatchFromDevice(device), asset.id);
          if (device.id) {
            await save(
              'discovered_devices',
              { status: 'Updated', matched_asset_id: asset.id },
              device.id,
            );
          }
          okCount++;
        } catch {
          failCount++;
        }
        setBulkProgress({ done: i + 1, total: targets.length });
      }
      await invalidateModule(qc, 'assets');
      await invalidateModule(qc, 'discovered_devices');
      if (failCount === 0) {
        toast.success(`อัปเดตสเปกทรัพย์สินเดิมแล้ว ${okCount} รายการ`);
      } else {
        toast.warning(`อัปเดตสำเร็จ ${okCount} รายการ · ไม่สำเร็จ ${failCount} รายการ`);
      }
    } finally {
      setBulkProgress(null);
      setBulkBusy(false);
    }
  }

  async function bulkIgnoreSelected(targets: DiscoveredDevice[]) {
    if (!targets.length) return;
    setBulkBusy(true);
    let okCount = 0;
    try {
      for (const dev of targets) {
        if (!dev.id) continue;
        await save('discovered_devices', { status: 'Ignored' }, dev.id);
        okCount++;
      }
      setSelectedIds([]);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['lan-discovery-data'] }),
        qc.invalidateQueries({ queryKey: ['dashboard-pending-discovered'] }),
      ]);
      if (okCount > 0) {
        toast.success(`ย้ายไปรายการที่ละเว้นแล้ว ${okCount} รายการ`);
      }
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBulkBusy(false);
    }
  }

  const enriched = useMemo(() => {
    const devices = dataQuery.data?.devices ?? [];
    const assets = dataQuery.data?.assets ?? [];
    return devices.map((device) => {
      const match = matchDiscoveredAsset(device, assets);
      const changes = match ? diffDiscoveredWithAsset(device, match.asset) : [];
      const category = classifyDiscoveryCategory(device.it_type);
      return { device, match, changes, category };
    });
  }, [dataQuery.data]);

  const counts = useMemo(
    () => ({
      total: enriched.length,
      newCount: enriched.filter((e) => !e.match && e.device.status !== 'Ignored').length,
      matchedCount: enriched.filter((e) => Boolean(e.match) && e.device.status !== 'Ignored').length,
      ignoredCount: enriched.filter((e) => e.device.status === 'Ignored').length,
    }),
    [enriched],
  );

  const statusFiltered = useMemo(
    () =>
      enriched.filter(({ device, match }) => {
        if (filterMode === 'new') return !match && device.status !== 'Ignored';
        if (filterMode === 'matched') return Boolean(match) && device.status !== 'Ignored';
        if (filterMode === 'ignored') return device.status === 'Ignored';
        return device.status !== 'Ignored';
      }),
    [enriched, filterMode],
  );

  const categoryCounts = useMemo(() => {
    const tally: Record<DiscoveryCategoryFilter, number> = {
      all: statusFiltered.length,
      computer: 0,
      printer: 0,
      network: 0,
      other: 0,
    };
    for (const item of statusFiltered) {
      tally[item.category]++;
    }
    return tally;
  }, [statusFiltered]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return statusFiltered
      .filter(({ device, category }) => {
        if (categoryFilter !== 'all' && category !== categoryFilter) return false;
        if (!q) return true;
        return [
          device.hostname,
          device.ip_address,
          device.mac_address,
          device.serial_number,
          device.manufacturer,
          device.model,
          device.it_type,
          device.it_type ? t(device.it_type) : '',
          device.operating_system,
          device.logged_in_user,
        ].some((v) => v && v.toLowerCase().includes(q));
      })
      .sort((a, b) => compareDiscoveredDevices(a.device, b.device));
  }, [statusFiltered, categoryFilter, search]);

  const matchedChangedVisible = useMemo(
    () =>
      visible
        .filter((e) => e.match && e.changes.length > 0 && e.device.status !== 'Ignored')
        .map((e) => ({ device: e.device, asset: e.match!.asset })),
    [visible],
  );
  const DISCOVERY_PAGE_SIZE = 50;
  const totalPages = Math.max(1, Math.ceil(visible.length / DISCOVERY_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageVisible = useMemo(
    () => visible.slice(safePage * DISCOVERY_PAGE_SIZE, (safePage + 1) * DISCOVERY_PAGE_SIZE),
    [visible, safePage],
  );
  const pageGroupedVisible = useMemo(() => {
    if (categoryFilter !== 'all') return [];
    const byCat = new Map<DiscoveryCategory, typeof pageVisible>();
    for (const item of pageVisible) {
      const bucket = byCat.get(item.category) ?? [];
      bucket.push(item);
      byCat.set(item.category, bucket);
    }
    return DISCOVERY_CATEGORY_META.map((meta) => ({
      ...meta,
      items: byCat.get(meta.key) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [pageVisible, categoryFilter]);

  const selectableVisible = useMemo(
    () => visible.filter((e) => e.device.id && !e.match && e.device.status !== 'Ignored'),
    [visible],
  );
  const visibleSelectedItems = useMemo(
    () => selectableVisible.filter((e) => e.device.id && selectedIds.includes(e.device.id)),
    [selectableVisible, selectedIds],
  );
  const allVisibleSelected =
    selectableVisible.length > 0 && visibleSelectedItems.length === selectableVisible.length;
  const anyBusy = bulkBusy || busyId !== null;

  if (!canView) return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงระบบสแกนเครือข่าย LAN" />;

  const localEndpoint = `${window.location.origin}/api/lan/ingest`;
  const supabaseBase = (import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const cloudEndpoint = supabaseBase
    ? `${supabaseBase}/functions/v1/agent-ingest`
    : 'https://YOUR_PROJECT.supabase.co/functions/v1/agent-ingest';
  const scriptDownloadHref = ifaceQuery.data
    ? '/api/lan/agent-script'
    : '/collect-windows-asset.ps1';
  const scriptPublicUrl = `${window.location.origin}/collect-windows-asset.ps1`;
  const tokenPlaceholder = agentToken.trim() || 'YOUR_AGENT_INGEST_TOKEN';
  const cloudOneLineCmd = `$f="$env:TEMP\\cm-agent.ps1"; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; iwr "${scriptPublicUrl}" -OutFile $f -UseBasicParsing; powershell -ExecutionPolicy Bypass -File $f -Endpoint "${cloudEndpoint}" -Token "${tokenPlaceholder}"; rm $f -Force`;
  const cloudSingleCmd = `powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ".\\collect-windows-asset.ps1" -Endpoint "${cloudEndpoint}" -Token "${tokenPlaceholder}"`;
  const cloudGpoCmd = `powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "\\\\SERVER\\netlogon\\collect-windows-asset.ps1" -Endpoint "${cloudEndpoint}" -Token "${tokenPlaceholder}"`;
  const cloudAdCmd = `powershell.exe -ExecutionPolicy Bypass -File ".\\collect-windows-asset.ps1" -FromAD -Endpoint "${cloudEndpoint}" -Token "${tokenPlaceholder}"`;
  const cloudTaskCmd = `schtasks /Create /TN "CM-Asset-360-Agent" /SC HOURLY /MO 1 /RU SYSTEM /RL HIGHEST /F /TR "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\\IT\\collect-windows-asset.ps1 -Endpoint '${cloudEndpoint}' -Token '${tokenPlaceholder}'"`;

  function handleDownloadCmd(mode: 'oneshot' | 'autosync' | 'linux') {
    const cleanToken = agentToken.trim();
    if (!cleanToken) {
      toast.error('กรุณากรอก AGENT_INGEST_TOKEN ก่อนดาวน์โหลดไฟล์');
      return;
    }
    if (!supabaseBase) {
      toast.error('ยังไม่พบ URL ของ Supabase ในระบบ');
      return;
    }
    try {
      if (mode === 'linux') {
        const content = buildLinuxAgentSh({
          endpoint: cloudEndpoint,
          token: cleanToken,
        });
        triggerTextDownload('CM-Asset-360-Send-Specs.sh', content);
        toast.success(
          'ดาวน์โหลด CM-Asset-360-Send-Specs.sh แล้ว — บน Linux ให้ตั้ง Allow executing (chmod +x) แล้วดับเบิลคลิกหรือรันได้ทันที',
        );
        return;
      }
      const opts = {
        endpoint: cloudEndpoint,
        scriptUrl: scriptPublicUrl,
        token: cleanToken,
      };
      if (mode === 'oneshot') {
        const content = buildOneShotAgentCmd(opts);
        triggerTextDownload('CM-Asset-360-Send-Specs.cmd', content);
        toast.success('ดาวน์โหลด CM-Asset-360-Send-Specs.cmd แล้ว — นำไปดับเบิลคลิกบนเครื่อง Windows ได้ทันที');
      } else {
        const content = buildAutoTaskInstallerCmd(opts);
        triggerTextDownload('CM-Asset-360-Auto-Sync-Setup.cmd', content);
        toast.success(
          'ดาวน์โหลด CM-Asset-360-Auto-Sync-Setup.cmd แล้ว — คลิกขวา Run as administrator เพื่อติดตั้งส่งอัตโนมัติทุก 1 ชม.',
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'สร้างไฟล์ไม่สำเร็จ');
    }
  }
  const copyText = async (text: string, needsToken = false) => {
    if (needsToken && !agentToken.trim()) {
      toast.warning(
        'ยังไม่ได้กรอก AGENT_INGEST_TOKEN — คัดลอกคำสั่งพร้อมค่าตัวอย่างแล้ว กรุณาแทนที่ YOUR_AGENT_INGEST_TOKEN ก่อนรัน',
      );
    }
    const ok = await safeCopyText(text);
    if (ok) {
      if (!needsToken || agentToken.trim()) toast.success('คัดลอกคำสั่งแล้ว');
    } else toast.error('ไม่สามารถคัดลอกคำสั่งได้');
  };

  const inspectingItem = inspecting
    ? enriched.find((e) => e.device.id === inspecting.id) ?? null
    : null;

  return (
    <>
      <PageHeader
        title="สแกนเครือข่าย LAN & รับข้อมูลเครื่อง"
        description="ค้นหาคอมพิวเตอร์และอุปกรณ์ในวง LAN อัตโนมัติ จับคู่กับทรัพย์สินเดิมด้วย Serial / MAC / Hostname และบันทึกเข้าทะเบียนอย่างปลอดภัย"
        breadcrumbs={[{ label: 'ไอทีและเครือข่าย' }, { label: 'สแกนเครือข่าย LAN' }]}
      >
        <button
          type="button"
          disabled={dataQuery.isFetching}
          onClick={() => void dataQuery.refetch()}
        >
          <RefreshCw size={15} />
          {dataQuery.isFetching ? 'กำลังรีเฟรช…' : 'รีเฟรชรายการ'}
        </button>
        {ifaceQuery.data && canWrite && (
          <>
            <button
              type="button"
              disabled={collectingLocal || scanning}
              onClick={() => void pullAgentInbox()}
            >
              <RefreshCw size={15} />
              ดึงข้อมูลจาก Agent Inbox
            </button>
            <button
              type="button"
              disabled={collectingLocal || scanning}
              onClick={() => void runLocalDeepScan()}
            >
              <Monitor size={15} />
              {collectingLocal ? 'กำลังดึงสเปก…' : 'สแกนสเปกเครื่องนี้'}
            </button>
          </>
        )}
        {canWrite && (
          <label className="button" style={{ margin: 0 }}>
            <Upload size={15} />
            นำเข้าไฟล์ JSON
            <input
              type="file"
              aria-label="นำเข้าไฟล์ผลสแกน JSON"
              className="sr-only"
              accept=".json,application/json"
              disabled={collectingLocal}
              onChange={(e) => {
                if (e.target.files?.[0]) void handleJsonUpload(e.target.files[0]);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </PageHeader>

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scan'}
          className={tab === 'scan' ? 'selected' : ''}
          onClick={() => setTab('scan')}
        >
          สแกนวง LAN & กล่องตรวจสอบ ({counts.total - counts.ignoredCount})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'agent'}
          className={tab === 'agent' ? 'selected' : ''}
          onClick={() => setTab('agent')}
        >
          ติดตั้ง PowerShell Agent / GPO (สเปกละเอียดครบทุกเครื่อง)
        </button>
      </div>

      {tab === 'scan' ? (
        <>
          <section className="panel padded" style={{ marginBottom: 18 }}>
            {ifaceQuery.isError ? (
              <div
                className="notice"
                style={{
                  margin: 0,
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <span>
                  โหมดเว็บ Cloud — ส่งสเปกคอมพิวเตอร์ทั้งองค์กรเข้าหน้านี้ได้ทันทีผ่าน{' '}
                  <strong>PowerShell Agent → Supabase Cloud</strong> (รับสเปกเต็ม + รายชื่อซอฟต์แวร์อัตโนมัติ)
                  หรือกดปุ่ม <strong>นำเข้าไฟล์ JSON</strong> ด้านบน
                </span>
                <div className="actions" style={{ flexWrap: 'wrap' }}>
                  <button type="button" className="primary" onClick={() => setTab('agent')}>
                    <Download size={15} />
                    สร้างไฟล์ดับเบิลคลิก (.cmd) / GPO
                  </button>
                  <a
                    className="button"
                    href={scriptDownloadHref}
                    download="collect-windows-asset.ps1"
                  >
                    <Terminal size={15} />
                    ดาวน์โหลด .ps1
                  </a>
                </div>
              </div>
            ) : (
              <>
                <div className="lan-scan-bar">
                  <label style={{ flex: 1, minWidth: 220 }}>
                    <span>ช่วงวง LAN (Private CIDR เช่น 192.168.1.0/24)</span>
                    <input
                      value={cidr}
                      disabled={scanning}
                      placeholder="192.168.1.0/24"
                      onChange={(e) => setCidr(e.target.value)}
                    />
                  </label>
                  {ifaceQuery.data && ifaceQuery.data.subnets.length > 0 && (
                    <label style={{ minWidth: 240 }}>
                      <span>เลือกจากการ์ดเครือข่ายบนเครื่องนี้</span>
                      <select
                        value={cidr}
                        disabled={scanning}
                        onChange={(e) => setCidr(e.target.value)}
                      >
                        {ifaceQuery.data.subnets.map((s) => (
                          <option key={s.cidr} value={s.cidr}>
                            {s.interface}: {s.cidr} ({s.hostCount} IP)
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    type="button"
                    className="primary"
                    disabled={scanning || !canWrite}
                    onClick={() => void runLanScan()}
                  >
                    <Radar size={16} />
                    {scanning ? 'กำลังสแกนเชิงลึก…' : 'เริ่มสแกนวง LAN'}
                  </button>
                </div>
                <div className="lan-deep-options">
                  <label className="check-row" style={{ margin: 0, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={deepWindows}
                      disabled={scanning}
                      onChange={(e) => setDeepWindows(e.target.checked)}
                    />
                    สแกนเชิงลึกดึงสเปก Windows (WinRM / WMI) + รุ่นปริ้นเตอร์/สวิตช์ (SNMP / HTTP / NetBIOS)
                  </label>
                  <button
                    type="button"
                    style={{ padding: '4px 10px', fontSize: 12.5 }}
                    aria-expanded={showScanAdvanced}
                    onClick={() => setShowScanAdvanced((v) => !v)}
                  >
                    {showScanAdvanced ? 'ซ่อนตั้งค่าขั้นสูง' : 'ตั้งค่าบัญชี Admin / SNMP'}
                  </button>
                </div>
                {showScanAdvanced && (
                  <div className="lan-advanced-grid">
                    <label>
                      <span>SNMP Community (สำหรับปริ้นเตอร์ / สวิตช์)</span>
                      <input
                        value={snmpCommunity}
                        disabled={scanning}
                        placeholder="public"
                        onChange={(e) => setSnmpCommunity(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>บัญชี Admin โดเมน/เครื่องปลายทาง (ไม่บังคับ)</span>
                      <input
                        value={scanUser}
                        disabled={scanning || !deepWindows}
                        autoComplete="off"
                        placeholder="DOMAIN\Administrator หรือ .\Administrator"
                        onChange={(e) => setScanUser(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>รหัสผ่าน Admin (ใช้เฉพาะรอบสแกน ไม่บันทึก)</span>
                      <input
                        type="password"
                        value={scanPass}
                        disabled={scanning || !deepWindows}
                        autoComplete="new-password"
                        placeholder="รหัสผ่าน"
                        onChange={(e) => setScanPass(e.target.value)}
                      />
                    </label>
                  </div>
                )}
                {scanSummary && (
                  <p className="muted" role="status" style={{ marginTop: 10, marginBottom: 0 }}>
                    {scanSummary}
                  </p>
                )}
              </>
            )}
          </section>

          <div className="metrics reliability">
            <MetricCard label="อุปกรณ์ที่พบ (ไม่รวมละเว้น)" value={counts.total - counts.ignoredCount} />
            <MetricCard
              label="เครื่องใหม่ (ยังไม่ลงทะเบียน)"
              value={counts.newCount}
              tone={counts.newCount > 0 ? 'warn' : 'default'}
            />
            <MetricCard label="จับคู่กับทรัพย์สินเดิมแล้ว" value={counts.matchedCount} />
            <MetricCard label="รายการที่ละเว้น (Ignore)" value={counts.ignoredCount} />
          </div>

          <section className="panel">
            <div
              className="discovery-cat-tabs"
              role="tablist"
              aria-label="แยกหมวดหมู่อุปกรณ์ที่สแกนพบ"
            >
              {(
                [
                  { key: 'all' as const, label: 'ทั้งหมด' },
                  ...DISCOVERY_CATEGORY_META.map((m) => ({ key: m.key, label: m.label })),
                ]
              ).map((item) => {
                const active = categoryFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`discovery-cat-tab${active ? ' active' : ''}`}
                    onClick={() => {
                      setCategoryFilter(item.key);
                      setSelectedIds([]);
                    }}
                  >
                    <CategoryIcon category={item.key} size={15} />
                    <span>{item.label}</span>
                    <span className="discovery-cat-count">{categoryCounts[item.key]}</span>
                  </button>
                );
              })}
            </div>

            {canWrite && filterMode !== 'matched' && filterMode !== 'ignored' && (
              <div
                className="table-toolbar"
                style={{
                  flexWrap: 'wrap',
                  borderBottom: '1px solid var(--border)',
                  background: 'var(--soft-bg)',
                  gap: 10,
                }}
              >
                <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>
                  ปลายทางเมื่อลงทะเบียนเข้าทะเบียนทรัพย์สิน:
                </span>
                <select
                  aria-label="หมวดหมู่ปลายทางเมื่อลงทะเบียน"
                  className="toolbar-select"
                  value={targetCategoryId}
                  onChange={(e) => setTargetCategoryId(e.target.value)}
                >
                  <option value="">หมวดหมู่: อัตโนมัติตามประเภท</option>
                  {(dataQuery.data?.categories ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {String(c.name)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="สาขาปลายทางเมื่อลงทะเบียน"
                  className="toolbar-select"
                  value={targetSiteId}
                  onChange={(e) => {
                    const nextSite = e.target.value;
                    setTargetSiteId(nextSite);
                    if (nextSite && targetDeptId) {
                      const dept = dataQuery.data?.departments.find((d) => d.id === targetDeptId);
                      if (dept?.site_id && String(dept.site_id) !== nextSite) setTargetDeptId('');
                    }
                  }}
                >
                  <option value="">สาขา: ไม่ระบุ</option>
                  {(dataQuery.data?.sites ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {String(s.name)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="แผนกปลายทางเมื่อลงทะเบียน"
                  className="toolbar-select"
                  value={targetDeptId}
                  onChange={(e) => {
                    const nextDeptId = e.target.value;
                    setTargetDeptId(nextDeptId);
                    if (nextDeptId && !targetSiteId) {
                      const dept = dataQuery.data?.departments.find((d) => d.id === nextDeptId);
                      if (dept?.site_id) setTargetSiteId(String(dept.site_id));
                    }
                  }}
                >
                  <option value="">แผนก: ไม่ระบุ</option>
                  {targetDepartments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {String(d.name)}
                    </option>
                  ))}
                </select>
                {(targetCategoryId || targetSiteId || targetDeptId) && (
                  <button
                    type="button"
                    onClick={() => {
                      setTargetCategoryId('');
                      setTargetSiteId('');
                      setTargetDeptId('');
                    }}
                  >
                    รีเซ็ตปลายทาง
                  </button>
                )}
              </div>
            )}

            <div className="table-toolbar" style={{ flexWrap: 'wrap' }}>
              <SearchInput
                ariaLabel="ค้นหาอุปกรณ์ที่สแกนพบ"
                placeholder="ค้นหาชื่อเครื่อง, IP, MAC, Serial, ยี่ห้อ, ประเภท…"
                value={search}
                onChange={(val) => {
                  setSearch(val);
                  setPage(0);
                }}
              />
              <select
                aria-label="กรองสถานะผลสแกน"
                className="toolbar-select"
                value={filterMode}
                onChange={(e) => {
                  setFilterMode(e.target.value as 'all' | 'new' | 'matched' | 'ignored');
                  setSelectedIds([]);
                  setPage(0);
                }}
              >
                <option value="all">ทั้งหมดที่ใช้งาน ({counts.total - counts.ignoredCount})</option>
                <option value="new">เฉพาะเครื่องใหม่ ({counts.newCount})</option>
                <option value="matched">จับคู่ทรัพย์สินเดิมแล้ว ({counts.matchedCount})</option>
                <option value="ignored">รายการที่ละเว้น ({counts.ignoredCount})</option>
              </select>
              {matchedChangedVisible.length > 0 && canWrite && (
                <button
                  type="button"
                  disabled={anyBusy}
                  onClick={() => void bulkUpdateChanged(matchedChangedVisible)}
                >
                  <CheckCircle2 size={15} />
                  {bulkBusy && bulkProgress
                    ? `กำลังอัปเดต (${bulkProgress.done}/${bulkProgress.total})…`
                    : `อัปเดตเครื่องที่สเปกเปลี่ยน (${matchedChangedVisible.length})`}
                </button>
              )}
              {visibleSelectedItems.length > 0 && canWrite && (
                <>
                  <button
                    type="button"
                    className="primary"
                    disabled={anyBusy}
                    onClick={() =>
                      setBulkImportConfirm(visibleSelectedItems.map((e) => e.device))
                    }
                  >
                    <Plus size={15} />
                    {bulkBusy && bulkProgress
                      ? `กำลังลงทะเบียน (${bulkProgress.done}/${bulkProgress.total})…`
                      : `ลงทะเบียนเครื่องใหม่ที่เลือก (${visibleSelectedItems.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={anyBusy}
                    onClick={() =>
                      void bulkIgnoreSelected(visibleSelectedItems.map((e) => e.device))
                    }
                  >
                    <EyeOff size={15} />
                    ละเว้นที่เลือก ({visibleSelectedItems.length})
                  </button>
                </>
              )}
            </div>

            {dataQuery.isLoading ? (
              <LoadingSkeleton />
            ) : dataQuery.isError ? (
              <ErrorState retry={() => void dataQuery.refetch()} />
            ) : !visible.length ? (
              <EmptyState
                text={
                  enriched.length > 0
                    ? 'ไม่พบอุปกรณ์ในหมวดหมู่หรือเงื่อนไขการค้นหานี้'
                    : "ยังไม่มีรายการในกล่องตรวจสอบ กด 'เริ่มสแกนวง LAN', 'สแกนสเปกเครื่องนี้' หรือนำเข้าไฟล์ JSON จาก PowerShell Agent"
                }
              >
                {(categoryFilter !== 'all' || search.trim() !== '' || filterMode !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryFilter('all');
                      setFilterMode('all');
                      setSearch('');
                      setSelectedIds([]);
                      setPage(0);
                    }}
                  >
                    ล้างตัวกรองทั้งหมด
                  </button>
                )}
              </EmptyState>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: 38 }}>
                        {selectableVisible.length > 0 && canWrite && (
                          <input
                            type="checkbox"
                            aria-label="เลือกอุปกรณ์ใหม่ทั้งหมดในหน้านี้"
                            checked={allVisibleSelected}
                            onChange={() => {
                              if (allVisibleSelected) {
                                setSelectedIds([]);
                              } else {
                                setSelectedIds(
                                  selectableVisible.map((e) => e.device.id!).filter(Boolean),
                                );
                              }
                            }}
                          />
                        )}
                      </th>
                      <th>อุปกรณ์ (Hostname / IP / MAC)</th>
                      <th>ประเภท & สเปก</th>
                      <th>การจับคู่กับทะเบียนทรัพย์สิน</th>
                      <th>ออนไลน์ล่าสุด</th>
                      <th>การดำเนินการ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const renderDeviceRow = ({
                        device,
                        match,
                        changes,
                      }: (typeof visible)[number]) => {
                        const isIgnored = device.status === 'Ignored';
                        const isBusy = bulkBusy || busyId === device.id;
                        return (
                          <tr key={device.id}>
                            <td>
                              {!match && !isIgnored && canWrite && (
                                <input
                                  type="checkbox"
                                  aria-label={'เลือก ' + (device.hostname || device.ip_address)}
                                  checked={Boolean(device.id && selectedIds.includes(device.id))}
                                  onChange={() =>
                                    device.id &&
                                    setSelectedIds((prev) =>
                                      prev.includes(device.id!)
                                        ? prev.filter((id) => id !== device.id)
                                        : [...prev, device.id!],
                                    )
                                  }
                                />
                              )}
                            </td>
                            <td style={{ whiteSpace: 'normal', minWidth: 220 }}>
                              <strong>
                                {device.hostname ||
                                  (device.model
                                    ? device.manufacturer &&
                                      !device.model
                                        .toLowerCase()
                                        .includes(device.manufacturer.toLowerCase())
                                      ? `${device.manufacturer} ${device.model}`
                                      : device.model
                                    : device.ip_address) ||
                                  'ไม่ทราบชื่อเครื่อง'}
                              </strong>
                              <div className="muted" style={{ fontSize: 12 }}>
                                {device.ip_address && <span>IP: {device.ip_address}</span>}
                                {device.mac_address && <span> · MAC: {device.mac_address}</span>}
                              </div>
                              <div className="muted" style={{ fontSize: 12 }}>
                                {[
                                  device.manufacturer,
                                  device.model,
                                  device.serial_number ? `S/N: ${device.serial_number}` : '',
                                  device.domain ? `Domain: ${device.domain}` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || t(device.source)}
                              </div>
                            </td>
                            <td style={{ whiteSpace: 'normal', minWidth: 200 }}>
                              <StatusBadge value={device.it_type || 'Other'} />{' '}
                              <span className="badge slate">{t(device.source)}</span>
                              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                                {[device.operating_system, device.cpu, device.ram, device.storage]
                                  .filter(Boolean)
                                  .join(' · ') ||
                                  (device.open_ports ? `Ports: ${device.open_ports}` : '—')}
                              </div>
                            </td>
                            <td style={{ whiteSpace: 'normal', minWidth: 220 }}>
                              {isIgnored ? (
                                <StatusBadge value="Ignored" />
                              ) : match ? (
                                <div>
                                  <Link className="record-link" to={'/assets/' + match.asset.id}>
                                    {match.asset.code} · {match.asset.name}
                                  </Link>
                                  <div className="muted" style={{ fontSize: 12 }}>
                                    จับคู่ด้วย {fieldLabel(match.matchedBy, byKey.assets.fields)}
                                    {changes.length > 0 ? (
                                      <span
                                        style={{
                                          color: 'var(--status-maintenance)',
                                          fontWeight: 600,
                                        }}
                                      >
                                        {' '}
                                        · มีข้อมูลเปลี่ยน {changes.length} ช่อง
                                      </span>
                                    ) : (
                                      <span style={{ color: 'var(--status-active)' }}>
                                        {' '}
                                        · ข้อมูลตรงกันแล้ว
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <span className="badge blue">เครื่องใหม่ · ยังไม่ลงทะเบียน</span>
                              )}
                            </td>
                            <td>{formatDate(device.last_seen_at, true)}</td>
                            <td>
                              <div className="actions">
                                <button type="button" onClick={() => setInspecting(device)}>
                                  <Cpu size={14} />
                                  รายละเอียด
                                </button>
                                {!isIgnored && canWrite && !match && (
                                  <button
                                    type="button"
                                    className="primary"
                                    disabled={isBusy}
                                    onClick={() => void importAsNewAsset(device, false)}
                                  >
                                    <Plus size={14} />
                                    ลงทะเบียนใหม่
                                  </button>
                                )}
                                {!isIgnored && canWrite && match && changes.length > 0 && (
                                  <button
                                    type="button"
                                    className="primary"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void updateExistingAsset(device, match.asset, false)
                                    }
                                  >
                                    <CheckCircle2 size={14} />
                                    อัปเดตข้อมูล
                                  </button>
                                )}
                                {canWrite && (
                                  <button
                                    type="button"
                                    className="icon-button"
                                    title={isIgnored ? 'นำกลับมารอตรวจสอบ' : 'ละเว้นอุปกรณ์นี้'}
                                    aria-label={isIgnored ? 'ยกเลิกละเว้น' : 'ละเว้น'}
                                    disabled={isBusy}
                                    onClick={() => void toggleIgnore(device)}
                                  >
                                    {isIgnored ? <Eye size={16} /> : <EyeOff size={16} />}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      };

                      if (categoryFilter === 'all') {
                        return pageGroupedVisible.map((group) => (
                          <Fragment key={group.key}>
                            <tr className="discovery-group-row">
                              <td colSpan={6}>
                                <div className="discovery-group-bar">
                                  <span className="discovery-group-title">
                                    <CategoryIcon category={group.key} size={16} />
                                    <span>{group.label}</span>
                                    <span className="discovery-group-sub">({group.subtitle})</span>
                                    <span className="badge slate">{group.items.length} รายการ</span>
                                  </span>
                                  <button
                                    type="button"
                                    className="discovery-group-link"
                                    onClick={() => {
                                      setCategoryFilter(group.key);
                                      setSelectedIds([]);
                                      setPage(0);
                                    }}
                                  >
                                    ดูเฉพาะหมวดนี้
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {group.items.map(renderDeviceRow)}
                          </Fragment>
                        ));
                      }

                      return pageVisible.map(renderDeviceRow);
                    })()}
                  </tbody>
                </table>
              </div>
            )}
            {visible.length > DISCOVERY_PAGE_SIZE && (
              <footer className="pagination">
                <span>
                  หน้า {safePage + 1} จาก {totalPages} · แสดง{' '}
                  {(safePage * DISCOVERY_PAGE_SIZE + 1).toLocaleString('th-TH')}–
                  {Math.min((safePage + 1) * DISCOVERY_PAGE_SIZE, visible.length).toLocaleString('th-TH')}{' '}
                  จาก {visible.length.toLocaleString('th-TH')} อุปกรณ์
                </span>
                <div className="actions">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setPage(Math.max(0, safePage - 1))}
                  >
                    ก่อนหน้า
                  </button>
                  <button
                    type="button"
                    disabled={safePage + 1 >= totalPages}
                    onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
                  >
                    ถัดไป
                  </button>
                </div>
              </footer>
            )}
          </section>
        </>
      ) : (
        <section className="panel padded">
          <div className="section-heading">
            <div className="actions">
              <Terminal size={19} />
              <h2>เก็บสเปกเครื่อง Windows อัตโนมัติ (CPU / RAM / SSD / Serial / OS / ซอฟต์แวร์)</h2>
            </div>
            <a
              className="button primary"
              href={scriptDownloadHref}
              download="collect-windows-asset.ps1"
            >
              <Download size={16} />
              ดาวน์โหลด collect-windows-asset.ps1
            </a>
          </div>
          <p className="muted">
            ไม่ต้องติดตั้งโปรแกรมเสริมบนเครื่องพนักงาน (รองรับ Windows 10/11 และ Windows Server)
            ดึงสเปกฮาร์ดแวร์เต็ม + Serial + Antivirus + รายชื่อซอฟต์แวร์ที่ติดตั้งทั้งหมด และอัปเดตสถานะออนไลน์หน้ามอนิเตอร์อัตโนมัติ
          </p>

          <div className="panel padded" style={{ marginBottom: 18 }}>
            <h3 style={{ marginTop: 0, marginBottom: 6 }}>
              สร้างไฟล์ดับเบิลคลิกสำเร็จรูปสำหรับแจกใช้ในองค์กร (Windows &amp; Linux)
            </h3>
            <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
              กรอก <code>AGENT_INGEST_TOKEN</code> แล้วกดดาวน์โหลดเป็นไฟล์เดียวจบ
              นำไปใส่แฟลชไดรฟ์ แชร์ในโฟลเดอร์กลาง หรือส่งให้พนักงานรันเพื่อส่งสเปกเต็ม + รายชื่อซอฟต์แวร์เข้าเว็บได้ทันที
              (Token ใช้สร้างไฟล์บนเครื่องคุณเท่านั้น ไม่ถูกบันทึกเก็บไว้ในเบราว์เซอร์หรือฐานข้อมูล)
            </p>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                alignItems: 'flex-end',
              }}
            >
              <label style={{ flex: '1 1 280px', maxWidth: 420 }}>
                <span>AGENT_INGEST_TOKEN (ค่าที่ตั้งไว้ใน Supabase Secrets)</span>
                <div className="password-field">
                  <input
                    type={showAgentToken ? 'text' : 'password'}
                    autoComplete="off"
                    placeholder="กรอก Token เช่น cmf..."
                    value={agentToken}
                    onChange={(e) => setAgentToken(e.target.value)}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={showAgentToken ? 'ซ่อน Token' : 'แสดง Token'}
                    onClick={() => setShowAgentToken((v) => !v)}
                  >
                    {showAgentToken ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
              <div className="actions" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="primary"
                  onClick={() => handleDownloadCmd('oneshot')}
                >
                  <Download size={15} />
                  Windows ส่งสเปก (.cmd)
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => handleDownloadCmd('linux')}
                >
                  <Terminal size={15} />
                  Linux / Ubuntu ส่งสเปก (.sh)
                </button>
                <button type="button" onClick={() => handleDownloadCmd('autosync')}>
                  <Download size={15} />
                  Windows ส่งอัตโนมัติทุก 1 ชม. (.cmd)
                </button>
              </div>
            </div>
            <small className="muted" style={{ display: 'block', marginTop: 8 }}>
              • <strong>Windows (.cmd)</strong>: ดับเบิลคลิกได้ทันทีไม่ต้องใช้สิทธิ์ Admin และไม่ต้องคัดลอกไฟล์ <code>.ps1</code> ตามไป ·{' '}
              <strong>Linux / Ubuntu (.sh)</strong>: รองรับ Ubuntu/Debian/RHEL/Fedora คลิกขวา Properties → Allow executing (หรือรัน{' '}
              <code>chmod +x CM-Asset-360-Send-Specs.sh &amp;&amp; ./CM-Asset-360-Send-Specs.sh</code>) ·{' '}
              <strong>ส่งอัตโนมัติทุก 1 ชม.</strong>: คลิกขวา Run as administrator ครั้งเดียว
            </small>
          </div>

          <div className="agent-cards">
            <article className="agent-card">
              <h3>1. ส่งเข้า Supabase Cloud (คำสั่งเดียวไม่ต้องคัดลอกไฟล์ / AD GPO)</h3>
              <p className="muted">
                ยิง HTTPS ขาออกเข้า <code>{cloudEndpoint}</code> โดยตรง ใช้ได้ทั้งในออฟฟิศ ต่างสาขา และ Notebook WFH
              </p>
              <p className="muted" style={{ marginBottom: 4 }}>
                <strong>รันคำสั่งเดียวบนเครื่อง Windows ไหนก็ได้ (ดึงสคริปต์จากเว็บอัตโนมัติ):</strong>
              </p>
              <pre>{cloudOneLineCmd}</pre>
              <div className="actions" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
                <button type="button" onClick={() => void copyText(cloudOneLineCmd, true)}>
                  <Copy size={14} /> คัดลอกคำสั่งเดียว (ไม่ต้องโหลดไฟล์)
                </button>
                <button type="button" onClick={() => void copyText(cloudSingleCmd, true)}>
                  <Copy size={14} /> คัดลอกคำสั่งแบบมีไฟล์ .ps1 แล้ว
                </button>
              </div>
              <p className="muted" style={{ marginBottom: 4 }}>
                <strong>วางใน Windows AD GPO (Logon / Startup Script):</strong>
              </p>
              <pre>{cloudGpoCmd}</pre>
              <button type="button" onClick={() => void copyText(cloudGpoCmd, true)}>
                <Copy size={14} /> คัดลอกคำสั่ง GPO
              </button>
            </article>

            <article className="agent-card">
              <h3>2. ตั้งส่งอัตโนมัติทุก 1 ชั่วโมง (Windows Scheduled Task → หน้า Monitor อัปเดตตลอด)</h3>
              <p className="muted">
                วางไฟล์ <code>collect-windows-asset.ps1</code> ไว้ที่ <code>C:\IT\collect-windows-asset.ps1</code> แล้วรันคำสั่งนี้ด้วยสิทธิ์ Administrator (หรือแจกผ่าน GPO)
              </p>
              <pre>{cloudTaskCmd}</pre>
              <button type="button" onClick={() => void copyText(cloudTaskCmd, true)}>
                <Copy size={14} /> คัดลอกคำสั่งสร้าง Scheduled Task
              </button>
            </article>

            <article className="agent-card">
              <h3>3. กวาดทุกเครื่องใน Windows Active Directory จากเครื่อง IT เครื่องเดียวขึ้น Cloud</h3>
              <p className="muted">
                สำหรับองค์กรที่ใช้ Windows Domain (รันด้วยสิทธิ์ Domain Admin — รองรับทั้ง WinRM และ WMI/DCOM)
              </p>
              <pre>{cloudAdCmd}</pre>
              <button type="button" onClick={() => void copyText(cloudAdCmd, true)}>
                <Copy size={14} /> คัดลอกคำสั่งกวาด AD ขึ้น Cloud
              </button>
            </article>

            <article className="agent-card">
              <h3>4. โหมดออฟไลน์ส่งออก JSON (หรือส่งเข้า Local LAN Server)</h3>
              <p className="muted">
                สำหรับเครื่องที่ไม่มีอินเทอร์เน็ต/แยกวงเครือข่าย: รันเก็บไฟล์ <code>.json</code> แล้วกดปุ่ม &ldquo;นำเข้าไฟล์ JSON&rdquo; ด้านบน
              </p>
              <pre>{`powershell.exe -ExecutionPolicy Bypass -File ".\\collect-windows-asset.ps1" -OutFile ".\\pc-inventory.json"`}</pre>
              <div className="actions" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      `powershell.exe -ExecutionPolicy Bypass -File ".\\collect-windows-asset.ps1" -OutFile ".\\pc-inventory.json"`,
                    )
                  }
                >
                  <Copy size={14} /> คัดลอกคำสั่งออกไฟล์ JSON
                </button>
                {ifaceQuery.data && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        `powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ".\\collect-windows-asset.ps1" -Endpoint "${localEndpoint}"`,
                      )
                    }
                  >
                    <Copy size={14} /> คัดลอกคำสั่งส่งเข้า Local Server
                  </button>
                )}
              </div>
            </article>
          </div>
        </section>
      )}

      {inspectingItem && (
        <Modal
          title={`ข้อมูลเครื่อง · ${inspectingItem.device.hostname || inspectingItem.device.ip_address}`}
          onClose={() => setInspecting(null)}
          busy={anyBusy}
          size="lg"
        >
          <dl className="definition-grid">
            <div><dt>ชื่อเครื่อง (Hostname)</dt><dd>{inspectingItem.device.hostname || '—'}</dd></div>
            <div><dt>ที่อยู่ IP</dt><dd>{inspectingItem.device.ip_address || '—'}</dd></div>
            <div><dt>ที่อยู่ MAC</dt><dd>{inspectingItem.device.mac_address || '—'}</dd></div>
            <div><dt>หมายเลขเครื่อง (S/N)</dt><dd>{inspectingItem.device.serial_number || '—'}</dd></div>
            <div><dt>ผู้ผลิต / รุ่น</dt><dd>{[inspectingItem.device.manufacturer, inspectingItem.device.model].filter(Boolean).join(' ') || '—'}</dd></div>
            <div><dt>ประเภทอุปกรณ์</dt><dd>{t(inspectingItem.device.it_type || 'Other')}</dd></div>
            <div><dt>ระบบปฏิบัติการ</dt><dd>{[inspectingItem.device.operating_system, inspectingItem.device.os_version].filter(Boolean).join(' · ') || '—'}</dd></div>
            <div><dt>หน่วยประมวลผล (CPU)</dt><dd>{inspectingItem.device.cpu || '—'}</dd></div>
            <div><dt>หน่วยความจำ (RAM)</dt><dd>{inspectingItem.device.ram || '—'}</dd></div>
            <div><dt>พื้นที่จัดเก็บข้อมูล</dt><dd>{inspectingItem.device.storage || '—'}</dd></div>
            <div><dt>การ์ดจอ (GPU)</dt><dd>{inspectingItem.device.gpu || '—'}</dd></div>
            <div><dt>โดเมน / ผู้ใช้ล่าสุด</dt><dd>{[inspectingItem.device.domain, inspectingItem.device.logged_in_user].filter(Boolean).join(' · ') || '—'}</dd></div>
            <div><dt>โปรแกรมป้องกันไวรัส</dt><dd>{inspectingItem.device.antivirus || '—'}</dd></div>
            <div><dt>พอร์ตที่เปิดอยู่</dt><dd>{inspectingItem.device.open_ports || '—'}</dd></div>
          </dl>

          {inspectingItem.match && inspectingItem.changes.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <h3>ความเปลี่ยนแปลงเทียบกับ {inspectingItem.match.asset.code}</h3>
              <div className="audit-diff">
                <table>
                  <thead>
                    <tr>
                      <th>ฟิลด์</th>
                      <th>ค่าในทะเบียนเดิม</th>
                      <th>ค่าที่สแกนพบใหม่</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inspectingItem.changes.map((c) => (
                      <tr key={c.field}>
                        <td><strong>{fieldLabel(c.field, byKey.assets.fields)}</strong></td>
                        <td className="diff-old">{c.before}</td>
                        <td className="diff-new">{c.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {inspectingItem.device.installed_software && inspectingItem.device.installed_software.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <h3>ซอฟต์แวร์ที่ติดตั้ง ({inspectingItem.device.installed_software.length} รายการ)</h3>
              <div className="table-scroll" style={{ maxHeight: 200, border: '1px solid var(--border)', borderRadius: 6 }}>
                <table>
                  <thead>
                    <tr>
                      <th>ชื่อซอฟต์แวร์</th>
                      <th>รุ่น</th>
                      <th>ผู้พัฒนา</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inspectingItem.device.installed_software.map((sw, idx) => (
                      <tr key={sw.name + idx}>
                        <td>{sw.name}</td>
                        <td>{sw.version || '—'}</td>
                        <td>{sw.publisher || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {canWrite && (
                <label className="check-row" style={{ marginTop: 10 }}>
                  <input
                    type="checkbox"
                    checked={syncSoftware}
                    onChange={(e) => setSyncSoftware(e.target.checked)}
                  />
                  บันทึกรายการซอฟต์แวร์เหล่านี้เข้าแท็บ "การติดตั้งซอฟต์แวร์" ของทรัพย์สินด้วย
                </label>
              )}
            </div>
          )}

          {canWrite && !inspectingItem.match && (
            <div style={{ marginTop: 16 }}>
              <h3 style={{ marginBottom: 8 }}>กำหนดหมวดหมู่ / สาขา / แผนก ก่อนลงทะเบียน</h3>
              <div className="form-grid">
                <label>
                  <span>หมวดหมู่</span>
                  <select
                    value={targetCategoryId}
                    onChange={(e) => setTargetCategoryId(e.target.value)}
                  >
                    <option value="">อัตโนมัติตามประเภทอุปกรณ์</option>
                    {(dataQuery.data?.categories ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {String(c.name)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>สาขา</span>
                  <select
                    value={targetSiteId}
                    onChange={(e) => {
                      const nextSite = e.target.value;
                      setTargetSiteId(nextSite);
                      if (nextSite && targetDeptId) {
                        const dept = dataQuery.data?.departments.find((d) => d.id === targetDeptId);
                        if (dept && String(dept.site_id ?? '') !== nextSite) setTargetDeptId('');
                      }
                    }}
                  >
                    <option value="">— ไม่ระบุ —</option>
                    {(dataQuery.data?.sites ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {String(s.name)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>แผนก</span>
                  <select
                    value={targetDeptId}
                    onChange={(e) => {
                      const nextDeptId = e.target.value;
                      setTargetDeptId(nextDeptId);
                      if (nextDeptId && !targetSiteId) {
                        const dept = dataQuery.data?.departments.find((d) => d.id === nextDeptId);
                        if (dept?.site_id) setTargetSiteId(String(dept.site_id));
                      }
                    }}
                  >
                    <option value="">— ไม่ระบุ —</option>
                    {targetDepartments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {String(d.name)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}

          <div className="form-actions">
            <button type="button" onClick={() => setInspecting(null)}>
              ปิด
            </button>
            {canWrite && !inspectingItem.match && (
              <button
                type="button"
                className="primary"
                disabled={anyBusy}
                onClick={() => void importAsNewAsset(inspectingItem.device, syncSoftware)}
              >
                <Plus size={15} />
                ลงทะเบียนเป็นทรัพย์สินใหม่
              </button>
            )}
            {canWrite && inspectingItem.match && (
              <button
                type="button"
                className="primary"
                disabled={anyBusy}
                onClick={() =>
                  void updateExistingAsset(inspectingItem.device, inspectingItem.match!.asset, syncSoftware)
                }
              >
                <CheckCircle2 size={15} />
                อัปเดตข้อมูลทรัพย์สิน {inspectingItem.match.asset.code}
              </button>
            )}
          </div>
        </Modal>
      )}
      {bulkImportConfirm && (
        <ConfirmDialog
          title={`ยืนยันลงทะเบียนเครื่องใหม่ ${bulkImportConfirm.length} รายการ?`}
          message="ระบบจะสร้างรายการทรัพย์สินใหม่ในทะเบียนตามหมวดหมู่ สาขา และแผนกปลายทางที่เลือกไว้"
          tone="primary"
          confirmLabel={`ลงทะเบียน ${bulkImportConfirm.length} รายการ`}
          busy={bulkBusy}
          onClose={() => setBulkImportConfirm(null)}
          onConfirm={() => {
            const targets = bulkImportConfirm;
            setBulkImportConfirm(null);
            void bulkImportSelected(targets, bulkIncludeSoftware);
          }}
        >
          <label className="check-row" style={{ marginTop: 8 }}>
            <input
              type="checkbox"
              checked={bulkIncludeSoftware}
              onChange={(e) => setBulkIncludeSoftware(e.target.checked)}
            />
            ซิงก์รายชื่อซอฟต์แวร์ที่ติดตั้งเข้าสู่ทะเบียนซอฟต์แวร์ด้วย (อาจใช้เวลาเพิ่มขึ้นเล็กน้อย)
          </label>
        </ConfirmDialog>
      )}
    </>
  );
}
