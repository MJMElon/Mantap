import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { LangToggle } from '../../components/LangToggle';
import { endedReason, ensureDevice, forgetDevice, getWorker, portalMeOrDenied, portCompany, previewWorkerFromAdmin, pickWorkerCompany, refreshWorker, resumeSession, setPortCompany, signOutAdmin, signOutWorker, updateWorker, type PortalMe } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { MACHINERY_SECTIONS, MODULES, machineryOn } from '../../lib/modules';
import { keptMantapModules, loadMantapModules, machineryCardOpen, machineryRefusal, prepareMachineryUrl, syncPersonMachinery, takeMachineryUrl, syncWorkerMachinery } from '../../lib/cmms';
import { DailyUpdate } from './DailyUpdate';
import { OfflineBar } from './OfflineBar';
import { SyncButton } from './SyncButton';

/** MANTAP mobile home: the module buttons. The ☰ menu has two dropdowns to pick
 *  the company and the location; the profile circle shows the worker profile and sign out. */
export function MobileHomePage() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  // Stock sends people back here with the reason it could not open (?why=…)
  const [params] = useSearchParams();
  const why = params.get('why');
  // A preview overwritten by an older Stock page (other name / role / id): rebuild it from the portal
  const [damaged] = useState(() => { const w = getWorker(); return !!w?.preview && (w.role !== 'estate_user' || w.id !== 0); });
  const [worker, setWorker] = useState(() => {
    // The Stock page only opens for an estate-worker session: repair one saved with another role
    const w = getWorker();
    return w && w.role !== 'estate_user' ? updateWorker({ role: 'estate_user' }) : w;
  });
  const [me, setMe] = useState<PortalMe | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const [profile, setProfile] = useState(false);
  const [, setMachTick] = useState(0); // redraw after the Machinery sign-in

  // Pick up access / estate / status changes made by the admin.
  useEffect(() => {
    // Intranet person's preview: companies from the portal. Not (or no longer) allowed →
    // drop the old preview instead of showing a home page with nothing to open.
    if (getWorker()?.preview) {
      (async () => {
        let m = await portalMeOrDenied();
        // Session ran out: sign in again with this phone's device key (stays signed in)
        if (m === 'denied') {
          const again = await resumeSession();
          if (again === 'offline') return; // can't tell now: keep the saved preview
          m = again === 'ok' ? await portalMeOrDenied() : 'denied';
        }
        if (m !== 'denied') { if (m) { setMe(m); ensureDevice(); } return; }
        await signOutWorker();
        navigate('/m', { replace: true });
      })();
      return;
    }
    refreshWorker().then(async (w) => {
      // Signed out: say why (no module open yet → 'registered, ask your admin'; else no longer active)
      if (!w) return navigate(`/m?inactive=${endedReason === 'err_opp_pending' ? 'pending' : '1'}`, { replace: true });
      setWorker(w);
      ensureDevice();
      // Machinery switches (MANTAP User Setting): sign in to / out of CMMS 2 to match, then redraw
      setMachReady(syncWorkerMachinery(w.id));
      setMachTick((n) => n + 1);
    });
  }, [navigate]);

  // Preview without a location yet (e.g. opened before the companies were known): fill it in
  // Also keeps the session that Stock / Rainfall read on the company this page shows
  // (it is kept per device, the company per tab): they open on the same company.
  useEffect(() => {
    if (me && worker?.preview && me.name && me.name !== worker.name) { const w = updateWorker({ name: me.name }); if (w) setWorker(w); } // name changed in PORT
    if (!me || !worker?.preview) return;
    if (worker.email.toLowerCase() !== me.email.toLowerCase()) { setWorker(previewWorkerFromAdmin(me)); return; } // another person's view
    // The mobile modules set in User Setting (Stock, Rainfall, Machinery) changed: use them now
    const perms = me.mobile_permissions ?? {};
    if (JSON.stringify(perms) !== JSON.stringify(worker.permissions ?? {})) { const w = updateWorker({ permissions: perms }); if (w) setWorker(w); }
    const co = portCompany();
    const sameCo = !!worker.company_id && (!co || co.id === worker.company_id) && (me.companies ?? []).some((c) => c.id === worker.company_id);
    if (!damaged && sameCo && worker.estates.length && worker.estate) {
      if (!co) setPortCompany({ id: worker.company_id!, name: worker.company_name || '' });
      // Keep the menu's company list (each with its locations) up to date
      const list = (me.companies ?? []).map((c) => ({ id: c.id, name: c.name, locations: (me.locations?.[c.id] ?? []).filter(Boolean) }));
      if (JSON.stringify(list) !== JSON.stringify(worker.companies ?? [])) { updateWorker({ companies: list }); const w = pickWorkerCompany(worker.company_id!); if (w) setWorker(w); }
      return;
    }
    setWorker(previewWorkerFromAdmin(me));
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  // A person's own view: Machinery sign-in for the company shown (the tile waits for it)
  const machCo = worker?.preview ? worker.company_id : undefined;
  const [machReady, setMachReady] = useState<Promise<boolean> | null>(null);
  // An OPIS PRO account not given Worker CMMS in CMMS 2 User Access: no Machinery card at all.
  // The last answer is kept on the phone, so the card stays hidden with no signal too.
  const noWcKey = `mantap.noWorkerCmms.${(me?.email ?? worker?.email ?? '').toLowerCase()}`;
  const [noWorkerCmms, setNoWorkerCmms] = useState(() => { try { return localStorage.getItem(noWcKey) === '1'; } catch { return false; } });
  useEffect(() => {
    if (!worker?.preview || !me) return;
    const ready = syncPersonMachinery(me.email, machCo);
    setMachReady(ready);
    ready.then((ok) => {
      const no = !ok && machineryRefusal === 'no_worker_cmms';
      if (!ok && !no) return; // no signal or another reason: keep the last answer
      try { if (no) localStorage.setItem(noWcKey, '1'); else localStorage.removeItem(noWcKey); } catch { /* private mode */ }
      setNoWorkerCmms(no);
    });
  }, [me, machCo]); // eslint-disable-line react-hooks/exhaustive-deps
  // CMMS 2 → Worker CMMS → System setting: with Diesel and Service both closed for Mantap
  // (or the Mantap row off) there is nothing behind the Machinery card, so it is not shown.
  const [cmmsMods, setCmmsMods] = useState<string[] | null>(() => keptMantapModules());
  useEffect(() => {
    if (!machReady) return;
    let live = true;
    machReady.then(() => loadMantapModules()).then((m) => { if (live) setCmmsMods(m); }).catch(() => {});
    return () => { live = false; };
  }, [machReady]);
  // The Machinery address is made ahead of the tap, once this person is signed in to
  // CMMS 2 (machReady), so the card opens at once (lib/cmms.ts prepareMachineryUrl).
  const machWho = worker ? (worker.preview ? { email: worker.email, companyId: machCo } : { workerId: worker.id }) : null;
  const machWhoKey = JSON.stringify(machWho);
  useEffect(() => {
    if (!machReady || !machWho) return;
    let live = true;
    const { company, location } = placeOf(worker!);
    machReady.then((ok) => { if (live && ok) prepareMachineryUrl('/app', machWho, company, location, lang); }).catch(() => {});
    return () => { live = false; };
  }, [machReady, machWhoKey, worker?.company_id, worker?.company_name, worker?.estate, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  // A tap answers at once (the card says it is opening) and a second tap does nothing
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  // Machinery opens on the company and location chosen here (not the one it used last)
  async function openMachinery(e: React.MouseEvent<HTMLAnchorElement>, href: string) {
    if (!worker) return;
    e.preventDefault();
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    try { await openMachineryNow(href); } finally { openingRef.current = false; setOpening(false); }
  }
  async function openMachineryNow(href: string) {
    if (!worker) return;
    if (worker.preview) {
      const ok = await (machReady ?? syncPersonMachinery(worker.email, machCo));
      if (!ok) { alert(t(machineryRefusal === 'no_worker_cmms' ? 'mach_no_worker_cmms' : 'mach_not_ready')); return; }
    } else {
      // Worker login: signed in to Machinery when the page opened; refused → say why
      let ok = await (machReady ?? syncWorkerMachinery(worker.id));
      if (!ok && machineryRefusal === 'offline') ok = await syncWorkerMachinery(worker.id); // try once more
      if (!ok) { alert(t(machineryRefusal === 'no_company' ? 'mach_no_company' : machineryRefusal === 'offline' ? 'mach_offline' : 'mach_not_ready')); return; }
    }
    // Machinery is in CMMS 2 (another site): the link carries the sign-in, company, location and language
    const who = worker.preview ? { email: worker.email, companyId: machCo } : { workerId: worker.id };
    const ready = takeMachineryUrl('/app', who, company, location, lang);
    window.location.href = typeof ready === 'string' ? ready : await ready.catch(() => href);
  }

  if (!worker) return <Navigate to="/m" replace />;

  const modules = MODULES.filter((m) => m.allowed(worker) && !(m.id === 'machinery' && ((worker.preview && noWorkerCmms) || !machineryCardOpen(cmmsMods))));
  // Daily update (round button): shown for the modules this person can open
  const has = (id: string) => modules.some((m) => m.id === id);
  // Machinery Status (any breakdown?): the 'Daily Status Update' tick in User Access. An OPIS PRO /
  // Intranet person with no Machinery ticks set at all keeps everything (as the Machinery tile).
  const machSet = MACHINERY_SECTIONS.some((s) => s.id in (worker.permissions ?? {}));
  const machineryStatusOn = worker.preview
    // (Mantap's own Daily Update: not hidden by CMMS 2 closing the card's Worker CMMS modules)
    ? MODULES.some((m) => m.id === 'machinery' && m.allowed(worker)) && !noWorkerCmms && (!machSet || machineryOn(worker.permissions, 'mach_daily'))
    : machineryOn(worker.permissions, 'mach_daily');
  // Plantation Operation structure: company first, then that company's locations.
  // The session only holds the chosen company's locations, so nothing is saved under
  // a location of another company.
  const companies = worker.companies ?? [];
  const { company, locations, location } = placeOf(worker);

  function pickCompany(id: string) {
    const w = pickWorkerCompany(id);
    if (w) setWorker(w);
  }
  function pickLocation(name: string) {
    const w = updateWorker({ estate: name });
    if (w?.company_id) { try { localStorage.setItem('port_location:' + w.company_id, name); } catch { /* private mode */ } }
    if (w) setWorker(w);
  }
  async function signOut() {
    if (!confirm(t('sign_out_q'))) return;
    await forgetDevice(); // only Sign out ends the stay-signed-in
    await signOutWorker();
    if (worker?.preview) await signOutAdmin();
    navigate('/m', { replace: true });
  }
  const initial = (worker.name || '?').trim().slice(0, 1).toUpperCase();

  return (
    <div className="worker-page" onClick={() => { if (menu) setMenu(false); }}>
      <header className="worker-bar worker-bar-3">
        <button className="bar-btn" type="button" aria-label={t('menu')} onClick={() => setDrawer(true)}>☰</button>
        <div className="brand-title">MANTAP</div>
        <div className="bar-right">
          <SyncButton />
          <div className="profile-wrap">
            <button className="profile" type="button" title={worker.name} aria-label={worker.name} onClick={(e) => { e.stopPropagation(); setMenu((v) => !v); }}>{initial}</button>
            {menu && (
              <div className="menu" onClick={(e) => e.stopPropagation()}>
                <div className="menu-lang"><span>{t('language')}</span><LangToggle /></div>
                <button type="button" onClick={() => { setMenu(false); setProfile(true); }}>{t('worker_profile')}</button>
                <button type="button" onClick={() => { setMenu(false); signOut(); }}>{t('sign_out')}</button>
              </div>
            )}
          </div>
        </div>
      </header>
      <OfflineBar />
      <main className="worker-wrap">
        <h1 className="name" id="who">{t('welcome')}, {worker.name}</h1>
        {/* The company, and on its right the location. A company that is its own only
            location (no Intranet locations: the location is the company name): the company name only */}
        {(company?.name || location) && <p className="place">{[company?.name, location && location.trim().toLowerCase() !== (company?.name ?? '').trim().toLowerCase() ? location : ''].filter(Boolean).join(' • ')}</p>}
        <div className="mod-grid">
          {modules.length === 0 && <div className="empty">{t('no_modules')}</div>}
          {modules.length > 0 && !worker.estates.length && <div className="empty">{t('no_location')}</div>}
          {why && <div className="empty">{t('stock_bounced')} ({why})</div>}
          {modules.map((m) => (
            <a key={m.id} className="mod" href={m.href} onClick={m.id === 'machinery' ? (e) => openMachinery(e, m.href) : undefined}>
              <span className="mod-icon" style={{ background: `${m.color}1f` }}>{m.icon}</span>
              <span className="mod-name">{m.id === 'machinery' && opening ? t('loading') : m.name[lang]}</span>
            </a>
          ))}
        </div>
      </main>

      {/* Daily update: the round button and its window (rainfall, Machinery Status) */}
      <DailyUpdate worker={worker} company={company} location={location} hasRain={has('rainfall') && worker.estates.length > 0} hasMachinery={machineryStatusOn} />

      {/* ☰ drawer: company, then location */}
      <div className={`drawer-bg${drawer ? ' open' : ''}`} onClick={() => setDrawer(false)} />
      <aside className={`drawer${drawer ? ' open' : ''}`} aria-hidden={!drawer}>
        <div className="drawer-head"><b>MANTAP</b><button className="bar-btn dark" type="button" aria-label={t('close')} onClick={() => setDrawer(false)}>✕</button></div>
        {companies.length > 0 && (
          <label className="drawer-sec drawer-pick">
            <span className="drawer-label">{t('company')}</span>
            <select value={company?.id ?? ''} onChange={(e) => pickCompany(e.target.value)}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name || '—'}</option>)}
            </select>
          </label>
        )}
        {/* A company with one location: only the Company row */}
        {(locations.length > 1 || (companies.length === 0 && locations.length > 0)) && (
          <label className="drawer-sec drawer-pick">
            <span className="drawer-label">{t('location')}</span>
            <select value={location} onChange={(e) => pickLocation(e.target.value)}>
              {locations.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        {companies.length === 0 && locations.length === 0 && <p className="muted" style={{ padding: 16 }}>—</p>}
      </aside>

      {/* Worker profile sheet */}
      {profile && (
        <div className="sheet-bg" onClick={() => setProfile(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-avatar">{initial}</div>
            <h2 style={{ margin: '8px 0 2px' }}>{worker.name}</h2>
            <p className="muted small" style={{ margin: 0 }}>{worker.email.replace(/@psms\.app$/, '')}</p>
            <dl className="sheet-grid">
              {company && <><dt>{t('company')}</dt><dd>{company.name}</dd></>}
              {location && <><dt>{t('location')}</dt><dd>{location}</dd></>}
            </dl>
            <button className="btn" type="button" onClick={() => setProfile(false)}>{t('close')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The company and location this home page shows (and Machinery opens on). */
function placeOf(worker: { company_id?: string | null; company_name?: string | null; companies?: { id: string; name: string }[]; estates: string[]; estate?: string | null }) {
  const companies = worker.companies ?? [];
  const company = worker.company_id ? { id: worker.company_id, name: worker.company_name || companies.find((c) => c.id === worker.company_id)?.name || '' } : null;
  const locations = worker.estates;
  const location = worker.estate && locations.includes(worker.estate) ? worker.estate : locations[0] || '';
  return { company, locations, location };
}
