import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { getWorker, portCompany } from '../lib/auth'
import { home, serviceOpen } from './api.js'
import { caseNo, caseSummary } from './lib/cases.js'
import { WorkerPrefs, usePrefs, useT } from './prefs.jsx'
import { Badge, IconBack, IconCheck, IconMoon, IconSun, IconWarning, IconWrench, Loading, Notice } from './ui.jsx'
import './cmms.css'

// The CMMS modules of the mobile app (#/m/cmms/…), brought over from CMMS 2's
// Worker CMMS. MANTAP shows the screens; the records are kept by CMMS 2
// (see api.js). Two modules, each a button on the MANTAP home:
//   /m/cmms/fuel          Diesel Usage Record            the diesel-taken form (camera)
//   /m/cmms/service       Machine Service & Maintenance  need a mechanic, I fixed
//   /m/cmms/repair/:kind                                 something, request a service
// The header has the language (MANTAP's own EN / BM) and bright / dark mode.

export const SITE_LOCATION_KEY = 'mjm-fuel-record-location' // the worker's site, shared by every form
const COMPANY_KEY = 'mantap-cmms-company'
const big = 'h-14 w-full rounded-2xl border border-slate-300 bg-white px-4 text-lg text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30'
const shortDay = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const stored = (key) => {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}
const store = (key, v) => {
  try {
    localStorage.setItem(key, v)
  } catch {
    // private mode: just not remembered
  }
}

// ---- who, which company, which site (asked once from CMMS 2) --------------------------

const Session = createContext(null)
/** { me, companies, company, selectCompany, loc, pickLocation, canFuel, canService } */
export const useCmms = () => useContext(Session)

/** The company to start in: the one last used here, else the one picked on the MANTAP home, else the first. */
function firstCompany(companies) {
  const last = stored(COMPANY_KEY)
  if (companies.some((c) => c.id === last)) return last
  const picked = portCompany()
  const estate = (getWorker()?.estate || '').trim().toLowerCase()
  const match =
    (picked && companies.find((c) => c.intranet_id && c.intranet_id.toLowerCase() === picked.id.toLowerCase())) ||
    (estate && companies.find((c) => c.name.trim().toLowerCase() === estate || c.locations.some((l) => l.name.trim().toLowerCase() === estate)))
  return (match || companies[0])?.id || ''
}

function SessionProvider({ children }) {
  const t = useT()
  const [state, setState] = useState({ loading: true, error: '', data: null })
  const [companyId, setCompanyId] = useState('')
  const [loc, setLoc] = useState(() => stored(SITE_LOCATION_KEY))

  const load = useCallback(() => {
    setState({ loading: true, error: '', data: null })
    home()
      .then((data) => {
        setCompanyId(firstCompany(data.companies))
        setState({ loading: false, error: '', data })
      })
      .catch((e) => setState({ loading: false, error: e.message || 'Could not load.', data: null }))
  }, [])
  useEffect(load, [load])

  const value = useMemo(() => {
    if (!state.data) return null
    const { me, companies, canFuel, canService } = state.data
    const company = companies.find((c) => c.id === companyId) || null
    return {
      me,
      companies,
      company,
      canFuel,
      canService,
      // the site only counts while it is one of this company's locations
      loc: company?.locations.some((l) => l.id === loc) ? loc : '',
      selectCompany(id) {
        setCompanyId(id)
        store(COMPANY_KEY, id)
      },
      pickLocation(id) {
        setLoc(id)
        store(SITE_LOCATION_KEY, id)
      }
    }
  }, [state.data, companyId, loc])

  if (state.loading) return <Loading />
  if (state.error)
    return (
      <div className="mx-auto max-w-md space-y-3">
        <Notice tone="red" title={t('Could not open')} body={t(state.error)} />
        <button onClick={load} className="h-14 w-full rounded-2xl bg-brand text-lg font-bold text-white active:bg-brand-dark">
          {t('Try again')}
        </button>
      </div>
    )
  if (!value.companies.length) return <Notice title={t('No company')} body={t('Your estates are not linked to a company in CMMS 2 yet. Ask the office.')} />
  return <Session.Provider value={value}>{children}</Session.Provider>
}

// ---- the frame ---------------------------------------------------------------------

export function CmmsShell() {
  if (!getWorker()) return <Navigate to="/m" replace />
  return (
    <WorkerPrefs>
      <Frame />
    </WorkerPrefs>
  )
}

// `wk` limits the Tailwind styles to these screens; `wk-dark` switches them to dark colours (cmms.css).
function Frame() {
  const { theme } = usePrefs()
  return (
    <div className={`wk ${theme === 'dark' ? 'wk-dark' : ''}`}>
      <div className="flex min-h-[100dvh] w-full flex-col">
        <Bar />
        <main className="w-full flex-1 px-4 pb-10 pt-5">
          <SessionProvider>
            <Outlet />
          </SessionProvider>
        </main>
      </div>
    </div>
  )
}

