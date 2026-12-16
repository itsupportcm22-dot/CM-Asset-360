import { Suspense, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AppWindow,
  Archive,
  ArrowLeftRight,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCheck,
  ClipboardList,
  Database,
  Eye,
  EyeOff,
  FileText,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  Radar,
  Search,
  Settings,
  ShieldCheck,
  TrendingDown,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  findSectionTabs,
  isNavItemActive,
  navGroups,
  resolveNavGroup,
  searchNavDestinations,
  type NavIconName,
} from '../lib/navigation';
import { useAuth } from './auth';
import { isDemo, supabase } from '../lib/supabase';
import { can } from '../lib/permissions';
import { theme } from '../lib/theme';
import { toast } from 'sonner';
import { Scanner } from '../components/Scanner';
import { LoadingSkeleton, Modal } from '../components/ui';
import { CommandPalette } from '../components/CommandPalette';
import { useAlerts } from '../services/alerts';
import { isBackupOverdue, loadLocal, subscribeLocal } from '../services/local-store';
import { AppearanceMenu, ThemeToggle, useAppearance } from './color-theme';

const COLLAPSED_KEY = 'cm-asset-360-nav-collapsed';

function loadCollapsedGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function initialsFor(name?: string, email?: string) {
  const source = (name || email || 'CM').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

function renderNavIcon(icon: NavIconName) {
  const size = 15;
  switch (icon) {
    case 'dashboard':
      return <LayoutDashboard size={size} />;
    case 'monitor':
      return <Activity size={size} />;
    case 'radar':
      return <Radar size={size} />;
    case 'it-assets':
      return <Monitor size={size} />;
    case 'software':
      return <AppWindow size={size} />;
    case 'assets':
      return <Package size={size} />;
    case 'transfer':
      return <ArrowLeftRight size={size} />;
    case 'stocktake':
      return <ClipboardCheck size={size} />;
    case 'qr':
      return <QrCode size={size} />;
    case 'import':
      return <Upload size={size} />;
    case 'requests':
      return <Wrench size={size} />;
    case 'work-orders':
      return <ClipboardList size={size} />;
    case 'pm':
      return <CalendarClock size={size} />;
    case 'inventory':
      return <Boxes size={size} />;
    case 'vendors':
      return <Building2 size={size} />;
    case 'contracts':
      return <FileText size={size} />;
    case 'depreciation':
      return <TrendingDown size={size} />;
    case 'disposals':
      return <Archive size={size} />;
    case 'reports':
      return <BarChart3 size={size} />;
    case 'notifications':
      return <Bell size={size} />;
    case 'users':
      return <Users size={size} />;
    case 'roles':
      return <ShieldCheck size={size} />;
    case 'master-data':
      return <Database size={size} />;
    case 'settings':
      return <Settings size={size} />;
    case 'local-data':
      return <HardDrive size={size} />;
  }
}

export default function Layout() {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      isDemo
        ? subscribeLocal(() => {
            void queryClient.invalidateQueries();
          })
        : undefined,
    [queryClient],
  );
  const { grants, user, logout } = useAuth();
  const { sidebarCollapsed, toggleSidebar } = useAppearance();
  const location = useLocation();
  const [scan, setScan] = useState(false);
  const closeScan = useCallback(() => setScan(false), []);
  const [mobile, setMobile] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showAccountPass, setShowAccountPass] = useState(false);
  const [changingPass, setChangingPass] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 801px)').matches : true,
  );
  const [menuFilter, setMenuFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsedGroups);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const alerts = useAlerts();
  const unread = alerts.data?.filter((a) => !a.is_read).length ?? 0;
  const backupStatus = useQuery({
    queryKey: ['local-backup-overdue'],
    enabled: isDemo,
    staleTime: 60000,
    queryFn: async () => isBackupOverdue(await loadLocal()),
  });

  const resolvedGroups = useMemo(
    () =>
      navGroups
        .map((group) => ({
          ...group,
          items: resolveNavGroup(group, grants, isDemo),
        }))
        .filter((group) => group.items.length > 0),
    [grants],
  );

  const activeGroupId = useMemo(
    () =>
      resolvedGroups.find((g) => g.items.some((item) => isNavItemActive(item, location.pathname)))
        ?.id ?? null,
    [resolvedGroups, location.pathname],
  );

  // Reset window scroll position when switching pages so top banners never remain tucked under the sticky header.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // Auto-expand the group containing the active page so users never lose context.
  useEffect(() => {
    if (!activeGroupId) return;
    setCollapsed((prev) => {
      if (!prev[activeGroupId]) return prev;
      const next = { ...prev, [activeGroupId]: false };
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, [activeGroupId]);

  const toggleGroup = (groupId: string) => {
    setCollapsed((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const allCollapsed =
    resolvedGroups.length > 0 && resolvedGroups.every((group) => Boolean(collapsed[group.id]));

  const toggleAllGroups = () => {
    const target = !allCollapsed;
    const next = Object.fromEntries(resolvedGroups.map((g) => [g.id, target]));
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const navSearchHits = useMemo(
    () => searchNavDestinations(menuFilter, grants, isDemo),
    [menuFilter, grants],
  );

  const sectionTabs = useMemo(
    () => findSectionTabs(location.pathname, grants),
    [location.pathname, grants],
  );

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'b' &&
        !(
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement
        )
      ) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    document.addEventListener('keydown', onShortcut);
    return () => document.removeEventListener('keydown', onShortcut);
  }, [toggleSidebar]);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 801px)');
    const onChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
      if (e.matches) setMobile(false);
    };
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Prevent keyboard Tab from reaching off-screen mobile sidebar and lock page scroll while drawer is open.
  useEffect(() => {
    const el = sidebarRef.current;
    if (el) {
      const shouldInert = !isDesktop && !mobile;
      (el as HTMLElement & { inert: boolean }).inert = shouldInert;
    }
    if (!isDesktop && mobile) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
    return undefined;
  }, [isDesktop, mobile]);

  // Close user menu / mobile drawer on outside click/touch or Escape, and open Command Palette with Ctrl+K.
  useEffect(() => {
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (event.key === 'Escape') {
        setUserMenuOpen(false);
        setMobile(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    if (newPassword.length < 8) {
      toast.error('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      toast.error('รหัสผ่านใหม่และการยืนยันไม่ตรงกัน');
      return;
    }
    setChangingPass(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(error.message || 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
      toast.success('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว');
      setNewPassword('');
      setConfirmNewPassword('');
      setAccountModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
    } finally {
      setChangingPass(false);
    }
  }

  const userInitials = initialsFor(user?.name, user?.email);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        ข้ามไปยังเนื้อหาหลัก
      </a>
      <aside
        ref={sidebarRef}
        className={'sidebar ' + (mobile ? 'mobile-open' : '')}
        aria-hidden={!isDesktop && !mobile ? true : undefined}
      >
        <Link to="/dashboard" className="brand" title={theme.name} onClick={() => setMobile(false)}>
          <div className="brand-mark brand-mark-logo">
            <img src={theme.logo} alt={theme.name} className="brand-logo" />
          </div>
          <div className="brand-text">
            {theme.name}
            <small>ข้อมูลทรัพย์สิน</small>
          </div>
        </Link>
        <div className="workspace-chip">
          <span className="live-dot" />
          <span>{isDemo ? 'โหมดทดลองบนเครื่อง' : 'พื้นที่ปฏิบัติงานออนไลน์'}</span>
        </div>
        <div className="sidebar-tools">
          <div className="sidebar-filter">
            <Search size={14} />
            <input
              aria-label="กรองเมนู"
              placeholder="ค้นหาเมนู…"
              value={menuFilter}
              onChange={(e) => setMenuFilter(e.target.value)}
            />
            {menuFilter && (
              <button
                type="button"
                className="sidebar-filter-clear"
                aria-label="ล้างคำค้นเมนู"
                onClick={() => setMenuFilter('')}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="sidebar-collapse-all"
            aria-label={allCollapsed ? 'ขยายทุกหมวดเมนู' : 'ย่อทุกหมวดเมนู'}
            title={allCollapsed ? 'ขยายทุกหมวดเมนู' : 'ย่อทุกหมวดเมนู'}
            onClick={toggleAllGroups}
          >
            {allCollapsed ? <ChevronsUpDown size={15} /> : <ChevronsDownUp size={15} />}
          </button>
        </div>
        <nav aria-label="เมนูหลัก">
          {menuFilter.trim() ? (
            <div className="nav-search-list">
              {navSearchHits.length ? (
                navSearchHits.map((hit) => (
                  <Link
                    key={hit.path}
                    to={hit.path}
                    className={location.pathname === hit.path ? 'active' : undefined}
                    onClick={() => {
                      setMenuFilter('');
                      setMobile(false);
                    }}
                  >
                    {renderNavIcon(hit.icon)}
                    <span className="nav-hit-text">
                      <span>{hit.label}</span>
                      <small>{hit.groupLabel}</small>
                    </span>
                  </Link>
                ))
              ) : (
                <p className="nav-empty">ไม่พบเมนูที่ตรงกับ “{menuFilter.trim()}”</p>
              )}
            </div>
          ) : (
            <>
              <NavLink to="/dashboard" title="แดชบอร์ดภาพรวม" onClick={() => setMobile(false)}>
                <LayoutDashboard size={15} />
                <span className="nav-label">แดชบอร์ดภาพรวม</span>
              </NavLink>
              {resolvedGroups.map((group) => {
                const isCollapsed = Boolean(collapsed[group.id]);
                const hasActive = activeGroupId === group.id;
                return (
                  <section key={group.id} className="nav-group">
                    <button
                      type="button"
                      className={'nav-group-toggle ' + (hasActive ? 'has-active' : '')}
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(group.id)}
                    >
                      <span>{group.label}</span>
                      <span className="nav-group-meta">
                        {isCollapsed && <span className="nav-group-count">{group.items.length}</span>}
                        {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </span>
                    </button>
                    {(!isCollapsed || (sidebarCollapsed && isDesktop)) && (
                      <div className="nav-group-items">
                        {group.items.map((item) => {
                          const active = isNavItemActive(item, location.pathname);
                          return (
                            <Link
                              key={item.id}
                              to={item.resolvedPath}
                              title={item.label}
                              className={active ? 'active' : undefined}
                              aria-current={active ? 'page' : undefined}
                              onClick={() => setMobile(false)}
                            >
                              {renderNavIcon(item.icon)}
                              <span className="nav-label">{item.label}</span>
                              {item.id === 'notifications' && unread > 0 && (
                                <span className="nav-badge">{unread > 99 ? '99+' : unread}</span>
                              )}
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </>
          )}
        </nav>
        <div className="sidebar-foot" title={user?.name || user?.email || 'ผู้ใช้งานระบบ'}>
          <span className="avatar">{userInitials}</span>
          <div className="sidebar-user-text" style={{ minWidth: 0 }}>
            <strong>{user?.name || 'ผู้ใช้งานระบบ'}</strong>
            <small>{user?.email || 'พื้นที่ทำงานภายในบริษัท'}</small>
          </div>
        </div>
      </aside>
      {mobile && (
        <button
          className="sidebar-backdrop"
          aria-label="ปิดเมนู"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-button mobile-menu"
              aria-label="เปิดเมนู"
              aria-expanded={mobile}
              onClick={() => setMobile(!mobile)}
            >
              <Menu size={18} />
            </button>
            <button
              type="button"
              className="icon-button desktop-rail-toggle"
              aria-label={sidebarCollapsed ? 'ขยายแถบเมนูด้านซ้าย' : 'พับแถบเมนูด้านซ้าย'}
              aria-pressed={sidebarCollapsed}
              title={
                sidebarCollapsed
                  ? 'ขยายแถบเมนูด้านซ้าย (Ctrl+B)'
                  : 'พับแถบเมนูเหลือเฉพาะไอคอน (Ctrl+B)'
              }
              onClick={toggleSidebar}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <button
              type="button"
              className="global-search global-search-trigger"
              aria-label="เปิดค้นหาทั้งระบบและคำสั่งด่วน"
              aria-haspopup="dialog"
              aria-expanded={paletteOpen}
              onClick={() => setPaletteOpen(true)}
            >
              <Search size={15} />
              <span className="global-search-placeholder">
                ค้นหาทรัพย์สิน พนักงาน เมนู หรือคำสั่ง…
              </span>
              <kbd className="search-kbd" aria-hidden="true">
                Ctrl+K
              </kbd>
            </button>
          </div>
          <div className="topbar-actions">
            <AppearanceMenu />
            <span className="desktop-only-toggle">
              <ThemeToggle />
            </span>
            <button
              type="button"
              className="icon-button"
              onClick={() => setScan(true)}
              aria-label="สแกนทรัพย์สิน"
              title="สแกนคิวอาร์โค้ด / บาร์โค้ด"
            >
              <QrCode size={17} />
            </button>
            <Link
              className="icon-button"
              to="/notifications"
              aria-label="การแจ้งเตือน"
              title="การแจ้งเตือน"
            >
              <Bell size={17} />
              {unread > 0 && <span className="notification-count">{unread > 99 ? '99+' : unread}</span>}
            </Link>
            <div className="user-menu-wrap" ref={userMenuRef}>
              <button
                type="button"
                className="avatar avatar-button"
                aria-label="บัญชีผู้ใช้งาน"
                aria-expanded={userMenuOpen}
                title={user?.name || user?.email || ''}
                onClick={() => setUserMenuOpen((v) => !v)}
              >
                {userInitials}
              </button>
              {userMenuOpen && (
                <div className="user-menu panel">
                  <div className="user-menu-head">
                    <strong>{user?.name || 'ผู้ใช้งานระบบ'}</strong>
                    <small className="muted">{user?.email || 'พื้นที่ทำงานภายในองค์กร'}</small>
                    <span className="badge blue" style={{ marginTop: 6 }}>
                      {isDemo ? 'โหมดทดลองบนเครื่อง' : 'ออนไลน์ (Supabase)'}
                    </span>
                  </div>
                  <div className="user-menu-links">
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        setNewPassword('');
                        setConfirmNewPassword('');
                        setShowAccountPass(false);
                        setAccountModalOpen(true);
                      }}
                    >
                      <KeyRound size={15} />
                      {isDemo ? 'บัญชีผู้ใช้งาน' : 'บัญชีของฉัน / เปลี่ยนรหัสผ่าน'}
                    </button>
                    <Link to="/notifications" onClick={() => setUserMenuOpen(false)}>
                      <Bell size={15} />
                      ศูนย์แจ้งเตือน {unread > 0 ? `(${unread})` : ''}
                    </Link>
                    {can(grants, 'system_settings', 'view') && (
                      <Link to="/admin/settings" onClick={() => setUserMenuOpen(false)}>
                        <Settings size={15} />
                        ตั้งค่าระบบ
                      </Link>
                    )}
                    {isDemo && (
                      <Link to="/local-data" onClick={() => setUserMenuOpen(false)}>
                        <HardDrive size={15} />
                        ข้อมูลบนเครื่อง / สำรองข้อมูล
                      </Link>
                    )}
                    <button
                      type="button"
                      className="user-menu-logout"
                      onClick={async () => {
                        setUserMenuOpen(false);
                        try {
                          await logout();
                          navigate('/login');
                        } catch {
                          toast.error('ออกจากระบบไม่สำเร็จ');
                        }
                      }}
                    >
                      <LogOut size={15} />
                      ออกจากระบบ
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        {isDemo && (
          <div className="demo-banner">
            <b>ทดลองบนเครื่อง</b>
            <span>บันทึกข้อมูลในเบราว์เซอร์นี้ · เปิดใหม่แล้วข้อมูลยังอยู่</span>
            {backupStatus.data && (
              <span className="badge gold">มีการแก้ไขข้อมูล · แนะนำสำรองไฟล์</span>
            )}
            <Link className="demo-banner-right" to="/local-data">
              สำรองข้อมูล
            </Link>
          </div>
        )}
        <main id="main-content">
          {sectionTabs && (
            <nav className="section-subnav no-print" aria-label="หัวข้อย่อยในหมวด">
              {sectionTabs.map((tab) => (
                <Link
                  key={tab.path}
                  to={tab.path}
                  className={location.pathname === tab.path ? 'active' : undefined}
                  aria-current={location.pathname === tab.path ? 'page' : undefined}
                >
                  {tab.label}
                </Link>
              ))}
            </nav>
          )}
          <Suspense fallback={<LoadingSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
        <CommandPalette
          open={paletteOpen}
          onClose={closePalette}
          onOpenScanner={() => setScan(true)}
        />
        {scan && <Scanner onClose={closeScan} />}
        {accountModalOpen && (
          <Modal
            title="บัญชีของฉัน"
            onClose={() => setAccountModalOpen(false)}
            busy={changingPass}
            size="sm"
          >
            <div className="stack">
              <dl className="definition-grid" style={{ gridTemplateColumns: '1fr' }}>
                <div>
                  <dt>ชื่อผู้ใช้งาน</dt>
                  <dd>{user?.name || 'ผู้ใช้งานระบบ'}</dd>
                </div>
                <div>
                  <dt>อีเมล</dt>
                  <dd>{user?.email || '—'}</dd>
                </div>
                <div>
                  <dt>สิทธิ์การเข้าถึง</dt>
                  <dd>
                    {grants.some((g) => g.module === '*' && g.action === 'manage')
                      ? 'ผู้ดูแลระบบสูงสุด (สิทธิ์ทั้งหมด)'
                      : `ได้รับสิทธิ์ ${new Set(grants.map((g) => g.module)).size} หมวดงาน`}
                  </dd>
                </div>
              </dl>

              {!isDemo && supabase ? (
                <form className="stack" onSubmit={(e) => void handleChangePassword(e)}>
                  <h3 className="form-section-title" style={{ marginTop: 4 }}>
                    เปลี่ยนรหัสผ่าน
                  </h3>
                  <label>
                    รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)
                    <div className="password-field">
                      <input
                        type={showAccountPass ? 'text' : 'password'}
                        minLength={8}
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={showAccountPass ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                        onClick={() => setShowAccountPass((v) => !v)}
                      >
                        {showAccountPass ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </label>
                  <label>
                    ยืนยันรหัสผ่านใหม่
                    <input
                      type={showAccountPass ? 'text' : 'password'}
                      minLength={8}
                      required
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                  </label>
                  <div className="form-actions">
                    <button
                      type="button"
                      disabled={changingPass}
                      onClick={() => setAccountModalOpen(false)}
                    >
                      ปิด
                    </button>
                    <button type="submit" className="primary" disabled={changingPass}>
                      {changingPass ? 'กำลังบันทึก…' : 'บันทึกรหัสผ่านใหม่'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="form-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => setAccountModalOpen(false)}
                  >
                    ปิด
                  </button>
                </div>
              )}
            </div>
          </Modal>
        )}
        <footer className="app-footer">
          <span className="footer-brand">
            <img src={theme.logo} alt="" aria-hidden="true" className="footer-logo" />
            {theme.name}
          </span>
          <span>ระบบจัดการทรัพย์สินและซ่อมบำรุงองค์กร</span>
        </footer>
      </div>
    </div>
  );
}
