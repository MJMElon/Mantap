import { useEffect, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { useOutbox } from '../../lib/outbox';
import { countWaiting, syncAll } from '../../lib/syncAll';

/** Top right of the Mantap home: send everything saved on this phone with no signal. The number = waiting. */
export function SyncButton() {
  const { t } = useI18n();
  const mantap = useOutbox('mantap');
  const machinery = useOutbox('machinery');
  const [stock, setStock] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  // The Stock queue lives in localStorage: look again now and then, and when another page changes it
  useEffect(() => {
    const look = () => { countWaiting().then((w) => setStock(w.stock)).catch(() => {}); };
    look();
    const timer = setInterval(look, 5000);
    window.addEventListener('storage', look);
    return () => { clearInterval(timer); window.removeEventListener('storage', look); };
  }, []);
  const waiting = mantap.jobs.length + machinery.jobs.length + stock;

  async function run() {
    if (busy) return;
    if (!navigator.onLine) { setNote(t('sync_offline')); return; }
    setBusy(true); setNote('');
    try {
      const left = await syncAll();
      setStock(left.stock);
      setNote(left.total === 0 ? t('sync_done') : t('sync_left').replace('{n}', String(left.total)));
    } catch {
      setNote(t('sync_failed'));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { if (!note) return; const h = setTimeout(() => setNote(''), 4000); return () => clearTimeout(h); }, [note]);

  return (
    <div className="sync-wrap">
      <button className={`bar-btn sync-btn${busy ? ' spin' : ''}`} type="button" title={t('sync')} aria-label={t('sync')} onClick={(e) => { e.stopPropagation(); run(); }} disabled={busy}>
        <span className="sync-ic">⟳</span>
        {waiting > 0 && <span className="sync-badge">{waiting > 99 ? '99+' : waiting}</span>}
      </button>
      {note && <div className="sync-note" role="status">{note}</div>}
    </div>
  );
}
