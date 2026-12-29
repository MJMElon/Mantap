import { SUPER_ADMIN_EMAIL, WORKER_SESSION_KEY } from './config';
import { adminSupabase, callFunction, supabase } from './supabase';
import type { WorkerSession } from './types';
import { signOutWorkerMachinery } from './cmms';

// ── Worker session (also read by the Stock module) ────────────────────
export function getWorker(): WorkerSession | null {
  try { return JSON.parse(localStorage.getItem(WORKER_SESSION_KEY) ?? 'null'); } catch { return null; }
}
function setWorker(w: WorkerSession, prev: WorkerSession | null) {
  // Keep the estate the worker last picked in Stock, if still allowed.
  const estate = prev?.estate && w.estates.includes(prev.estate) ? prev.estate : '';
  localStorage.setItem(WORKER_SESSION_KEY, JSON.stringify({ ...w, estate }));
}
/** An Intranet / PORT person opens the mobile app as themselves: a preview session
 *  built from their portal identity (every module allowed, no worker account). */
export function previewWorkerFromAdmin(me: PortalMe): WorkerSession {
  // The company PORT opened us for; else the person's first company. Its locations
  // (from the Intranet) are the estates, so the Stock / Rainfall screens always
  // open on a location (never the empty "Select an Estate" screen).
  const prev = getWorker();
  let co = portCompany();
  if (co && me.companies?.length && !me.companies.some((c) => c.id === co!.id)) co = null;
  if (!co && prev?.preview && prev.company_id) co = me.companies?.find((c) => c.id === prev.company_id) ?? null; // last company chosen here
  if (!co && me.companies?.length) co = { id: me.companies[0].id, name: me.companies[0].name };
  if (co) setPortCompany(co);
  const locs = co ? (me.locations?.[co.id] ?? []).filter((l) => l && l.trim().toLowerCase() !== co!.name.trim().toLowerCase()) : [];
  const estates = locs.length ? locs : co ? [co.name] : [];
  const estate = prev?.preview && prev.company_id === co?.id && prev.estate && estates.includes(prev.estate) ? prev.estate : estates[0] ?? '';
  const w: WorkerSession = { id: 0, email: me.email, name: me.name, estates, estate, ...(co ? { company_id: co.id, company_name: co.name } : {}), role: 'estate_user', permissions: me.mobile_permissions ?? {}, preview: true,
    companies: (me.companies ?? []).map((c) => ({ id: c.id, name: c.name, locations: (me.locations?.[c.id] ?? []).filter(Boolean) })) };
  localStorage.setItem(WORKER_SESSION_KEY, JSON.stringify(w));
  return w;
}
export type WorkerCompany = { id: string; name: string; locations: string[] };
/** Switches the session to one of its companies: only that company's locations are kept as
 *  estates (so Stock / Rainfall / Machinery can't save under another company's location). */
export function pickWorkerCompany(id: string): WorkerSession | null {
  const w = getWorker(); if (!w) return null;
  const c = w.companies?.find((x) => x.id === id); if (!c) return w;
  // Only real locations; the company's own name is not a location. No location: the
  // company name (records are kept under it, as before), and the menu shows no Location row.
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const locs = c.locations.filter((l) => l && !(c.name && same(l, c.name)));
  const estates = locs.length ? locs : c.locations.length ? c.locations : c.id ? [c.name] : [];
  const estate = w.company_id === c.id && w.estate && estates.includes(w.estate) ? w.estate : estates[0] ?? '';
  setPortCompany(c.id ? { id: c.id, name: c.name } : null);
  if (c.id && estate) { try { localStorage.setItem('port_location:' + c.id, estate); } catch { /* private mode */ } }
  return updateWorker({ company_id: c.id || undefined, company_name: c.name || undefined, estates, estate });
}
/** Someone signed in from the Intranet / Plantation Operation / OPIS PRO without a worker login:
 *  a phone session left from before (a worker login, or another person's view) is dropped, so the
 *  mobile app is rebuilt for this person (their companies, locations and modules). Their own view
 *  is kept (last company / location picked). */
