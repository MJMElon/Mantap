import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { isNoSignal, keepRainLocally, queueRain, queueStatus, sendRain, sendStatus } from '../../lib/mantapOffline';
import { cmmsMachinesFor, machineryUrl, type CmmsMachine } from '../../lib/cmms';
import type { WorkerSession } from '../../lib/types';
import { KIND_ORDER, MachineIcon, machineKind, type MachineKind } from './MachineIcon';

/** The round "Daily update" button on the mobile home. It can be dragged anywhere;
 *  its window opens beside it and follows it. Everything is done inside the window:
 *  today's rainfall (date, mm, photo) and the Machinery Status (any breakdown?). */
export function DailyUpdate({ worker, company, location, hasRain, hasMachinery }: {
  worker: WorkerSession; company: { id: string; name: string } | null; location: string; hasRain: boolean; hasMachinery: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'list' | 'rain' | 'mach'>('list');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => { try { return JSON.parse(localStorage.getItem('mantap_fab') || 'null'); } catch { return null; } });
  // The visible area (without the scroll bar), kept up to date when the window is resized
  const visibleArea = () => ({ w: document.documentElement.clientWidth || window.innerWidth, h: document.documentElement.clientHeight || window.innerHeight });
  const [vw, setVw] = useState(visibleArea);
  const drag = useRef<{ id: number; x0: number; y0: number; dx: number; dy: number; moved: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [toast, setToast] = useState('');
  useEffect(() => { const f = () => setVw(visibleArea()); window.addEventListener('resize', f); window.visualViewport?.addEventListener('resize', f); return () => { window.removeEventListener('resize', f); window.visualViewport?.removeEventListener('resize', f); }; }, []);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(''), 2600); return () => clearTimeout(id); }, [toast]);

  const items = [...(hasRain ? ['rain' as const] : []), ...(hasMachinery ? ['mach' as const] : [])];
  if (!items.length) return null;

  // ---- the button: tap opens / closes, drag moves (kept on this device)
  const SIZE = 62;
  // Always inside the visible area: a spot saved on a bigger window is pulled in when the
  // window gets smaller (the saved spot is kept, so it goes back when the window grows again)
  const fit = (v: number, max: number) => Math.max(4, Math.min(max, v));
  const at = pos ? { x: fit(pos.x, vw.w - SIZE - 4), y: fit(pos.y, vw.h - SIZE - 4) } : { x: vw.w - SIZE - 18, y: vw.h - SIZE - 22 };
  function down(e: React.PointerEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
    d.moved = true;
    setPos({ x: Math.max(4, Math.min(vw.w - SIZE - 4, e.clientX - d.dx)), y: Math.max(4, Math.min(vw.h - SIZE - 4, e.clientY - d.dy)) });
  }
  function up() {
    const d = drag.current; drag.current = null;
    if (!d || !d.moved) { setOpen((o) => !o); if (!open) setView('list'); return; }
    setPos((p) => { try { localStorage.setItem('mantap_fab', JSON.stringify(p)); } catch { /* ignore */ } return p; });
  }

  // ---- the window: beside the button, above it when there is room, else below; it moves with the button
  const W = Math.min(330, vw.w - 16), H = Math.min(440, vw.h - SIZE - 40);
  const above = at.y - 10 - H >= 8 || at.y > vw.h / 2;
  // anchored to the edge nearest the button, so a short window still touches it
  const anchor = above ? { bottom: Math.max(8, vw.h - (at.y - 10)) } : { top: Math.min(vw.h - 8 - H, at.y + SIZE + 10) };
  const left = Math.max(8, Math.min(vw.w - W - 8, at.x + SIZE / 2 - W / 2));
  const close = () => { setOpen(false); setView('list'); };
  const title = view === 'rain' ? t('daily_rain') : view === 'mach' ? t('daily_breakdown') : t('daily_update');

  return (
    <>
      <button ref={btn} className="fab" type="button" aria-label={t('daily_update')} title={t('daily_update')} style={{ left: at.x, top: at.y, right: 'auto', bottom: 'auto' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }}>
        <span className="fab-icon">📋</span>
        <span className="fab-badge">{items.length}</span>
      </button>
      {open && (
        <>
          <div className="fpop-bg" onClick={close} />
          <div className={`fpop${above ? ' up' : ' down'}`} style={{ left, ...anchor, width: W, maxHeight: H }} onClick={(e) => e.stopPropagation()}>
            <div className="daily-head">
              {view !== 'list' ? <button type="button" className="fpop-back" aria-label={t('back')} onClick={() => setView('list')}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="#1F2937" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></button> : <span />}
              <b>{title}</b>
              <button type="button" aria-label={t('close')} onClick={close}>✕</button>
            </div>
            <div className="fpop-body">
              {view === 'list' && items.map((id) => (
                <button key={id} className="daily-item" type="button" onClick={() => setView(id)}>
                  <span className="mod-icon" style={{ background: id === 'rain' ? '#0369a11f' : '#b453091f' }}>{id === 'rain' ? '🌧️' : '🚜'}</span>
                  <span className="daily-text"><b>{id === 'rain' ? t('daily_rain') : t('daily_breakdown')}</b></span>
                  <span className="daily-go">›</span>
                </button>
              ))}
              {view === 'rain' && <RainForm worker={worker} company={company} location={location} onDone={(m) => { setToast(m); close(); }} />}
              {view === 'mach' && <MachineryStatus worker={worker} company={company} location={location} onDone={(m) => { setToast(m); close(); }} />}
            </div>
            <span className="fpop-tail" style={{ left: at.x + SIZE / 2 - left - 8 }} />
          </div>
        </>
      )}
      {toast && <div className="toast-m">{toast}</div>}
    </>
  );
}

