import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Spinner } from '../../components/ui.jsx'
import { IconBack, IconCamera, IconCheck, IconMic, IconWarning } from '../../components/icons.jsx'
import { ACTIONS_DONE, PARTS, PROBLEMS, caseNo, caseType, serviceCheck, smuUnit } from '../../lib/cases.js'
import { readMeterPhoto } from '../../lib/ocr.js'
import { lastSmu, listMachines, removeCaseFile, submitCase, uploadCaseFile, useCmmsAccess } from '../../lib/cmms.js'
import { listLocations } from '../../lib/companies.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { day, today } from '../../lib/format.js'
import { useT } from '../worker/prefs.jsx'

// Machine Service & Maintenance in Worker CMMS (/app/repair/:kind), for site workers.
// The module's screen (/app/service) has two buttons:
//   request  Request service & repair – one form: date, machine, hour meter
//            (photo, read automatically), then Service (the service window:
//            too early cannot be sent, late is warned) or Repair (problem,
//            still working?, photos)
//   fixed    In house service & repair – for now the "I fixed something" form
// The older links still open: repair (Need a mechanic) and service (Request a
// service) open the request form on Repair / Service.
// Each becomes a case in Maintenance Work Manage; the office does the rest.
export const REPAIR_KINDS = ['request', 'repair', 'fixed', 'service']
export const SITE_LOCATION_KEY = 'mjm-fuel-record-location' // the worker's site, shared by every form of the app
export const SITE_LOCATION_EVENT = 'wk-location' // sent when the site is changed, so open screens follow
const big = 'h-14 w-full rounded-2xl border border-slate-300 bg-white px-4 text-lg text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:bg-slate-100 disabled:text-slate-400'
const LAST_LOCATION = SITE_LOCATION_KEY
const n = (v) => Number(v).toLocaleString('en-MY', { maximumFractionDigits: 1 })
const shortDay = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export default function RepairMobile() {
  const t = useT()
  const { current, loaded } = useCompany()
  const { user } = useAuth()
  const company = current?.cmms_enabled ? current : null
  const access = useCmmsAccess(company?.id)
  const { kind } = useParams()
  const navigate = useNavigate()
  const [qs0] = useSearchParams()
  const fromBreakdown = Boolean(qs0.get('machine'))
  const home = () => navigate('/app/service') // the module's own start screen
  const [machines, setMachines] = useState([])
  const [locations, setLocations] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(null) // the case just sent
  const [loc, setLoc] = useState(() => {
    try {
      return localStorage.getItem(LAST_LOCATION) || ''
    } catch {
      return ''
    }
  })

  const load = useCallback(async () => {
    if (!company || !user) return setLoading(false)
    try {
      const [m, l] = await Promise.all([listMachines(company.id), listLocations(company.id).catch(() => [])])
      setMachines(m.filter((x) => x.is_active !== false))
      setLocations(l)
      setLoc((v) => (v && !l.some((x) => x.id === v) ? '' : v))
      setError('')
    } catch (e) {
      setError(e.message || t('Could not load.'))
    } finally {
      setLoading(false)
    }
  }, [company, user])

  useEffect(() => {
    load()
  }, [load])

  function pickLocation(v) {
    setLoc(v)
    try {
      localStorage.setItem(LAST_LOCATION, v)
    } catch {
      // private mode: just not remembered
    }
    window.dispatchEvent(new CustomEvent(SITE_LOCATION_EVENT, { detail: v }))
  }

  const shown = useMemo(() => machines.filter((m) => !loc || m.location_id === loc), [machines, loc])

  if (!REPAIR_KINDS.includes(kind)) return <Navigate to="/app/service" replace />

  if (!loaded || loading || !access.loaded)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-8 w-8" />
      </div>
    )
  if (!company) return <Notice title={t('Not available')} body={t('Machinery Manage is not enabled for this company.')} />
  if (!access.can_add)
    return (
      <Notice
        title={t('No access')}
        body={t('You cannot send requests for {company} yet. Ask your admin to tick “Send requests from the mobile app” (Maintenance Work Manage) for you.', { company: company.name })}
      />
    )

  if (sent)
    return (
      <div className="mx-auto max-w-md space-y-5 text-center">
        <div className="rounded-3xl bg-green-50 p-8">
          <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-green-600 text-white">
            <IconCheck width={44} height={44} />
          </span>
          <p className="mt-4 text-2xl font-bold text-green-900">{t('Sent · Case {no}', { no: caseNo(sent) })}</p>
          <p className="mt-1 text-lg text-green-900">{sent.machine_name}</p>
          <p className="mt-2 text-sm text-green-800">
            {t('The office has it now. You can still add photos by WhatsApp with “{no}” in the caption.', { no: caseNo(sent) })}
          </p>
        </div>
        <button onClick={home} className="min-h-16 w-full rounded-2xl bg-brand px-4 py-3 text-lg font-bold leading-tight text-white active:bg-brand-dark">
          {t('Back to Machine Service & Maintenance')}
        </button>
      </div>
    )

  const formProps = {
    company,
    user,
    machines: shown,
    allMachines: machines,
    locations,
    loc,
    pickLocation,
    onBack: fromBreakdown ? () => navigate(-1) : home, // from Machinery breakdown: back to the machine list
    onSent: setSent
  }
  return (
    <>
      {error && <p className="mx-auto mb-4 max-w-md rounded-2xl bg-red-100 p-4 text-base font-medium text-red-800">{error}</p>}
      {kind === 'fixed' ? <FixedForm {...formProps} /> : <RequestForm {...formProps} start={kind === 'request' ? '' : kind} />}
    </>
  )
}

