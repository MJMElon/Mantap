import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getWorker, signInFromIntranet, takeIntranetToken } from '../lib/auth';
import { useErrorText, useI18n } from '../lib/i18n';

/** Entry point. From MJM Intranet (?gw_token=…) or not, phone or computer: the mobile app. */
export function GatePage() {
  const { t } = useI18n();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    const token = takeIntranetToken();
    (async () => {
      if (token) {
        try {
          await signInFromIntranet(token);
          // Always the mobile app, phone or computer: #/m opens the home page for the
          // worker account, or for an Intranet person as themselves.
          navigate('/m', { replace: true });
        } catch (e) {
          setError(errorText(e));
        }
        return;
      }
      navigate(getWorker() ? '/m/home' : '/m', { replace: true });
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="login-page">
      <main className="login-card">
        {error ? <p className="err">{error}</p> : <p className="muted">{t('signing_in_intranet')}</p>}
        {error && <a className="btn" href="./index.html#/m">{t('back')}</a>}
      </main>
    </div>
  );
}