function Bar() {
  const { lang, theme, t, setLang, setTheme } = usePrefs()
  const { pathname } = useLocation()
  const path = pathname.replace(/\/$/, '')
  const fuel = path.startsWith('/m/cmms/fuel')
  // One step back: a repair form → its module; a module → the MANTAP home.
  const back = path.startsWith('/m/cmms/repair') ? ['/m/cmms/service', 'Back to Machine Service & Maintenance'] : ['/m/home', 'Back to MANTAP']
  const btn = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 active:bg-slate-100'
  const dark = theme === 'dark'
  return (
    <header className="pt-safe sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-md items-center gap-2 px-4">
        <Link to={back[0]} className={btn} aria-label={t(back[1])} title={t(back[1])}>
          <IconBack width={20} height={20} />
        </Link>
        <div className="min-w-0 flex-1 pl-1">
          <span className="block font-display text-[10px] font-bold uppercase tracking-[0.3em] text-slate-400">MANTAP</span>
          <span className="block truncate font-display text-lg font-extrabold tracking-tight text-slate-900">{t(fuel ? 'Diesel Usage Record' : 'Machine Service & Maintenance')}</span>
        </div>
        {/* Language: shows the one in use; press to switch */}
        <button onClick={() => setLang(lang === 'ms' ? 'en' : 'ms')} className={`${btn} text-sm font-bold`} aria-label={t('Change language')} title={t('Change language')}>
          {lang === 'ms' ? 'BM' : 'EN'}
        </button>
        <button onClick={() => setTheme(dark ? 'light' : 'dark')} className={btn} aria-label={t(dark ? 'Bright mode' : 'Dark mode')} title={t(dark ? 'Bright mode' : 'Dark mode')} aria-pressed={dark}>
          {dark ? <IconSun width={19} height={19} /> : <IconMoon width={19} height={19} />}
        </button>
      </div>
    </header>
  )
}

// Who, which company, which site. `module`: only companies that have it ('fuel' | 'service').
export function Where({ module, site = true }) {
  const t = useT()
  const s = useCmms()
  const choices = s.companies.filter((c) => (module === 'fuel' ? c.diesel_enabled : c.cmms_enabled) || c.id === s.company?.id)
  return (
    <>
      <p className="text-center text-sm text-slate-600">
        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-green-600 align-middle" />
        {s.me.name}
      </p>
      {choices.length > 1 ? (
        <select value={s.company?.id || ''} onChange={(e) => s.selectCompany(e.target.value)} className={`${big} font-semibold`} aria-label={t('Company')}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-center text-base font-semibold text-slate-800">{s.company?.name}</p>
      )}
      {site && s.company?.locations.length > 0 && (
        <select value={s.loc} onChange={(e) => s.pickLocation(e.target.value)} className={big} aria-label={t('Your location')}>
          <option value="">{t('All locations')}</option>
          {s.company.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}
    </>
  )
}

// ---- Machine Service & Maintenance: the three things to record, and the person's own requests

// What the worker sees for a request of their own.
export function myStatus(c) {
  if (c.status === 'solved') return { label: 'Done', color: 'slate' }
  if (c.case_type === 'service_request') return c.approved_at ? { label: c.sent_at ? 'Sent to supplier' : 'Approved', color: 'green' } : { label: 'Waiting approval', color: 'amber' }
  if (c.case_type === 'repair_done') return { label: 'Recorded', color: 'slate' }
  return c.sent_at ? { label: 'At workshop', color: 'amber' } : { label: 'Pending', color: 'amber' }
}

export function WorkerService() {
  const t = useT()
  const s = useCmms()
  const navigate = useNavigate()
  const [machines, setMachines] = useState([])
  const [mine, setMine] = useState([])
  const company = s.company
  const open = Boolean(company?.cmms_enabled) && s.canService

  useEffect(() => {
    if (!open) return
    let active = true
    setMine([])
    serviceOpen(company.id)
      .then((r) => {
        if (!active) return
        setMachines(r.machines)
        setMine(r.cases)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [company?.id, open])
  const machineById = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines])

  return (
    <div className="mx-auto max-w-md space-y-4">
      <Where module="service" />
      {!s.canService ? (
        <Notice title={t('No access yet')} body={t('Machine Service & Maintenance is not open for you yet. Ask your admin to open it for you in MANTAP (User Setting).')} />
      ) : !company?.cmms_enabled ? (
        <Notice title={t('Not available')} body={t('Machinery Manage is not enabled for this company.')} />
      ) : (
        <>
          <p className="pt-1 text-base font-semibold text-slate-700">{t('What do you want to record?')}</p>
          <Choice tone="red" Icon={IconWarning} title={t('Need a mechanic')} sub={t('Repair request · machine has a problem')} onClick={() => navigate('/m/cmms/repair/repair')} />
          <Choice tone="amber" Icon={IconWrench} title={t('I fixed something')} sub={t('Corrective · e.g. changed a tyre, hose, battery')} onClick={() => navigate('/m/cmms/repair/fixed')} />
          <Choice tone="blue" Icon={IconCheck} title={t('Request a service')} sub={t('Preventive · when the machine is due')} onClick={() => navigate('/m/cmms/repair/service')} />

          <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="mb-1 text-sm font-semibold text-slate-600">{t('Your requests')}</p>
            {mine.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-400">{t('Nothing sent yet.')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {mine.map((c) => {
                  const st = myStatus(c)
                  return (
                    <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-base font-bold text-slate-900">
                          {t('Case')} {caseNo(c)} · {c.machine_name || t('Machine')}
                        </span>
                        <span className="block truncate text-sm text-slate-500">
                          {caseSummary(c, machineById.get(c.machine_id)) || t('Request')} · {shortDay(c.opened_at)}
                        </span>
                      </span>
                      <Badge color={st.color} className="shrink-0 px-2.5 py-1 text-[13px] font-semibold">
                        {t(st.label)}
                      </Badge>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  )
}

const TONES = {
  red: 'bg-red-100 text-red-700',
  amber: 'bg-orange-100 text-orange-700',
  blue: 'bg-brand-light text-brand'
}
function Choice({ tone, Icon, title, sub, onClick }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-4 rounded-2xl border-2 border-slate-200 bg-white p-4 text-left shadow-sm active:border-brand active:bg-brand-light/30">
      <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl ${TONES[tone]}`}>
        <Icon width={28} height={28} />
      </span>
      <span className="min-w-0">
        <span className="block text-xl font-bold text-slate-900">{title}</span>
        <span className="block text-sm text-slate-600">{sub}</span>
      </span>
    </button>
  )
}
