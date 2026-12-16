import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  ClipboardCheck,
  Compass,
  Database,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  Radar,
  Search,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { modules } from '../lib/modules';
import { searchNavDestinations } from '../lib/navigation';
import { can } from '../lib/permissions';
import { isDemo } from '../lib/supabase';
import { list } from '../services/data';
import { useAuth } from '../app/auth';
import { THEME_PRESETS, useAppearance } from '../app/color-theme';
import type { Row } from '../types/domain';

type CommandItem = {
  id: string;
  section: string;
  label: string;
  sublabel?: string;
  meta: string;
  keywords?: string;
  kind: 'action' | 'nav' | 'record' | 'theme';
  run: () => void;
};

export function CommandPalette({
  open,
  onClose,
  onOpenScanner,
}: {
  open: boolean;
  onClose: () => void;
  onOpenScanner: () => void;
}) {
  const navigate = useNavigate();
  const { grants } = useAuth();
  const { mode, toggle, palette, setPalette, sidebarCollapsed, toggleSidebar } = useAppearance();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setQuery('');
    setDebounced('');
    setActiveIdx(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'input:not([disabled]), button:not([disabled])',
          ),
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !panelRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !panelRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onGlobalKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onGlobalKey);
      document.body.style.overflow = prevOverflow;
      if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
        prevFocus.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const recordsQuery = useQuery({
    queryKey: ['cmdk-search', debounced],
    enabled: open && debounced.length >= 2,
    queryFn: async () => {
      const keys = [
        'assets',
        'employees',
        'departments',
        'vendors',
        'work_orders',
        'maintenance_requests',
        'spare_parts',
        'software',
        'software_licenses',
        'contracts',
        'pm_plans',
      ].filter((k) => can(grants, k, 'view'));
      const selectMap: Record<string, string> = {
        assets: 'id,code,name,serial_number,ip_address,hostname',
        employees: 'id,code,name,email',
        departments: 'id,code,name',
        vendors: 'id,code,name',
        work_orders: 'id,code,status,priority',
        maintenance_requests: 'id,code,description,status,priority',
        spare_parts: 'id,code,name',
        software: 'id,name,publisher',
        software_licenses: 'id,name,license_reference',
        contracts: 'id,code,name',
        pm_plans: 'id,name,next_maintenance',
      };
      const settled = await Promise.allSettled(
        keys.map(async (key) => ({
          key,
          rows: (
            await list(key, {
              search: debounced,
              size: 4,
              select: selectMap[key] ?? 'id,code,name',
              skipCount: true,
            })
          ).rows,
        })),
      );
      return settled
        .filter(
          (r): r is PromiseFulfilledResult<{ key: string; rows: Row[] }> =>
            r.status === 'fulfilled',
        )
        .map((r) => r.value);
    },
  });

  const commandActions = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];
    const go = (to: string) => () => {
      onClose();
      navigate(to);
    };

    if (can(grants, 'assets', 'create')) {
      items.push({
        id: 'act-new-asset',
        section: 'คำสั่งด่วนทีมไอที',
        label: 'ลงทะเบียนทรัพย์สินใหม่',
        sublabel: 'เปิดฟอร์มเพิ่มทรัพย์สินในทะเบียนกลาง',
        meta: 'ทางลัด',
        keywords: 'new asset add เพิ่ม ทรัพย์สิน ลงทะเบียน',
        kind: 'action',
        run: go('/assets/new'),
      });
    }
    if (can(grants, 'maintenance_requests', 'create')) {
      items.push({
        id: 'act-new-req',
        section: 'คำสั่งด่วนทีมไอที',
        label: 'แจ้งปัญหา / แจ้งซ่อม',
        sublabel: 'สร้างใบแจ้งซ่อมใหม่ทันที',
        meta: 'ทางลัด',
        keywords: 'request repair ticket แจ้งซ่อม แจ้งปัญหา',
        kind: 'action',
        run: go('/maintenance/requests/new'),
      });
    }
    if (can(grants, 'assets', 'view')) {
      items.push(
        {
          id: 'act-monitor',
          section: 'คำสั่งด่วนทีมไอที',
          label: 'มอนิเตอร์คอมพิวเตอร์ออนไลน์',
          sublabel: 'ตรวจสอบสถานะ Ping / Wallboard แยกตามวง IP',
          meta: 'ไอทีและเครือข่าย',
          keywords: 'monitor ping wallboard tv ip มอนิเตอร์ ออนไลน์',
          kind: 'action',
          run: go('/monitor'),
        },
        {
          id: 'act-lan',
          section: 'คำสั่งด่วนทีมไอที',
          label: 'สแกนเครือข่าย LAN',
          sublabel: 'ค้นหาเครื่องและดึงสเปกผ่านเครือข่าย',
          meta: 'ไอทีและเครือข่าย',
          keywords: 'lan scan discovery network สแกน เครือข่าย',
          kind: 'action',
          run: go('/lan-discovery'),
        },
        {
          id: 'act-stocktake',
          section: 'คำสั่งด่วนทีมไอที',
          label: 'ตรวจนับทรัพย์สิน (Stocktake)',
          sublabel: 'สแกนตรวจนับทรัพย์สินประจำรอบ',
          meta: 'จัดการทรัพย์สิน',
          keywords: 'stocktake audit count ตรวจนับ',
          kind: 'action',
          run: go('/stocktake'),
        },
      );
    }
    items.push(
      {
        id: 'act-scan-qr',
        section: 'คำสั่งด่วนทีมไอที',
        label: 'สแกนคิวอาร์โค้ด / บาร์โค้ด',
        sublabel: 'เปิดกล้องสแกนป้ายทรัพย์สิน',
        meta: 'เครื่องมือ',
        keywords: 'qr barcode scan camera สแกน คิวอาร์ บาร์โค้ด',
        kind: 'action',
        run: () => {
          onClose();
          onOpenScanner();
        },
      },
      {
        id: 'theme-mode',
        section: 'ปรับแต่งธีมและหน้าจอ',
        label: mode === 'dark' ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด',
        sublabel: 'สลับโหมดสีหน้าจอทันที',
        meta: 'ธีม',
        keywords: 'dark light theme mode มืด สว่าง ธีม',
        kind: 'theme',
        run: () => {
          toggle();
          onClose();
        },
      },
      {
        id: 'theme-rail',
        section: 'ปรับแต่งธีมและหน้าจอ',
        label: sidebarCollapsed ? 'ขยายแถบเมนูด้านซ้าย' : 'พับแถบเมนูด้านซ้ายเหลือเฉพาะไอคอน',
        sublabel: 'คีย์ลัด Ctrl+B',
        meta: 'มุมมอง',
        keywords: 'sidebar collapse rail พับ ขยาย แถบเมนู',
        kind: 'theme',
        run: () => {
          toggleSidebar();
          onClose();
        },
      },
    );

    for (const preset of THEME_PRESETS) {
      if (preset.id === palette) continue;
      items.push({
        id: 'palette-' + preset.id,
        section: 'ปรับแต่งธีมและหน้าจอ',
        label: `ใช้ชุดสี ${preset.name}`,
        sublabel: preset.desc,
        meta: 'ชุดสี',
        keywords: `palette theme color ธีม สี ${preset.id} ${preset.name} ${preset.desc}`,
        kind: 'theme',
        run: () => {
          setPalette(preset.id);
          onClose();
        },
      });
    }

    return items;
  }, [
    grants,
    mode,
    navigate,
    onClose,
    onOpenScanner,
    palette,
    setPalette,
    sidebarCollapsed,
    toggle,
    toggleSidebar,
  ]);

  const flatItems = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return commandActions;
    }
    const items: CommandItem[] = [];

    // 1. Matching quick/theme commands (instant at 1+ chars)
    for (const cmd of commandActions) {
      const hay = `${cmd.label} ${cmd.sublabel ?? ''} ${cmd.keywords ?? ''}`.toLowerCase();
      if (hay.includes(q)) items.push(cmd);
    }

    // 2. Matching navigation destinations (instant at 1+ chars)
    for (const nav of searchNavDestinations(query.trim(), grants, isDemo).slice(0, 6)) {
      items.push({
        id: 'nav-' + nav.path,
        section: 'เมนูนำทาง',
        label: nav.label,
        meta: nav.groupLabel,
        kind: 'nav',
        run: () => {
          onClose();
          navigate(nav.path);
        },
      });
    }

    // 3. Matching live database records (at 2+ chars)
    if (debounced.length >= 2) {
      for (const group of recordsQuery.data ?? []) {
        const mod = modules.find((m) => m.key === group.key);
        if (!mod || !group.rows.length) continue;
        for (const row of group.rows) {
          const title =
            [row.code, row.name ?? row.description].filter(Boolean).join(' · ') || row.id;
          const extra = [row.ip_address, row.serial_number, row.hostname]
            .filter(Boolean)
            .join(' · ');
          items.push({
            id: `rec-${group.key}-${row.id}`,
            section: 'ข้อมูลในระบบ',
            label: title,
            sublabel: extra || undefined,
            meta: mod.title,
            kind: 'record',
            run: () => {
              onClose();
              navigate(mod.path + '/' + row.id);
            },
          });
        }
      }
    }

    return items;
  }, [commandActions, debounced, grants, navigate, onClose, query, recordsQuery.data]);

  useEffect(() => {
    setActiveIdx(0);
  }, [debounced, flatItems.length]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, open]);

  if (!open) return null;

  // Group flat items preserving their global index for keyboard navigation
  const grouped: { section: string; entries: { item: CommandItem; index: number }[] }[] = [];
  flatItems.forEach((item, index) => {
    const existing = grouped.find((g) => g.section === item.section);
    if (existing) existing.entries.push({ item, index });
    else grouped.push({ section: item.section, entries: [{ item, index }] });
  });

  function iconFor(item: CommandItem) {
    if (item.id === 'act-new-asset') return <Plus size={15} />;
    if (item.id === 'act-new-req') return <Wrench size={15} />;
    if (item.id === 'act-monitor') return <Activity size={15} />;
    if (item.id === 'act-lan') return <Radar size={15} />;
    if (item.id === 'act-stocktake') return <ClipboardCheck size={15} />;
    if (item.id === 'act-scan-qr') return <QrCode size={15} />;
    if (item.id === 'theme-mode') return mode === 'dark' ? <Sun size={15} /> : <Moon size={15} />;
    if (item.id === 'theme-rail') {
      return sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />;
    }
    if (item.kind === 'theme') return <Palette size={15} />;
    if (item.kind === 'nav') return <Compass size={15} />;
    return <Database size={15} />;
  }

  return (
    <div
      className="cmdk-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="cmdk-panel panel"
        role="dialog"
        aria-modal="true"
        aria-label="ค้นหาทั้งระบบและคำสั่งด่วน"
      >
        <div className="cmdk-input-bar">
          <Search size={16} className="cmdk-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            role="combobox"
            aria-label="ค้นหาทั้งระบบ"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={
              flatItems[activeIdx] ? `${listboxId}-opt-${activeIdx}` : undefined
            }
            placeholder="ค้นหาทรัพย์สิน, พนักงาน, ใบงาน, IP, เมนู หรือพิมพ์คำสั่ง (เช่น ธีม, สแกน)…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown' && flatItems.length) {
                e.preventDefault();
                setActiveIdx((i) => (i + 1) % flatItems.length);
              } else if (e.key === 'ArrowUp' && flatItems.length) {
                e.preventDefault();
                setActiveIdx((i) => (i - 1 + flatItems.length) % flatItems.length);
              } else if (e.key === 'Enter' && flatItems[activeIdx]) {
                e.preventDefault();
                flatItems[activeIdx].run();
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              aria-label="ล้างคำค้นหา"
              onClick={() => {
                setQuery('');
                setDebounced('');
                inputRef.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
          <kbd className="search-kbd">Esc</kbd>
          <button
            type="button"
            className="cmdk-close-btn"
            aria-label="ปิดหน้าต่างค้นหา"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div
          id={listboxId}
          className="cmdk-body"
          ref={listRef}
          role="listbox"
          aria-label="ผลลัพธ์คำสั่งและข้อมูล"
        >
          {debounced.length >= 2 && recordsQuery.isLoading && !flatItems.length ? (
            <p className="search-state">กำลังค้นหาข้อมูลในระบบ…</p>
          ) : flatItems.length === 0 ? (
            <p className="search-state">
              {query.trim().length === 1
                ? 'พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหาข้อมูลในฐานข้อมูล'
                : `ไม่พบข้อมูล เมนู หรือคำสั่งที่ตรงกับ “${query.trim()}”`}
            </p>
          ) : (
            grouped.map((group) => (
              <div key={group.section} className="cmdk-group" role="group" aria-label={group.section}>
                <div className="cmdk-group-title" aria-hidden="true">
                  {group.section}
                </div>
                {group.entries.map(({ item, index }) => {
                  const isActive = index === activeIdx;
                  return (
                    <button
                      key={item.id}
                      id={`${listboxId}-opt-${index}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-active={isActive ? 'true' : undefined}
                      className={'cmdk-item' + (isActive ? ' active' : '')}
                      onMouseEnter={() => setActiveIdx(index)}
                      onClick={() => item.run()}
                    >
                      <span className="cmdk-item-icon" aria-hidden="true">
                        {iconFor(item)}
                      </span>
                      <span className="cmdk-item-text">
                        <strong>{item.label}</strong>
                        {item.sublabel && <small>{item.sublabel}</small>}
                      </span>
                      <span className="search-item-meta">{item.meta}</span>
                      {isActive && <ArrowRight size={13} className="cmdk-item-arrow" />}
                    </button>
                  );
                })}
              </div>
            ))
          )}
          {query.trim().length === 1 && flatItems.length > 0 && (
            <div className="cmdk-fetching">พิมพ์เพิ่มอีก 1 ตัวอักษรเพื่อค้นหารายการในฐานข้อมูล…</div>
          )}
          {debounced.length >= 2 && recordsQuery.isFetching && flatItems.length > 0 && (
            <div className="cmdk-fetching">กำลังค้นหารายการในฐานข้อมูลเพิ่มเติม…</div>
          )}
        </div>

        <div className="cmdk-footer">
          <span>
            <kbd className="search-kbd">↑</kbd> <kbd className="search-kbd">↓</kbd> เลือก
          </span>
          <span>
            <kbd className="search-kbd">Enter</kbd> เปิดรายการ / รันคำสั่ง
          </span>
          <span>
            <kbd className="search-kbd">Ctrl+K</kbd> เปิดค้นหาด่วนได้ทุกหน้า
          </span>
        </div>
      </div>
    </div>
  );
}