// What the worker sees for a request of their own.
export function myStatus(c) {
  if (c.status === 'solved') return { label: 'Done', color: 'slate' }
  const t = caseType(c)
  if (t === 'service_request') return c.approved_at ? { label: c.sent_at ? 'Sent to supplier' : 'Approved', color: 'green' } : { label: 'Waiting approval', color: 'amber' }
  if (t === 'repair_done') return { label: 'Recorded', color: 'slate' }
  return c.sent_at ? { label: 'At workshop', color: 'amber' } : { label: 'Pending', color: 'amber' }
}

function Notice({ title, body }) {
  return (
    <div className="mx-auto max-w-md rounded-2xl bg-amber-50 p-5 text-center text-amber-900">
      <p className="text-lg font-bold">{title}</p>
      <p className="mt-1 text-sm">{body}</p>
    </div>
  )
}

// ---- shared pieces of the three forms ---------------------------------------------

function FormShell({ kicker, title, onBack, error, children, onSubmit }) {
  const t = useT()
  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-md space-y-5 pb-10">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onBack} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700" aria-label={t('Back')}>
          <IconBack width={20} height={20} />
        </button>
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">{kicker}</p>
          <p className="font-display text-2xl font-extrabold tracking-tight text-slate-900">{title}</p>
        </div>
      </div>
      {error && <p className="rounded-2xl bg-red-100 p-4 text-base font-medium text-red-800">{error}</p>}
      {children}
    </form>
  )
}

function Step({ n: no, title, children, dim }) {
  return (
    <section className={dim ? 'opacity-50' : ''}>
      <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-slate-800">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-base text-white">{no}</span>
        {title}
      </h2>
      {children}
    </section>
  )
}

