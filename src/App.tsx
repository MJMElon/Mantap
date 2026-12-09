import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { GatePage } from './pages/GatePage';
import { OpisproPage } from './pages/OpisproPage';
import { MobileLoginPage } from './pages/mobile/MobileLoginPage';
import { MobileHomePage } from './pages/mobile/MobileHomePage';
import { PortalLayout } from './pages/portal/PortalLayout';
import { UserSettingPage } from './pages/portal/UserSettingPage';

// Mantap is the mobile app only: #/m (sign-in) → #/m/home (module buttons) → stock/.
// Everyone lands there, also from MJM Intranet and on a computer. The old web portal
// (module page, Worker Manage, Mobile View) is gone: Worker List is in Plantation Operation.
// Left: #/portal/users (who may use Mantap), reached only by its address.
// Hash routes work on GitHub Pages without server rewrites.
export function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<GatePage />} />
        <Route path="/opispro" element={<OpisproPage />} />
        <Route path="/m" element={<MobileLoginPage />} />
        <Route path="/m/home" element={<MobileHomePage />} />
        <Route path="/portal" element={<PortalLayout />}>
          <Route path="users" element={<UserSettingPage />} />
          <Route path="access" element={<Navigate to="/portal/users" replace />} />
        </Route>
        {/* old addresses: the mobile app */}
        <Route path="/portal/*" element={<Navigate to="/m" replace />} />
        <Route path="/login" element={<Navigate to="/m" replace />} />
        <Route path="/app" element={<Navigate to="/m/home" replace />} />
        <Route path="/admin/*" element={<Navigate to="/m" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}
