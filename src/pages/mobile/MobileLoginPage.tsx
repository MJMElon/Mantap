import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getWorker, portalMe, previewWorkerFromAdmin, resumeSession, signIn, signInWithOpisproPassword, signOutAdmin, signOutEverything } from '../../lib/auth';
import { OPISPRO_START_URL, SUPER_ADMIN_EMAIL } from '../../lib/config';
import { isTextKey, textIn, type TextKey } from '../../lib/i18n';

// The sign-in page is always in Bahasa Melayu, with no language switch
const t = (k: TextKey) => textIn('ms', k);
const errorText = (e: unknown) => { const code = e instanceof Error ? e.message : ''; return t(isTextKey(code) ? code : 'err_network'); };
/** Message for an OPIS PRO sign-in problem: the code, why there is no access, and which OPIS PRO email was checked */
function opisproErrorText(code: string, whyCode: string, who: string): string {
  const why = 'why_' + whyCode;
  who = who.slice(0, 200);
  if (code === 'err_opispro_no_access' && why === 'why_pending_access') return t('opispro_pending') + (who ? ` (${who})` : ''); // first sign-in: waiting for an admin
  if (code === 'err_opispro_other_account') return t('err_opispro_other_account') + (who ? ` ${who}` : ''); // OPIS PRO still signed in as the previous person
  const whyText = code === 'err_opispro_no_access' && isTextKey(why) ? ' ' + t(why) + (who ? ` (${who})` : '') : '';
  return isTextKey(code) ? t(code) + whyText : '';
}

/** Mobile sign-in: one form for OPP workers (User ID) and OPIS PRO users (email), both with password. Also shown inside the web portal's Mobile View. */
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
  const [error, setError] = useState(params.has('inactive') ? t(params.get('inactive') === 'pending' ? 'err_opp_pending' : 'err_inactive') : opisproErrorText(ssoError, params.get('why') ?? '', params.get('who') ?? ''));

  // Show the message once: take it out of the address, so reopening the app later
  // (Safari / the home-screen app reopens the last address) does not show an old error again
  useEffect(() => {
    if (params.has('sso_error') || params.has('inactive')) navigate(isDemo ? '/m?demo=1' : '/m', { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Signed out on the Stock page (#/m?signout=1): finish the sign-out here, then show the form
    // (never back in as the previous person with what Stock left behind)
    if (params.has('signout')) {
      signOutEverything().finally(() => navigate(isDemo ? '/m?demo=1' : '/m', { replace: true }));
      return;
    }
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
      // An OPIS PRO email: checked with OPIS PRO, same button.
      // The Super Admin email is checked with its own password first; if that is not it,
      // with OPIS PRO like everyone else (the same person's OPIS PRO password works too).
      const typed = userId.trim().toLowerCase();
      if (typed === SUPER_ADMIN_EMAIL && !isDemo && password) {
        try {
          await signIn(userId, password);
          const me = await portalMe();
          if (me) previewWorkerFromAdmin(me);
          navigate('/m/home', { replace: true });
          return;
        } catch (ex) {
          if (!(ex instanceof Error && ex.message === 'err_wrong')) throw ex; // e.g. no signal: say so
          // not the Super Admin password: try it as the OPIS PRO password below
        }
      }
      if (typed.includes('@') && !isDemo) {
        if (!password) { setError(t('err_empty_pw')); return; }
        const r = await signInWithOpisproPassword(typed, password);
        if (r.ok && r.h) { navigate('/opispro?h=' + encodeURIComponent(r.h), { replace: true }); return; }
        if (r.code === 'err_opispro_password_off') {
          // OPIS PRO does not check passwords for MANTAP: finish on OPIS PRO's page, email filled in
          window.location.href = OPISPRO_START_URL + '?login_hint=' + encodeURIComponent(typed);
          return;
        }
        setError(opisproErrorText(r.code ?? '', r.why ?? '', r.who ?? '') || t('err_opispro_failed'));
        return;
      }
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
        </form>
      </main>
      <footer className="login-foot">Powered by MJM Group · © {new Date().getFullYear()}</footer>
    </div>
  );
}
