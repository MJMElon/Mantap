import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { safeNext, signInFromOpispro } from '../lib/auth';
import { isTextKey, useI18n } from '../lib/i18n';

const isPhone = () => window.matchMedia('(max-width: 767px)').matches;

/** #/opispro?h=…&next=… : back from OPIS PRO. Trades the one-time code for this app's
 *  session, then opens `next` (a path inside Mantap) or the portal / mobile home.
 *  Any failure goes back to the sign-in page with the message. */
export function OpisproPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // the code works once (React runs effects twice in development)
    started.current = true;
    const h = params.get('h') ?? '';
    const next = safeNext(params.get('next'));
    // Take the code out of the address bar and history straight away
    window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/opispro');
    (async () => {
      if (!h) { navigate('/m?sso_error=err_opispro_expired', { replace: true }); return; }
      try {
        const p = await signInFromOpispro(h);
        const fallback = p.mobile && (!p.web || isPhone()) ? '/m/home' : p.web ? '/portal' : '/m/home';
        const allowed = next && (next.startsWith('/portal') ? p.web : true);
        navigate(allowed ? next : fallback, { replace: true });
      } catch (e) {
        const code = e instanceof Error && isTextKey(e.message) ? e.message : 'err_opispro_failed';
        navigate(`/m?sso_error=${code}`, { replace: true });
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="login-page">
      <main className="login-card">
        <p className="muted">{t('signing_in_opispro')}</p>
      </main>
    </div>
  );
}
