import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { LangToggle } from '../../components/LangToggle';
import { getWorker, portalMeOrDenied, portCompany, previewWorkerFromAdmin, refreshWorker, setPortCompany, signOutAdmin, signOutWorker, updateWorker, type PortalMe } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { MODULES } from '../../lib/modules';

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
  const [daily, setDaily] = useState(false);
  const [ask, setAsk] = useState<string | null>(null); // 'breakdown': the "Any machine breakdown?" question
  // The round button can be dragged anywhere; its place is kept on this device
  const [fabPos, setFabPos] = useState<{ x: number; y: number } | null>(() => { try { return JSON.parse(localStorage.getItem('mantap_fab') || 'null'); } catch { return null; } });
  const drag = useRef<{ id: number; x0: number; y0: number; dx: number; dy: number; moved: boolean } | null>(null);
  function fabDown(e: React.PointerEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function fabMove(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return; // a tap stays a tap
    d.moved = true;
    const w = e.currentTarget.offsetWidth, h = e.currentTarget.offsetHeight;
    setFabPos({ x: Math.max(4, Math.min(window.innerWidth - w - 4, e.clientX - d.dx)), y: Math.max(4, Math.min(window.innerHeight - h - 4, e.clientY - d.dy)) });
  }
  function fabUp() {
    const d = drag.current; drag.current = null;
    if (!d || !d.moved) { setDaily(true); return; }
    setFabPos((p) => { try { localStorage.setItem('mantap_fab', JSON.stringify(p)); } catch { /* ignore */ } return p; });
  }
  const [profile, setProfile] = useState(false);

  // Pick up access / estate / status changes made by the admin.
  useEffect(() => {
    // Intranet person's preview: companies from the portal. Not (or no longer) allowed →
    // drop the old preview instead of showing a home page with nothing to open.
    if (getWorker()?.preview) {
      portalMeOrDenied().then(async (m) => {
        if (m !== 'denied') return m && setMe(m);
        await signOutWorker();
        navigate('/m', { replace: true });
      });
      return;
    }
    refreshWorker().then((w) => (w ? setWorker(w) : navigate('/m?inactive=1', { replace: true })));
  }, [navigate]);

  // Preview without a location yet (e.g. opened before the companies were known): fill it in
  // Also keeps the session that Stock / Rainfall read on the company this page shows
  // (it is kept per device, the company per tab): they open on the same company.
  useEffect(() => {
    if (me && worker?.preview && me.name && me.name !== worker.name) { const w = updateWorker({ name: me.name }); if (w) setWorker(w); } // name changed in PORT
    if (!me || !worker?.preview) return;
    const co = portCompany();
    const sameCo = !!worker.company_id && (!co || co.id === worker.company_id) && (me.companies ?? []).some((c) => c.id === worker.company_id);
    if (!damaged && sameCo && worker.estates.length && worker.estate) { if (!co) setPortCompany({ id: worker.company_id!, name: worker.company_name || '' }); return; }
    setWorker(previewWorkerFromAdmin(me));
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!worker) return <Navigate to="/m" replace />;

  const modules = MODULES.filter((m) => m.allowed(worker));
  // Daily update (round button): shown for the modules this person can open
  const has = (id: string) => modules.some((m) => m.id === id);
  const base = import.meta.env.BASE_URL;
  const dailyItems = [
    ...(has('rainfall') && worker.estates.length ? [{ id: 'rain', icon: '🌧️', color: '#0369a1', title: 'daily_rain' as const, href: `${base}stock/?module=rainfall&open=record` }] : []),
    ...(has('machinery') ? [{ id: 'breakdown', icon: '🚜', color: '#b45309', title: 'daily_breakdown' as const, href: `${base}machinery/#/app/breakdown` }] : []),
  ];
  const companies = me?.companies ?? [];
  const tabCo = portCompany();
  const company = worker.preview && worker.company_id
    ? (companies.find((c) => c.id === worker.company_id) ?? { id: worker.company_id, name: worker.company_name || '' })
    : tabCo;
  const locations = worker.preview ? (company && me?.locations ? me.locations[company.id] ?? [] : []) : worker.estates;
  const location = worker.estate && locations.includes(worker.estate) ? worker.estate : locations[0] || '';

  function pickCompany(id: string) {
    const c = companies.find((x) => x.id === id); if (!c) return;
    setPortCompany(c);
    const locs = me?.locations?.[c.id] ?? [];
    const w = updateWorker({ company_id: c.id, company_name: c.name, estates: locs.length ? locs : [c.name], estate: locs[0] || '' });
    if (w) setWorker(w);
  }
  function pickLocation(name: string) {
    const w = updateWorker({ estate: name });
    if (w) setWorker(w);
  }
  async function signOut() {
    if (!confirm(t('sign_out_q'))) return;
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
      <main className="worker-wrap">
        <p className="hello">{t('welcome')}</p>
        <h1 className="name" id="who">{worker.name}</h1>
        <div className="mod-grid">
          {modules.length === 0 && <div className="empty">{t('no_modules')}</div>}
          {modules.length > 0 && !worker.estates.length && <div className="empty">{t('no_location')}</div>}
          {why && <div className="empty">{t('stock_bounced')} ({why})</div>}
          {modules.map((m) => (
            <a key={m.id} className="mod" href={m.href}>
              <span className="mod-icon" style={{ background: `${m.color}1f` }}>{m.icon}</span>
              <span className="mod-name">{m.name[lang]}</span>
            </a>
          ))}
        </div>
      </main>

      {/* Daily update: what the estate has to report every day */}
      {dailyItems.length > 0 && (
        <button className="fab" type="button" aria-label={t('daily_update')} title={t('daily_update')} style={fabPos ? { left: fabPos.x, top: fabPos.y, right: 'auto', bottom: 'auto' } : undefined}
          onPointerDown={fabDown} onPointerMove={fabMove} onPointerUp={fabUp} onPointerCancel={() => { drag.current = null; }}>
          <span className="fab-icon">📋</span>
          <span className="fab-badge">{dailyItems.length}</span>
        </button>
      )}
      {daily && (
        <div className="sheet-bg daily-bg" onClick={() => { setDaily(false); setAsk(null); }}>
          <div className="daily" onClick={(e) => e.stopPropagation()}>
            <div className="daily-head"><b>{ask === 'breakdown' ? t('daily_breakdown') : t('daily_update')}</b><button type="button" aria-label={t('close')} onClick={() => { setDaily(false); setAsk(null); }}>✕</button></div>
            {ask === 'breakdown' ? (
              /* Machinery Status: the question stays in this window; Yes opens the machine picker */
              <div className="daily-ask">
                <p>{t('breakdown_q')}</p>
                <div className="daily-yn">
                  <a className="btn primary" href={dailyItems.find((d) => d.id === 'breakdown')?.href}>{t('yes')}</a>
                  <button className="btn" type="button" onClick={() => { setDaily(false); setAsk(null); }}>{t('no')}</button>
                </div>
              </div>
            ) : dailyItems.map((d) => d.id === 'breakdown' ? (
              <button key={d.id} className="daily-item" type="button" onClick={() => setAsk('breakdown')}>
                <span className="mod-icon" style={{ background: `${d.color}1f` }}>{d.icon}</span>
                <span className="daily-text"><b>{t(d.title)}</b></span>
                <span className="daily-go">›</span>
              </button>
            ) : (
              <a key={d.id} className="daily-item" href={d.href}>
                <span className="mod-icon" style={{ background: `${d.color}1f` }}>{d.icon}</span>
                <span className="daily-text"><b>{t(d.title)}</b></span>
                <span className="daily-go">›</span>
              </a>
            ))}
          </div>
        </div>
      )}

      {/* ☰ drawer: company, then location */}
      <div className={`drawer-bg${drawer ? ' open' : ''}`} onClick={() => setDrawer(false)} />
      <aside className={`drawer${drawer ? ' open' : ''}`} aria-hidden={!drawer}>
        <div className="drawer-head"><b>MANTAP</b><button className="bar-btn dark" type="button" aria-label={t('close')} onClick={() => setDrawer(false)}>✕</button></div>
        {companies.length > 0 && (
          <label className="drawer-sec drawer-pick">
            <span className="drawer-label">{t('company')}</span>
            <select value={company?.id ?? ''} onChange={(e) => pickCompany(e.target.value)}>
              {!company && <option value="">—</option>}
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {locations.length > 0 && (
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