export function dropOtherPhoneSession(email: string) {
  const w = getWorker();
  if (!w) return;
  if (w.preview && w.email.toLowerCase() === email.toLowerCase()) return;
  localStorage.removeItem(WORKER_SESSION_KEY);
}
/** Changes the worker / preview session in place (company or location picked in the menu). */
export function updateWorker(patch: Partial<WorkerSession>): WorkerSession | null {
  const w = getWorker(); if (!w) return null;
  const n = { ...w, ...patch };
  localStorage.setItem(WORKER_SESSION_KEY, JSON.stringify(n));
  return n;
}
// ── Stay signed in ────────────────────────────────────────────────────
// Each sign-in gives this phone a device key. When the Supabase session runs out
// (a phone left for weeks, or Stock and this page refreshing it at the same time),
// resumeSession() trades the key for a new session, so people stay signed in until
// they press Sign out. The server still checks them each time: a deactivated
// worker, or someone removed from User Setting, is signed out.
const DEVICE_KEY = 'mantap_device';
const getDevice = () => { try { return localStorage.getItem(DEVICE_KEY); } catch { return null; } };
function setDevice(d: string | undefined) {
  if (d) try { localStorage.setItem(DEVICE_KEY, d); } catch { /* private mode */ }
  // Signed in: ask the phone to keep this site's storage (work saved with no signal lives there),
  // so it is not cleared when the phone runs low on space
  try { navigator.storage?.persist?.().catch(() => {}); } catch { /* old browser */ }
}

/** Codes that mean "this person may no longer be signed in" (anything else: try again later). */
const ENDED = ['err_session_ended', 'err_inactive', 'err_no_portal_access', 'err_not_worker', 'err_opp_pending'];
/** Why the last resume ended the sign-in (one of ENDED; '' = none), for the sign-in page's message. */
export let endedReason = '';

type ResumeResult = { session: SsoResult['session']; worker: WorkerSession | null; portal?: SsoResult['portal']; device?: string };
let resuming: Promise<'ok' | 'ended' | 'offline'> | null = null;

/** Signs this phone in again with its device key. 'ended' = must sign in again. */
export function resumeSession(): Promise<'ok' | 'ended' | 'offline'> {
  return (resuming ??= (async () => {
    const device = getDevice();
    if (!device) return 'ended' as const;
    try {
      const r = await callFunction<ResumeResult>(supabase, 'mantap-worker-auth', { action: 'resume', device });
      if (r.portal) await applySso(r as SsoResult);
      else if (r.worker) {
        await supabase.auth.setSession(r.session);
        setWorker(r.worker, getWorker());
      }
      return 'ok' as const;
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      if (ENDED.includes(code)) { endedReason = code; try { localStorage.removeItem(DEVICE_KEY); } catch { /* */ } return 'ended' as const; }
      return 'offline' as const;
    }
  })().finally(() => { resuming = null; }));
}

/** A phone signed in before device keys existed gets one now (once). */
export async function ensureDevice(): Promise<void> {
  if (getDevice()) return;
  for (const client of [adminSupabase, supabase]) {
    const { data } = await client.auth.getSession();
    if (!data.session) continue;
    try {
      const r = await callFunction<{ device: string }>(client, 'mantap-worker-auth', { action: 'device' });
      setDevice(r.device);
      return;
    } catch { /* try the other sign-in */ }
  }
}

/** Sign out pressed: this phone's device key stops working too. */
export async function forgetDevice(): Promise<void> {
  const device = getDevice();
  try { localStorage.removeItem(DEVICE_KEY); } catch { /* */ }
  if (device) await callFunction(supabase, 'mantap-worker-auth', { action: 'forget', device }).catch(() => {});
}

export async function signOutWorker() {
  localStorage.removeItem(WORKER_SESSION_KEY);
  sessionStorage.removeItem('opp_active_section');
  await signOutWorkerMachinery();
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
}

interface SignInResult {
  session: { access_token: string; refresh_token: string };
  worker: WorkerSession;
  device?: string;
}

/** Signs in a worker or the Super Admin. Throws Error(textKey). */
export async function signIn(rawId: string, password: string): Promise<'worker' | 'admin'> {
  const typed = rawId.trim(); // the OPIS+ username, sent as typed
  const id = typed.toLowerCase();
  if (!id) throw new Error('err_empty_id');
  if (!password) throw new Error('err_empty_pw');

  if (id === SUPER_ADMIN_EMAIL) {
    const { error } = await adminSupabase.auth.signInWithPassword({ email: id, password });
    if (error) throw new Error('err_wrong');
    return 'admin';
  }

  // Workers: the OPIS+ username + password, checked by OPISPRO on the server (mantap-worker-auth)
  const r = await callFunction<SignInResult>(supabase, 'mantap-worker-auth', { action: 'sign_in', userId: typed, password });
  await supabase.auth.setSession(r.session);
  setWorker(r.worker, null);
  setDevice(r.device);
  return 'worker';
}

