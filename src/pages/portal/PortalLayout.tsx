import { useEffect, useState } from 'react';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { Brand } from '../../components/Brand';
import { LangToggle } from '../../components/LangToggle';
import { forgetDevice, portCompany, portalMe, resumeSession, setPortCompany, signOutAdmin, type PortalMe } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';

/** Frame of the one page left from the old web portal (User Setting): header, back to the app, sign-in check. */
export function PortalLayout() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [me, setMe] = useState<PortalMe | null>(null);

  useEffect(() => {
    (async () => {
      let m = await portalMe();
      if (!m && (await resumeSession()) === 'ok') m = await portalMe(); // session ran out: device key
      if (m && !m.mobileOnly) setMe(m); else navigate('/m', { replace: true });
    })();
  }, [navigate]);

  async function signOut() {
    if (!confirm(t('sign_out_q'))) return;
    await forgetDevice();
    await signOutAdmin();
    // Opened from Plantation Operation: sign out of MJM Intranet too
    if (portCompany()) { setPortCompany(null); window.location.href = 'https://mjm.opispro.com/?gw_logout=1'; return; }
    navigate('/m', { replace: true });
  }

  if (!me) return null;
  return (
    <>
      <header className="admin-head">
        <Link to="/m/home" style={{ textDecoration: 'none', color: 'inherit' }}><Brand sub="admin_title" /></Link>
        <div className="right">
          <span className="muted" style={{ fontSize: 13 }}>{me.name} · {t('role_admin')}</span>
          <LangToggle />
          <button className="btn sm" type="button" onClick={signOut}>{t('sign_out')}</button>
        </div>
      </header>
      <main className="admin-main">
        <Link to="/m/home" className="btn sm" style={{ marginBottom: 16 }}>← MANTAP</Link>
        <Outlet context={me} />
      </main>
    </>
  );
}
