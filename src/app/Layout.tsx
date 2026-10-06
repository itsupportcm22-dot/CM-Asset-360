import { useState, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, Link, useNavigate } from 'react-router-dom';
import {
  Boxes,
  LayoutDashboard,
  Search,
  Bell,
  Menu,
  LogOut,
  QrCode,
  ChevronRight,
} from 'lucide-react';
import { modules, masterKeys } from '../lib/modules';
import { can } from '../lib/permissions';
import { useAuth } from './auth';
import { isDemo } from '../lib/supabase';
import { list } from '../services/data';
import { theme } from '../lib/theme';
import { toast } from 'sonner';
import { Scanner } from '../components/Scanner';
import { useAlerts } from '../services/alerts';
export default function Layout() {
  const { grants, user, logout } = useAuth();
  const [scan, setScan] = useState(false);
  const closeScan = useCallback(() => setScan(false), []);
  const [mobile, setMobile] = useState(false),
    [search, setSearch] = useState('');
  const navigate = useNavigate();
  const alerts = useAlerts();
  const unread = alerts.data?.filter((a) => !a.is_read).length ?? 0;
  const results = useQuery({
    queryKey: ['global', search],
    enabled: search.trim().length >= 2,
    queryFn: async () => {
      const keys = [
        'assets',
        'employees',
        'departments',
        'vendors',
        'work_orders',
        'maintenance_requests',
      ].filter((k) => can(grants, k, 'view'));
      return Promise.all(
        keys.map(async (key) => ({ key, rows: (await list(key, { search, size: 5 })).rows })),
      );
    },
  });
  return (
    <div className="app-shell">
      <aside className={'sidebar ' + (mobile ? 'mobile-open' : '')}>
        <Link to="/dashboard" className="brand">
          <div className="brand-mark">
            <Boxes size={23} />
          </div>
          <div>
            {theme.name}
            <small>ASSET INTELLIGENCE</small>
          </div>
        </Link>
        <div className="workspace-chip">
          <span className="live-dot" />
          Operations workspace
          <ChevronRight size={14} />
        </div>
        <nav onClick={() => setMobile(false)}>
          <NavLink to="/dashboard">
            <LayoutDashboard size={17} />
            Overview dashboard
          </NavLink>
          {[
            'Asset Management',
            'Maintenance',
            'Inventory',
            'IT Management',
            'Commercial',
            'Finance',
          ].map((group) => (
            <section key={group}>
              <p className="nav-heading">{group}</p>
              {modules
                .filter((m) => m.group === group)
                .sort((a, b) => (a.key === 'assets' ? -1 : b.key === 'assets' ? 1 : 0))
                .map(
                  (m) =>
                    can(grants, m.key, 'view') && (
                      <NavLink key={m.key} to={m.path}>
                        {m.title}
                      </NavLink>
                    ),
                )}
              {group === 'Asset Management' && can(grants, 'assets', 'create') && (
                <NavLink to="/asset-import">Asset Import</NavLink>
              )}
              {group === 'Maintenance' && can(grants, 'pm_plans', 'view') && (
                <>
                  <NavLink to="/maintenance/calendar">PM Calendar</NavLink>
                  <NavLink to="/maintenance/history">Maintenance History</NavLink>
                </>
              )}
              {group === 'Inventory' && can(grants, 'spare_parts', 'view') && (
                <NavLink to="/inventory/low-stock">Low Stock</NavLink>
              )}
              {group === 'IT Management' && can(grants, 'assets', 'view') && (
                <NavLink to="/it-assets">IT Assets</NavLink>
              )}
            </section>
          ))}
          <section>
            <p className="nav-heading">Insights</p>
            <NavLink to="/reports">Reports</NavLink>
            {can(grants, 'assets', 'view') && <NavLink to="/qr">QR / Barcode</NavLink>}
            <NavLink to="/notifications">Notifications</NavLink>
          </section>
          <section>
            <p className="nav-heading">Administration</p>
            {modules
              .filter((m) => m.group === 'Administration' && !masterKeys.includes(m.key))
              .map(
                (m) =>
                  can(grants, m.key, 'view') && (
                    <NavLink key={m.key} to={m.path}>
                      {m.title}
                    </NavLink>
                  ),
              )}
            <NavLink to="/admin/master-data">Master Data</NavLink>
          </section>
        </nav>
        <div className="sidebar-foot">
          <span className="avatar">CM</span>
          <div>
            <strong>Operations team</strong>
            <small>Internal company workspace</small>
          </div>
        </div>
      </aside>
      {mobile && (
        <button
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Open navigation"
            onClick={() => setMobile(!mobile)}
          >
            <Menu />
          </button>
          <div className="global-search">
            <Search size={18} />
            <input
              aria-label="Global search"
              placeholder="Search assets, people, work orders…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search.length >= 2 && (
              <div className="search-results">
                {results.isLoading ? (
                  <p>Searching…</p>
                ) : results.isError ? (
                  <p>Search unavailable</p>
                ) : (
                  results.data?.map((group) => (
                    <section key={group.key}>
                      <small>{modules.find((m) => m.key === group.key)?.title}</small>
                      {group.rows.length ? (
                        group.rows.map((row) => (
                          <Link
                            key={row.id}
                            onClick={() => setSearch('')}
                            to={modules.find((m) => m.key === group.key)!.path + '/' + row.id}
                          >
                            {row.code} {row.name ?? row.description}
                          </Link>
                        ))
                      ) : (
                        <p>No matches</p>
                      )}
                    </section>
                  ))
                )}
              </div>
            )}
          </div>
          <div className="topbar-actions">
            <button
              className="icon-button"
              onClick={() => setScan(true)}
              aria-label="Scan an asset"
            >
              <QrCode size={20} />
            </button>
            <Link className="icon-button" to="/notifications" aria-label="Notifications">
              <Bell size={20} />
              {unread > 0 && <span className="notification-count">{unread}</span>}
            </Link>
            <span className="avatar">{user?.email?.slice(0, 2).toUpperCase()}</span>
            <button
              className="icon-button"
              aria-label="Sign out"
              onClick={async () => {
                try {
                  await logout();
                  navigate('/login');
                } catch {
                  toast.error('Sign out failed');
                }
              }}
            >
              <LogOut size={18} />
            </button>
          </div>
        </header>
        {isDemo && (
          <div className="demo-banner">
            <b>DEMO MODE</b>
            <span>Fictional data · Changes reset on reload</span>
            <span className="demo-banner-right">Explore with administrator access</span>
          </div>
        )}
        <main>
          <Outlet />
        </main>
        {scan && <Scanner onClose={closeScan} />}
        <footer className="app-footer">
          {theme.name}
          <span>Enterprise Asset & Maintenance Management</span>
        </footer>
      </div>
    </div>
  );
}
