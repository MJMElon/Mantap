import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Badge, Spinner } from '../../components/ui.jsx'
import { IconBack, IconCheck, IconFuel, IconWarning, IconWrench } from '../../components/icons.jsx'
import { CompanyProvider, useCompany } from '../../lib/CompanyContext.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { usePerms } from '../../lib/perms.js'
import { caseNo, caseSummary } from '../../lib/cases.js'
import { listMachines, listMyCases } from '../../lib/cmms.js'
import { listLocations } from '../../lib/companies.js'
import { SITE_LOCATION_KEY, myStatus } from '../machinery/RepairMobile.jsx'
import { WorkerPrefs, usePrefs, useT } from './prefs.jsx'
import { MANTAP_HOME } from '../../lib/supabase.js'

// Worker CMMS (/app): what site workers use on a phone. It lives in Mantap
// (Mantap/machinery/, the Machinery card on the Mantap home page); it was moved
// here from CMMS 2 (repo MJM-Machinery-Portal), whose database and Intranet
// sign-in it still uses. Two modules:
//   /app/fuel     Diesel Usage Record            the diesel-taken form
//   /app/service  Machine Service & Maintenance  need a mechanic, I fixed
//                                                something, request a service
// The "Mobile view" buttons of the office pages open their own module directly.
// The header has the language (English / Bahasa Melayu) and bright / dark mode;
// both are remembered on the phone (prefs.jsx).

const shortDay = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export function WorkerShell() {
  return (
    <WorkerPrefs>
      <CompanyProvider>
        <Frame />
      </CompanyProvider>
    </WorkerPrefs>
  )
}

// `wk-dark` switches the whole app to dark colours (see index.css).
function Frame() {
  const { theme } = usePrefs()
  return (
    <div className={`wk flex min-h-[100dvh] w-full flex-col ${theme === 'dark' ? 'wk-dark' : ''}`}>
      <WorkerBar />
      <main className="w-full flex-1 px-4 pb-10 pt-5">
        <Outlet />
      </main>
    </div>
  )
}

const LOC_EVENT = 'wk-location'