/** Re-reads the signed-in worker (access, estates, status may have changed).
 *  Returns null when the worker must sign in again. */
export async function refreshWorker(): Promise<WorkerSession | null> {
  const prev = getWorker();
  if (!prev) return null;
  try {
    const r = await callFunction<{ worker: WorkerSession; companies?: WorkerCompany[]; loose?: string[] }>(supabase, 'mantap-worker-auth', { action: 'me' });
    // Locations grouped by company (no company link yet: one group without a company)
    const companies: WorkerCompany[] = [...(r.companies ?? [])];
    if (r.loose?.length) companies.push({ id: '', name: '', locations: r.loose });
    if (!r.companies) { setWorker(r.worker, prev); return getWorker(); } // older server: as before
    // Stay on the company picked before (and its location), if still allowed; else the first one
    const co = (prev?.companies ? companies.find((c) => c.id === (prev.company_id ?? '')) : undefined)
      ?? companies.find((c) => !!prev?.estate && c.locations.includes(prev.estate)) ?? companies[0];
    setWorker({ ...r.worker, companies, ...(co?.id ? { company_id: co.id, company_name: co.name } : {}) }, prev);
    return co ? pickWorkerCompany(co.id) : getWorker();
  } catch (e) {
    if (e instanceof Error && e.message === 'err_network') return prev; // offline: keep cached
    // Session ran out or was refused: sign in again with the device key
    const again = await resumeSession();
    if (again === 'ok') return getWorker();
    if (again === 'offline') return prev; // can't tell now: stay signed in
    await signOutWorker();
    return null;
  }
}

// ── Sign-in from MJM Intranet (?gw_token=…) ──────────────────────────
interface SsoResult {
  session: { access_token: string; refresh_token: string };
  device?: string;
  portal: { email: string; name: string; web: boolean; mobile: boolean };
  worker: WorkerSession | null;
}

/** Reads and removes ?gw_token from the address bar. */
export function takeIntranetToken(): string | null {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('gw_token');
  if (!token) return null;
  url.searchParams.delete('gw_token');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return token;
}

/** Redeems the Intranet token. Web access → admin session; mobile access → worker session. */
export async function signInFromIntranet(token: string): Promise<SsoResult['portal']> {
  return applySso(await callFunction<SsoResult>(supabase, 'mantap-sso', { token }));
}

/** Stores a single sign-in result (Intranet or OPIS PRO). */
async function applySso(r: SsoResult): Promise<SsoResult['portal']> {
  setDevice(r.device);
  // Web access, or the phone view of a Plantation Operation account (no worker login): portal session
  if (r.portal.web || (r.portal.mobile && !r.worker)) await adminSupabase.auth.setSession(r.session);
  if (r.portal.mobile && r.worker) {
    await supabase.auth.setSession(r.session);
    setWorker(r.worker, getWorker());
  } else dropOtherPhoneSession(r.portal.email);
  return r.portal;
}

// ── Sign in with OPIS PRO (#/opispro?h=…) ────────────────────────────
/** Only a path inside this app, so the sign-in can't send anyone to another site. */
export function safeNext(next: string | null): string {
  const s = (next ?? '').trim();
  if (!s || s.length > 200 || s.includes('//') || s.includes('\\')) return '';
  return /^\/(m|portal)(\/[A-Za-z0-9_\-/]*)?(\?[A-Za-z0-9_\-=&]*)?$/.test(s) ? s : '';
}

/** Trades the one-time code from the mantap-opispro callback for this app's session. */
/** OPIS PRO email + password from the sign-in page: a one-time code to redeem (#/opispro?h=…), or why not */
export async function signInWithOpisproPassword(email: string, password: string): Promise<{ ok: boolean; h?: string; code?: string; why?: string; who?: string }> {
  return callFunction(supabase, 'mantap-opispro', { action: 'password', email, password });
}

