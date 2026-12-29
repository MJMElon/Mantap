import { useEffect, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { lastSync, removeJob, sendWaiting, useOutbox } from '../../lib/outbox';
import { APP } from '../../lib/mantapOffline';
import { countWaiting, syncAll } from '../../lib/syncAll';

/** When the last full sync was (Mantap, Machinery or Stock, whichever was latest). */
function lastAny(): number {
  let stock = 0;
  try { stock = Number(localStorage.getItem('opp_last_sync') || 0); } catch { /* */ }
  return Math.max(lastSync(APP), lastSync('machinery'), stock);
}

/**
 * Top of the mobile home, always there: what is saved on this phone and not sent yet (Daily Update,
 * Machinery and Stock together), Sync now, and when everything was last sent. Also "no signal",
 * and any form the server refused (try again / remove).
 */
export function OfflineBar() {
  const { t, lang } = useI18n();
  const mantap = useOutbox(APP);
  const { online, refused } = mantap;
  const mantapJobs = mantap.waiting.length;
  const machJobs = useOutbox('machinery').waiting.length;
  const [stock, setStock] = useState(0);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(lastAny);
  useEffect(() => {
    const look = () => { countWaiting().then((w) => setStock(w.stock)).catch(() => {}); setAt(lastAny()); };
    look();
    const timer = setInterval(look, 5000);
    window.addEventListener('storage', look);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); window.removeEventListener('storage', look); document.removeEventListener('visibilitychange', look); };
  }, []);
  const waiting = mantapJobs + machJobs + stock;
  const sync = async () => {
    setBusy(true);
    try { const left = await syncAll(); setStock(left.stock); } finally { setBusy(false); setAt(lastAny()); }
  };
  const retry = async () => { setBusy(true); try { await sendWaiting(APP, { retryRefused: true }); } finally { setBusy(false); } };
  const when = at ? new Date(at).toLocaleString(lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : t('sync_never');
  return (
    <div className={`offline-bar${waiting || !online || refused.length ? '' : ' calm'}`}>
      {!online && <p><b>📴 {t('offline_now')}</b></p>}
      <div className="offline-row">
        <p>
          {waiting > 0 ? <>⏳ <b>{waiting}</b> · {t('saved_on_phone')}</> : <>✓ {t('all_sent')}</>}
          <span className="small sync-when"> · {t('last_sync')}: {when}</span>
        </p>
        {online && <button type="button" className="btn" disabled={busy} onClick={sync}>{busy ? '…' : t('sync_now')}</button>}
      </div>
      {refused.map((j) => (
        <div key={j.id} className="offline-refused">
          <p><b>{t('not_sent')}:</b> {j.label}</p>
          <p className="small">{j.error}</p>
          <div className="offline-row">
            <button type="button" className="btn" disabled={busy} onClick={retry}>{t('try_again')}</button>
            <button type="button" className="btn" onClick={() => { if (confirm(t('remove_q'))) removeJob(j.id); }}>{t('remove')}</button>
          </div>
        </div>
      ))}
    </div>
  );
}
