import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getWorker, portalMe, previewWorkerFromAdmin, resumeSession, signIn, signOutAdmin } from '../../lib/auth';
import { OPISPRO_START_URL } from '../../lib/config';
import { isTextKey, textIn, type TextKey } from '../../lib/i18n';

// The sign-in page is always in Bahasa Melayu, with no language switch
const t = (k: TextKey) => textIn('ms', k);
const errorText = (e: unknown) => { const code = e instanceof Error ? e.message : ''; return t(isTextKey(code) ? code : 'err_network'); };

/** Mobile sign-in: workers with User ID + password, or Sign in with OPIS PRO. Also shown inside the web portal's Mobile View. */
export function MobileLoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // The admin's Mobile Demo shows the worker side even when an admin is signed in.
  const isDemo = params.has('demo');

  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // Back from OPIS PRO with a problem (#/m?sso_error=err_opispro_…)
  const ssoError = params.get('sso_error') ?? '';
  // OPIS PRO: why there is no access, and which OPIS PRO email was checked
  const why = 'why_' + (params.get('why') ?? '');
  const who = (params.get('who') ?? '').slice(0, 200);
  const whyText = ssoError === 'err_opispro_no_access' && isTextKey(why) ? ' ' + t(why) + (who ? ` (${who})` : '') : '';
  // First OPIS PRO sign-in (or still no access): registered, waiting for an admin
  const pending = ssoError === 'err_opispro_no_access' && why === 'why_pending_access';
  const [error, setError] = useState(params.has('inactive') ? t('err_inactive') : pending ? t('opispro_pending') + (who ? ` (${who})` : '') : isTextKey(ssoError) ? t(ssoError) + whyText : '');

  // Show the message once: take it out of the address, so reopening the app later
  // (Safari / the home-screen app reopens the last address) does not show an old error again
  useEffect(() => {
    if (params.has('sso_error') || params.has('inactive')) navigate(isDemo ? '/m?demo=1' : '/m', { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (getWorker()) { navigate('/m/home', { replace: true }); return; }
    // Signed in from the Intranet / Plantation Operation (session handed over): straight to the mobile home, no worker login
    // Session ran out on this phone: sign in again with its device key (stays signed in)
    if (!isDemo) (async () => {
      let me = await portalMe();
      if (!me && (await resumeSession()) === 'ok') {
        if (getWorker()) { navigate('/m/home', { replace: true }); return; }
        me = await portalMe();
      }
      if (me) { previewWorkerFromAdmin(me); navigate('/m/home', { replace: true }); }
    })();
  }, [navigate]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const kind = await signIn(userId, password);
      if (kind === 'admin' && isDemo) {
        await signOutAdmin();
        setError(t('err_not_worker'));
        return;
      }
      if (kind === 'admin') { // the Super Admin opens the mobile app as themselves
        const me = await portalMe();
        if (me) previewWorkerFromAdmin(me);
      }
      navigate('/m/home', { replace: true });
    } catch (ex) {
      setError(errorText(ex));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page login-sky">
      <div className="login-hero">MANTAP</div>
      <main className="login-card">
        <h1>{t('login_title')}</h1>
        <form onSubmit={submit} autoComplete="on">
          <div className="field">
            <label className="label" htmlFor="uid">{t('login_user')}</label>
            <input className="input" id="uid" value={userId} onChange={(e) => { setUserId(e.target.value); setError(''); }}
              autoComplete="username" autoCapitalize="none" spellCheck={false} />
          </div>
          <div className="field">
            <label className="label" htmlFor="pw">{t('login_password')}</label>
            <input className="input" id="pw" type="password" value={password}
              onChange={(e) => { setPassword(e.target.value); setError(''); }} autoComplete="current-password" />
          </div>
          <button className="btn primary" id="loginBtn" type="submit" disabled={busy}>
            {busy ? t('signing_in') : t('sign_in')}
          </button>
          <p className="err" id="loginErr">{error}</p>
          {!isDemo && <a className="btn intranet" href={OPISPRO_START_URL}>{t('sign_in_opispro')}</a>}
        </form>
      </main>
    </div>
  );
}
