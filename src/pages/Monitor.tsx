import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Laptop,
  LayoutGrid,
  List,
  Maximize2,
  Minimize2,
  Monitor as DesktopIcon,
  Plus,
  Radar,
  RefreshCw,
  Server,
  Star,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { all } from '../services/data';
import { useAuth } from '../app/auth';
import { can } from '../lib/permissions';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  Modal,
  PageHeader,
  SearchInput,
} from '../components/ui';
import { copyText } from '../lib/clipboard';
import { downloadRdpFile } from '../components/ItQuickTools';
import {
  groupComputersBySubnet,
  normalizeSubnetPrefix,
} from '../lib/monitor';
import { formatDate, t } from '../lib/locale';
import { theme } from '../lib/theme';
import type { Row } from '../types/domain';

type ProbeResult = {
  ip: string;
  online: boolean;
  latencyMs: number | null;
  method: 'icmp' | 'tcp' | null;
};

type ProbeResponse = {
  checkedAt: string;
  results: ProbeResult[];
  mode: 'live' | 'agent';
};

const PINNED_KEY = 'cm-asset-360-monitor-subnets';
const CRITICAL_KEY = 'cm-asset-360-monitor-critical';
const HISTORY_KEY = 'cm-asset-360-monitor-history';
const MAX_HISTORY_SAMPLES = 12;

