import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { GatePage } from './pages/GatePage';
import { WebLoginPage } from './pages/WebLoginPage';
import { MobileLoginPage } from './pages/mobile/MobileLoginPage';
import { MobileHomePage } from './pages/mobile/MobileHomePage';
import { PortalLayout } from './pages/portal/PortalLayout';
import { PortalHomePage } from './pages/portal/PortalHomePage';
import { WorkersPage } from './pages/portal/WorkersPage';
import { UserSettingPage } from './pages/portal/UserSettingPage';
import { WorkerProfilePage } from './pages/portal/WorkerProfilePage';
import { MobileViewPage } from './pages/portal/MobileViewPage';

// The CMMS modules (diesel record, machine service) load when first opened:
// they carry their own styles and the photo reader.
const CmmsShell = lazy(() => import('./cmms/CmmsApp.jsx').then((m) => ({ default: m.CmmsShell })));
const WorkerService = lazy(() => import('./cmms/CmmsApp.jsx').then((m) => ({ default: m.WorkerService })));
const FuelRecordPage = lazy(() => import('./cmms/FuelRecordMobile.jsx'));
const RepairMobile = lazy(() => import('./cmms/RepairMobile.jsx'));

// Web portal:  #/portal (User Setting, Worker Manage, Mobile View) — opened from MJM Intranet (admins)
// Mobile app:  #/m (sign-in) → #/m/home (module buttons) → stock/ , or #/m/cmms/… (records kept by CMMS 2)
// Hash routes work on GitHub Pages without server rewrites.
export function App() {
  return (
    <HashRouter>
      <Suspense fallback={null}>
      <Routes>
        <Route path="/" element={<GatePage />} />
        <Route path="/login" element={<WebLoginPage />} />
        <Route path="/m" element={<MobileLoginPage />} />
        <Route path="/m/home" element={<MobileHomePage />} />
        <Route path="/m/cmms" element={<CmmsShell />}>
          <Route index element={<Navigate to="/m/home" replace />} />
          <Route path="fuel" element={<FuelRecordPage />} />
          <Route path="service" element={<WorkerService />} />
          <Route path="repair/:kind" element={<RepairMobile />} />
          <Route path="*" element={<Navigate to="/m/home" replace />} />
        </Route>
        <Route path="/portal" element={<PortalLayout />}>
          <Route index element={<PortalHomePage />} />
          <Route path="users" element={<UserSettingPage />} />
          <Route path="workers" element={<WorkersPage />} />
          <Route path="workers/:id" element={<WorkerProfilePage />} />
          <Route path="access" element={<Navigate to="/portal/users" replace />} />
          <Route path="mobile" element={<MobileViewPage />} />
        </Route>
        {/* old addresses */}
        <Route path="/app" element={<Navigate to="/m/home" replace />} />
        <Route path="/admin" element={<Navigate to="/portal" replace />} />
        <Route path="/admin/demo" element={<Navigate to="/portal/mobile" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </HashRouter>
  );
}