function MachinePick({ machines, locations, loc, pickLocation, value, onChange }) {
  const t = useT()
  return (
    <>
      {locations.length > 0 && (
        <select value={loc} onChange={(e) => pickLocation(e.target.value)} className={`${big} mb-2`} aria-label={t('Location')}>
          <option value="">{t('All locations')}</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${big} font-semibold`} aria-label={t('Machine')}>
        <option value="">{t('Choose…')}</option>
        {machines.map((m) => (
          <option key={m.id} value={m.id}>
            {[m.name, m.reg_no && m.reg_no.trim().toUpperCase() !== m.name.trim().toUpperCase() ? m.reg_no : null, m.machine_type || [m.brand, m.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
          </option>
        ))}
      </select>
      {machines.length === 0 && <p className="mt-1 text-sm text-slate-500">{t('No machine in this location.')}</p>}
    </>
  )
}

function Chips({ options, value, onChange, square }) {
  const t = useT()
  return (
    <div className={square ? 'grid grid-cols-3 gap-2' : 'flex flex-wrap gap-2'}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(value === o ? '' : o)}
          className={`h-12 px-4 text-base font-semibold ${square ? 'rounded-xl' : 'rounded-full'} ${
            value === o ? 'border-2 border-brand bg-brand text-white' : 'border border-slate-300 bg-white text-slate-800'
          }`}
        >
          {t(o)}
        </button>
      ))}
    </div>
  )
}

// Photo / video tiles. `files` = [{ file, url, kind }]; nothing is uploaded until Send.
function FileTiles({ files, onAdd, onRemove, video, slots }) {
  const t = useT()
  const inputs = useRef({})
  const pick = (kind) => (e) => {
    for (const file of e.target.files || []) onAdd({ file, kind, url: URL.createObjectURL(file) })
    e.target.value = ''
  }
  const tile = 'relative flex h-24 items-center justify-center overflow-hidden rounded-2xl'
  return (
    <div className="grid grid-cols-3 gap-2">
      {files.map((f, i) => (
        <div key={f.url} className={`${tile} bg-slate-800`}>
          {f.file.type.startsWith('video/') ? <span className="text-sm font-semibold text-white">{t('Video')}</span> : <img src={f.url} alt="" className="h-full w-full object-cover" />}
          {f.kind !== 'photo' && <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 text-xs capitalize text-white">{t(f.kind)}</span>}
          <button type="button" onClick={() => onRemove(i)} className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white" aria-label={t('Remove')}>
            ✕
          </button>
        </div>
      ))}
      {slots.map(({ kind, label, id, capture }) => (
        <button key={id || kind} type="button" onClick={() => inputs.current[id || kind]?.click()} className={`${tile} flex-col gap-1 border-2 border-dashed border-brand/60 bg-brand-light/40 px-1 text-center text-sm font-semibold leading-tight text-brand`}>
          {label}
          <input
            ref={(el) => (inputs.current[id || kind] = el)}
            type="file"
            accept={capture ? 'image/*' : video ? 'image/*,video/*' : 'image/*'}
            capture={capture ? 'environment' : undefined}
            multiple={kind === 'photo' && !capture}
            className="hidden"
            onChange={pick(kind)}
          />
        </button>
      ))}
    </div>
  )
}

// Hour meter / km with a camera button for a photo of the meter.
function SmuInput({ value, onChange, photo, onPhoto, unit, hint }) {
  const t = useT()
  const input = useRef(null)
  return (
    <>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => input.current?.click()}
          className={`flex h-14 w-16 shrink-0 items-center justify-center rounded-2xl text-sm font-semibold ${photo ? 'bg-slate-800 text-white' : 'border-2 border-dashed border-brand/60 bg-brand-light/40 text-brand'}`}
          aria-label={t('Photo of the meter')}
        >
          {photo ? 'photo ✓' : <IconCamera width={24} height={24} />}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) onPhoto({ file, kind: 'meter', url: URL.createObjectURL(file) })
            e.target.value = ''
          }}
        />
        <div className="relative flex-1">
          <input type="number" inputMode="decimal" min="0" step="0.1" value={value} onChange={(e) => onChange(e.target.value)} className={`${big} pr-12 text-xl font-bold tabular-nums`} aria-label={t('Meter reading')} />
          <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-base font-semibold text-slate-400">{unit}</span>
        </div>
      </div>
      {hint && <p className="mt-1.5 text-sm text-slate-500">{hint}</p>}
    </>
  )
}

/** Last meter reading recorded for a machine (from its earlier cases). */
function useLastSmu(machineId) {
  const [last, setLast] = useState(null)
  useEffect(() => {
    setLast(null)
    if (!machineId) return
    let active = true
    lastSmu(machineId).then((r) => active && setLast(r))
    return () => {
      active = false
    }
  }, [machineId])
  return last
}

/** Uploads the picked files, sends the case; on failure removes what was uploaded. */
function useSend(company, user, onSent) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function send(type, data, files) {
    setBusy(true)
    setError('')
    const paths = []
    try {
      const attachments = []
      for (const f of files) {
        const path = await uploadCaseFile(company.id, user.id, f.file)
        paths.push(path)
        attachments.push({ path, kind: f.kind })
      }
      onSent(await submitCase(company.id, type, { ...data, attachments }))
    } catch (e) {
      paths.forEach(removeCaseFile)
      setError(e.message || t('Could not send. Please try again.'))
      setBusy(false)
    }
  }
  return { busy, error, setError, send }
}

const SendButton = ({ busy, disabled, children, sending }) => (
  <button type="submit" disabled={busy || disabled} className="h-16 w-full rounded-2xl bg-brand text-xl font-bold text-white active:bg-brand-dark disabled:bg-slate-300 disabled:text-slate-500">
    {busy ? sending : children}
  </button>
)

// ---- 2. I fixed something ------------------------------------------------------------

function FixedForm({ company, user, machines, allMachines, locations, loc, pickLocation, onBack, onSent }) {
  const t = useT()
  const [machineId, setMachineId] = useState('')
  const [smu, setSmu] = useState('')
  const [meter, setMeter] = useState(null)
  const [part, setPart] = useState('')
  const [action, setAction] = useState('')
  const [note, setNote] = useState('')
  const [parts, setParts] = useState([{ name: '', qty: '1' }])
  const [files, setFiles] = useState([])
  const [from, setFrom] = useState('')
  const [fixed, setFixed] = useState('')
  const { busy, error, setError, send } = useSend(company, user, onSent)
  const machine = allMachines.find((m) => m.id === machineId)
  const unit = smuUnit(machine)
  const last = useLastSmu(machineId)
  const setPartRow = (i, k, v) => setParts((rows) => rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  const has = (kind) => files.some((f) => f.kind === kind)

  function submit(e) {
    e.preventDefault()
    if (!machineId) return setError(t('Choose the machine.'))
    if (!part) return setError(t('Choose the part.'))
    if (!action) return setError(t('Choose what was done.'))
    if (fixed && !from) return setError(t('Fill in “From” as well, or clear “Fixed on”.'))
    if (from && fixed && fixed < from) return setError(t('“Fixed on” cannot be before “From”.'))
    if (last && smu !== '' && Number(smu) < last.smu && !window.confirm(t('The reading is lower than the last one ({smu} {unit}). Send anyway?', { smu: n(last.smu), unit }))) return
    send(
      'repair_done',
      {
        machine_id: machineId,
        smu,
        category: part,
        action_done: action,
        problem: note.trim(),
        parts: parts.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), qty: Number(p.qty) > 0 ? Number(p.qty) : 1 })),
        stopped_from: from,
        fixed_on: fixed
      },
      [...(meter ? [meter] : []), ...files]
    )
  }

  return (
    <FormShell kicker={t('Corrective')} title={t('Record a repair')} onBack={onBack} error={error} onSubmit={submit}>
      <Step n="1" title={t('Machine')}>
        <MachinePick machines={machines} locations={locations} loc={loc} pickLocation={pickLocation} value={machineId} onChange={setMachineId} />
      </Step>
      <Step n="2" title={t('Hour meter (SMU)')}>
        <SmuInput value={smu} onChange={setSmu} photo={meter} onPhoto={setMeter} unit={unit} hint={last ? t('Last reading: {smu} {unit} on {date}', { smu: n(last.smu), unit, date: shortDay(last.date) }) : null} />
      </Step>
      <Step n="3" title={t('What part?')}>
        <Chips options={PARTS} value={part} onChange={setPart} />
      </Step>
      <Step n="4" title={t('What was done?')}>
        <Chips options={ACTIONS_DONE} value={action} onChange={setAction} square />
        <p className="mb-1 mt-3 text-sm text-slate-500">{t('Note (optional)')}</p>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={big} placeholder={t('e.g. Front left tyre burst')} />
      </Step>
      <Step n="5" title={t('Parts used (optional)')}>
        <div className="space-y-2">
          {parts.map((p, i) => (
            <div key={i} className="flex gap-2">
              <input value={p.name} onChange={(e) => setPartRow(i, 'name', e.target.value)} maxLength={80} className={`${big.replace('w-full', 'min-w-0 flex-1')}`} placeholder={t('e.g. Tyre 12.5/80-18')} aria-label={t('Part')} />
              <input type="number" inputMode="numeric" min="1" step="1" value={p.qty} onChange={(e) => setPartRow(i, 'qty', e.target.value)} className={`${big.replace('w-full', 'w-20 shrink-0').replace('px-4', 'px-2')} text-center`} aria-label={t('Quantity')} />
            </div>
          ))}
        </div>
        {parts.length < 5 && parts[parts.length - 1].name.trim() && (
          <button type="button" onClick={() => setParts((r) => [...r, { name: '', qty: '1' }])} className="mt-2 text-base font-semibold text-brand">
            {t('+ Another part')}
          </button>
        )}
      </Step>
      <Step n="6" title={t('Photos')}>
        <FileTiles
          files={files}
          onAdd={(f) => setFiles((x) => [...x.filter((y) => y.kind !== f.kind), f])}
          onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))}
          slots={[!has('before') && { kind: 'before', label: t('+ Before') }, !has('after') && { kind: 'after', label: t('+ After') }].filter(Boolean)}
        />
      </Step>
      <Step n="7" title={t('Machine stopped')}>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm text-slate-600">
            {t('From')}
            <input type="date" max={today()} value={from} onChange={(e) => setFrom(e.target.value)} className={`${big} mt-1 px-3 text-base`} />
          </label>
          <label className="block text-sm text-slate-600">
            {t('Fixed on')}
            <input type="date" max={today()} value={fixed} onChange={(e) => setFixed(e.target.value)} className={`${big} mt-1 px-3 text-base`} />
          </label>
        </div>
        <p className="mt-1.5 text-sm text-slate-500">{t('Machine did not stop? Leave both empty. Not fixed yet? Leave “Fixed on” empty — the job stays Open.')}</p>
      </Step>
      <SendButton busy={busy} sending={t('Sending…')}>
        {t('Send')}
      </SendButton>
    </FormShell>
  )
}

// ---- Request service & repair ------------------------------------------------------

function RequestForm({ company, user, machines, allMachines, locations, loc, pickLocation, onBack, onSent, start }) {
  const t = useT()
  // From "Machinery breakdown" (Mantap daily update): the machine is already chosen, on Repair, marked as stopped.
  const [qs] = useSearchParams()
  const [machineId, setMachineId] = useState(() => qs.get('machine') || '')
  const [smu, setSmu] = useState('')
  const [meter, setMeter] = useState(null)
  const [reading, setReading] = useState(false)
  const [readNote, setReadNote] = useState(null) // { ok, text } after a meter photo
  const [mode, setMode] = useState(() => (qs.get('machine') ? 'repair' : start)) // 'service' | 'repair' | ''
  const [category, setCategory] = useState('')
  const [detail, setDetail] = useState('')
  const [stopped, setStopped] = useState(() => (qs.get('stopped') === '1' ? true : null))
  const [files, setFiles] = useState([])
  const [voice, setVoice] = useState(null) // { file, url, kind: 'voice' }
  const { busy, error, setError, send } = useSend(company, user, onSent)
  const machine = allMachines.find((m) => m.id === machineId)
  const unit = smuUnit(machine)
  const last = useLastSmu(machineId)
  const check = machine && mode === 'service' ? serviceCheck(machine, smu) : null
  const early = check?.state === 'early'
  const photoRun = useRef(0)

  // The hour meter photo is read at once; the number can still be changed.
  async function takeMeter(photo) {
    setMeter(photo)
    setReadNote(null)
    if (!photo) return
    const run = ++photoRun.current
    setReading(true)
    const { litres: value } = await readMeterPhoto(photo.file)
    if (run !== photoRun.current) return
    setReading(false)
    if (value != null && value > 0) {
      setSmu(String(value))
      setReadNote({ ok: true, text: t('Read from the photo. Check the number.') })
    } else setReadNote({ ok: false, text: t('Could not read the meter. Type the reading.') })
  }

  function submit(e) {
    e.preventDefault()
    if (!machineId) return setError(t('Choose the machine.'))
    if (!mode) return setError(t('Choose Service or Repair.'))
    if (mode === 'service') {
      if (smu === '') return setError(t('Enter the meter reading.'))
      if (early) return setError(t('Too early. You can request from {from} {unit}.', { from: n(check.from), unit }))
      if (last && Number(smu) < last.smu && !window.confirm(t('The reading is lower than the last one ({smu} {unit}). Send anyway?', { smu: n(last.smu), unit }))) return
      return send('service_request', { machine_id: machineId, smu, preferred_date: '' }, meter ? [meter] : [])
    }
    if (!category) return setError(t('Choose what the problem is.'))
    const others = category === 'Others'
    if (others && !detail.trim() && !voice) return setError(t('Others: write the problem or record a voice message.'))
    if (stopped == null) return setError(t('Can the machine still work? Choose Yes or No.'))
    if (last && smu !== '' && Number(smu) < last.smu && !window.confirm(t('The reading is lower than the last one ({smu} {unit}). Send anyway?', { smu: n(last.smu), unit }))) return
    const problem = others ? detail.trim() || 'See voice message' : ''
    send('repair_request', { machine_id: machineId, category, problem, machine_stopped: stopped, smu }, [...(meter ? [meter] : []), ...(others && voice ? [voice] : []), ...files])
  }

  const tab = (on) => `h-14 rounded-2xl text-lg font-bold ${on ? 'border-2 border-brand bg-brand text-white' : 'border border-slate-300 bg-white text-slate-800'}`
  return (
    <FormShell kicker={t('Machine Service & Maintenance')} title={t('Request service & repair')} onBack={onBack} error={error} onSubmit={submit}>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 rounded-2xl bg-white px-4 py-3 text-base shadow-sm ring-1 ring-slate-200">
        <dt className="text-slate-500">{t('Date')}</dt>
        <dd className="font-semibold text-slate-900">{day(today())}</dd>
      </dl>
      <Step n="1" title={t('Machine')}>
        <MachinePick machines={machines} locations={locations} loc={loc} pickLocation={pickLocation} value={machineId} onChange={setMachineId} />
      </Step>
      <Step n="2" title={t('Hour meter (SMU)')}>
        <SmuInput
          value={smu}
          onChange={(v) => {
            setSmu(v)
            setReadNote(null)
          }}
          photo={meter}
          onPhoto={takeMeter}
          unit={unit}
          hint={reading ? t('Reading the meter from the photo…') : readNote ? null : last ? t('Last reading: {smu} {unit} on {date}', { smu: n(last.smu), unit, date: shortDay(last.date) }) : t('Take a photo of the meter — the number is read for you.')}
        />
        {readNote && <p className={`mt-1.5 text-sm font-medium ${readNote.ok ? 'text-green-700' : 'text-amber-700'}`}>{readNote.text}</p>}
      </Step>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" aria-pressed={mode === 'service'} onClick={() => setMode('service')} className={tab(mode === 'service')}>
          {t('Service')}
        </button>
        <button type="button" aria-pressed={mode === 'repair'} onClick={() => setMode('repair')} className={tab(mode === 'repair')}>
          {t('Repair')}
        </button>
      </div>

      {mode === 'service' && (
        <>
          {!machine && <p className="rounded-2xl bg-slate-100 p-4 text-sm text-slate-600">{t('Choose the machine to see its service window.')}</p>}
          {machine && !check && (
            <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
              {t('No service schedule is set for this machine yet, so it cannot be checked here. You can still send; the office will check it.')}
            </p>
          )}
          {check && (
            <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <Line label={t('Last service')} value={`${n(machine.last_service_smu)} ${unit}${machine.last_service_date ? ` · ${shortDay(machine.last_service_date)}` : ''}`} />
              <Line label={t('This service')} value={t('{interval} {unit} service at {due} {unit}', { interval: n(check.interval), due: n(check.due), unit })} />
              <WindowBar check={check} smu={smu} />
              {check.state === null && <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-600">{t('Enter the hour meter to check the service window.')}</p>}
              {check.state === 'ok' && (
                <p className="flex items-start gap-2 rounded-xl bg-green-100 p-3 text-base font-semibold text-green-800">
                  <IconCheck width={20} height={20} className="mt-0.5 shrink-0" />
                  {t('In the service window ({gap}). You can send.', {
                    gap: check.gap === 0 ? t('due now') : t(check.gap < 0 ? '{n} {unit} early' : '{n} {unit} over', { n: n(Math.abs(check.gap)), unit })
                  })}
                </p>
              )}
              {check.state === 'early' && (
                <p className="flex items-start gap-2 rounded-xl bg-orange-100 p-3 text-base font-semibold text-orange-800">
                  <IconWarning width={20} height={20} className="mt-0.5 shrink-0" />
                  {t('Too early. {more} {unit} more — you can request from {from} {unit}.', { more: n(check.from - Number(smu)), from: n(check.from), unit })}
                </p>
              )}
              {check.state === 'late' && (
                <p className="flex items-start gap-2 rounded-xl bg-red-100 p-3 text-base font-semibold text-red-800">
                  <IconWarning width={20} height={20} className="mt-0.5 shrink-0" />
                  {t('Late by {n} {unit}. Send the request now.', { n: n(check.gap), unit })}
                </p>
              )}
            </div>
          )}
        </>
      )}

      {mode === 'repair' && (
        <>
          <Step n="3" title={t('What is the problem?')}>
            <Chips options={PROBLEMS} value={category} onChange={setCategory} />
            {category === 'Others' && (
              <>
                <p className="mb-1 mt-3 text-sm text-slate-500">{t('Tell us more — write it, or record a voice message')}</p>
                <textarea value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={300} rows={2} className={`${big.replace('h-14 ', '')} py-3`} placeholder={t('e.g. Hydraulic leak at boom cylinder')} />
                <VoiceNote value={voice} onChange={setVoice} />
              </>
            )}
          </Step>
          <Step n="4" title={t('Can the machine still work?')}>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setStopped(false)} aria-pressed={stopped === false} className={`h-14 rounded-2xl text-base font-semibold ${stopped === false ? 'border-2 border-brand bg-brand-light text-brand-dark' : 'border border-slate-300 bg-white text-slate-800'}`}>
                {t('Yes, still working')}
              </button>
              <button type="button" onClick={() => setStopped(true)} aria-pressed={stopped === true} className={`h-14 rounded-2xl text-base font-bold ${stopped === true ? 'border-2 border-red-600 bg-red-50 text-red-700' : 'border border-slate-300 bg-white text-slate-800'}`}>
                {t('No, stopped')}
              </button>
            </div>
          </Step>
          <Step n="5" title={t('Photos or video (optional)')}>
            <FileTiles
              files={files}
              video
              onAdd={(f) => setFiles((x) => [...x, f].slice(0, MAX_FILES))}
              onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))}
              slots={
                files.length < MAX_FILES
                  ? [
                      { kind: 'photo', id: 'camera', capture: true, label: <><IconCamera width={26} height={26} />{t('Take photo')}</> },
                      { kind: 'photo', id: 'gallery', label: <><span className="text-2xl leading-none">+</span>{t('From gallery')}</> }
                    ]
                  : []
              }
            />
            <p className="mt-1.5 text-sm text-slate-500">{t('Add one, several, or none — up to {n}.', { n: MAX_FILES })}</p>
          </Step>
        </>
      )}

      {mode && (
        <SendButton busy={busy || reading} disabled={early} sending={reading ? t('Reading the meter from the photo…') : t('Sending…')}>
          {t('Send Request')}
        </SendButton>
      )}
      {early && <p className="text-center text-sm text-slate-500">{t('Meter reading wrong? Retake the photo and fix the number.')}</p>}
    </FormShell>
  )
}

const MAX_FILES = 10
const MAX_VOICE_SECONDS = 120

// A voice message, for workers who find writing hard: tap to record, tap to
// stop, listen, delete. Kept as one file of kind 'voice'.
function VoiceNote({ value, onChange }) {
  const t = useT()
  const [rec, setRec] = useState(null) // { recorder, stream, startedAt }
  const [secs, setSecs] = useState(0)
  const [err, setErr] = useState('')
  const chunks = useRef([])
  const supported = typeof window !== 'undefined' && 'MediaRecorder' in window && navigator.mediaDevices?.getUserMedia

  useEffect(() => {
    if (!rec) return
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - rec.startedAt) / 1000)
      setSecs(s)
      if (s >= MAX_VOICE_SECONDS) rec.recorder.stop()
    }, 250)
    return () => clearInterval(id)
  }, [rec])
  // Leaving the form while recording: stop the microphone.
  useEffect(() => () => rec?.stream.getTracks().forEach((tr) => tr.stop()), [rec])

  async function start() {
    setErr('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((x) => MediaRecorder.isTypeSupported?.(x))
      const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
      chunks.current = []
      recorder.ondataavailable = (e) => e.data.size && chunks.current.push(e.data)
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop())
        const mime = (recorder.mimeType || type || 'audio/webm').split(';')[0]
        const blob = new Blob(chunks.current, { type: mime })
        setRec(null)
        if (!blob.size) return setErr(t('Nothing was recorded. Try again.'))
        const file = new File([blob], `voice.${/webm/.test(mime) ? 'webm' : 'mp4'}`, { type: mime })
        onChange({ file, kind: 'voice', url: URL.createObjectURL(file) })
      }
      recorder.start()
      setSecs(0)
      setRec({ recorder, stream, startedAt: Date.now() })
    } catch {
      setErr(t('The microphone could not be used. Allow the microphone for this app and try again.'))
    }
  }

  function remove() {
    if (value?.url) URL.revokeObjectURL(value.url)
    onChange(null)
  }

  if (!supported) return null
  const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  return (
    <div className="mt-2">
      {value ? (
        <div className="flex items-center gap-2 rounded-2xl bg-white p-2 ring-1 ring-slate-200">
          <audio src={value.url} controls className="h-11 min-w-0 flex-1" />
          <button type="button" onClick={remove} className="h-11 shrink-0 rounded-xl border border-slate-300 px-3 text-base font-semibold text-slate-700" aria-label={t('Delete voice message')}>
            {t('Delete')}
          </button>
        </div>
      ) : rec ? (
        <button type="button" onClick={() => rec.recorder.stop()} className="flex h-14 w-full items-center justify-center gap-3 rounded-2xl bg-red-600 text-lg font-bold text-white">
          <span className="h-3 w-3 animate-pulse rounded-full bg-white" />
          {t('Recording {time} — tap to stop', { time: clock(secs) })}
        </button>
      ) : (
        <button type="button" onClick={start} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-brand bg-white text-lg font-bold text-brand active:bg-brand-light">
          <IconMic width={24} height={24} />
          {t('Record voice message')}
        </button>
      )}
      {err && <p className="mt-1.5 text-sm font-medium text-red-700">{err}</p>}
    </div>
  )
}

const Line = ({ label, value }) => (
  <div className="flex items-baseline justify-between gap-3 text-base">
    <span className="text-slate-600">{label}</span>
    <span className="text-right font-bold text-slate-900">{value}</span>
  </div>
)

// The reading on a scale around the due point; the green part is the service window.
function WindowBar({ check, smu }) {
  const w = check.to - check.due
  const lo = check.due - 2 * w
  const hi = check.due + 2 * w
  const pos = (v) => `${Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100))}%`
  const has = smu !== '' && !Number.isNaN(Number(smu))
  return (
    <div>
      <div className="relative h-3 rounded-full bg-slate-200">
        <span className="absolute inset-y-0 rounded-full bg-green-300" style={{ left: pos(check.from), right: `calc(100% - ${pos(check.to)})` }} />
        {has && <span className={`absolute -top-1.5 h-6 w-1.5 -translate-x-1/2 rounded ${check.state === 'ok' ? 'bg-green-800' : 'bg-red-700'}`} style={{ left: pos(Number(smu)) }} />}
      </div>
      <div className="relative mt-1 h-5 text-xs tabular-nums text-slate-500">
        {[check.from, check.due, check.to].map((v) => (
          <span key={v} className="absolute -translate-x-1/2" style={{ left: pos(v) }}>
            {n(v)}
          </span>
        ))}
      </div>
    </div>
  )
}