function WorkerBar() {
  const w = useWorker()
  const [drawer, setDrawer] = useState(false)
  const { user, logout } = useAuth()
  const { lang, theme, t, setLang, setTheme } = usePrefs()
  const { pathname } = useLocation()
  const [menu, setMenu] = useState(false)
  const path = pathname.replace(/\/$/, '')
  const start = path === '/app'
  // One step back: a repair form → its module; a module → the start screen (from there, ☰ → Home).
  const back = path.startsWith('/app/repair') ? ['/app/service', 'Back to Machine Service & Maintenance'] : ['/app', 'Back to Worker CMMS']
  const btn = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white active:bg-white/20'
  const dark = theme === 'dark'
  const initial = ((user?.fullName || user?.email || '?').trim()[0] || '?').toUpperCase()
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [menu])
  const item = 'block w-full rounded-lg px-3 py-2.5 text-left text-sm text-slate-800 hover:bg-slate-100'
  const dlabel = 'block px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500'
  const dpick = 'mt-0.5 block h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold text-slate-900'
  return (
    <>
    <header className="mantap-bar pt-safe sticky top-0 z-20 text-white">
      <div className="mx-auto grid h-16 max-w-md grid-cols-[1fr_auto_1fr] items-center px-3">
        <div className="flex items-center">
          <button onClick={() => setDrawer(true)} className={`${btn} text-[22px] leading-none`} aria-label={t('Menu')} title={t('Menu')}>
            ☰
          </button>
          {!start && (
            <Link to={back[0]} className={btn} aria-label={t(back[1])} title={t(back[1])}>
              <IconBack width={22} height={22} />
            </Link>
          )}
        </div>
        <Link to="/app" className="text-center leading-tight">
          <span className="block text-[26px] font-black tracking-[0.16em] [text-shadow:0_2px_8px_rgba(15,60,110,.35)]">MANTAP</span>
          <span className="block text-[11px] font-semibold uppercase tracking-[0.2em] text-white/85">{t('Machinery')}</span>
        </Link>
        <div className="relative justify-self-end">
          <button
            onClick={(e) => { e.stopPropagation(); setMenu((v) => !v) }}
            className="grid h-[34px] w-[34px] place-items-center rounded-full border border-white/50 bg-white/20 text-sm font-bold text-white"
            aria-label={user?.fullName || user?.email || ''}
            title={user?.fullName || user?.email || ''}
          >
            {initial}
          </button>
          {menu && (
            <div className="wk-menu absolute right-0 top-[42px] z-30 min-w-[210px] rounded-xl bg-white p-1.5 shadow-[0_16px_40px_rgba(15,23,42,.22)]" onClick={(e) => e.stopPropagation()}>
              <div className="mb-1 flex items-center justify-between gap-3 border-b border-slate-200 px-3 pb-2.5 pt-2 text-sm text-slate-800">
                <span>{t('Language')}</span>
                <span className="inline-flex overflow-hidden rounded-lg border border-slate-200">
                  {[['en', 'EN'], ['ms', 'BM']].map(([l, label]) => (
                    <button key={l} onClick={() => setLang(l)} className={`px-3 py-1 text-xs font-bold ${lang === l ? 'bg-[#2b7bc4] text-white' : 'text-slate-500'}`}>
                      {label}
                    </button>
                  ))}
                </span>
              </div>
              <button className={item} onClick={() => { setMenu(false); setTheme(dark ? 'light' : 'dark') }} aria-pressed={dark}>
                {t(dark ? 'Bright mode' : 'Dark mode')}
              </button>
              <button className={item} onClick={() => { setMenu(false); logout() }}>
                {t('Log out')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
    {/* ☰ menu, as on the Mantap home page: home, company, location */}
      <div className={`fixed inset-0 z-40 bg-slate-900/40 transition-opacity ${drawer ? 'opacity-100' : 'pointer-events-none opacity-0'}`} onClick={() => setDrawer(false)} />
      <aside className={`wk-drawer pt-safe fixed bottom-0 left-0 top-0 z-50 w-[min(82vw,320px)] overflow-auto bg-white text-slate-900 shadow-[0_0_40px_rgba(15,23,42,.25)] transition-transform duration-200 ${drawer ? '' : '-translate-x-full'}`} aria-hidden={!drawer}>
        <div className="flex items-center justify-between py-3 pl-4 pr-2 text-lg font-extrabold tracking-[0.12em]">
          MANTAP
          <button onClick={() => setDrawer(false)} className="h-9 w-9 text-lg text-slate-900" aria-label={t('Close')}>
            ✕
          </button>
        </div>
        <div className="border-t border-slate-200 px-2.5 py-2">
          <a href={MANTAP_HOME} className="block rounded-xl px-3 py-2.5 text-[15px] text-slate-900 hover:bg-slate-100">
            🏠 {t('Home')}
          </a>
        </div>
        {w.current && (
          <label className="block border-t border-slate-200 px-2.5 pb-3.5 pt-2">
            <span className={dlabel}>{t('Company')}</span>
            {w.choices.length > 1 ? (
              <select value={w.current.id} onChange={(e) => { w.select(e.target.value); setDrawer(false) }} className={dpick}>
                {w.choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="block px-2 py-1 text-base font-bold">{w.current.name}</span>
            )}
          </label>
        )}
        {w.locations.length > 0 && (
          <label className="block border-t border-slate-200 px-2.5 pb-3.5 pt-2">
            <span className={dlabel}>{t('Location')}</span>
            <select value={w.loc} onChange={(e) => { w.pickLocation(e.target.value); setDrawer(false) }} className={dpick}>
              <option value="">{t('All locations')}</option>
              {w.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </aside>
    </>
  )
}

/** Fuel form: the company and the person's Fuel rights, as the Fuel Manage pages get them. */
export function WorkerFuel() {
  const t = useT()
  const { current, loaded } = useCompany()
  const access = usePerms(current?.diesel_enabled ? current.id : null)
  if (!loaded || !access.loaded) return <Loading />
  if (!current?.diesel_enabled) return <Notice title={t('Not available')} body={t('Fuel Manage is not enabled for this company.')} />
  return <Outlet context={{ company: current, access }} />
}

// The person's company, site and rights, shared by the start screen and the service module.
function useWorker() {
  const { current, companies, select, loaded } = useCompany()
  const { user } = useAuth()
  const perms = usePerms(current?.id)
  const [locations, setLocations] = useState([])
  const [loc, setLoc] = useState(() => {
    try {
      return localStorage.getItem(SITE_LOCATION_KEY) || ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    if (!current) return
    let active = true
    listLocations(current.id)
      .catch(() => [])
      .then((l) => {
        if (!active) return
        setLocations(l)
        setLoc((v) => (v && !l.some((x) => x.id === v) ? '' : v))
      })
    return () => {
      active = false
    }
  }, [current])
  // The location is picked in the ☰ menu of the bar; every screen follows it.
  useEffect(() => {
    const on = (e) => setLoc(e.detail || '')
    window.addEventListener(LOC_EVENT, on)
    return () => window.removeEventListener(LOC_EVENT, on)
  }, [])
  function pickLocation(v) {
    setLoc(v)
    try {
      localStorage.setItem(SITE_LOCATION_KEY, v)
    } catch {
      // private mode: just not remembered
    }
    window.dispatchEvent(new CustomEvent(LOC_EVENT, { detail: v }))
  }
  // Companies that have at least one of the two modules.
  const choices = useMemo(() => companies.filter((c) => c.is_active !== false && (c.cmms_enabled || c.diesel_enabled)), [companies])
  return {
    current,
    choices,
    select,
    user,
    locations,
    loc,
    pickLocation,
    ready: loaded && perms.loaded,
    canFuel: Boolean(current?.diesel_enabled) && perms.can('fuel_record', 'add'),
    canService: Boolean(current?.cmms_enabled) && perms.can('work', 'add')
  }
}

// Start screen: the two modules. One the person has no rights for is greyed out.
export function WorkerHome() {
  const t = useT()
  const w = useWorker()
  const navigate = useNavigate()
  if (!w.ready) return <Loading />
  if (!w.current) return <Notice title={t('No company')} body={t('No company is set up for this app yet. Ask the office.')} />
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div className="grid grid-cols-2 gap-3 pt-2">
        <ModuleTile tone="green" Icon={IconFuel} title={t('Diesel Usage Record')} disabled={!w.canFuel} note={t('No access')} onClick={() => navigate('/app/fuel')} />
        <ModuleTile tone="blue" Icon={IconWrench} title={t('Machine Service & Maintenance')} disabled={!w.canService} note={t('No access')} onClick={() => navigate('/app/service')} />
      </div>
    </div>
  )
}

// Machine Service & Maintenance: the three things to record, and the person's own requests.
export function WorkerService() {
  const t = useT()
  const w = useWorker()
  const navigate = useNavigate()
  const [machines, setMachines] = useState([])
  const [mine, setMine] = useState([])
  const { current, user } = w

  const load = useCallback(async () => {
    if (!current || !user) return
    const [m, c] = await Promise.all([listMachines(current.id).catch(() => []), listMyCases(current.id, user.id).catch(() => [])])
    setMachines(m)
    setMine(c)
  }, [current, user])
  useEffect(() => {
    load()
  }, [load])
  const machineById = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines])

  if (!w.ready) return <Loading />
  if (!current) return <Notice title={t('No company')} body={t('No company is set up for this app yet. Ask the office.')} />

  return (
    <div className="mx-auto max-w-md space-y-4">
      <p className="text-center font-display text-xl font-extrabold tracking-tight text-slate-900">{t('Machine Service & Maintenance')}</p>
      {!w.canService ? (
        <Notice
          title={t('No access yet')}
          body={t('You cannot send requests for {company} yet. Ask your admin to tick “Send requests from the mobile app” (Maintenance Work Manage) for you.', { company: current.name })}
        />
      ) : (
        <>
          <p className="pt-1 text-base font-semibold text-slate-700">{t('What do you want to record?')}</p>
          <Choice tone="red" Icon={IconWarning} title={t('Need a mechanic')} sub={t('Repair request · machine has a problem')} onClick={() => navigate('/app/repair/repair')} />
          <Choice tone="amber" Icon={IconWrench} title={t('I fixed something')} sub={t('Corrective · e.g. changed a tyre, hose, battery')} onClick={() => navigate('/app/repair/fixed')} />
          <Choice tone="blue" Icon={IconCheck} title={t('Request a service')} sub={t('Preventive · when the machine is due')} onClick={() => navigate('/app/repair/service')} />

          <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="mb-1 text-sm font-semibold text-slate-600">{t('Your requests')}</p>
            {mine.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-400">{t('Nothing sent yet.')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {mine.map((c) => {
                  const s = myStatus(c)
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
                      <Badge color={s.color} className="shrink-0 px-2.5 py-1 text-[13px] font-semibold">
                        {t(s.label)}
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
  green: 'bg-green-100 text-green-700',
  red: 'bg-red-100 text-red-700',
  amber: 'bg-orange-100 text-orange-700',
  blue: 'bg-brand-light text-brand'
}
function Choice({ tone, Icon, title, sub, onClick, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center gap-4 rounded-2xl border-2 border-slate-200 bg-white p-4 text-left shadow-sm active:border-brand active:bg-brand-light/30 disabled:bg-slate-100 disabled:opacity-60"
    >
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

// A module on the start screen: just its icon and its name.
function ModuleTile({ tone, Icon, title, onClick, disabled, note }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={disabled ? note : title}
      className="flex min-h-[9.5rem] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-slate-200 bg-white p-4 text-center shadow-sm active:border-brand active:bg-brand-light/30 disabled:bg-slate-100 disabled:opacity-50"
    >
      <span className={`flex h-16 w-16 items-center justify-center rounded-2xl ${TONES[tone]}`}>
        <Icon width={34} height={34} />
      </span>
      <span className="text-base font-bold leading-tight text-slate-900">{title}</span>
    </button>
  )
}

function Notice({ title, body }) {
  return (
    <div className="mx-auto max-w-md rounded-2xl bg-amber-50 p-5 text-center text-amber-900">
      <p className="text-lg font-bold">{title}</p>
      <p className="mt-1 text-sm">{body}</p>
    </div>
  )
}

function Loading() {
  return (
    <div className="flex justify-center py-16 text-brand">
      <Spinner className="h-8 w-8" />
    </div>
  )
}
