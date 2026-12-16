import { lazy, Suspense } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './Layout';
import { modules, byKey } from '../lib/modules';
import { LoadingSkeleton } from '../components/ui';

const Warranty = lazy(() => import('../pages/Warranty'));
const Depreciation = lazy(() => import('../pages/Depreciation'));
const Settings = lazy(() => import('../pages/Settings'));
const LocalData = lazy(() => import('../pages/LocalData'));
const History = lazy(() => import('../pages/History'));
const Login = lazy(() => import('../pages/Login'));
const Dashboard = lazy(() => import('../pages/Dashboard'));
const Records = lazy(() => import('../pages/Records'));
const Detail = lazy(() => import('../pages/Detail'));
const Calendar = lazy(() => import('../pages/Calendar'));
const Import = lazy(() => import('../pages/Import'));
const Stocktake = lazy(() => import('../pages/Stocktake'));
const LanDiscovery = lazy(() => import('../pages/LanDiscovery'));
const Monitor = lazy(() => import('../pages/Monitor'));
const Notifications = lazy(() => import('../pages/Notifications'));
const Reports = lazy(() => import('../pages/Tools').then((m) => ({ default: m.Reports })));
const Labels = lazy(() => import('../pages/Tools').then((m) => ({ default: m.Labels })));
const MasterData = lazy(() => import('../pages/Tools').then((m) => ({ default: m.MasterData })));

function Protected() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingSkeleton />;
  if (!user) {
    const from = location.pathname + location.search;
    return <Navigate to="/login" replace state={from && from !== '/' ? { from } : undefined} />;
  }
  return <Layout />;
}

function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div className="panel padded empty">
      <h1>ไม่พบหน้าที่ต้องการ</h1>
      <p className="muted">ลิงก์อาจไม่ถูกต้องหรือถูกย้ายไปแล้ว</p>
      <div className="actions" style={{ justifyContent: 'center' }}>
        <button type="button" onClick={() => navigate(-1)}>
          ย้อนกลับ
        </button>
        <Link className="button primary" to="/dashboard">
          กลับไปแดชบอร์ด
        </Link>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <Suspense fallback={<LoadingSkeleton />}>
            <Login />
          </Suspense>
        }
      />
      <Route
        path="/reset-password"
        element={
          <Suspense fallback={<LoadingSkeleton />}>
            <Login />
          </Suspense>
        }
      />
      <Route element={<Protected />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          {modules.map((m) => (
            <Route key={m.key} path={m.path}>
              <Route
                index
                element={
                  m.key === 'warranties' ? (
                    <Warranty />
                  ) : m.key === 'depreciation_records' ? (
                    <Depreciation />
                  ) : m.key === 'system_settings' ? (
                    <Settings />
                  ) : (
                    <Records key={m.key} module={m} />
                  )
                }
              />
              <Route path="new" element={<Records key={m.key + 'new'} module={m} initialNew />} />
              <Route path=":id" element={<Detail key={m.key + 'detail'} module={m} />} />
              <Route
                path=":id/edit"
                element={<Detail key={m.key + 'edit'} module={m} initialEdit />}
              />
            </Route>
          ))}
          <Route path="/maintenance/calendar" element={<Calendar />} />
          <Route path="/maintenance/history" element={<History />} />
          <Route
            path="/it-assets"
            element={
              <Records
                key="it-assets"
                viewKey="it-assets"
                module={{
                  ...byKey.assets,
                  title: 'ทรัพย์สินไอที',
                  columns: [
                    'code',
                    'name',
                    'it_type',
                    'ip_address',
                    'hostname',
                    'status',
                    'department_id',
                  ],
                }}
                fixedFilters={{ __it: 'true' }}
              />
            }
          />
          <Route
            path="/inventory/low-stock"
            element={
              <Records
                key="low-stock"
                viewKey="low-stock"
                module={{ ...byKey.spare_parts, title: 'สต็อกต่ำ' }}
                fixedFilters={{ __low_stock: 'true' }}
              />
            }
          />
          <Route path="/asset-import" element={<Import />} />
          <Route path="/stocktake" element={<Stocktake />} />
          <Route path="/lan-discovery" element={<LanDiscovery />} />
          <Route path="/monitor" element={<Monitor />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/qr" element={<Labels />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/admin/master-data" element={<MasterData />} />
          <Route path="/local-data" element={<LocalData />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
  );
}