const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };

/** Shrinks a photo to 800px JPEG (same as the Stock page) */
function compress(file: File): Promise<string> {
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, 800 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.6));
      };
      img.onerror = () => res(String(r.result));
      img.src = String(r.result);
    };
    r.readAsDataURL(file);
  });
}

/** Today's rainfall: date, mm, photo. Saved to port_rainfall_txns (what the Rainfall
 *  pages read) and, with the photo, to this device's copy that the Stock page merges. */
function RainForm({ worker, company, location, onDone }: { worker: WorkerSession; company: { id: string; name: string } | null; location: string; onDone: (msg: string) => void }) {
  const { t } = useI18n();
  const [date, setDate] = useState(today());
  const [mm, setMm] = useState('');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    const v = parseFloat(mm);
    if (!date) return setErr(t('rain_need_date'));
    if (isNaN(v) || v < 0) return setErr(t('rain_need_mm'));
    if (!location) return setErr(t('no_location'));
    setBusy(true); setErr('');
    const job = { preview: Boolean(worker.preview), location, date, mm: v, companyId: company?.id ?? null };
    // No signal: kept on this phone and sent by itself later (the Stock page shows this phone's copy meanwhile)
    const keep = async () => {
      keepRainLocally(location, { id: Date.now(), estate: location, date, mm: v, ...(company ? { company_id: company.id } : {}), createdAt: today() }, photo || null);
      await queueRain(`${t('rainfall_short')} · ${date} · ${v} mm`, job);
      onDone(t('saved_offline'));
    };
    try {
      if (navigator.onLine === false) await keep();
      else {
        const row = await sendRain(job);
        keepRainLocally(location, row, photo || null);
        onDone(t('rain_saved'));
      }
    } catch (e) {
      if (await isNoSignal(e)) {
        try { await keep(); setBusy(false); return; } catch { /* show the error */ }
      }
      setErr(t('save_failed') + ': ' + (e instanceof Error ? e.message : (e as { message?: string })?.message || String(e)));
    }
    setBusy(false);
  }
  return (
    <div className="fform">
      <p className="fform-loc">{location || worker.estate}</p>
      <label>{t('rain_date')}<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>
      <label>{t('rain_mm')}<input type="number" inputMode="decimal" min={0} step={0.1} placeholder="0.0" value={mm} onChange={(e) => setMm(e.target.value)} /></label>
      <div className="fphoto">
        <span>{t('rain_photo')}</span>
        <div className="fphoto-btns">
          <label className="btn">📷 {t('take_photo')}<input type="file" accept="image/*" capture="environment" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setPhoto(await compress(f)); }} /></label>
          <label className="btn">🖼️ {t('choose_photo')}<input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setPhoto(await compress(f)); }} /></label>
        </div>
        {photo && <div className="fphoto-prev"><img src={photo} alt="" /><button type="button" onClick={() => setPhoto('')}>✕</button></div>}
      </div>
      {err && <p className="ferr">{err}</p>}
      <button className="btn primary wide" type="button" disabled={busy} onClick={save}>{busy ? '…' : t('save')}</button>
    </div>
  );
}

/** Machinery Status: Any machine breakdown? No → today is recorded as ok. Yes → pick the
 *  kind of machine, then the machine, then Update records the breakdown. */