function loadPinnedSubnets(): string[] {
  try {
    const raw = localStorage.getItem(PINNED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function loadCriticalIds(): string[] {
  try {
    const raw = localStorage.getItem(CRITICAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function loadUptimeHistory(): Record<string, boolean[]> {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, boolean[]> = {};
    for (const [ip, arr] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(arr)) {
        out[ip] = arr.slice(-MAX_HISTORY_SAMPLES).map(Boolean);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function uptimePct(samples: boolean[] | undefined): number | null {
  if (!samples?.length) return null;
  const up = samples.filter(Boolean).length;
  return Math.round((up / samples.length) * 100);
}

function deviceIcon(itType: unknown) {
  if (itType === 'Server') return <Server size={16} />;
  if (itType === 'Laptop') return <Laptop size={16} />;
  return <DesktopIcon size={16} />;
}

export default function Monitor() {
  const { grants } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [pinnedSubnets, setPinnedSubnets] = useState<string[]>(loadPinnedSubnets);
  const [criticalIds, setCriticalIds] = useState<string[]>(loadCriticalIds);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [historyMap, setHistoryMap] = useState<Record<string, boolean[]>>(loadUptimeHistory);
  const lastRecordedCheckRef = useRef<string>('');
  const prevOnlineByIpRef = useRef<Map<string, boolean>>(new Map());
  const [addOpen, setAddOpen] = useState(false);
  const [newSubnetInput, setNewSubnetInput] = useState('');
  const [intervalMs, setIntervalMs] = useState<number>(30000);
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [search, setSearch] = useState('');
  const [wallboard, setWallboard] = useState(false);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString('th-TH', { hour12: false }),
  );

  useEffect(() => {
    if (wallboard) {
      document.documentElement.dataset.wallboard = 'true';
    } else {
      delete document.documentElement.dataset.wallboard;
    }
    return () => {
      delete document.documentElement.dataset.wallboard;
    };
  }, [wallboard]);

  useEffect(() => {
    if (!wallboard) return;
    const tick = setInterval(() => {
      setClockText(new Date().toLocaleTimeString('th-TH', { hour12: false }));
    }, 1000);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setWallboard(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }
    };
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setWallboard(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      clearInterval(tick);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [wallboard]);

  function toggleWallboard() {
    if (!wallboard) {
      setWallboard(true);
      if (intervalMs === 0) setIntervalMs(30000);
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        void document.documentElement.requestFullscreen().catch(() => {});
      }
    } else {
      setWallboard(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    }
  }

  const canView = can(grants, 'assets', 'view');

  useEffect(() => {
    try {
      localStorage.setItem(PINNED_KEY, JSON.stringify(pinnedSubnets));
    } catch {
      // Ignore storage quota issues.
    }
  }, [pinnedSubnets]);

  useEffect(() => {
    try {
      localStorage.setItem(CRITICAL_KEY, JSON.stringify(criticalIds));
    } catch {
      // Ignore storage quota issues.
    }
  }, [criticalIds]);

  const criticalSet = useMemo(() => new Set(criticalIds), [criticalIds]);

  function toggleCritical(assetId: string, label: string) {
    setCriticalIds((prev) => {
      const exists = prev.includes(assetId);
      toast.info(exists ? `ยกเลิกปักหมุดเครื่องสำคัญ: ${label}` : `ปักหมุดเครื่องสำคัญแล้ว: ${label}`);
      return exists ? prev.filter((id) => id !== assetId) : [...prev, assetId];
    });
  }

  const localApiUnavailableRef = useRef(false);

  const inventoryQuery = useQuery({
    queryKey: ['monitor-computers'],
    enabled: canView,
    staleTime: 30000,
    queryFn: async () => {
      const [assets, departments, employees, locations] = await Promise.all([
        all('assets', {
          filters: { __it: 'true' },
          select:
            'id,code,name,status,it_type,ip_address,hostname,mac_address,operating_system,ram,department_id,employee_id,location_id,last_seen_at',
        }),
        all('departments', { select: 'id,name' }).catch(() => [] as Row[]),
        all('employees', { select: 'id,name' }).catch(() => [] as Row[]),
        all('locations', { select: 'id,name' }).catch(() => [] as Row[]),
      ]);
      return {
        assets,
        deptMap: Object.fromEntries(departments.map((d) => [d.id, String(d.name)])),
        empMap: Object.fromEntries(employees.map((e) => [e.id, String(e.name)])),
        locMap: Object.fromEntries(locations.map((l) => [l.id, String(l.name)])),
      };
    },
  });

  const { groups, withoutIp } = useMemo(
    () => groupComputersBySubnet(inventoryQuery.data?.assets ?? [], pinnedSubnets),
    [inventoryQuery.data?.assets, pinnedSubnets],
  );

  // Selected subnet page driven by URL query param `?subnet=192.168.0` (1 subnet per page!)
  const requestedSubnet = normalizeSubnetPrefix(searchParams.get('subnet') ?? '');
  const activeIndex = useMemo(() => {
    if (!groups.length) return -1;
    if (requestedSubnet) {
      const idx = groups.findIndex((g) => g.prefix === requestedSubnet);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [groups, requestedSubnet]);

  const activeGroup = activeIndex >= 0 ? groups[activeIndex] : null;

  function selectSubnet(prefix: string) {
    const next = new URLSearchParams(searchParams);
    next.set('subnet', prefix);
    setSearchParams(next, { replace: true });
    setStatusFilter('all');
  }

  const otherSubnetHits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const data = inventoryQuery.data;
    return groups
      .filter((g) => g.prefix !== activeGroup?.prefix)
      .map((g) => ({
        prefix: g.prefix,
        label: g.label,
        count: g.computers.filter((comp) => {
          const dept = data?.deptMap[String(comp.department_id ?? '')] ?? '';
          const emp = data?.empMap[String(comp.employee_id ?? '')] ?? '';
          const loc = data?.locMap[String(comp.location_id ?? '')] ?? '';
          return [comp.ip_address, comp.hostname, comp.name, comp.code, dept, emp, loc].some(
            (v) => v && String(v).toLowerCase().includes(q),
          );
        }).length,
      }))
      .filter((hit) => hit.count > 0);
  }, [groups, activeGroup?.prefix, search, inventoryQuery.data]);

  // Ping ONLY the computers in the currently viewed subnet page!
  const activeIps = useMemo(
    () => (activeGroup ? activeGroup.computers.map((c) => String(c.ip_address).trim()) : []),
    [activeGroup],
  );

  const probeQuery = useQuery({
    queryKey: ['monitor-probe', activeGroup?.prefix, activeIps.join(',')],
    enabled: Boolean(activeGroup && activeIps.length > 0),
    refetchInterval: intervalMs > 0 ? intervalMs : false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<ProbeResponse> => {
      if (!localApiUnavailableRef.current) {
        try {
          const res = await fetch('/api/lan/ping-hosts', {
            method: 'POST',
            signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ips: activeIps }),
          });
          const ct = res.headers.get('content-type') ?? '';
          if (res.ok && ct.includes('application/json')) {
            const data = (await res.json()) as { checkedAt: string; results: ProbeResult[] };
            return { ...data, mode: 'live' };
          }
          if (res.status === 429) {
            throw new Error('ระบบกำลังตรวจเช็กสถานะเครือข่ายอยู่ กรุณารอสักครู่');
          }
          localApiUnavailableRef.current = true;
        } catch (err) {
          if (signal.aborted || (err instanceof Error && err.message.includes('ตรวจเช็ก'))) {
            throw err;
          }
          localApiUnavailableRef.current = true;
        }
      }
      // Cloud/Agent mode: pull fresh last_seen_at snapshot so Wallboard & manual refresh stay live!
      const refreshed = await inventoryQuery.refetch();
      const freshById = new Map((refreshed.data?.assets ?? []).map((a) => [a.id, a]));
      const now = Date.now();
      const results: ProbeResult[] = (activeGroup?.computers ?? []).map((c) => {
        const latest = freshById.get(c.id) ?? c;
        const seen = latest.last_seen_at ? new Date(String(latest.last_seen_at)).getTime() : 0;
        const online = Boolean(seen && now - seen <= 15 * 60 * 1000);
        return { ip: String(c.ip_address).trim(), online, latencyMs: null, method: null };
      });
      return { checkedAt: new Date().toISOString(), results, mode: 'agent' };
    },
  });

  const probeByIp = useMemo(() => {
    const map = new Map<string, ProbeResult>();
    for (const r of probeQuery.data?.results ?? []) map.set(r.ip, r);
    return map;
  }, [probeQuery.data]);

  const enrichedComputers = useMemo(() => {
    if (!activeGroup) return [];
    return activeGroup.computers.map((comp) => {
      const ip = String(comp.ip_address).trim();
      const probe = probeByIp.get(ip) ?? null;
      const isCritical = criticalSet.has(comp.id);
      return { comp, ip, probe, isCritical };
    });
  }, [activeGroup, probeByIp, criticalSet]);

  // Record per-IP uptime history and fire proactive toast if a critical computer drops offline.
  useEffect(() => {
    const data = probeQuery.data;
    if (!data || !data.results.length || lastRecordedCheckRef.current === data.checkedAt) return;
    lastRecordedCheckRef.current = data.checkedAt;

    setHistoryMap((prev) => {
      const next = { ...prev };
      for (const r of data.results) {
        const list = next[r.ip] ?? [];
        next[r.ip] = [...list, r.online].slice(-MAX_HISTORY_SAMPLES);
      }
      // Cap total stored IPs to keep localStorage lightweight.
      const keys = Object.keys(next);
      if (keys.length > 400) {
        for (const k of keys.slice(0, keys.length - 400)) delete next[k];
      }
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota issues.
      }
      return next;
    });

    for (const { comp, ip, probe, isCritical } of enrichedComputers) {
      if (!probe) continue;
      const wasOnline = prevOnlineByIpRef.current.get(ip);
      if (isCritical && wasOnline === true && !probe.online) {
        toast.error(`แจ้งเตือนเครื่องสำคัญออฟไลน์: ${comp.hostname || comp.name} (${ip})`);
      }
      prevOnlineByIpRef.current.set(ip, probe.online);
    }
  }, [probeQuery.data, enrichedComputers]);

  const visibleComputers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedComputers.filter(({ comp, ip, probe, isCritical }) => {
      if (criticalOnly && !isCritical) return false;
      if (statusFilter === 'online' && !probe?.online) return false;
      if (statusFilter === 'offline' && (!probe || probe.online)) return false;
      if (!q) return true;
      const dept = inventoryQuery.data?.deptMap[String(comp.department_id ?? '')] ?? '';
      const emp = inventoryQuery.data?.empMap[String(comp.employee_id ?? '')] ?? '';
      return [comp.hostname, comp.name, comp.code, ip, comp.mac_address, dept, emp].some(
        (v) => v && String(v).toLowerCase().includes(q),
      );
    });
  }, [enrichedComputers, criticalOnly, statusFilter, search, inventoryQuery.data]);

  const criticalInSubnet = enrichedComputers.filter((c) => c.isCritical);
  const offlineCritical = criticalInSubnet.filter((c) => c.probe && !c.probe.online);

  if (!canView) return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงหน้ามอนิเตอร์คอมพิวเตอร์" />;

  const totalInSubnet = enrichedComputers.length;
  const onlineCount = enrichedComputers.filter((c) => c.probe?.online).length;
  const offlineCount = enrichedComputers.filter((c) => c.probe && !c.probe.online).length;
  const onlineRate = totalInSubnet > 0 ? Math.round((onlineCount / totalInSubnet) * 100) : 0;
  const latencies = enrichedComputers
    .map((c) => c.probe?.latencyMs)
    .filter((n): n is number => typeof n === 'number' && n >= 0);
  const avgLatency = latencies.length
    ? Math.round(latencies.reduce((s, n) => s + n, 0) / latencies.length)
    : null;

  function handleAddSubnet(e: React.FormEvent) {
    e.preventDefault();
    const prefix = normalizeSubnetPrefix(newSubnetInput);
    if (!prefix) {
      toast.error('กรุณาระบุวง IP ให้ถูกต้อง เช่น 192.168.0.1 หรือ 192.168.1.0/24');
      return;
    }
    if (!pinnedSubnets.includes(prefix)) {
      setPinnedSubnets((prev) => [...prev, prefix]);
    }
    selectSubnet(prefix);
    setNewSubnetInput('');
    setAddOpen(false);
    toast.success(`เพิ่มหน้าวง IP ${prefix}.x แล้ว`);
  }

  function removePinnedSubnet(prefix: string) {
    setPinnedSubnets((prev) => prev.filter((p) => p !== prefix));
    if (requestedSubnet === prefix) {
      const next = new URLSearchParams(searchParams);
      next.delete('subnet');
      setSearchParams(next, { replace: true });
    }
  }

  return (
    <>
      {wallboard ? (
        <header className="wallboard-bar panel" aria-label="แถบควบคุมโหมดจอทีวี Wallboard">
          <div className="wallboard-brand">
            <img src={theme.logo} alt={theme.name} className="wallboard-logo" />
            <div>
              <strong>{theme.name} · โหมดจอทีวี</strong>
              <small className="muted">
                {activeGroup ? `วง ${activeGroup.label} (${activeGroup.cidr})` : 'มอนิเตอร์เครือข่าย'}
                {intervalMs > 0 ? ` · รีเฟรชทุก ${intervalMs / 1000} วิ` : ''}
              </small>
            </div>
          </div>
          <div className="wallboard-stats">
            <span className="monitor-pill online">
              <span className="monitor-dot" />
              ออนไลน์ {onlineCount}
            </span>
            <span className={'monitor-pill ' + (offlineCount > 0 ? 'offline' : 'checking')}>
              <span className="monitor-dot" />
              ออฟไลน์ {offlineCount}
            </span>
            <span className="wallboard-clock" aria-label="เวลาปัจจุบัน">
              {clockText}
            </span>
          </div>
          <div className="actions">
            <button
              type="button"
              disabled={!activeIps.length || probeQuery.isFetching}
              onClick={() => void probeQuery.refetch()}
            >
              <RefreshCw size={14} className={probeQuery.isFetching ? 'spin' : ''} />
              เช็กตอนนี้
            </button>
            <button type="button" className="primary" onClick={toggleWallboard}>
              <Minimize2 size={14} />
              ออกจากโหมดจอทีวี (Esc)
            </button>
          </div>
        </header>
      ) : (
        <PageHeader
          title="มอนิเตอร์คอมพิวเตอร์ออนไลน์"
          description="ติดตามสถานะออนไลน์เฉพาะคอมพิวเตอร์ (Desktop / Laptop / Server) แยกดูทีละวง IP วงละหน้า"
          breadcrumbs={[{ label: 'ไอทีและเครือข่าย' }, { label: 'มอนิเตอร์คอมพิวเตอร์' }]}
        >
          <button type="button" onClick={toggleWallboard} title="เปิดเต็มจอสำหรับแสดงบนทีวีห้อง IT">
            <Maximize2 size={15} />
            โหมดจอทีวี
          </button>
          <button type="button" onClick={() => setAddOpen(true)}>
            <Plus size={15} />
            เพิ่มวง IP
          </button>
          <Link className="button" to="/lan-discovery">
            <Radar size={15} />
            สแกนวง LAN
          </Link>
          <button
            type="button"
            className="primary"
            disabled={!activeIps.length || probeQuery.isFetching}
            onClick={() => void probeQuery.refetch()}
          >
            <RefreshCw size={15} className={probeQuery.isFetching ? 'spin' : ''} />
            {probeQuery.isFetching ? 'กำลังเช็ก…' : 'เช็กออนไลน์ตอนนี้'}
          </button>
        </PageHeader>
      )}

      {inventoryQuery.isLoading ? (
        <LoadingSkeleton />
      ) : inventoryQuery.isError ? (
        <ErrorState retry={() => void inventoryQuery.refetch()} />
      ) : !groups.length ? (
        <section className="panel padded">
          <EmptyState text="ยังไม่มีคอมพิวเตอร์ที่ระบุ IP Address ในระบบ กด 'สแกนวง LAN' หรือ '+ เพิ่มวง IP' เพื่อเริ่มต้น" />
        </section>
      ) : (
        <>
          {/* Subnet Page Selector — 1 Subnet per Page */}
          <section className="panel subnet-pager-panel">
            <div className="subnet-tabs" role="tablist" aria-label="เลือกวง IP">
              {groups.map((g) => {
                const isActive = activeGroup?.prefix === g.prefix;
                const isPinnedOnly = pinnedSubnets.includes(g.prefix) && g.computers.length === 0;
                return (
                  <div className="subnet-tab-wrap" key={g.prefix}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={'subnet-tab' + (isActive ? ' active' : '')}
                      onClick={() => selectSubnet(g.prefix)}
                    >
                      <span
                        className={
                          'subnet-dot ' +
                          (isActive && probeQuery.data
                            ? onlineCount === totalInSubnet && totalInSubnet > 0
                              ? 'online'
                              : onlineCount > 0
                                ? 'mixed'
                                : 'offline'
                            : 'idle')
                        }
                      />
                      <strong>วง {g.label}</strong>
                      <span className="subnet-count">
                        {isActive && probeQuery.data
                          ? `${onlineCount}/${g.computers.length}`
                          : `${g.computers.length} เครื่อง`}
                      </span>
                    </button>
                    {isPinnedOnly && (
                      <button
                        type="button"
                        className="subnet-remove"
                        aria-label={`ลบวง ${g.label}`}
                        onClick={() => removePinnedSubnet(g.prefix)}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="subnet-page-nav">
              <span className="muted">
                วงที่ {activeIndex + 1} จาก {groups.length} วง
              </span>
              <div className="actions">
                <button
                  type="button"
                  disabled={activeIndex <= 0}
                  onClick={() => selectSubnet(groups[activeIndex - 1].prefix)}
                >
                  <ChevronLeft size={15} />
                  วงก่อนหน้า
                </button>
                <button
                  type="button"
                  disabled={activeIndex < 0 || activeIndex >= groups.length - 1}
                  onClick={() => selectSubnet(groups[activeIndex + 1].prefix)}
                >
                  วงถัดไป
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          </section>

          {activeGroup && (
            <>
              {probeQuery.isError && (
                <div className="critical-alert-banner" role="alert">
                  <AlertTriangle size={18} />
                  <div style={{ flex: 1 }}>
                    <strong>
                      {probeQuery.error instanceof Error
                        ? probeQuery.error.message
                        : 'ตรวจเช็กสถานะออนไลน์ไม่สำเร็จ'}
                    </strong>
                  </div>
                  <button type="button" onClick={() => void probeQuery.refetch()}>
                    ลองอีกครั้ง
                  </button>
                </div>
              )}

              {probeQuery.data?.mode === 'agent' && (
                <p className="notice" style={{ marginBottom: 16 }}>
                  กำลังแสดงสถานะออนไลน์จากข้อมูล Agent ล่าสุดภายใน 15 นาที · หากต้องการเช็ก Ping
                  สดแบบเรียลไทม์ ให้เชื่อมต่อผ่านเซิร์ฟเวอร์ภายในวง LAN (การปักหมุดวง IP
                  และเครื่องสำคัญจะบันทึกแยกตามเบราว์เซอร์นี้)
                </p>
              )}

              {offlineCritical.length > 0 && (
                <div className="critical-alert-banner" role="alert">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>
                      แจ้งเตือนเครื่องสำคัญออฟไลน์ในวง {activeGroup.label} ({offlineCritical.length} เครื่อง)
                    </strong>
                    <div className="critical-alert-links">
                      {offlineCritical.map(({ comp, ip }) => (
                        <Link key={comp.id} to={'/assets/' + comp.id}>
                          {comp.hostname || comp.name} ({ip})
                        </Link>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="metrics reliability">
                <MetricCard
                  label={`คอมพิวเตอร์ในวง ${activeGroup.label}`}
                  value={totalInSubnet}
                  hint={`วงเครือข่าย ${activeGroup.cidr}`}
                  icon={<DesktopIcon size={18} />}
                />
                <MetricCard
                  label="ออนไลน์ขณะนี้"
                  value={onlineCount}
                  hint={
                    totalInSubnet === 0
                      ? 'ไม่มีเครื่องในวงนี้'
                      : probeQuery.data
                        ? `ตรวจล่าสุด ${formatDate(probeQuery.data.checkedAt, true)}`
                        : 'กำลังตรวจเช็ก…'
                  }
                  icon={<Wifi size={18} />}
                />
                <MetricCard
                  label="ออฟไลน์"
                  value={offlineCount}
                  tone={offlineCount > 0 ? 'danger' : 'default'}
                  icon={<WifiOff size={18} />}
                />
                <MetricCard
                  label="อัตราออนไลน์"
                  value={totalInSubnet > 0 ? `${onlineRate}%` : '—'}
                  hint={avgLatency !== null ? `Ping เฉลี่ย ${avgLatency} ms` : 'ยังไม่มีค่า Ping'}
                  icon={<Activity size={18} />}
                />
              </div>

              <section className="panel">
                <div className="table-toolbar" style={{ flexWrap: 'wrap' }}>
                  <SearchInput
                    ariaLabel="ค้นหาคอมพิวเตอร์"
                    placeholder={`ค้นหาในวง ${activeGroup.label} หรือข้ามวง (IP, ชื่อเครื่อง, แผนก)…`}
                    value={search}
                    onChange={setSearch}
                  />
                  <select
                    aria-label="กรองสถานะออนไลน์"
                    className="toolbar-select"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as 'all' | 'online' | 'offline')}
                  >
                    <option value="all">ทุกสถานะ ({totalInSubnet})</option>
                    <option value="online">ออนไลน์เท่านั้น ({onlineCount})</option>
                    <option value="offline">ออฟไลน์เท่านั้น ({offlineCount})</option>
                  </select>
                  <button
                    type="button"
                    className={criticalOnly ? 'primary' : ''}
                    aria-pressed={criticalOnly}
                    title="รายการปักหมุดเครื่องสำคัญเก็บไว้ในเบราว์เซอร์นี้"
                    onClick={() => setCriticalOnly((v) => !v)}
                  >
                    <Star size={14} fill={criticalOnly ? 'currentColor' : 'none'} />
                    เครื่องสำคัญ ({criticalInSubnet.length})
                  </button>
                  <select
                    aria-label="รอบการเช็กอัตโนมัติ"
                    className="toolbar-select"
                    value={intervalMs}
                    onChange={(e) => setIntervalMs(Number(e.target.value))}
                  >
                    <option value={15000}>รีเฟรชทุก 15 วินาที</option>
                    <option value={30000}>รีเฟรชทุก 30 วินาที</option>
                    <option value={60000}>รีเฟรชทุก 1 นาที</option>
                    <option value={0}>ปิดรีเฟรชอัตโนมัติ</option>
                  </select>
                  <div className="actions">
                    <button
                      type="button"
                      className={viewMode === 'grid' ? 'primary' : ''}
                      aria-label="มุมมองการ์ด"
                      onClick={() => setViewMode('grid')}
                    >
                      <LayoutGrid size={15} />
                      การ์ด
                    </button>
                    <button
                      type="button"
                      className={viewMode === 'table' ? 'primary' : ''}
                      aria-label="มุมมองตาราง"
                      onClick={() => setViewMode('table')}
                    >
                      <List size={15} />
                      ตาราง
                    </button>
                  </div>
                </div>

                {otherSubnetHits.length > 0 && (
                  <div
                    className="actions"
                    style={{
                      padding: '8px 16px',
                      borderBottom: '1px solid var(--border)',
                      background: 'var(--soft-bg)',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                    }}
                  >
                    <span className="muted" style={{ fontSize: 12.5 }}>
                      พบคำค้น “{search.trim()}” ในวงอื่นด้วย:
                    </span>
                    {otherSubnetHits.map((hit) => (
                      <button
                        key={hit.prefix}
                        type="button"
                        onClick={() => selectSubnet(hit.prefix)}
                      >
                        วง {hit.label} ({hit.count} เครื่อง)
                      </button>
                    ))}
                  </div>
                )}

                {totalInSubnet === 0 ? (
                  <div className="empty">
                    <DesktopIcon size={28} />
                    <p>ยังไม่มีคอมพิวเตอร์ที่ลงทะเบียนในวง {activeGroup.label}</p>
                    <Link className="button primary" to="/lan-discovery">
                      <Radar size={15} />
                      ไปสแกนค้นหาเครื่องในวง {activeGroup.cidr}
                    </Link>
                  </div>
                ) : !visibleComputers.length ? (
                  <EmptyState text="ไม่พบคอมพิวเตอร์ที่ตรงกับเงื่อนไขกรองในวงนี้">
                    {(search.trim() || statusFilter !== 'all' || criticalOnly) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setStatusFilter('all');
                          setCriticalOnly(false);
                        }}
                      >
                        ล้างตัวกรอง
                      </button>
                    )}
                  </EmptyState>
                ) : viewMode === 'grid' ? (
                  <div className="monitor-grid">
                    {visibleComputers.map(({ comp, ip, probe, isCritical }) => {
                      const state = !probe ? 'checking' : probe.online ? 'online' : 'offline';
                      const dept = inventoryQuery.data?.deptMap[String(comp.department_id ?? '')];
                      const emp = inventoryQuery.data?.empMap[String(comp.employee_id ?? '')];
                      const loc = inventoryQuery.data?.locMap[String(comp.location_id ?? '')];
                      const samples = historyMap[ip];
                      const pct = uptimePct(samples);
                      return (
                        <article
                          key={comp.id}
                          className={
                            'monitor-card monitor-' +
                            state +
                            (isCritical ? ' monitor-critical' : '')
                          }
                        >
                          <div className="monitor-card-top">
                            <span className={'monitor-pill ' + state}>
                              <i className="monitor-dot" />
                              {state === 'online'
                                ? probe?.latencyMs != null
                                  ? `ออนไลน์ · ${probe.latencyMs} ms`
                                  : 'ออนไลน์'
                                : state === 'offline'
                                  ? 'ออฟไลน์'
                                  : 'กำลังตรวจ…'}
                            </span>
                            <span className="monitor-type">
                              {deviceIcon(comp.it_type)}
                              {t(String(comp.it_type ?? 'Desktop'))}
                            </span>
                          </div>
                          <div className="monitor-ip-row">
                            <Link className="monitor-ip monitor-card-link" to={'/assets/' + comp.id}>
                              {ip}
                            </Link>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                              <button
                                type="button"
                                className="star-pin"
                                aria-label={`คัดลอกที่อยู่ IP ${ip}`}
                                title="คัดลอกที่อยู่ IP"
                                onClick={async () => {
                                  const ok = await copyText(ip);
                                  if (ok) toast.success(`คัดลอก IP: ${ip}`);
                                  else toast.error('คัดลอกไม่สำเร็จ');
                                }}
                              >
                                <Copy size={13} />
                              </button>
                              <button
                                type="button"
                                className="star-pin"
                                aria-label={`ดาวน์โหลดไฟล์รีโมต ${ip}.rdp`}
                                title="รีโมตคอมพิวเตอร์ (.rdp)"
                                onClick={() => {
                                  downloadRdpFile(ip, String(comp.hostname || comp.code || ip));
                                  toast.success(`ดาวน์โหลดไฟล์รีโมต ${ip}.rdp แล้ว`);
                                }}
                              >
                                <Download size={13} />
                              </button>
                              <button
                                type="button"
                                className={'star-pin' + (isCritical ? ' pinned' : '')}
                                aria-label={
                                  isCritical
                                    ? `ยกเลิกปักหมุดเครื่องสำคัญ ${comp.hostname || comp.name}`
                                    : `ปักหมุดเครื่องสำคัญ ${comp.hostname || comp.name}`
                                }
                                title={isCritical ? 'เครื่องสำคัญ (คลิกเพื่อยกเลิก)' : 'ปักหมุดเป็นเครื่องสำคัญ'}
                                onClick={() =>
                                  toggleCritical(comp.id, String(comp.hostname || comp.name))
                                }
                              >
                                <Star size={14} fill={isCritical ? 'currentColor' : 'none'} />
                              </button>
                            </div>
                          </div>
                          <Link className="monitor-host monitor-card-link" to={'/assets/' + comp.id}>
                            <strong>{comp.hostname || comp.name}</strong>
                          </Link>
                          {comp.hostname && comp.name && comp.hostname !== comp.name && (
                            <span className="muted monitor-sub">{comp.name}</span>
                          )}
                          <div className="monitor-meta">
                            <span>{comp.code}</span>
                            {dept && <span>· {dept}</span>}
                            {emp && <span>· {emp}</span>}
                            {!emp && loc && <span>· {loc}</span>}
                          </div>
                          {(comp.operating_system || comp.ram) && (
                            <div className="monitor-specs">
                              {[comp.operating_system, comp.ram].filter(Boolean).join(' · ')}
                            </div>
                          )}
                          {samples && samples.length > 0 && (
                            <div className="uptime-strip" title={`ประวัติการเช็ก ${samples.length} ครั้งล่าสุด`}>
                              <div className="uptime-dots">
                                {samples.map((up, idx) => (
                                  <i key={idx} className={up ? 'up' : 'down'} />
                                ))}
                              </div>
                              <span>พร้อมใช้ {pct}%</span>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th style={{ width: 42 }}>
                            <span className="sr-only">เครื่องสำคัญ</span>
                            <span aria-hidden="true">★</span>
                          </th>
                          <th>สถานะ</th>
                          <th>ที่อยู่ IP</th>
                          <th>ชื่อเครื่อง (Hostname)</th>
                          <th>ประเภท</th>
                          <th>แผนก / ผู้ใช้งาน</th>
                          <th>เวลาตอบสนอง</th>
                          <th>ความพร้อมใช้งาน</th>
                          <th>ออนไลน์ล่าสุด</th>
                          <th>คำสั่งด่วน</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleComputers.map(({ comp, ip, probe, isCritical }) => {
                          const state = !probe ? 'checking' : probe.online ? 'online' : 'offline';
                          const dept = inventoryQuery.data?.deptMap[String(comp.department_id ?? '')];
                          const emp = inventoryQuery.data?.empMap[String(comp.employee_id ?? '')];
                          const samples = historyMap[ip];
                          const pct = uptimePct(samples);
                          return (
                            <tr key={comp.id}>
                              <td>
                                <button
                                  type="button"
                                  className={'star-pin' + (isCritical ? ' pinned' : '')}
                                  aria-label={
                                    isCritical
                                      ? `ยกเลิกปักหมุดเครื่องสำคัญ ${comp.hostname || comp.name}`
                                      : `ปักหมุดเครื่องสำคัญ ${comp.hostname || comp.name}`
                                  }
                                  onClick={() =>
                                    toggleCritical(comp.id, String(comp.hostname || comp.name))
                                  }
                                >
                                  <Star size={14} fill={isCritical ? 'currentColor' : 'none'} />
                                </button>
                              </td>
                              <td>
                                <span className={'monitor-pill ' + state}>
                                  <i className="monitor-dot" />
                                  {state === 'online'
                                    ? 'ออนไลน์'
                                    : state === 'offline'
                                      ? 'ออฟไลน์'
                                      : 'กำลังตรวจ…'}
                                </span>
                              </td>
                              <td>
                                <code className="ip-code">{ip}</code>
                              </td>
                              <td>
                                <Link className="record-link" to={'/assets/' + comp.id}>
                                  {comp.hostname || comp.name}
                                </Link>
                                <div className="muted" style={{ fontSize: 12 }}>
                                  {comp.code}
                                  {comp.hostname && comp.name && comp.hostname !== comp.name
                                    ? ` · ${comp.name}`
                                    : ''}
                                </div>
                              </td>
                              <td>{t(String(comp.it_type ?? 'Desktop'))}</td>
                              <td>{[dept, emp].filter(Boolean).join(' · ') || '—'}</td>
                              <td>
                                {probe?.online && probe.latencyMs != null
                                  ? `${probe.latencyMs} ms (${probe.method?.toUpperCase()})`
                                  : '—'}
                              </td>
                              <td>
                                {samples && samples.length > 0 ? (
                                  <div className="uptime-strip" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
                                    <div className="uptime-dots">
                                      {samples.slice(-8).map((up, idx) => (
                                        <i key={idx} className={up ? 'up' : 'down'} />
                                      ))}
                                    </div>
                                    <span>{pct}%</span>
                                  </div>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td>{formatDate(comp.last_seen_at, true)}</td>
                              <td>
                                <div className="actions">
                                  <button
                                    type="button"
                                    className="icon-button"
                                    aria-label={`คัดลอกที่อยู่ IP ${ip}`}
                                    title="คัดลอก IP"
                                    onClick={async () => {
                                      const ok = await copyText(ip);
                                      if (ok) toast.success(`คัดลอก IP: ${ip}`);
                                      else toast.error('คัดลอกไม่สำเร็จ');
                                    }}
                                  >
                                    <Copy size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-button"
                                    aria-label={`ดาวน์โหลดไฟล์รีโมต ${ip}.rdp`}
                                    title="รีโมต (.rdp)"
                                    onClick={() => {
                                      downloadRdpFile(ip, String(comp.hostname || comp.code || ip));
                                      toast.success(`ดาวน์โหลดไฟล์รีโมต ${ip}.rdp แล้ว`);
                                    }}
                                  >
                                    <Download size={14} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {withoutIp.length > 0 && (
                <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>
                  หมายเหตุ: มีคอมพิวเตอร์ในระบบอีก {withoutIp.length} เครื่องที่ยังไม่ได้ระบุ IP Address (
                  <Link to="/it-assets">ดูรายการทรัพย์สินไอที</Link>)
                </p>
              )}
            </>
          )}
        </>
      )}

      {addOpen && (
        <Modal title="เพิ่มหน้าวง IP สำหรับมอนิเตอร์" onClose={() => setAddOpen(false)}>
          <form onSubmit={handleAddSubnet}>
            <label>
              วง IP ที่ต้องการเพิ่ม (กรอกเป็น IP ตัวอย่าง หรือ Subnet /24 ก็ได้)
              <input
                autoFocus
                required
                placeholder="เช่น 192.168.0.1 หรือ 192.168.1.0/24 หรือ 192.168.2"
                value={newSubnetInput}
                onChange={(e) => setNewSubnetInput(e.target.value)}
              />
            </label>
            <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
              ระบบจะสร้างแท็บแยกให้ 1 หน้าต่อ 1 วง (เช่น 192.168.0.x, 192.168.1.x)
              และคัดกรองเฉพาะคอมพิวเตอร์ในวงนั้นให้อัตโนมัติ
            </p>
            <div className="form-actions">
              <button type="button" onClick={() => setAddOpen(false)}>
                ยกเลิก
              </button>
              <button className="primary">เพิ่มหน้าวง IP</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
