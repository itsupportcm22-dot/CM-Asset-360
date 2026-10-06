import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './Layout';
import { modules, byKey } from '../lib/modules';
import { LoadingSkeleton } from '../components/ui';
const Warranty = lazy(() => import('../pages/Warranty'));
const History = lazy(() => import('../pages/History'));
const Login = lazy(() => import('../pages/Login'));
const Dashboard = lazy(() => import('../pages/Dashboard'));
const Records = lazy(() => import('../pages/Records'));
const Detail = lazy(() => import('../pages/Detail'));
const Calendar = lazy(() => import('../pages/Calendar'));
const Import = lazy(() => import('../pages/Import'));
const Notifications = lazy(() => import('../pages/Notifications'));
const Reports = lazy(() => import('../pages/Tools').then((m) => ({ default: m.Reports })));
const Labels = lazy(() => import('../pages/Tools').then((m) => ({ default: m.Labels })));
const MasterData = lazy(() => import('../pages/Tools').then((m) => ({ default: m.MasterData })));
function Protected() {
  const { user, loading } = useAuth();
  return loading ? <LoadingSkeleton /> : user ? <Layout /> : <Navigate to="/login" replace />;
}
export default function App() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/reset-password" element={<Login />} />
        <Route element={<Protected />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          {modules.map((m) => (
            <Route key={m.key} path={m.path}>
              <Route
                index
                element={m.key === 'warranties' ? <Warranty /> : <Records key={m.key} module={m} />}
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
                module={{ ...byKey.assets, title: 'IT Assets' }}
                fixedFilters={{ __it: 'true' }}
              />
            }
          />
          <Route
            path="/inventory/low-stock"
            element={
              <Records
                key="low-stock"
                module={{ ...byKey.spare_parts, title: 'Low Stock' }}
                fixedFilters={{ __low_stock: 'true' }}
              />
            }
          />
          <Route path="/asset-import" element={<Import />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/qr" element={<Labels />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/admin/master-data" element={<MasterData />} />
          <Route
            path="*"
            element={
              <div>
                <h1>Page not found</h1>
                <a href="/dashboard">Return to dashboard</a>
              </div>
            }
          />
        </Route>
      </Routes>
    </Suspense>
  );
}