function MachineryStatus({ worker, company, location, onDone }: { worker: WorkerSession; company: { id: string; name: string } | null; location: string; onDone: (msg: string) => void }) {
  const { t, lang } = useI18n();
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const [machines, setMachines] = useState<CmmsMachine[] | null | undefined>(undefined); // undefined = not asked yet, null = no CMMS sign-in
  const [type, setType] = useState<MachineKind | ''>('');
  const [machine, setMachine] = useState<CmmsMachine | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (answer !== 'yes' || machines !== undefined || (!company && worker.preview)) return;
    cmmsMachinesFor(company, location).then(setMachines).catch(() => setMachines([]));
  }, [answer, machines, company, location]);
  const typeOf = (m: CmmsMachine) => (m.machine_type || '').trim() || 'Other';
  // One tile per picture: types that share a picture (e.g. Lorry and Van) share a tile
  const kindOf = (m: CmmsMachine) => machineKind(typeOf(m));
  const kinds = KIND_ORDER.filter((k) => (machines ?? []).some((m) => kindOf(m) === k));
  const namesOf = (k: MachineKind) => [...new Set((machines ?? []).filter((m) => kindOf(m) === k).map(typeOf))].join(', ');
  const ofType = (machines ?? []).filter((m) => kindOf(m) === type);
  async function update() {
    if (!location) return setErr(t('no_location'));
    if (answer === 'yes' && !machine) return setErr(t('breakdown_pick_machine'));
    setBusy(true); setErr('');
    const row = { company_id: company?.id ?? null, estate: location, day: today(), status: answer === 'no' ? 'ok' : 'breakdown', machine_type: answer === 'yes' && machine ? typeOf(machine) : '', machine_id: machine?.id ?? '', machine_name: machine?.name ?? '', updated_by: worker.email || worker.name, updated_at: new Date().toISOString() };
    const job = { preview: Boolean(worker.preview), row };
    const ok = answer === 'no' ? t('no_breakdown_saved') : t('breakdown_saved') + ': ' + (machine?.name ?? '');
    const keep = async () => {
      await queueStatus(`${t('machinery_status_short')} · ${answer === 'no' ? t('no') : machine?.name ?? ''}`, job);
      onDone(t('saved_offline'));
    };
    try {
      if (navigator.onLine === false) await keep();
      else { await sendStatus(job); onDone(ok); }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (await isNoSignal(e)) {
        try { await keep(); setBusy(false); return; } catch { /* show the error */ }
      }
      setErr(/mantap_machinery_status/.test(msg) ? t('status_sql_missing') : t('save_failed') + ': ' + msg);
    }
    setBusy(false);
  }
  // Machinery is in CMMS 2 (another site): the link carries the sign-in, company, location and language
  const breakdownHref = 'https://mjmelon.github.io/MJM-Machinery-Portal/worker/?from=mantap#/app/breakdown';
  async function openMachinery(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    const who = worker.preview ? { email: worker.email, companyId: worker.company_id } : { workerId: worker.id };
    window.location.href = await machineryUrl('/app/breakdown', who, company, location, lang).catch(() => breakdownHref);
  }
  return (
    <div className="fform">
      <p className="fform-loc">{location || worker.estate}</p>
      <p className="fq">{t('breakdown_q')}</p>
      <div className="daily-yn">
        <button className={`btn${answer === 'yes' ? ' primary' : ''}`} type="button" onClick={() => { setAnswer('yes'); setMachine(null); }}>{t('yes')}</button>
        <button className={`btn${answer === 'no' ? ' primary' : ''}`} type="button" onClick={() => { setAnswer('no'); setMachine(null); setType(''); }}>{t('no')}</button>
      </div>
      {answer === 'yes' && machines === undefined && <p className="muted small">…</p>}
      {answer === 'yes' && machines === null && (
        <p className="muted small">{t('cmms_signin_needed')} <a href={breakdownHref} onClick={openMachinery}>{t('open_machinery')}</a></p>
      )}
      {answer === 'yes' && machines && !machines.length && <p className="muted small">{t('no_machine_here')}</p>}
      {answer === 'yes' && machines && machines.length > 0 && !type && (
        <>
          <p className="fq small">{t('breakdown_which_type')}</p>
          <div className="ftypes">
            {kinds.map((k) => <button key={k} type="button" className="ftype" aria-label={namesOf(k)} title={namesOf(k)} onClick={() => setType(k)}><MachineIcon kind={k} /><small>{(machines ?? []).filter((m) => kindOf(m) === k).length}</small></button>)}
          </div>
        </>
      )}
      {answer === 'yes' && type && (
        <>
          <p className="fq small"><button type="button" className="linkish" aria-label={namesOf(type)} title={namesOf(type)} onClick={() => { setType(''); setMachine(null); }}>‹ <MachineIcon kind={type} size={24} /></button> · {t('breakdown_which_machine')}</p>
          <div className="fmachines">
            {ofType.map((m) => <button key={m.id} type="button" className={`fmachine${machine?.id === m.id ? ' on' : ''}`} onClick={() => setMachine(m)}><b>{m.name}</b>{m.reg_no && m.reg_no.trim().toUpperCase() !== m.name.trim().toUpperCase() ? <small>{m.reg_no}</small> : null}</button>)}
          </div>
        </>
      )}
      {err && <p className="ferr">{err}</p>}
      {answer && (answer === 'no' || machine) && <button className="btn primary wide" type="button" disabled={busy} onClick={update}>{busy ? '…' : t('update')}</button>}
    </div>
  );
}
