import { useEffect, useState } from 'react'
import { APP, lastSync, removeJob, sendWaiting, useOutbox } from '../lib/offline.js'
import { useT, usePrefs } from '../pages/worker/prefs.jsx'

/**
 * Under the top bar, always there: the forms kept on this phone and not sent yet, Sync now, and
 * when everything was last sent. Also "no signal" and any form the server refused.
 */
export default function OutboxBar() {
  const t = useT()
  const { lang } = usePrefs()
  const { online, waiting, refused } = useOutbox(APP)
  const [busy, setBusy] = useState(false)
  const [at, setAt] = useState(() => lastSync(APP))
  useEffect(() => setAt(lastSync(APP)), [waiting.length])
  const sendNow = async (retryRefused = false) => {
    setBusy(true)
    try {
      await sendWaiting(APP, { retryRefused })
    } finally {
      setBusy(false)
      setAt(lastSync(APP))
    }
  }
  const calm = online && !waiting.length && !refused.length
  const when = at ? new Date(at).toLocaleString(lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : t('not yet')
  return (
    <div className={`space-y-1 border-b px-4 text-sm ${calm ? 'border-green-200 bg-green-50 py-1 text-green-800' : 'border-amber-200 bg-amber-50 py-2 text-amber-900'}`}>
      {!online && <p className="font-semibold">📴 {t('No signal — showing the last saved data.')}</p>}
      <div className="flex items-center justify-between gap-3">
        <p>
          {waiting.length > 0 ? <>⏳ <b>{waiting.length}</b> · {t('Saved on this phone, will send when there is signal')}</> : <>✓ {t('All sent')}</>}
          <span className="whitespace-nowrap text-xs opacity-80"> · {t('Last sync')}: {when}</span>
        </p>
        {online && (
          <button type="button" disabled={busy} onClick={() => sendNow()} className={`shrink-0 rounded-lg px-3 py-1 font-semibold text-white disabled:opacity-60 ${calm ? 'bg-green-600' : 'bg-amber-600'}`}>
            {busy ? '…' : t('Sync now')}
          </button>
        )}
      </div>
      {refused.map((j) => (
        <div key={j.id} className="rounded-lg bg-red-50 p-2 text-red-800">
          <p className="font-semibold">{t('Not sent')}: {j.label}</p>
          <p className="text-xs">{j.error}</p>
          <div className="mt-1 flex gap-2">
            <button type="button" disabled={busy} onClick={() => sendNow(true)} className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white">
              {t('Try again')}
            </button>
            <button type="button" onClick={() => window.confirm(t('Remove this from the phone? It will not be sent.')) && removeJob(j.id)} className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-semibold">
              {t('Remove')}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