export async function signInFromOpispro(h: string): Promise<SsoResult['portal']> {
  return applySso(await callFunction<SsoResult>(supabase, 'mantap-opispro', { action: 'redeem', h }));
}

// ── Arriving from Plantation Operation (PORT) ────────────────────────
// The company PORT opened us for (its MJM Intranet id and name), kept for this tab.
const PORT_COMPANY_KEY = 'mantap_port_company';
export interface PortCompany { id: string; name: string }
export function setPortCompany(c: PortCompany | null) {
  try { if (c) sessionStorage.setItem(PORT_COMPANY_KEY, JSON.stringify(c)); else sessionStorage.removeItem(PORT_COMPANY_KEY); } catch { /* private mode */ }
}
export function portCompany(): PortCompany | null {
  try { const c = JSON.parse(sessionStorage.getItem(PORT_COMPANY_KEY) || 'null'); return c && typeof c.id === 'string' ? c : null; } catch { return null; }
}

// PORT and Mantap share one Supabase project, so PORT's sign-in session works
// here. PORT opens #/portal/workers?pt=<access token>&pr=<refresh token>.
export async function takePortSession(): Promise<boolean> {
  const hash = window.location.hash || '';
  const q = hash.indexOf('?');
  if (q < 0) return false;
  const params = new URLSearchParams(hash.slice(q + 1));
  const pt = params.get('pt'), pr = params.get('pr');
  // The company chosen on PORT's front page: Worker Manage shows only its workers
  const co = params.get('co'), con = params.get('con');
  if (co) setPortCompany({ id: co, name: con || '' });
  params.delete('co'); params.delete('con');
  if (!pt || !pr) {
    if (co) window.history.replaceState(null, '', window.location.pathname + window.location.search + hash.slice(0, q) + (params.toString() ? '?' + params.toString() : ''));
    return false;
  }
  params.delete('pt'); params.delete('pr');
  const rest = params.toString();
  window.history.replaceState(null, '', window.location.pathname + window.location.search + hash.slice(0, q) + (rest ? '?' + rest : ''));
  const { data, error } = await adminSupabase.auth.setSession({ access_token: pt, refresh_token: pr });
  // This person (from Plantation Operation) opens the mobile app as themselves
  if (!error) dropOtherPhoneSession(data.user?.email ?? '');
  return !error;
}

// ── Web portal (Super Admin or Intranet user with web access) ─────────
export interface PortalMe {
  email: string; name: string; isSuper: boolean; companies?: { id: string; name: string }[]; locations?: Record<string, string[]>;
  /** The mobile modules set for this person in User Setting (null = not set: everything) */
  mobile_permissions?: Record<string, unknown> | null;
  /** Mobile only (no Web): the phone view, not User Setting */
  mobileOnly?: boolean;
}

/** Returns who is signed in to the web portal, or null. */
export async function portalMe(): Promise<PortalMe | null> {
  const { data } = await adminSupabase.auth.getSession();
  if (!data.session) return null;
  try {
    return await callFunction<PortalMe>(adminSupabase, 'mantap-worker-admin', { action: 'whoami' });
  } catch {
    return null;
  }
}

/** Like portalMe, but tells "not allowed / not signed in" ('denied') apart from a network hiccup (null). */
export async function portalMeOrDenied(): Promise<PortalMe | 'denied' | null> {
  const { data } = await adminSupabase.auth.getSession();
  if (!data.session) return 'denied';
  try {
    return await callFunction<PortalMe>(adminSupabase, 'mantap-worker-admin', { action: 'whoami' });
  } catch (e) {
    return e instanceof Error && /forbidden|unauthor/i.test(e.message) ? 'denied' : null;
  }
}

/** True when someone is signed in to the web portal. */
export async function isAdminSignedIn(): Promise<boolean> {
  return !!(await portalMe());
}

export async function signOutAdmin() {
  await adminSupabase.auth.signOut().catch(() => {});
}

/** Full sign-out of this phone: the stay-signed-in key, the worker session and a person's
 *  own sign-in (OPIS PRO / Intranet), whichever are there. Otherwise the next sign-in page
 *  finds the one left behind and goes straight back in as the previous person. */
export async function signOutEverything(): Promise<void> {
  await forgetDevice();
  await signOutWorker();
  await signOutAdmin();
}
