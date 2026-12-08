import { useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { removeJob, sendWaiting, useOutbox } from '../../lib/outbox';
import { APP } from '../../lib/mantapOffline';

/** Top of the mobile home: "no signal", and the Daily Updates kept on this phone waiting to be sent. */
export function OfflineBar() {
  const { t } = useI18n();
  const { online, waiting, refused } = useOutbox(APP);
  const [busy, setBusy] = useState(false);
  if (online && !waiting.length && !refused.length) return null;
  const sendNow = async (retryRefused = false) => {
    setBusy(true);
    try { await sendWaiting(APP, { retryRefused }); } finally { setBusy(false); }
  };
  return (
    <div className="offline-bar">
      {!online && <p><b>📴 {t('offline_now')}</b></p>}
      {waiting.length > 0 && (
        <div className="offline-row">
          <p>⏳ {waiting.length} {t('waiting_n')}</p>
          {online && <button type="button" className="btn" disabled={busy} onClick={() => sendNow()}>{busy ? '…' : t('send_now')}</button>}
        </div>
      )}
      {refused.map((j) => (
        <div key={j.id} className="offline-refused">
          <p><b>{t('not_sent')}:</b> {j.label}</p>
          <p className="small">{j.error}</p>
          <div className="offline-row">
            <button type="button" className="btn" disabled={busy} onClick={() => sendNow(true)}>{t('try_again')}</button>
            <button type="button" className="btn" onClick={() => { if (confirm(t('remove_q'))) removeJob(j.id); }}>{t('remove')}</button>
          </div>
        </div>
      ))}
    </div>
  );
}
